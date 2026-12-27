// The client's replica of one board:
//
//     view = pending ops applied on top of confirmed state
//
// `confirmed` only ever changes through server-ordered ops, one seq at a time. The user's own edits live
// in `pending` until the server's stream brings them back. Rebase and rollback need no special code:
// change either input and derive the view again.
import { EMPTY_BOARD, applyOps } from './ops.ts'
import type { BoardState, Note, Notes, Op, SequencedOp } from './ops.ts'
import type { OpResult } from './protocol.ts'
import type { RejectCode } from './validate.ts'

export interface PendingOp {
  op: Op
  /** True once the op may have reached the server. From then on its id names this exact content. */
  sent: boolean
  /** Set when the server accepted it but the stream has not delivered it yet. */
  ackedSeq: number | null
}

export interface Rejection {
  op: Op
  code: RejectCode
}

export class ClientStore {
  #confirmed: BoardState = EMPTY_BOARD
  #pending: PendingOp[] = []
  #view: Notes | undefined
  #onSettled: (opIds: string[]) => void

  /** `onSettled` fires when ops no longer need to be retried, so the durable outbox can forget them. */
  constructor(onSettled: (opIds: string[]) => void = () => {}) {
    this.#onSettled = onSettled
  }

  get seq() {
    return this.#confirmed.seq
  }
  get confirmed(): Notes {
    return this.#confirmed.notes
  }
  get pending(): readonly PendingOp[] {
    return this.#pending
  }
  /** Ops the server has not answered for yet: what "3 changes waiting" counts. */
  get unacked() {
    return this.#pending.filter((p) => p.ackedSeq === null).length
  }

  get view(): Notes {
    this.#view ??= this.#pending.length
      ? applyOps(this.#confirmed.notes, this.#pending.map((p) => p.op))
      : this.#confirmed.notes
    return this.#view
  }

  #setPending(next: PendingOp[]) {
    const kept = new Set(next)
    const gone = this.#pending.filter((p) => !kept.has(p)).map((p) => p.op.id)
    this.#pending = next
    this.#view = undefined
    if (gone.length) this.#onSettled(gone)
  }

  /** Ops restored from the durable outbox. They may have been sent before the tab died: never merge into them. */
  restore(ops: Op[]) {
    const known = new Set(this.#pending.map((p) => p.op.id))
    const restored = ops.filter((op) => !known.has(op.id)).map((op) => ({ op, sent: true, ackedSeq: null }))
    this.#setPending([...restored, ...this.#pending])
  }

  loadSnapshot(snapshot: { seq: number; notes: Note[] }) {
    this.#confirmed = { seq: snapshot.seq, notes: new Map(snapshot.notes.map((n) => [n.id, n])) }
    this.#setPending(this.#pending.filter((p) => p.ackedSeq === null || p.ackedSeq > snapshot.seq))
    // Accepted, yet newer than the snapshot: the server may have lost it (restored backup). Asking again
    // is safe, because the op id makes a retry harmless.
    for (const p of this.#pending) p.ackedSeq = null
  }

  /** Apply ops from the stream. Returns 'gap' (having applied nothing past it) when one is missing. */
  receive(ops: SequencedOp[]): 'ok' | 'gap' {
    const fresh: SequencedOp[] = []
    let expected = this.#confirmed.seq + 1
    let gap = false
    for (const op of ops) {
      if (op.seq < expected) continue // already applied: overlap between snapshot, replay and live
      if (op.seq > expected) {
        gap = true
        break
      }
      fresh.push(op)
      expected++
    }
    if (fresh.length) {
      this.#confirmed = { seq: expected - 1, notes: applyOps(this.#confirmed.notes, fresh) }
      const arrived = new Set(fresh.map((op) => op.id))
      this.#setPending(this.#pending.filter((p) => !arrived.has(p.op.id)))
    }
    return gap ? 'gap' : 'ok'
  }

  /** Record a local edit. Returns the op to persist, which may be an earlier unsent op with this edit merged in. */
  enqueue(op: Op): Op {
    const last = this.#pending.at(-1)
    if (last && !last.sent && last.op.kind === 'set' && op.kind === 'set' && last.op.noteId === op.noteId) {
      last.op = { ...last.op, fields: { ...last.op.fields, ...op.fields } }
      this.#view = undefined
      return last.op
    }
    this.#setPending([...this.#pending, { op, sent: false, ackedSeq: null }])
    return op
  }

  /** The next ops to send, oldest first, frozen from now on. */
  takeBatch(max: number): Op[] {
    const batch = this.#pending.filter((p) => p.ackedSeq === null).slice(0, max)
    for (const p of batch) p.sent = true
    return batch.map((p) => p.op)
  }

  /** Process the server's answer. Rejected ops leave `pending`, which IS the rollback. */
  acknowledge(results: OpResult[]): Rejection[] {
    const byId = new Map(results.map((r) => [r.id, r]))
    const rejected: Rejection[] = []
    const settled: string[] = []
    const next = this.#pending.filter((p) => {
      const result = byId.get(p.op.id)
      if (!result) return true
      if (result.status === 'rejected') {
        rejected.push({ op: p.op, code: result.code })
        return false
      }
      if (result.seq <= this.#confirmed.seq) return false // already part of confirmed state
      // Accepted, but the stream is behind. Keep the overlay, or the edit would flicker away and back.
      p.ackedSeq = result.seq
      settled.push(p.op.id)
      return true
    })
    this.#setPending(next)
    if (settled.length) this.#onSettled(settled)
    return rejected
  }
}
