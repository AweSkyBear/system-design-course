export interface OriginOptions {
  workers: number // loads that can run at once, such as a database connection pool
  loadMs: () => number // how long one load takes once it has a worker
}

/** A bounded pool of workers with a first-come, first-served queue in front of it. */
export class Origin {
  readonly #freeAt: number[]
  readonly #loadMs: () => number
  calls = 0

  constructor(options: OriginOptions) {
    this.#freeAt = Array.from({ length: options.workers }, () => 0)
    this.#loadMs = options.loadMs
  }

  /** Returns the virtual time at which a load requested at `now` completes. Call it in time order. */
  load(now: number): number {
    this.calls++
    let worker = 0
    for (let i = 1; i < this.#freeAt.length; i++)
      if (this.#freeAt[i]! < this.#freeAt[worker]!) worker = i
    const done = Math.max(now, this.#freeAt[worker]!) + this.#loadMs()
    this.#freeAt[worker] = done
    return done
  }
}
