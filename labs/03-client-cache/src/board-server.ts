// The server's logic without HTTP: an append-only log per board, an order, and memory of op ids.
import { emptyTables } from './model.ts'
import type { BoardSnapshot, Op, OpEvent, Tables, User } from './model.ts'
import { applyOp, denormalize, normalize, upsertUser, withSeq } from './tables.ts'
import type { SendResult } from './outbox.ts'

export const MAX_TEXT = 140

export class BoardServer {
  #tables: Tables = emptyTables
  #log = new Map<string, OpEvent[]>()
  #byOpId = new Map<string, OpEvent>()

  seed(snapshot: BoardSnapshot): void {
    this.#tables = normalize(this.#tables, snapshot)
    this.#log.set(snapshot.id, [])
  }

  snapshot(boardId: string): BoardSnapshot | undefined {
    return denormalize(this.#tables, boardId)
  }

  since(boardId: string, after: number): OpEvent[] {
    return (this.#log.get(boardId) ?? []).filter((e) => e.seq > after)
  }

  submit(op: Op, actor: User): SendResult & { duplicate?: boolean } {
    const before = this.#byOpId.get(op.id)
    if (before) return { ok: true, event: before, duplicate: true } // same answer, no second effect

    const board = this.#tables.boards[op.boardId]
    if (!board) return { ok: false, status: 404, reason: 'no such board' }
    if (op.kind !== 'delete' && (op.fields.text?.length ?? 0) > MAX_TEXT)
      return { ok: false, status: 422, reason: `text is longer than ${MAX_TEXT} characters` }
    if (op.kind === 'add' && this.#tables.notes[op.noteId]) return { ok: false, status: 409, reason: 'note id already exists' }
    if (op.kind === 'update' && !this.#tables.notes[op.noteId]) return { ok: false, status: 404, reason: 'note was deleted' }

    // Never trust an author id from the client.
    const stored: Op = op.kind === 'add' ? { ...op, authorId: actor.id } : op
    const event: OpEvent = { seq: board.seq + 1, op: stored, actor }
    this.#tables = withSeq(applyOp(upsertUser(this.#tables, actor), stored), board.id, event.seq)
    this.#log.get(board.id)!.push(event)
    this.#byOpId.set(op.id, event)
    return { ok: true, event }
  }
}

export const demoUsers: Record<string, User> = {
  u1: { id: 'u1', name: 'Ada' },
  u2: { id: 'u2', name: 'Grace' },
}

export function demoSnapshot(): BoardSnapshot {
  const { u1, u2 } = demoUsers as { u1: User; u2: User }
  return {
    id: 'b1',
    title: 'Launch plan',
    seq: 3,
    notes: [
      { id: 'n1', text: 'Write the release notes', color: 'yellow', author: u1 },
      { id: 'n2', text: 'Check the budget', color: 'green', author: u2 },
      { id: 'n3', text: 'Book the demo room', color: 'pink', author: u2 },
    ],
  }
}
