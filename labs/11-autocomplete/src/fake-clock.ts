import type { Clock } from './types.ts'

/** Virtual time: nothing happens until `advance` is called, then everything happens in order. */
export class FakeClock implements Clock {
  #now = 0
  #timers: { at: number; id: number; fn: () => void }[] = []
  #id = 0

  now(): number {
    return this.#now
  }
  setTimeout(fn: () => void, ms: number): number {
    this.#timers.push({ at: this.#now + ms, id: ++this.#id, fn })
    return this.#id
  }
  clearTimeout(handle: unknown): void {
    this.#timers = this.#timers.filter((t) => t.id !== handle)
  }
  async advance(ms: number): Promise<void> {
    const end = this.#now + ms
    for (;;) {
      await settle()
      const next = this.#timers.filter((t) => t.at <= end).sort((a, b) => a.at - b.at || a.id - b.id)[0]
      if (!next) break
      this.clearTimeout(next.id)
      this.#now = next.at
      next.fn()
    }
    this.#now = end
    await settle()
  }
}

/** Let promise callbacks run. They take no virtual time. */
const settle = () => new Promise<void>((r) => setImmediate(r))
