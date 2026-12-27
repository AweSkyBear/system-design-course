import type { Bus } from './bus.ts'
import type { Note, Op, SeqOp, Snapshot } from './types.ts'

interface Board {
  seq: number
  notes: Map<string, Note>
  history: SeqOp[] // ring buffer: the last `historySize` ops
  seen: Map<string, SeqOp> // opId -> result, for idempotent retries (unbounded here, expiring in production)
}

/**
 * Stands in for PostgreSQL (op log + snapshots) shared by all gateway instances.
 * It is the source of truth. The bus only says "something happened".
 */
export class BoardStore {
  #boards = new Map<string, Board>()
  readonly bus: Bus
  readonly historySize: number

  constructor(bus: Bus, historySize = 50) {
    this.bus = bus
    this.historySize = historySize
  }

  #board(id: string): Board {
    let board = this.#boards.get(id)
    if (!board) {
      board = { seq: 0, notes: new Map(), history: [], seen: new Map() }
      this.#boards.set(id, board)
    }
    return board
  }

  /** Assign the next seq, store, then publish. Storing first means a lost message can be re-read. */
  append(boardId: string, op: Op): { op: SeqOp; duplicate: boolean } {
    const board = this.#board(boardId)
    const before = board.seen.get(op.opId)
    if (before) return { op: before, duplicate: true }

    const stored: SeqOp = { ...op, seq: ++board.seq }
    applyOp(board.notes, stored)
    board.seen.set(op.opId, stored)
    board.history.push(stored)
    if (board.history.length > this.historySize) board.history.shift()

    this.bus.publish(boardId, { kind: 'op', op: stored })
    return { op: stored, duplicate: false }
  }

  /** Ops after `seq`, or null when they cannot be replayed and the caller needs a snapshot. */
  async since(boardId: string, seq: number): Promise<SeqOp[] | null> {
    const board = this.#board(boardId)
    if (seq > board.seq) return null // a client from "the future": we lost data or it is another board
    const oldest = board.seq - board.history.length + 1
    if (seq < oldest - 1) return null // the gap starts before our history does
    return board.history.slice(seq - oldest + 1)
  }

  async snapshot(boardId: string): Promise<Snapshot> {
    const board = this.#board(boardId)
    return { seq: board.seq, notes: [...board.notes.values()].map((n) => ({ ...n })) }
  }

  head(boardId: string): number {
    return this.#boards.get(boardId)?.seq ?? 0
  }
}

/** Last writer wins per field, in seq order. An update to a deleted note is ignored. */
export function applyOp(notes: Map<string, Note>, op: SeqOp): void {
  if (op.type === 'delete') {
    notes.delete(op.noteId)
    return
  }
  const old = notes.get(op.noteId)
  if (!old && op.type === 'update') return
  notes.set(op.noteId, {
    id: op.noteId,
    x: op.x ?? old?.x ?? 0,
    y: op.y ?? old?.y ?? 0,
    text: op.text ?? old?.text ?? '',
  })
}
