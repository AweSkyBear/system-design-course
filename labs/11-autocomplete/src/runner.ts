// Carries out the effects the reducer asks for. One timer, one request in flight, one cache.
import { defaults, initial, normalizeQuery, reduce } from './combobox.ts'
import type { Config, Effect, Event, State } from './combobox.ts'
import { LruCache } from './lru.ts'
import type { Clock, Suggestion } from './types.ts'

export type FetchSuggestions = (query: string, signal: AbortSignal) => Promise<readonly Suggestion[]>

export interface RunnerOptions {
  fetch: FetchSuggestions
  clock: Clock
  onChange?: (state: State) => void
  onCommit?: (item: Suggestion) => void
  config?: Partial<Config>
  cacheSize?: number
  cacheTtlMs?: number
}

export class Autocomplete {
  state: State = initial
  readonly config: Config
  readonly stats = { inputs: 0, requests: 0, aborted: 0, cacheHits: 0, late: 0 }
  readonly #o: RunnerOptions
  readonly #cache: LruCache<readonly Suggestion[]>
  #timer: unknown
  #inflight: AbortController | undefined
  /** For the experiments in the lab. */
  useCache = true
  useAbort = true

  constructor(options: RunnerOptions) {
    this.#o = options
    this.config = { ...defaults, ...options.config }
    this.#cache = new LruCache(options.cacheSize ?? 200, options.cacheTtlMs ?? 60_000, () => options.clock.now())
  }

  input(value: string): void {
    this.stats.inputs++
    this.dispatch({ type: 'input', value, cached: this.state.composing ? undefined : this.#peek(value) })
  }

  compositionEnd(value: string): void {
    this.dispatch({ type: 'compositionend', value, cached: this.#peek(value) })
  }

  dispatch(event: Event): void {
    const [next, effects] = reduce(this.state, event, this.config)
    const changed = next !== this.state
    this.state = next
    for (const effect of effects) this.#run(effect)
    if (changed) this.#o.onChange?.(this.state)
  }

  #peek(value: string): readonly Suggestion[] | undefined {
    const query = normalizeQuery(value)
    const sameQuestion = query === this.state.query && this.state.status !== 'idle'
    if (!this.useCache || sameQuestion) return undefined
    const hit = this.#cache.get(query)
    if (hit) this.stats.cacheHits++
    return hit
  }

  #run(effect: Effect): void {
    const { clock } = this.#o
    switch (effect.type) {
      case 'startTimer':
        clock.clearTimeout(this.#timer)
        this.#timer = clock.setTimeout(() => this.dispatch({ type: effect.then }), effect.ms)
        return
      case 'stopTimer':
        return clock.clearTimeout(this.#timer)
      case 'abort':
        return this.#abort()
      case 'fetch':
        this.#abort()
        return void this.#fetch(effect.query, effect.requestId)
      case 'commit':
        return this.#o.onCommit?.(effect.item)
    }
  }

  #abort(): void {
    if (!this.useAbort || !this.#inflight) return
    this.stats.aborted++
    this.#inflight.abort()
    this.#inflight = undefined
  }

  async #fetch(query: string, requestId: number): Promise<void> {
    const controller = new AbortController()
    this.#inflight = controller
    this.stats.requests++
    try {
      const items = await this.#o.fetch(query, controller.signal)
      this.#cache.set(query, items) // even a late answer is a correct answer to ITS question
      if (requestId !== this.state.requestId || this.state.status !== 'loading') this.stats.late++
      this.dispatch({ type: 'resolved', requestId, items })
    } catch {
      if (!controller.signal.aborted) this.dispatch({ type: 'failed', requestId })
    } finally {
      if (this.#inflight === controller) this.#inflight = undefined
    }
  }
}
