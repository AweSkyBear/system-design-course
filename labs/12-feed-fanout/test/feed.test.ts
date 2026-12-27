import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FeedStore, PAGE } from '../src/feed.ts'
import { buildGraph, cloneGraph } from '../src/graph.ts'
import type { Graph } from '../src/graph.ts'
import { breakEven, buildWorkload, findThreshold, percentile, run } from '../src/simulate.ts'

const LIMITS = { push: Infinity, pull: -1, hybrid: 2 }

/** follows: [reader, author][] */
function tiny(users: number, follows: [number, number][]): Graph {
  const g: Graph = {
    users,
    following: Array.from({ length: users }, () => new Set<number>()),
    followers: Array.from({ length: users }, () => new Set<number>()),
  }
  for (const [reader, author] of follows) {
    g.following[reader]!.add(author)
    g.followers[author]!.add(reader)
  }
  return g
}

// User 0 is the "celebrity" (3 followers, above the hybrid limit of 2); user 1 is ordinary.
const small = () => tiny(5, [[2, 0], [3, 0], [4, 0], [2, 1], [3, 1]])

const graph = buildGraph({ users: 400, avgFollowing: 20, skew: 0.8, seed: 1 })
const events = buildWorkload(graph, { posts: 600, readsPerPost: 5, inactiveShare: 0.3, postBias: 0.5, seed: 2 })

test('the graph is reproducible, consistent and skewed', () => {
  const again = buildGraph({ users: 400, avgFollowing: 20, skew: 0.8, seed: 1 })
  assert.deepEqual(again, graph)
  graph.following.forEach((set, u) => {
    assert.ok(!set.has(u), 'nobody follows themselves')
    for (const v of set) assert.ok(graph.followers[v]!.has(u))
  })
  const sizes = graph.followers.map((f) => f.size).sort((a, b) => a - b)
  assert.ok(sizes.at(-1)! > 5 * percentile(sizes, 50))
})

test('the workload exercises every kind of event', () => {
  assert.deepEqual(new Set(events.map((e) => e.type)), new Set(['post', 'read', 'delete', 'follow', 'unfollow']))
})

test('all strategies return the same feeds for the same events', () => {
  const feeds = (limit: number) => {
    const all: number[][] = []
    run(graph, events, limit, (ids) => all.push(ids))
    return all
  }
  const expected = feeds(-1)
  assert.equal(expected.length, 3000)
  assert.ok(expected.some((ids) => ids.length === PAGE))
  for (const limit of [0, 5, 20, 100, Infinity]) assert.deepEqual(feeds(limit), expected, `limit ${limit}`)
})

test('paging with a cursor visits every post once, in every strategy', () => {
  for (const limit of [-1, 20, Infinity]) {
    const store = new FeedStore(cloneGraph(graph), limit)
    const reader = graph.following.findIndex((f) => f.size > 20)
    const expected: number[] = []
    for (const e of events) {
      if (e.type !== 'post') continue
      store.publish(e.user, e.id)
      if (graph.following[reader]!.has(e.user)) expected.unshift(e.id)
    }
    const seen: number[] = []
    for (let before = Infinity; ; ) {
      const { ids } = store.read(reader, before)
      if (ids.length === 0) break
      seen.push(...ids)
      before = ids.at(-1)!
    }
    assert.ok(expected.length > PAGE)
    assert.deepEqual(seen, expected)
  }
})

for (const [name, limit] of Object.entries(LIMITS)) {
  test(`${name}: a deleted post disappears at once`, () => {
    const s = new FeedStore(small(), limit)
    s.publish(0, 1)
    s.publish(1, 2)
    s.remove(1)
    assert.deepEqual(s.read(2).ids, [2])
    s.remove(1) // deleting twice is harmless
    assert.deepEqual(s.read(2).ids, [2])
  })

  test(`${name}: unfollow hides old posts, following again brings them back once`, () => {
    const s = new FeedStore(small(), limit)
    s.publish(1, 1)
    s.unfollow(2, 1)
    s.publish(1, 2)
    assert.deepEqual(s.read(2).ids, [])
    assert.deepEqual(s.read(3).ids, [2, 1])
    s.follow(2, 1)
    assert.deepEqual(s.read(2).ids, [2, 1])
  })

  test(`${name}: a page stays full when many copies are filtered out`, () => {
    const s = new FeedStore(small(), limit)
    for (let id = 1; id <= 60; id++) s.publish(1, id)
    for (let id = 21; id <= 60; id++) s.remove(id)
    assert.deepEqual(s.read(2).ids, Array.from({ length: PAGE }, (_, i) => 20 - i))
  })
}

test('the cost model: who pays, and how much', () => {
  const push = new FeedStore(small(), LIMITS.push)
  assert.deepEqual(push.publish(0, 1), { writes: 4, reads: 0 })
  assert.deepEqual(push.read(2).work, { writes: 0, reads: 1 })
  assert.equal(push.timelineRows, 3)

  const pull = new FeedStore(small(), LIMITS.pull)
  assert.deepEqual(pull.publish(0, 1), { writes: 1, reads: 0 })
  assert.deepEqual(pull.read(2).work, { writes: 0, reads: 2 })
  assert.equal(pull.timelineRows, 0)

  const hybrid = new FeedStore(small(), LIMITS.hybrid)
  assert.deepEqual(hybrid.publish(0, 1), { writes: 1, reads: 0 })
  assert.deepEqual(hybrid.publish(1, 2), { writes: 3, reads: 0 })
  assert.deepEqual(hybrid.read(2), { ids: [2, 1], work: { writes: 0, reads: 2 } })
})

test('the sweep prefers pull when nobody reads and respects the post budget', () => {
  const mix = (readsPerPost: number) =>
    buildWorkload(graph, { posts: 400, readsPerPost, inactiveShare: 0, postBias: 0.5, seed: 3 })
  const limits = [-1, 10, 50, Infinity]
  assert.equal(findThreshold(graph, mix(0.1), limits, Infinity).cheapest, -1)
  const busy = findThreshold(graph, mix(50), limits, 60)
  assert.equal(busy.cheapest, Infinity)
  assert.equal(busy.withinBudget, 50)
  assert.ok(breakEven(graph, 0.1, 0.5) < 10)
  assert.ok(breakEven(graph, 50, 0.5) > 400)
})

test('percentile uses the nearest rank', () => {
  const list = Array.from({ length: 100 }, (_, i) => i + 1)
  assert.deepEqual([percentile(list, 50), percentile(list, 99), percentile(list, 100), percentile([], 50)], [50, 99, 100, 0])
})
