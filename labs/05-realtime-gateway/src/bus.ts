import type { BusMessage } from './types.ts'

type Handler = (message: BusMessage) => void

/**
 * Stands in for Redis pub/sub between gateway instances. It keeps the property that matters:
 * delivery is AT MOST ONCE. A message published while nobody listens, or lost on the way, is gone.
 */
export class Bus {
  #channels = new Map<string, Set<Handler>>()
  #dropNext = 0
  published = 0

  subscribe(channel: string, handler: Handler): () => void {
    const handlers = this.#channels.get(channel) ?? new Set<Handler>()
    this.#channels.set(channel, handlers)
    handlers.add(handler)
    return () => {
      handlers.delete(handler)
      if (handlers.size === 0 && this.#channels.get(channel) === handlers) this.#channels.delete(channel)
    }
  }

  publish(channel: string, message: BusMessage): void {
    this.published++
    if (this.#dropNext > 0) {
      this.#dropNext--
      return
    }
    // Copy: a handler may unsubscribe while we iterate.
    for (const handler of [...(this.#channels.get(channel) ?? [])]) queueMicrotask(() => handler(message))
  }

  /** Test hook: lose the next `n` messages, as a network blip would. */
  dropNext(n: number): void {
    this.#dropNext = n
  }

  get channels(): number {
    return this.#channels.size
  }
}
