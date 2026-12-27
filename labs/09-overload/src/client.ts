import type { Server } from './server.ts'
import type { Sim } from './sim.ts'

export interface ClientOptions {
  timeoutMs: number // per attempt
  maxAttempts: number // 1 = never retry
  backoffMs: number // 0 = retry at once; otherwise exponential with full jitter
  backoffCapMs: number
  retryBudget: number // retries allowed per first attempt, e.g. 0.1. Infinity = no budget
}

export interface Hooks {
  onAttempt: () => void
  onSuccess: (latencyMs: number, startedAt: number) => void
  onFailure: (startedAt: number) => void
}

/** All callers of the service, sharing one policy and one retry budget. */
export class Client {
  private readonly sim: Sim
  private readonly server: Server
  private readonly options: ClientOptions
  private readonly hooks: Hooks
  private tokens = 0

  constructor(sim: Sim, server: Server, options: ClientOptions, hooks: Hooks) {
    this.sim = sim
    this.server = server
    this.options = options
    this.hooks = hooks
  }

  /** One user action: up to maxAttempts tries. */
  request(): void {
    const { retryBudget } = this.options
    if (retryBudget !== Infinity) this.tokens = Math.min(this.tokens + retryBudget, 100)
    this.attempt(1, this.sim.now)
  }

  private attempt(n: number, startedAt: number): void {
    const { timeoutMs } = this.options
    let settled = false
    const settle = (next: () => void) => () => {
      if (settled) return
      settled = true
      next()
    }
    const fail = settle(() => this.retryOrGiveUp(n, startedAt))
    this.hooks.onAttempt()
    this.server.submit({
      deadline: this.sim.now + timeoutMs,
      onDone: settle(() => this.hooks.onSuccess(this.sim.now - startedAt, startedAt)),
      onReject: fail,
    })
    this.sim.after(timeoutMs, fail)
  }

  private retryOrGiveUp(n: number, startedAt: number): void {
    const { maxAttempts, retryBudget, backoffMs, backoffCapMs } = this.options
    if (n >= maxAttempts) return this.hooks.onFailure(startedAt)
    if (retryBudget !== Infinity) {
      if (this.tokens < 1) return this.hooks.onFailure(startedAt)
      this.tokens -= 1
    }
    // Full jitter: anywhere between zero and the exponential ceiling.
    const wait = this.sim.rng() * Math.min(backoffCapMs, backoffMs * 2 ** (n - 1))
    this.sim.after(wait, () => this.attempt(n + 1, startedAt))
  }
}
