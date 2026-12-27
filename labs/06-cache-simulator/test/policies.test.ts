import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Cache } from '../src/cache.ts'
import { fifo, lfu, lru } from '../src/policies.ts'
import type { EvictionPolicy } from '../src/policies.ts'

/** Replays keys (loading on a miss) and returns which of the candidates are still cached. */
function survivors(policy: EvictionPolicy, capacity: number, keys: number[]): number[] {
  const cache = new Cache({ capacity, policy })
  for (const key of keys) if (cache.get(key, 0) === 'miss') cache.set(key, 0)
  assert.ok(cache.size <= capacity)
  return [...new Set(keys)].filter((key) => cache.get(key, 0) !== 'miss').sort()
}

test('FIFO evicts the oldest insertion even if it was just used', () => {
  assert.deepEqual(survivors(fifo(), 3, [1, 2, 3, 1, 4]), [2, 3, 4])
})

test('LRU keeps the key that was just used', () => {
  assert.deepEqual(survivors(lru(), 3, [1, 2, 3, 1, 4]), [1, 3, 4])
})

test('LFU keeps the frequent key, LRU forgets it', () => {
  const keys = [1, 1, 1, 2, 3, 4]
  assert.deepEqual(survivors(lfu(), 2, keys), [1, 4])
  assert.deepEqual(survivors(lru(), 2, keys), [3, 4])
})

test('LFU breaks ties by evicting the key that reached the count first', () => {
  assert.deepEqual(survivors(lfu(), 3, [1, 2, 3, 4]), [2, 3, 4])
})

test('LFU still finds a victim when no key has the lowest count', () => {
  assert.deepEqual(survivors(lfu(), 2, [1, 1, 1, 2, 2, 3]), [1, 3])
})

test('an entry is a hit, then stale, then gone', () => {
  const cache = new Cache({ capacity: 5, policy: lru(), ttlMs: 100, staleMs: 50 })
  cache.set(1, 0)
  assert.equal(cache.get(1, 99), 'hit')
  assert.equal(cache.get(1, 100), 'stale')
  assert.equal(cache.get(1, 149), 'stale')
  assert.equal(cache.get(1, 150), 'miss')
  assert.equal(cache.size, 0)
})

test('refreshing a cached key evicts nothing', () => {
  const cache = new Cache({ capacity: 2, policy: lru(), ttlMs: 100 })
  cache.set(1, 0)
  cache.set(2, 0)
  cache.set(1, 50)
  assert.equal(cache.evictions, 0)
  assert.equal(cache.get(1, 120), 'hit')
  assert.equal(cache.get(2, 120), 'miss')
})

test('capacity must be positive', () => {
  assert.throws(() => new Cache({ capacity: 0, policy: lru() }), RangeError)
})
