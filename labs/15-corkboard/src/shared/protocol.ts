// The contract between client and server. Both sides import these types.
import type { Note, Op, Pos, SequencedOp } from './ops.ts'
import type { RejectCode } from './validate.ts'

export type Role = 'owner' | 'editor' | 'viewer'
export const canEdit = (role: Role | undefined) => role === 'owner' || role === 'editor'

/** GET /api/boards/:id */
export interface Snapshot {
  id: string
  title: string
  role: Role
  seq: number
  notes: Note[]
}

/** POST /api/boards/:id/ops answers one result per op, in request order. */
export type OpResult =
  | { id: string; status: 'applied'; seq: number; duplicate?: true }
  | { id: string; status: 'rejected'; code: RejectCode }

export interface Peer {
  clientId: string
  userId: string
  name: string
  color: string
  role: Role
  cursor: Pos | null
}

/** GET /api/boards/:id/events. Only `ops` carries an SSE id, because only ops can be resumed. */
export type StreamEvent =
  | { type: 'ops'; ops: SequencedOp[] }
  | { type: 'ready'; seq: number; role: Role; peers: Peer[]; heartbeatMs: number } // caught up to seq
  // Repeats all durable state the client must agree on. The newest seq reveals a lost LAST op, which no gap would.
  | { type: 'heartbeat'; seq: number; role: Role }
  | { type: 'presence'; peer: Peer }
  | { type: 'leave'; clientId: string }
  | { type: 'role'; role: Role }
  | { type: 'reset' } // cannot resume from your position: fetch a snapshot
  | { type: 'revoked' } // you lost access; do not reconnect

/** Failure of any request. status 0 = no HTTP answer at all (network error or timeout). */
export class TransportError extends Error {
  status: number
  code: string
  constructor(status: number, code = 'network') {
    super(`${code} (${status})`)
    this.status = status
    this.code = code
  }
  /** Could the same request succeed later without anyone changing it? */
  get retryable() {
    return this.status === 0 || this.status === 408 || this.status === 429 || this.status >= 500
  }
}

export interface StreamHandlers {
  onEvent(event: StreamEvent): void
  /** Called at most once, and never after the returned close function was called. */
  onClose(error?: TransportError): void
}

/** Everything the sync client needs from the outside world. Tests replace it with a hostile network. */
export interface Transport {
  snapshot(): Promise<Snapshot>
  send(ops: Op[]): Promise<OpResult[]>
  open(after: number, handlers: StreamHandlers): () => void
}
