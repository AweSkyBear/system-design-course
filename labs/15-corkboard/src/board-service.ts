// The write path. Everything that decides what a board IS happens here, inside one transaction per batch.
import { EMPTY_BOARD, applyOps } from './shared/ops.ts'
import type { BoardState, SequencedOp } from './shared/ops.ts'
import { canEdit } from './shared/protocol.ts'
import type { OpResult } from './shared/protocol.ts'
import { checkOp, isId, parseOp } from './shared/validate.ts'
import type { Storage } from './storage/types.ts'

export interface BoardServiceOptions {
  snapshotEvery?: number
  now?: () => number
  /** Called after commit with the newly accepted ops, in seq order. Redis pub/sub in production. */
  publish?: (boardId: string, ops: SequencedOp[]) => void
}

const PAGE = 500
const MAX_CACHED_BOARDS = 1_000

export class BoardService {
  #storage: Storage
  #snapshotEvery: number
  #now: () => number
  #publish: (boardId: string, ops: SequencedOp[]) => void
  #cache = new Map<string, BoardState>()

  constructor(storage: Storage, options: BoardServiceOptions = {}) {
    this.#storage = storage
    this.#snapshotEvery = options.snapshotEvery ?? 100
    this.#now = options.now ?? Date.now
    this.#publish = options.publish ?? (() => {})
  }

  /** The board at the head of the log: cached state, or the latest snapshot, plus the ops after it. */
  current(boardId: string): BoardState {
    let state = this.#cache.get(boardId)
    if (!state) {
      const snapshot = this.#storage.latestSnapshot(boardId)
      state = snapshot ? { seq: snapshot.seq, notes: new Map(snapshot.notes.map((n) => [n.id, n])) } : EMPTY_BOARD
    }
    // Always ask the log: with several instances, another one may have appended since we cached.
    for (;;) {
      const ops = this.#storage.opsAfter(boardId, state.seq, PAGE)
      if (!ops.length) break
      state = { seq: ops.at(-1)!.seq, notes: applyOps(state.notes, ops) }
    }
    this.#remember(boardId, state)
    return state
  }

  /** `rawOps` is untrusted input. Every element must at least carry a usable id (the HTTP layer checks). */
  submit(boardId: string, actor: string, rawOps: { id: string }[]): OpResult[] {
    const accepted: SequencedOp[] = []
    const { results, state } = this.#storage.transaction(() => {
      let { seq, notes } = this.current(boardId)
      const before = seq
      const allowed = canEdit(this.#storage.role(boardId, actor)) // inside the transaction: it cannot change midway
      const results = rawOps.map((raw): OpResult => {
        // 1. Seen before? Then this is a retry: repeat the answer, change nothing.
        const known = this.#storage.seqOf(boardId, raw.id)
        if (known !== undefined) return { id: raw.id, status: 'applied', seq: known, duplicate: true }
        // 2. Allowed? Asked AFTER the retry check, or someone demoted between a lost answer and the retry
        //    would be told that an edit everybody can see was refused.
        if (!allowed) return { id: raw.id, status: 'rejected', code: 'forbidden' }
        // 3. Well formed, and possible on the board as it is now, including earlier ops of this batch?
        const op = parseOp(raw)
        if (!op) return { id: raw.id, status: 'rejected', code: 'invalid' }
        const code = checkOp(notes, op)
        if (code) return { id: op.id, status: 'rejected', code }
        // 4. Give it the next place in the order. Rejected ops never consume a seq, so there are no gaps.
        const sequenced: SequencedOp = { ...op, seq: ++seq, actor, at: this.#now() }
        this.#storage.append(boardId, sequenced)
        notes = applyOps(notes, [op])
        accepted.push(sequenced)
        return { id: op.id, status: 'applied', seq }
      })
      if (Math.floor(seq / this.#snapshotEvery) > Math.floor(before / this.#snapshotEvery)) {
        this.#storage.saveSnapshot(boardId, seq, [...notes.values()])
      }
      return { results, state: { seq, notes } }
    })
    // Only after COMMIT: neither the cache nor other people may see ops that could still roll back.
    this.#remember(boardId, state)
    if (accepted.length) this.#publish(boardId, accepted)
    return results
  }

  #remember(boardId: string, state: BoardState) {
    this.#cache.delete(boardId) // re-insert at the end: Map order doubles as LRU order
    this.#cache.set(boardId, state)
    if (this.#cache.size > MAX_CACHED_BOARDS) this.#cache.delete(this.#cache.keys().next().value!)
  }
}

export const hasUsableIds = (ops: unknown[]): ops is { id: string }[] =>
  ops.every((op) => typeof op === 'object' && op !== null && isId((op as { id?: unknown }).id))
