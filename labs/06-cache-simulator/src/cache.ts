import type { EvictionPolicy, Key } from './policies.ts'

export type Lookup = 'hit' | 'stale' | 'miss'

export interface CacheOptions {
  capacity: number
  policy: EvictionPolicy
  ttlMs?: number // how long an entry is fresh; default: forever
  staleMs?: number // how long after that it may still be served while it is refreshed; default: 0
}

interface Entry {
  loadedAt: number
  freshUntil: number
  usableUntil: number
}

/** A cache that stores no values, only which keys are present and how old they are. */
export class Cache {
  readonly #entries = new Map<Key, Entry>()
  readonly #options: CacheOptions
  evictions = 0

  constructor(options: CacheOptions) {
    if (options.capacity < 1) throw new RangeError('capacity must be at least 1')
    this.#options = options
  }

  get size(): number {
    return this.#entries.size
  }

  get(key: Key, now: number): Lookup {
    const entry = this.#entries.get(key)
    if (!entry) return 'miss'
    if (now >= entry.usableUntil) {
      this.#remove(key) // lazy expiry: a dead entry occupies space until somebody asks for it
      return 'miss'
    }
    this.#options.policy.hit(key)
    return now < entry.freshUntil ? 'hit' : 'stale'
  }

  age(key: Key, now: number): number {
    return now - (this.#entries.get(key)?.loadedAt ?? now)
  }

  set(key: Key, now: number): void {
    const { capacity, policy, ttlMs = Infinity, staleMs = 0 } = this.#options
    const freshUntil = now + ttlMs
    const isNew = !this.#entries.has(key)
    if (isNew && this.#entries.size >= capacity) {
      this.#remove(policy.victim())
      this.evictions++
    }
    this.#entries.set(key, { loadedAt: now, freshUntil, usableUntil: freshUntil + staleMs })
    if (isNew) policy.inserted(key)
  }

  #remove(key: Key): void {
    this.#entries.delete(key)
    this.#options.policy.removed(key)
  }
}
