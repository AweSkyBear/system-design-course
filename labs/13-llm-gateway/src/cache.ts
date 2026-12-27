import { createHash } from 'node:crypto'
import type { Clock } from './clock.ts'
import type { ModelRequest } from './model.ts'

/** Exact-match response cache: TTL plus least-recently-used eviction. */
export class ResponseCache {
  readonly #clock: Clock
  readonly #ttlMs: number
  readonly #maxEntries: number
  #entries = new Map<string, { text: string; expiresAt: number }>()

  constructor(clock: Clock, ttlMs = 10 * 60_000, maxEntries = 500) {
    this.#clock = clock
    this.#ttlMs = ttlMs
    this.#maxEntries = maxEntries
  }

  /**
   * Everything that can change the answer belongs in the key. `scope` is the user here. Sharing between
   * users is only safe for prompts that contain nothing personal.
   */
  static key(scope: string, policyVersion: string, request: ModelRequest): string {
    return createHash('sha256').update(JSON.stringify([scope, policyVersion, request])).digest('hex')
  }

  get(key: string): string | undefined {
    const entry = this.#entries.get(key)
    if (!entry) return undefined
    this.#entries.delete(key)
    if (entry.expiresAt <= this.#clock.now()) return undefined
    this.#entries.set(key, entry) // re-insert: a Map iterates in insertion order
    return entry.text
  }

  set(key: string, text: string): void {
    this.#entries.delete(key)
    this.#entries.set(key, { text, expiresAt: this.#clock.now() + this.#ttlMs })
    if (this.#entries.size > this.#maxEntries) this.#entries.delete(this.#entries.keys().next().value!)
  }
}
