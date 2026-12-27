import assert from 'node:assert/strict'
import { test } from 'node:test'
import { boardKeys, loads, movement, nodeNames, spread } from '../src/analysis.ts'
import { hash32 } from '../src/hash.ts'
import { HashRing, modulo } from '../src/placement.ts'

const KEYS = boardKeys(20_000)

test('the hash is deterministic, 32-bit and has pinned values', () => {
  assert.equal(hash32('board:1'), hash32('board:1'))
  assert.equal(hash32(''), 2872998923)
  assert.equal(hash32('board:42'), 49388283)
  assert.ok(KEYS.every((k) => Number.isInteger(hash32(k)) && hash32(k) >= 0 && hash32(k) < 2 ** 32))
})

test('the hash fills 16 buckets evenly for sequential ids', () => {
  const buckets = new Array<number>(16).fill(0)
  for (const key of KEYS) buckets[hash32(key) >>> 28]!++
  assert.ok(spread(buckets).maxOverMean < 1.1, String(buckets))
})

test('placement does not depend on the order in which nodes are listed', () => {
  const nodes = nodeNames(8)
  const a = new HashRing(nodes)
  const b = new HashRing(nodes.toReversed())
  assert.ok(KEYS.every((k) => a.nodeFor(k) === b.nodeFor(k)))
})

test('adding a node moves about 1/N of the keys, all of them to the new node', () => {
  const before = new HashRing(nodeNames(10))
  const after = before.with('node-11')
  const m = movement(before, after, KEYS)
  assert.ok(m.moved > 0.06 && m.moved < 0.12, `moved ${m.moved}`)
  assert.equal(m.needless, 0)
  for (const k of KEYS) if (before.nodeFor(k) !== after.nodeFor(k)) assert.equal(after.nodeFor(k), 'node-11')
})

test('removing a node moves only the keys it owned, to several other nodes', () => {
  const before = new HashRing(nodeNames(10))
  const after = before.without('node-3')
  const heirs = new Set<string>()
  for (const k of KEYS) {
    if (before.nodeFor(k) === 'node-3') heirs.add(after.nodeFor(k))
    else assert.equal(after.nodeFor(k), before.nodeFor(k))
  }
  assert.ok(heirs.size >= 8, `${heirs.size} heirs`)
})

test('removing a node and adding it back restores the original placement', () => {
  const ring = new HashRing(nodeNames(6))
  const back = ring.without('node-2').with('node-2')
  assert.ok(KEYS.every((k) => ring.nodeFor(k) === back.nodeFor(k)))
})

test('modulo moves most keys, nearly all of them needlessly', () => {
  const m = movement(modulo(nodeNames(10)), modulo(nodeNames(11)), KEYS)
  assert.ok(m.moved > 0.88 && m.moved < 0.93, `moved ${m.moved}`)
  assert.ok(m.needless > 0.7)
})

test('more virtual nodes give a flatter distribution', () => {
  const at = (vnodes: number) => spread(loads(new HashRing(nodeNames(10), { vnodes }), KEYS).values())
  assert.ok(at(1).maxOverMean > 1.5)
  assert.ok(at(256).maxOverMean < 1.2)
  assert.ok(at(256).stddevPct < at(16).stddevPct && at(16).stddevPct < at(1).stddevPct)
})

test('a node with weight 2 gets about twice the keys', () => {
  const counts = loads(new HashRing(nodeNames(4), { vnodes: 512, weights: { 'node-1': 2 } }), KEYS)
  const share = counts.get('node-1')! / KEYS.length
  assert.ok(Math.abs(share - 2 / 5) < 0.04, `share ${share}`)
})

test('walk yields every node once, starting with the owner', () => {
  const ring = new HashRing(nodeNames(5))
  const order = [...ring.walk('board:7')]
  assert.equal(order[0], ring.nodeFor('board:7'))
  assert.deepEqual(order.toSorted(), nodeNames(5))
})

test('invalid clusters are rejected', () => {
  assert.throws(() => new HashRing([]), RangeError)
  assert.throws(() => new HashRing(['a', 'a']), RangeError)
  assert.throws(() => modulo([]), RangeError)
})
