import type { Cache } from './cache.ts'
import { MinHeap } from './heap.ts'
import type { Origin } from './origin.ts'
import type { Request } from './workload.ts'

export interface SimulationOptions {
  cache: Cache // shared by all instances, like Redis
  origin: Origin
  hitMs: number // cost of asking the cache; a miss pays it too
  coalesce?: boolean // concurrent misses for a key on one instance share one load
  instances?: number // app instances; requests rotate over them. Default 1
  warmup?: number // share of requests excluded from the statistics while the cache fills. Default 0
}

export interface Report {
  requests: number
  hitRate: number // fresh + stale, user requests only
  staleServed: number
  maxAgeMs: number // oldest data any user saw
  originCalls: number
  originPerSecond: number
  peakOriginPerSecond: number // busiest one-second window
  peakOutstanding: number // loads running or queued at the origin at the same moment
  p50: number
  p99: number
  max: number
}

/** Nearest-rank percentile of a sorted array. */
export function percentile(sorted: ArrayLike<number>, p: number): number {
  if (sorted.length === 0) return NaN
  return sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)]!
}

/**
 * Replays a trace in virtual time. Requests are handled in arrival order; before each one, every
 * load that has finished by then is written to the cache. Nothing sleeps.
 */
export function simulate(trace: readonly Request[], options: SimulationOptions): Report {
  const { cache, origin, hitMs, coalesce = false, instances = 1, warmup = 0 } = options
  const fills = new MinHeap<number>() // key, ordered by completion time
  const inflight = new Map<string, number>() // `instance:key` -> completion time
  const perSecond = new Map<number, number>()
  const latencies: number[] = []
  const firstMeasured = Math.floor(trace.length * warmup)
  let hits = 0
  let staleServed = 0
  let maxAgeMs = 0
  let measuredCalls = 0
  let peakOutstanding = 0

  trace.forEach((request, index) => {
    const now = request.at
    const measured = index >= firstMeasured
    while (fills.peekTime() <= now) {
      const { at, value: key } = fills.pop()!
      cache.set(key, at)
    }

    /** Start a load, or join one that this instance already has running. Returns when it finishes. */
    const load = (share: boolean): number => {
      const flight = `${index % instances}:${request.key}`
      const running = inflight.get(flight)
      if (share && running !== undefined && running > now) return running
      const done = origin.load(now)
      fills.push(done, request.key)
      inflight.set(flight, done)
      if (measured) {
        measuredCalls++
        const second = Math.floor(now / 1000)
        perSecond.set(second, (perSecond.get(second) ?? 0) + 1)
        peakOutstanding = Math.max(peakOutstanding, fills.size)
      }
      return done
    }

    const lookup = cache.get(request.key, now)
    let latency = hitMs
    if (lookup === 'miss') latency += load(coalesce) - now
    else if (lookup === 'stale') load(true) // refresh in the background: the user does not wait

    if (!measured || request.background) return
    latencies.push(latency)
    if (lookup === 'miss') return
    hits++
    if (lookup === 'stale') staleServed++
    maxAgeMs = Math.max(maxAgeMs, cache.age(request.key, now))
  })

  const sorted = Float64Array.from(latencies).sort()
  const start = trace[firstMeasured]?.at ?? 0
  const seconds = Math.max(((trace.at(-1)?.at ?? 0) - start) / 1000, 1e-9)
  return {
    requests: latencies.length,
    hitRate: hits / latencies.length,
    staleServed,
    maxAgeMs,
    originCalls: measuredCalls,
    originPerSecond: measuredCalls / seconds,
    peakOriginPerSecond: Math.max(0, ...perSecond.values()),
    peakOutstanding,
    p50: percentile(sorted, 50),
    p99: percentile(sorted, 99),
    max: percentile(sorted, 100),
  }
}
