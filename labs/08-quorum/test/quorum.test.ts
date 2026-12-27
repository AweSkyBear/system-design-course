import assert from 'node:assert/strict'
import { test } from 'node:test'
import { inversions, staleReads } from '../src/analysis.ts'
import type { Op } from '../src/cluster.ts'
import { conflict, inversion, partition, readRepairRun, workload } from '../src/scenarios.ts'
import { Sim } from '../src/sim.ts'
import { compareVectors, mergeVectors, reconcile } from '../src/versions.ts'
import type { Version } from '../src/versions.ts'

const v = (value: string, ts: number, writer: string, vv = {}): Version => ({ value, ts, writer, vv })
const op = (kind: Op['kind'], start: number, end: number, value: string, ok = true): Op => ({
  kind, client: 'c', key: 'k', start, end, ok, values: [value],
})

test('virtual time runs events in order, ties in scheduling order', async () => {
  const sim = new Sim()
  const seen: string[] = []
  sim.after(20, () => seen.push('c'))
  sim.after(10, () => seen.push('a'))
  sim.after(10, () => seen.push('b'))
  await sim.run()
  assert.deepEqual(seen, ['a', 'b', 'c'])
  assert.equal(sim.now, 20)
})

test('version vectors distinguish order from concurrency', () => {
  assert.equal(compareVectors({ ann: 2 }, { ann: 1 }), 'after')
  assert.equal(compareVectors({ ann: 1 }, { ann: 1, ben: 1 }), 'before')
  assert.equal(compareVectors({ ann: 2 }, { ann: 1, ben: 1 }), 'concurrent')
  assert.equal(compareVectors({}, { ann: 0 }), 'equal')
  assert.deepEqual(mergeVectors([{ ann: 2 }, { ann: 1, ben: 1 }]), { ann: 2, ben: 1 })
})

test('reconcile gives the same answer in any order', () => {
  const versions = [v('old', 1, 'ann', { ann: 1 }), v('a', 5, 'ann', { ann: 2 }), v('b', 5, 'ben', { ann: 1, ben: 1 })]
  const orders = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]]
  for (const order of orders) {
    const input = order.map((i) => versions[i]!)
    assert.deepEqual(reconcile('lww', input).map((x) => x.value), ['b'])
    assert.deepEqual(reconcile('vector', input).map((x) => x.value), ['a', 'b'])
  }
})

test('a read is stale only against writes that finished before it started', () => {
  assert.equal(staleReads([op('write', 0, 10, '1'), op('read', 5, 12, '0')]).length, 0)
  assert.equal(staleReads([op('write', 0, 10, '1'), op('read', 10, 12, '0')]).length, 1)
  assert.equal(staleReads([op('write', 0, 10, '1', false), op('read', 10, 12, '0')]).length, 0)
  assert.equal(inversions([op('read', 0, 5, '2'), op('read', 5, 8, '1')]).length, 1)
  assert.equal(inversions([op('read', 0, 5, '2'), op('read', 4, 8, '1')]).length, 0)
})

test('the same seed gives the same history', async () => {
  assert.deepEqual(await workload({ r: 1, w: 1 }, [], 7), await workload({ r: 1, w: 1 }, [], 7))
})

test('R + W <= N allows stale reads; R + W > N does not', async () => {
  assert.ok(staleReads(await workload({ r: 1, w: 1 })).length > 20)
  for (const [r, w] of [[2, 2], [1, 3], [3, 1]] as const)
    for (const seed of [1, 2, 3])
      assert.equal(staleReads(await workload({ r, w }, [], seed)).length, 0, `R=${r} W=${w} seed=${seed}`)
})

test('waiting for all replicas means one crash stops that operation', async () => {
  const history = await workload({ r: 2, w: 3 }, ['n3'])
  assert.ok(history.filter((o) => o.kind === 'write').every((o) => !o.ok))
  assert.ok(history.filter((o) => o.kind === 'read').every((o) => o.ok))
})

test('overlapping quorums can still go back in time; blocking read repair prevents it', async () => {
  const off = await inversion('off')
  assert.equal(off.inversions, 1)
  assert.equal(off.stale, 0) // no completed write was missed, and it is still not linearizable
  assert.equal((await inversion('blocking')).inversions, 0)
  for (const seed of [1, 2, 3])
    assert.equal(inversions(await workload({ readRepair: 'blocking' }, [], seed)).length, 0)
})

test('partition: a majority quorum refuses the minority, yet its failed write can win later', async () => {
  const cp = await partition(2, 2)
  assert.deepEqual([cp.ann, cp.ben], [false, true])
  assert.equal(cp.final, '"from Ann"')
  const ap = await partition(1, 1)
  assert.deepEqual([ap.ann, ap.ben], [true, true])
})

test('read repair converges a replica that missed writes', async () => {
  const off = await readRepairRun('off')
  const on = await readRepairRun('async')
  assert.ok(off.at(-1)! > 40)
  assert.equal(on.at(-1), 0)
})

test('LWW silently drops an acknowledged write; version vectors keep both until merged', async () => {
  assert.deepEqual((await conflict('lww')).after, ['Ship on Monday'])
  const vector = await conflict('vector')
  assert.deepEqual(vector.after, ['Ship on Monday', 'Ship on Friday, after QA'])
  assert.deepEqual(vector.resolved, ['Ship on Monday, after QA'])
})
