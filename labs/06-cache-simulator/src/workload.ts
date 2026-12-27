import { createRandom, exponential } from './random.ts'

export interface Request {
  at: number // virtual milliseconds
  key: number
  background?: boolean // crawler or export traffic: it loads the origin but is excluded from user metrics
}

/**
 * Zipf sampler: the key with rank r is requested with probability proportional to 1 / r^skew.
 * skew 0 is uniform; web traffic is usually somewhere between 0.6 and 1.1.
 */
export function zipf(keys: number, skew: number, random: () => number): () => number {
  const cumulative = new Float64Array(keys)
  let sum = 0
  for (let i = 0; i < keys; i++) {
    sum += 1 / (i + 1) ** skew
    cumulative[i] = sum
  }
  return () => {
    const target = random() * sum
    let lo = 0
    let hi = keys - 1
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (cumulative[mid]! > target) hi = mid
      else lo = mid + 1
    }
    return lo
  }
}

export interface TraceOptions {
  requests: number
  keys: number
  skew: number
  ratePerSecond: number
  seed: number
}

/** Stable popularity: the same keys stay hot for the whole trace. */
export function zipfTrace(o: TraceOptions): Request[] {
  const random = createRandom(o.seed)
  const next = zipf(o.keys, o.skew, random)
  let at = 0
  return Array.from({ length: o.requests }, () => {
    at += exponential(random, 1000 / o.ratePerSecond)
    return { at, key: next() }
  })
}

/** Popularity moves: every `periods`-th part of the trace has a different set of hot keys. */
export function shiftingTrace(o: TraceOptions & { periods: number }): Request[] {
  const trace = zipfTrace(o)
  const perPeriod = Math.ceil(trace.length / o.periods)
  const step = Math.floor(o.keys / o.periods)
  return trace.map((r, i) => ({ ...r, key: (r.key + Math.floor(i / perPeriod) * step) % o.keys }))
}

/**
 * User traffic plus a crawler: after every `every` user requests, `length` keys are read once
 * and never again. Nothing in the scan is worth caching.
 */
export function scanTrace(o: TraceOptions & { every: number; length: number }): Request[] {
  const out: Request[] = []
  let coldKey = o.keys
  zipfTrace(o).forEach((r, i) => {
    out.push(r)
    if ((i + 1) % o.every === 0)
      for (let j = 0; j < o.length; j++) out.push({ at: r.at, key: coldKey++, background: true })
  })
  return out
}

/** One very popular key, requested at random moments at a steady average rate. */
export function hotKeyTrace(o: { seconds: number; ratePerSecond: number; seed: number }): Request[] {
  return zipfTrace({
    requests: o.seconds * o.ratePerSecond,
    keys: 1,
    skew: 0,
    ratePerSecond: o.ratePerSecond,
    seed: o.seed,
  })
}
