// A typed event bus. Three properties make it safe to share between teams:
//   1. a subscriber that throws cannot break the emitter or the other subscribers;
//   2. each remote gets a scope, and closing the scope removes everything it subscribed;
//   3. a late subscriber can ask for the last value, because load order is never guaranteed.

type Handler<T> = (payload: T) => void

export interface ScopedBus<E extends object> {
  emit<K extends keyof E & string>(type: K, payload: E[K]): void
  /** Returns an unsubscribe function. `replay` delivers the last value at once, if there is one. */
  on<K extends keyof E & string>(type: K, handler: Handler<E[K]>, opts?: { replay?: boolean }): () => void
}

export interface BusOptions {
  onError?: (error: unknown, info: { type: string; subscriber: string }) => void
  onEmit?: (type: string, payload: unknown, source: string) => void
}

export class EventBus<E extends object> {
  #subs = new Map<string, Set<{ owner: string; handler: Handler<never> }>>()
  #last = new Map<string, unknown>()
  #opts: BusOptions

  constructor(opts: BusOptions = {}) {
    this.#opts = opts
  }

  scope(owner: string): ScopedBus<E> & { close(): void } {
    const mine = new Set<() => void>()
    let closed = false
    return {
      emit: (type, payload) => {
        if (closed) return // a leaked timer in an unmounted remote stays silent
        this.#last.set(type, payload)
        this.#opts.onEmit?.(type, payload, owner)
        // Copy first: a handler may subscribe or unsubscribe while we iterate.
        for (const sub of [...(this.#subs.get(type) ?? [])]) this.#deliver(type, sub, payload)
      },
      on: (type, handler, { replay = false } = {}) => {
        if (closed) return () => {}
        const sub = { owner, handler: handler as Handler<never> }
        const set = this.#subs.get(type) ?? new Set()
        this.#subs.set(type, set.add(sub))
        const off = () => {
          set.delete(sub)
          mine.delete(off)
        }
        mine.add(off)
        if (replay && this.#last.has(type)) this.#deliver(type, sub, this.#last.get(type))
        return off
      },
      close: () => {
        closed = true
        for (const off of [...mine]) off()
      },
    }
  }

  subscriberCount(type: keyof E & string): number {
    return this.#subs.get(type)?.size ?? 0
  }

  #deliver(type: string, sub: { owner: string; handler: Handler<never> }, payload: unknown): void {
    try {
      sub.handler(payload as never)
    } catch (error) {
      this.#opts.onError?.(error, { type, subscriber: sub.owner })
    }
  }
}
