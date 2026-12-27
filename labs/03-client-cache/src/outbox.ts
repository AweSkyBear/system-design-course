// Sends pending ops one at a time, oldest first, until the server has answered each of them for good.
import type { ClientStore } from './client-store.ts'
import type { Op, OpEvent } from './model.ts'

export type SendResult = { ok: true; event: OpEvent } | { ok: false; status: number; reason: string }

/** Implementations throw when there is no answer at all (offline, timeout, connection lost). */
export interface Transport {
  send(op: Op): Promise<SendResult>
  pull(boardId: string, after: number): Promise<OpEvent[]>
}

export interface OutboxOptions {
  boardId: string
  sleep?: (ms: number) => Promise<void>
  random?: () => number
  baseDelay?: number
  maxDelay?: number
  onStatus?: (status: string) => void
}

export class Outbox {
  readonly #store: ClientStore
  readonly #net: Transport
  readonly #o: Required<OutboxOptions>
  #running = false
  #online = true
  /** Ops that may already have reached the server. Their content must never change again. */
  readonly attempted = new Set<string>()

  constructor(store: ClientStore, net: Transport, options: OutboxOptions) {
    this.#store = store
    this.#net = net
    this.#o = {
      sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
      random: Math.random,
      baseDelay: 500,
      maxDelay: 30_000,
      onStatus: () => {},
      ...options,
    }
  }

  get online(): boolean {
    return this.#online
  }
  set online(value: boolean) {
    this.#online = value
    if (value) void this.flush()
  }

  /** Safe to call at any time and any number of times: only one loop runs. */
  async flush(): Promise<void> {
    if (this.#running) return
    this.#running = true
    let failures = 0
    try {
      while (this.#online) {
        const op = this.#store.pending[0]
        if (!op) break
        this.attempted.add(op.id)
        const result = await this.#net.send(op).catch((e: Error) => ({ ok: false as const, status: 0, reason: e.message }))
        if (result.ok) {
          failures = 0
          const complete = this.#store.receiveEvents(this.#o.boardId, [result.event])
          if (!complete) await this.pull() // others wrote in between: fetch the ops before ours
          // Still not there (the pull failed)? Then do not resend at once, wait like after an error.
          if (!this.#store.pending.includes(op)) continue
        } else if (isFinal(result.status)) {
          failures = 0
          this.#o.onStatus(`rejected: ${result.reason}`)
          this.#store.reject(op.id, result.reason)
          continue
        }
        // Full jitter: a random wait up to an exponentially growing ceiling.
        const ceiling = Math.min(this.#o.maxDelay, this.#o.baseDelay * 2 ** failures++)
        const wait = Math.round(ceiling * this.#o.random())
        this.#o.onStatus(`${result.ok ? 'waiting for earlier ops' : result.reason}, retrying in ${wait} ms`)
        await this.#o.sleep(wait)
      }
    } finally {
      this.#running = false
    }
  }

  async pull(): Promise<void> {
    if (!this.#online) return
    const { boardId } = this.#o
    const after = this.#store.confirmed.boards[boardId]?.seq ?? 0
    try {
      this.#store.receiveEvents(boardId, await this.#net.pull(boardId, after))
    } catch {
      // A failed pull costs nothing but time: the next one asks from the same seq.
    }
  }
}

/** 4xx means "never going to work", except for the ones that say "later". Everything else is retried. */
function isFinal(status: number): boolean {
  return status >= 400 && status < 500 && status !== 408 && status !== 425 && status !== 429
}
