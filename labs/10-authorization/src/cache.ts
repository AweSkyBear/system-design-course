import type { Engine } from './engine.ts'

export interface CachedDecision {
  allowed: boolean
  source: 'cache' | 'engine'
  /** the store revision this answer was computed at */
  revision: number
}

/** Caches allow and deny answers for `ttlMs`. The clock is injected, so tests and the lab control time. */
export class CachedChecker {
  private readonly engine: Engine
  private readonly ttlMs: number
  private readonly now: () => number
  private readonly entries = new Map<string, { allowed: boolean; revision: number; expires: number }>()

  constructor(engine: Engine, ttlMs: number, now: () => number) {
    this.engine = engine
    this.ttlMs = ttlMs
    this.now = now
  }

  /**
   * `atLeast` is a consistency token: "answer with data at least as new as this revision".
   * Without it, the answer may be up to `ttlMs` old.
   */
  check(user: string, relation: string, object: string, atLeast = 0): CachedDecision {
    const key = `${object}#${relation}@${user}`
    const hit = this.entries.get(key)
    if (hit && hit.expires > this.now() && hit.revision >= atLeast) {
      return { allowed: hit.allowed, source: 'cache', revision: hit.revision }
    }
    const { revision } = this.engine.store
    const { allowed } = this.engine.check(user, relation, object)
    this.entries.set(key, { allowed, revision, expires: this.now() + this.ttlMs })
    return { allowed, source: 'engine', revision }
  }
}
