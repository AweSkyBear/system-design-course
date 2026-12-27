// Drives a ClientStore: snapshot, stream, resume, and one-batch-at-a-time sending with retries.
// There is exactly one recovery path. Whatever goes wrong with the stream (network drop, missing seq,
// silent connection, server restart), the answer is: reopen it from `store.seq` and let the log fill in.
import { ClientStore } from './client-store.ts'
import type { Rejection } from './client-store.ts'
import type { Op, SequencedOp } from './ops.ts'
import { TransportError } from './protocol.ts'
import type { OpResult, Peer, Role, StreamEvent, Transport } from './protocol.ts'

export type Status = 'offline' | 'connecting' | 'live' | 'signed-out' | 'no-access'

/** Durable copy of unsent work. In the browser this is IndexedDB. */
export interface Outbox {
  put(op: Op): void
  remove(opIds: string[]): void
}

export interface Clock {
  /** Returns a cancel function. */
  schedule(ms: number, fn: () => void): () => void
  random(): number
}

export interface SyncOptions {
  transport: Transport
  outbox?: Outbox
  clock?: Clock
  batchSize?: number
  onChange?: () => void
  onRejected?: (rejections: Rejection[]) => void
  onRemoteOps?: (ops: SequencedOp[]) => void
}

const realClock: Clock = {
  schedule(ms, fn) {
    const t = setTimeout(fn, ms)
    return () => clearTimeout(t)
  },
  random: Math.random,
}

/** Exponential backoff with full jitter: 100,000 clients must not come back in the same second. */
export function backoff(attempt: number, random: () => number, base = 500, cap = 30_000) {
  return random() * Math.min(cap, base * 2 ** attempt)
}

export class SyncClient {
  readonly store: ClientStore
  status: Status = 'offline'
  role: Role | undefined
  title = ''
  peers = new Map<string, Peer>()

  #o: SyncOptions
  #clock: Clock
  #online = false
  #loaded = false
  #connection = 0 // increases with every (re)connect; callbacks from older connections are ignored
  #closeStream: (() => void) | undefined
  #cancelReconnect: (() => void) | undefined
  #cancelWatchdog: (() => void) | undefined
  #cancelRetry: (() => void) | undefined
  #connectAttempt = 0
  #sendAttempt = 0
  #sending = false
  #heartbeatMs = 10_000

  constructor(options: SyncOptions) {
    this.#o = options
    this.#clock = options.clock ?? realClock
    this.store = new ClientStore((ids) => options.outbox?.remove(ids))
  }

  start(restored: Op[] = []) {
    this.store.restore(restored)
    this.setOnline(true)
  }

  setOnline(online: boolean) {
    if (online === this.#online) return
    this.#online = online
    if (online) {
      this.#connectAttempt = this.#sendAttempt = 0
      void this.#connect()
    } else {
      this.#disconnect()
      this.#cancelRetry?.()
      this.#cancelRetry = undefined
      this.#setStatus('offline')
    }
  }

  stop() {
    this.setOnline(false)
  }

  /** Apply an edit locally at once, make it durable, then send it. */
  submit(op: Op) {
    const stored = this.store.enqueue(op)
    this.#o.outbox?.put(stored)
    this.#changed()
    void this.#flush()
  }

  // ---- receiving ----------------------------------------------------------------------------------

  #disconnect() {
    this.#connection++
    this.#closeStream?.()
    this.#cancelReconnect?.()
    this.#cancelWatchdog?.()
    this.#closeStream = this.#cancelReconnect = this.#cancelWatchdog = undefined
    this.peers.clear()
  }

  async #connect() {
    this.#disconnect()
    const connection = this.#connection
    this.#setStatus('connecting')
    try {
      if (!this.#loaded) {
        const snapshot = await this.#o.transport.snapshot()
        if (connection !== this.#connection) return
        this.store.loadSnapshot(snapshot)
        this.role = snapshot.role
        this.title = snapshot.title
        this.#loaded = true
        this.#changed()
      }
    } catch (error) {
      if (connection === this.#connection) this.#reconnectLater(error)
      return
    }
    this.#watch()
    // Snapshot first, then the stream from exactly that seq: ops accepted in between are in the log.
    this.#closeStream = this.#o.transport.open(this.store.seq, {
      onEvent: (event) => {
        if (connection === this.#connection) this.#onEvent(event)
      },
      onClose: (error) => {
        if (connection === this.#connection) this.#reconnectLater(error)
      },
    })
  }

  #reconnectLater(error?: unknown) {
    this.#disconnect()
    if (error instanceof TransportError && !error.retryable) {
      this.#setStatus(error.status === 401 ? 'signed-out' : 'no-access')
      return
    }
    this.#setStatus('connecting')
    const wait = backoff(this.#connectAttempt++, this.#clock.random)
    this.#cancelReconnect = this.#clock.schedule(wait, () => void this.#connect())
  }

  /** A dead TCP connection can look open for minutes. Silence for 2.5 heartbeats counts as closed. */
  #watch() {
    this.#cancelWatchdog?.()
    this.#cancelWatchdog = this.#clock.schedule(this.#heartbeatMs * 2.5, () => this.#reconnectLater())
  }

  #onEvent(event: StreamEvent) {
    this.#watch()
    switch (event.type) {
      case 'ops': {
        const before = this.store.seq
        const outcome = this.store.receive(event.ops)
        this.#o.onRemoteOps?.(event.ops.filter((op) => op.seq > before && op.seq <= this.store.seq))
        if (outcome === 'gap') return this.#reconnectLater()
        break
      }
      case 'ready':
        this.#heartbeatMs = event.heartbeatMs
        this.role = event.role
        this.peers = new Map(event.peers.map((p) => [p.clientId, p]))
        if (event.seq !== this.store.seq) return this.#reconnectLater()
        this.#connectAttempt = 0
        this.#setStatus('live')
        this.#cancelRetry?.() // the server is reachable: do not sit out the rest of a send backoff
        this.#cancelRetry = undefined
        void this.#flush()
        break
      case 'heartbeat':
        // The stream is ordered, so by now we should be ready and have everything up to event.seq.
        if (this.status !== 'live' || event.seq !== this.store.seq) return this.#reconnectLater()
        this.role = event.role
        break
      case 'presence':
        this.peers.set(event.peer.clientId, event.peer)
        break
      case 'leave':
        this.peers.delete(event.clientId)
        break
      case 'role':
        this.role = event.role
        break
      case 'reset':
        this.#loaded = false
        return this.#reconnectLater()
      case 'revoked':
        this.#disconnect()
        this.role = undefined
        return this.#setStatus('no-access')
    }
    this.#changed()
  }

  // ---- sending ------------------------------------------------------------------------------------

  /** One batch in flight at a time: ops reach the server in the order the user made them. */
  async #flush() {
    if (this.#sending || !this.#online || !this.#loaded || this.#cancelRetry) return
    const batch = this.store.takeBatch(this.#o.batchSize ?? 50)
    if (!batch.length) return
    this.#sending = true
    let results: OpResult[] | undefined
    try {
      results = await this.#o.transport.send(batch)
      this.#sendAttempt = 0
    } catch (error) {
      if (error instanceof TransportError && !error.retryable) {
        if (error.status === 401) {
          // The work is fine, the session is not. Keep the outbox and ask the user to sign in.
          this.#disconnect()
          this.#setStatus('signed-out')
        } else {
          // Retrying cannot help, and keeping the batch would block everything behind it.
          const code = error.status === 404 ? 'forbidden' : 'invalid' // 404: no longer a member
          results = batch.map((op) => ({ id: op.id, status: 'rejected', code }))
        }
      } else if (this.#online) {
        // Unknown outcome: it may or may not have been applied. Resend the same ids; the server deduplicates.
        const wait = backoff(this.#sendAttempt++, this.#clock.random)
        this.#cancelRetry = this.#clock.schedule(wait, () => {
          this.#cancelRetry = undefined
          void this.#flush()
        })
      }
    }
    this.#sending = false
    if (results) {
      const rejections = this.store.acknowledge(results)
      if (rejections.length) this.#o.onRejected?.(rejections)
      this.#changed()
      void this.#flush()
    }
  }

  #setStatus(status: Status) {
    this.status = status
    this.#changed()
  }

  #changed() {
    this.#o.onChange?.()
  }
}
