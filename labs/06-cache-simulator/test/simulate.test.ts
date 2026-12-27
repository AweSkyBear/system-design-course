import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Cache } from '../src/cache.ts'
import { Origin } from '../src/origin.ts'
import { lru } from '../src/policies.ts'
import { latencyTable, sizeTable, stampede, synchronizedExpiry, traceTable } from '../src/scenarios.ts'
import { percentile, simulate } from '../src/simulate.ts'
import type { SimulationOptions } from '../src/simulate.ts'

/** Requests for one key at the given times, against a 100 ms load and a TTL of 1 s. */
function run(times: number[], options: Partial<SimulationOptions> = {}, staleMs = 0) {
  return simulate(
    times.map((at) => ({ at, key: 1 })),
    {
      cache: new Cache({ capacity: 10, policy: lru(), ttlMs: 1_000, staleMs }),
      origin: new Origin({ workers: 100, loadMs: () => 100 }),
      hitMs: 1,
      ...options,
    },
  )
}

test('percentiles use the nearest rank', () => {
  const sorted = Array.from({ length: 100 }, (_, i) => i + 1)
  assert.equal(percentile(sorted, 50), 50)
  assert.equal(percentile(sorted, 99), 99)
  assert.equal(percentile(sorted, 100), 100)
  assert.ok(Number.isNaN(percentile([], 50)))
})

test('a fill becomes visible when the load finishes, not when it starts', () => {
  const r = run([0, 50, 100])
  assert.equal(r.originCalls, 2)
  assert.equal(r.hitRate, 1 / 3)
})

test('coalesced requests wait only for the rest of the running load', () => {
  const r = run([0, 60], { coalesce: true })
  assert.equal(r.originCalls, 1)
  assert.equal(r.max, 101)
  assert.equal(r.p50, 41)
})

test('coalescing is per instance', () => {
  const times = Array.from({ length: 40 }, (_, i) => i)
  assert.equal(run(times).originCalls, 40)
  assert.equal(run(times, { coalesce: true, instances: 1 }).originCalls, 1)
  assert.equal(run(times, { coalesce: true, instances: 4 }).originCalls, 4)
})

test('stale-while-revalidate hides the reload and shows older data', () => {
  // Loaded at 100, fresh until 1,100. The request at 1,200 is answered at once with old data.
  const r = run([0, 1_200, 1_250, 1_400], { coalesce: true }, 5_000)
  assert.equal(r.originCalls, 2)
  assert.equal(r.staleServed, 2)
  assert.equal(r.maxAgeMs, 1_150)
  assert.equal(r.max, 101) // only the cold start waited
})

test('a full origin makes loads queue', () => {
  const origin = new Origin({ workers: 2, loadMs: () => 100 })
  assert.deepEqual([origin.load(0), origin.load(0), origin.load(0)], [100, 100, 200])
  assert.equal(origin.load(500), 600)
})

test('stampede: coalescing gives one load per expiry, doing nothing gives about 200', () => {
  const none = stampede('none')
  const one = stampede('coalescing')
  const ten = stampede('coalescing', 10)
  assert.equal(one.originCalls, 6)
  assert.equal(ten.originCalls, 60)
  // 1,000 requests/s × 0.2 s of loading ≈ 200 per expiry
  assert.ok(none.originCalls > 900 && none.originCalls < 1_500, `${none.originCalls}`)
  assert.ok(none.p99 > 5 * one.p99)
})

test('stampede: SWR keeps p99 at cache speed', () => {
  const swr = stampede('stale-while-revalidate')
  assert.equal(swr.p99, 1)
  assert.equal(swr.originCalls, 6)
  assert.ok(swr.maxAgeMs > 10_000 && swr.maxAgeMs < 10_300)
})

test('policies: bigger caches hit more, and LFU suffers when the hot set moves', () => {
  const bySize = sizeTable()
  for (const column of [0, 1, 2]) {
    const rates = bySize.map((r) => r.rates[column]!)
    assert.deepEqual(rates, rates.toSorted((a, b) => a - b))
  }
  const [stable, moving, crawler] = traceTable().map((r) => r.rates as [number, number, number])
  assert.ok(stable![2] > stable![1] && stable![1] > stable![0], 'stable: LFU > LRU > FIFO')
  assert.ok(moving![1] > moving![2], 'moving: LRU > LFU')
  assert.ok(stable![1] - crawler![1] > 2 * (stable![2] - crawler![2]), 'a scan hurts LRU more')
})

test('latency: an origin asked for more than it can do has a runaway p99', () => {
  const rows = latencyTable()
  assert.ok(rows[0]!.report.originPerSecond > 1_000)
  assert.ok(rows[0]!.report.p99 > 1_000)
  assert.ok(rows.at(-1)!.report.p99 < 150)
})

test('synchronized expiry: the peak is many times the average', () => {
  const r = synchronizedExpiry()
  assert.ok(r.peakOriginPerSecond > 5 * r.originPerSecond)
})
