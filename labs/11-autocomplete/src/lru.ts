/** Least recently used, with a time to live. A Map iterates in insertion order, which is all we need. */
export class LruCache<V> {
  readonly #max: number
  readonly #ttl: number
  readonly #now: () => number
  #map = new Map<string, { value: V; expires: number }>()

  constructor(max: number, ttlMs: number, now: () => number) {
    this.#max = max
    this.#ttl = ttlMs
    this.#now = now
  }

  get size(): number {
    return this.#map.size
  }

  get(key: string): V | undefined {
    const hit = this.#map.get(key)
    if (!hit) return undefined
    this.#map.delete(key)
    if (hit.expires <= this.#now()) return undefined
    this.#map.set(key, hit) // re-insert: now the most recent
    return hit.value
  }

  set(key: string, value: V): void {
    this.#map.delete(key)
    this.#map.set(key, { value, expires: this.#now() + this.#ttl })
    if (this.#map.size > this.#max) this.#map.delete(this.#map.keys().next().value!)
  }

  clear(): void {
    this.#map.clear()
  }
}
