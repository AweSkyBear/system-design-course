// The heart of the lab: rendered = confirmed + pending.
//
//   confirmed   what the server has told us, in server order. Only the server changes it.
//   pending     our own ops the confirmed base does not contain yet. Only we change it.
//   rendered    derived: replay `pending` on top of `confirmed`. Never stored, never patched.
import { emptyTables } from './model.ts'
import type { BoardSnapshot, Op, OpEvent, Tables } from './model.ts'
import { applyOp, normalize, upsertUser, withSeq } from './tables.ts'

export interface Rejection {
  op: Op
  reason: string
}

export class ClientStore {
  #confirmed: Tables = emptyTables
  #pending: readonly Op[] = []
  #rendered: Tables | undefined = emptyTables
  #early = new Map<string, Map<number, OpEvent>>() // per board: events that arrived before their predecessors
  #rejected: readonly Rejection[] = []
  #listeners = new Set<() => void>()

  get confirmed(): Tables {
    return this.#confirmed
  }
  get pending(): readonly Op[] {
    return this.#pending
  }
  get rejected(): readonly Rejection[] {
    return this.#rejected
  }
  get rendered(): Tables {
    this.#rendered ??= this.#pending.reduce(applyOp, this.#confirmed)
    return this.#rendered
  }

  /** A local write: visible in the next render, sent later by the outbox. */
  enqueue(op: Op): void {
    this.#commit(this.#confirmed, [...this.#pending, op])
  }

  /** A full snapshot. An older one than we already have is a late response: ignore it. */
  receiveSnapshot(snap: BoardSnapshot): void {
    const known = this.#confirmed.boards[snap.id]
    if (known && snap.seq < known.seq) return
    const { base, applied } = this.#drainEarly(normalize(this.#confirmed, snap), snap.id)
    this.#commit(base, this.#without(applied))
  }

  /**
   * Accepted ops, from an ack or from a pull, in any order and possibly repeated.
   * Returns false when there is a gap, in which case the caller should pull the missing ops.
   */
  receiveEvents(boardId: string, events: readonly OpEvent[]): boolean {
    let waiting = this.#early.get(boardId)
    if (!waiting) this.#early.set(boardId, (waiting = new Map()))
    for (const e of events) waiting.set(e.seq, e)
    const { base, applied } = this.#drainEarly(this.#confirmed, boardId)

    // An op leaves `pending` in the same commit in which the base starts to contain it. Doing it in two
    // steps would render one frame without the edit: the classic flicker.
    this.#commit(base, this.#without(applied))
    return waiting.size === 0
  }

  /** The server refused the op for good. Dropping it from `pending` IS the rollback. */
  reject(opId: string, reason: string): void {
    const op = this.#pending.find((p) => p.id === opId)
    if (!op) return
    this.#rejected = [...this.#rejected, { op, reason }]
    this.#commit(this.#confirmed, this.#without(new Set([opId])))
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }

  /** Apply buffered events while they continue the sequence. Reports every op the base now contains. */
  #drainEarly(base: Tables, boardId: string): { base: Tables; applied: Set<string> } {
    const applied = new Set<string>()
    const waiting = this.#early.get(boardId)
    if (!waiting || !base.boards[boardId]) return { base, applied }
    for (const seq of [...waiting.keys()].sort((a, b) => a - b)) {
      const { op, actor } = waiting.get(seq)!
      const have = base.boards[boardId]!.seq
      if (seq > have + 1) break // a gap: keep the rest for later
      if (seq === have + 1) base = withSeq(applyOp(upsertUser(base, actor), op), boardId, seq)
      applied.add(op.id) // also for repeats (seq <= have): the base already had it
      waiting.delete(seq)
    }
    return { base, applied }
  }

  /** Keeps the same array when nothing is removed, so `#commit` can tell that nothing changed. */
  #without(opIds: Set<string>): readonly Op[] {
    return this.#pending.some((op) => opIds.has(op.id)) ? this.#pending.filter((op) => !opIds.has(op.id)) : this.#pending
  }

  #commit(confirmed: Tables, pending: readonly Op[]): void {
    if (confirmed === this.#confirmed && pending === this.#pending) return
    this.#confirmed = confirmed
    this.#pending = pending
    this.#rendered = undefined
    for (const listener of this.#listeners) listener()
  }
}
