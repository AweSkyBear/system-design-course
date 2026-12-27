import assert from 'node:assert/strict'
import { test } from 'node:test'
import { MinHeap } from '../src/heap.ts'
import { createRandom } from '../src/random.ts'
import { scanTrace, shiftingTrace, zipf, zipfTrace } from '../src/workload.ts'

const options = { requests: 50_000, keys: 1_000, skew: 1, ratePerSecond: 1_000, seed: 7 }

test('the same seed gives the same trace, another seed does not', () => {
  assert.deepEqual(zipfTrace(options), zipfTrace(options))
  assert.notDeepEqual(zipfTrace(options), zipfTrace({ ...options, seed: 8 }))
})

test('Zipf with skew 1: the top key gets about twice the traffic of the second', () => {
  const next = zipf(1_000, 1, createRandom(1))
  const counts = new Array<number>(1_000).fill(0)
  for (let i = 0; i < 200_000; i++) counts[next()]!++
  const ratio = counts[0]! / counts[1]!
  assert.ok(ratio > 1.9 && ratio < 2.1, `ratio ${ratio}`)
  // Share of the top key = 1 / H(1000) = 1 / 7.485
  assert.ok(Math.abs(counts[0]! / 200_000 - 1 / 7.485) < 0.005)
})

test('arrivals are ordered and match the requested rate', () => {
  const trace = zipfTrace(options)
  assert.ok(trace.every((r, i) => i === 0 || r.at >= trace[i - 1]!.at))
  const rate = trace.length / (trace.at(-1)!.at / 1000)
  assert.ok(Math.abs(rate - 1_000) < 25, `rate ${rate}`)
})

test('a shifting trace changes its hottest key', () => {
  const trace = shiftingTrace({ ...options, periods: 2 })
  const hottest = (part: typeof trace) => {
    const counts = new Map<number, number>()
    for (const r of part) counts.set(r.key, (counts.get(r.key) ?? 0) + 1)
    return [...counts].sort((a, b) => b[1] - a[1])[0]![0]
  }
  assert.equal(hottest(trace.slice(0, 25_000)), 0)
  assert.equal(hottest(trace.slice(25_000)), 500)
})

test('scan keys are read exactly once', () => {
  const scan = scanTrace({ ...options, every: 10_000, length: 100 }).filter((r) => r.background)
  assert.equal(scan.length, 500)
  assert.equal(new Set(scan.map((r) => r.key)).size, 500)
})

test('the event heap pops in time order', () => {
  const heap = new MinHeap<number>()
  const random = createRandom(3)
  for (let i = 0; i < 500; i++) heap.push(random(), i)
  let last = -1
  while (heap.size) {
    const { at } = heap.pop()!
    assert.ok(at >= last)
    last = at
  }
})
