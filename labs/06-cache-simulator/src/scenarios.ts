import { Cache } from './cache.ts'
import { Origin } from './origin.ts'
import { lru, policies } from './policies.ts'
import type { EvictionPolicy } from './policies.ts'
import { createRandom, exponential } from './random.ts'
import { simulate } from './simulate.ts'
import type { Report } from './simulate.ts'
import { hotKeyTrace, scanTrace, shiftingTrace, zipfTrace } from './workload.ts'
import type { Request } from './workload.ts'

const SEED = 42
const KEYS = 20_000

const base = { requests: 200_000, keys: KEYS, skew: 0.9, ratePerSecond: 2_000, seed: SEED }

/** Hit rate only: the origin is unlimited and instant, so latency plays no role. */
function hitRate(trace: readonly Request[], capacity: number, policy: EvictionPolicy): number {
  const cache = new Cache({ capacity, policy })
  const origin = new Origin({ workers: 1, loadMs: () => 0 })
  return simulate(trace, { cache, origin, hitMs: 0, warmup: 0.2 }).hitRate
}

export function sizeTable() {
  const trace = zipfTrace(base)
  return [0.01, 0.05, 0.1, 0.2, 0.5].map((share) => ({
    share,
    rates: Object.values(policies).map((create) => hitRate(trace, KEYS * share, create())),
  }))
}

export function traceTable() {
  const traces = {
    'stable popularity': zipfTrace(base),
    'hot set moves 10 times': shiftingTrace({ ...base, periods: 10 }),
    'crawler every 5,000 requests': scanTrace({ ...base, every: 5_000, length: 2_000 }),
  }
  return Object.entries(traces).map(([name, trace]) => ({
    name,
    rates: Object.values(policies).map((create) => hitRate(trace, KEYS * 0.05, create())),
  }))
}

/** 2,000 requests/s against an origin that can serve 20 workers / 20 ms = 1,000 loads/s. */
export function latencyTable() {
  const trace = zipfTrace(base)
  return [0.01, 0.05, 0.1, 0.2, 0.5].map((share) => {
    const random = createRandom(SEED + 1)
    return {
      share,
      report: simulate(trace, {
        cache: new Cache({ capacity: KEYS * share, policy: lru() }),
        origin: new Origin({ workers: 20, loadMs: () => exponential(random, 20) }),
        hitMs: 1,
        warmup: 0.2,
      }),
    }
  })
}

export type Strategy = 'none' | 'coalescing' | 'stale-while-revalidate'

/** One hot key, 1,000 requests/s for 60 s, a 10 s TTL and a 200 ms load on 20 workers. */
export function stampede(strategy: Strategy, instances = 1): Report {
  const swr = strategy === 'stale-while-revalidate'
  return simulate(hotKeyTrace({ seconds: 60, ratePerSecond: 1_000, seed: SEED }), {
    cache: new Cache({ capacity: 10, policy: lru(), ttlMs: 10_000, staleMs: swr ? 30_000 : 0 }),
    origin: new Origin({ workers: 20, loadMs: () => 200 }),
    hitMs: 1,
    coalesce: strategy !== 'none',
    instances,
  })
}

/** 5,000 keys warmed in the same instant with the same TTL, then read evenly at 2,000 requests/s. */
export function synchronizedExpiry(ttlMs = 30_000): Report {
  const keys = 5_000
  const cache = new Cache({ capacity: keys, policy: lru(), ttlMs })
  for (let key = 0; key < keys; key++) cache.set(key, 0)
  return simulate(zipfTrace({ requests: 240_000, keys, skew: 0, ratePerSecond: 2_000, seed: SEED }), {
    cache,
    origin: new Origin({ workers: 20, loadMs: () => 20 }),
    hitMs: 1,
    coalesce: true,
  })
}
