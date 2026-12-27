import { test } from 'node:test'
import assert from 'node:assert/strict'
import { FakeClock } from '../src/fake-clock.ts'
import { LruCache } from '../src/lru.ts'
import { Autocomplete } from '../src/runner.ts'
import type { Suggestion } from '../src/types.ts'

function setup(answer: (q: string, attempt: number) => number | 'fail' = () => 50) {
  const clock = new FakeClock()
  const asked: string[] = []
  const chosen: Suggestion[] = []
  const ac = new Autocomplete({
    clock,
    cacheTtlMs: 10_000,
    onCommit: (item) => chosen.push(item),
    fetch: (query, signal) =>
      new Promise((resolve, reject) => {
        asked.push(query)
        const result = answer(query, asked.length)
        signal.addEventListener('abort', () => reject(signal.reason))
        if (result === 'fail') clock.setTimeout(() => reject(new Error('503')), 10)
        else clock.setTimeout(() => resolve([{ id: query, label: `${query}!` }]), result)
      }),
  })
  const type = async (values: string[], gap: number) => {
    for (const v of values) {
      ac.input(v)
      await clock.advance(gap)
    }
  }
  return { clock, asked, chosen, ac, type }
}

test('debounce: a burst of keys is one request', async () => {
  const w = setup()
  await w.type(['o', 'oa', 'oak'], 100)
  await w.clock.advance(1000)
  assert.deepEqual(w.asked, ['oak'])
  assert.equal(w.ac.state.items[0]!.id, 'oak')
})

test('a new question aborts the previous request', async () => {
  const w = setup((q) => (q === 'o' ? 1000 : 50))
  await w.type(['o', 'oa'], 200)
  await w.clock.advance(2000)
  assert.equal(w.ac.stats.aborted, 1)
  assert.equal(w.ac.stats.late, 0)
  assert.equal(w.ac.state.items[0]!.id, 'oa')
})

test('without abort the late answer is dropped, but cached for later', async () => {
  const w = setup((q) => (q === 'o' ? 1000 : 50))
  w.ac.useAbort = false
  await w.type(['o', 'oa'], 200)
  await w.clock.advance(2000)
  assert.equal(w.ac.stats.late, 1)
  assert.equal(w.ac.state.items[0]!.id, 'oa')
  w.ac.input('o')
  assert.equal(w.ac.state.items[0]!.id, 'o') // at once, with no virtual time passing
  assert.equal(w.asked.length, 2)
})

test('cache entries expire', async () => {
  const w = setup()
  await w.type(['oak', 'oa', 'oak'], 500)
  assert.deepEqual(w.asked, ['oak', 'oa'])
  await w.clock.advance(10_000)
  await w.type(['oa'], 500)
  assert.deepEqual(w.asked, ['oak', 'oa', 'oa'])
})

test('two failures, then success: the user sees only the result', async () => {
  const w = setup((_q, attempt) => (attempt <= 2 ? 'fail' : 50))
  w.ac.input('oak')
  await w.clock.advance(5000)
  assert.equal(w.asked.length, 3)
  assert.equal(w.ac.state.status, 'ready')
})

test('retries are bounded, back off, and can be restarted by the user', async () => {
  let broken = true
  const w = setup(() => (broken ? 'fail' : 50))
  w.ac.input('oak')
  // 150 debounce + 10 fail + 300 wait + 10 fail + 600 wait + 10 fail
  await w.clock.advance(1079)
  assert.equal(w.ac.state.status, 'loading')
  await w.clock.advance(1)
  assert.equal(w.ac.state.status, 'error')
  assert.equal(w.asked.length, 3)
  broken = false
  w.ac.dispatch({ type: 'retry' })
  await w.clock.advance(100)
  assert.equal(w.ac.state.status, 'ready')
})

test('typing during a retry wait replaces the retry', async () => {
  const w = setup((q) => (q === 'o' ? 'fail' : 50))
  await w.type(['o'], 200) // failed at 160, retry planned for 460
  await w.type(['oa'], 1000)
  assert.deepEqual(w.asked, ['o', 'oa'])
})

test('picking stops everything else', async () => {
  const w = setup()
  await w.type(['oak'], 300)
  w.ac.input('oak t')
  w.ac.dispatch({ type: 'pick', index: 0 }) // a click on the old list
  await w.clock.advance(1000)
  assert.deepEqual([w.chosen[0]!.id, w.asked.length, w.ac.state.value, w.ac.state.open], ['oak', 1, 'oak!', false])
})

test('LRU evicts the entry that was not used for longest', () => {
  const lru = new LruCache<number>(2, 1000, () => 0)
  lru.set('a', 1)
  lru.set('b', 2)
  lru.get('a')
  lru.set('c', 3)
  assert.deepEqual([lru.get('a'), lru.get('b'), lru.get('c'), lru.size], [1, undefined, 3, 2])
})
