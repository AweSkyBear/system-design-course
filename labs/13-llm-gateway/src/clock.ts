import { setImmediate as nextTick } from 'node:timers/promises'

/** All waiting goes through a clock, so tests and the demo run in virtual time. */
export interface Clock {
  now(): number
  /** Runs `fn` after `ms`. Returns a function that cancels it. */
  after(ms: number, fn: () => void): () => void
}

export const realClock: Clock = {
  now: () => Date.now(),
  after(ms, fn) {
    const timer = setTimeout(fn, ms)
    timer.unref()
    return () => clearTimeout(timer)
  },
}

export function sleep(clock: Clock, ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason)
    const onAbort = () => {
      cancel()
      reject(signal!.reason)
    }
    const cancel = clock.after(ms, () => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    })
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

/** Time moves only when a test says so. */
export class VirtualClock implements Clock {
  #now = 0
  #timers = new Set<{ at: number; fn: () => void }>()

  now(): number {
    return this.#now
  }

  after(ms: number, fn: () => void): () => void {
    const timer = { at: this.#now + ms, fn }
    this.#timers.add(timer)
    return () => void this.#timers.delete(timer)
  }

  async advance(ms: number): Promise<void> {
    const target = this.#now + ms
    for (;;) {
      await nextTick() // let promises settle: they may add timers
      let next: { at: number; fn: () => void } | undefined
      for (const t of this.#timers) if (t.at <= target && (!next || t.at < next.at)) next = t
      if (!next) break
      this.#timers.delete(next)
      this.#now = next.at
      next.fn()
    }
    this.#now = target
  }
}
