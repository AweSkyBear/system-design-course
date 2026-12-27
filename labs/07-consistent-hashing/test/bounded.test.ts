import assert from 'node:assert/strict'
import { test } from 'node:test'
import { boardKeys, loads, nodeNames, spread } from '../src/analysis.ts'
import { BoundedRouter } from '../src/bounded.ts'
import { HashRing } from '../src/placement.ts'
import { hotKeyRequests } from '../src/traffic.ts'

const ring = new HashRing(nodeNames(10), { vnodes: 256 })
const keys = boardKeys(5_000)
const requests = hotKeyRequests(keys, 20_000, 0.3, 1)

test('virtual nodes do not help against a single hot key', () => {
  assert.ok(spread(loads(ring, requests).values()).maxOverMean > 3)
})

test('no node ever exceeds the bound, and nothing is lost', () => {
  const router = new BoundedRouter(ring, 1.25)
  requests.forEach((key, i) => {
    router.route(key)
    const limit = Math.ceil((1.25 * (i + 1)) / 10)
    assert.ok(Math.max(...router.load.values()) <= limit)
  })
  assert.equal([...router.load.values()].reduce((a, b) => a + b), requests.length)
})

test('a hot key overflows to the next nodes in ring order', () => {
  const walk = [...ring.walk(keys[0]!)]
  const router = new BoundedRouter(ring, 1.25)
  const hotNodes = new Set<string>()
  for (const key of requests) {
    const node = router.route(key)
    if (key === keys[0]) hotNodes.add(node)
  }
  assert.ok(hotNodes.size >= 3 && hotNodes.size < 10, `${hotNodes.size}`)
  assert.ok(hotNodes.has(walk[0]!) && hotNodes.has(walk[1]!))
})

test('without pressure, requests stay on their home node', () => {
  const router = new BoundedRouter(ring, 3)
  const even = hotKeyRequests(keys, 20_000, 0, 1)
  const displaced = even.filter((key) => router.route(key) !== ring.nodeFor(key)).length
  assert.ok(displaced / even.length < 0.01, `${displaced}`)
})

test('the bound must leave slack', () => {
  assert.throws(() => new BoundedRouter(ring, 1), RangeError)
})
