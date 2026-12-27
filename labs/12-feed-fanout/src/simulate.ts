import { FeedStore } from './feed.ts'
import type { Work } from './feed.ts'
import { cloneGraph } from './graph.ts'
import type { Graph } from './graph.ts'
import { createRng, weightedPicker } from './random.ts'

export type Event =
  | { type: 'post'; user: number; id: number }
  | { type: 'read'; user: number }
  | { type: 'delete'; id: number }
  | { type: 'follow' | 'unfollow'; user: number; target: number }

export interface WorkloadOptions {
  posts: number
  readsPerPost: number
  /** Share of users who never open the app. They still have followers and timelines. */
  inactiveShare: number
  /** Posting rate grows as followers^postBias: popular accounts post more. */
  postBias: number
  seed: number
}

/** One fixed list of events, replayed against every strategy. */
export function buildWorkload(graph: Graph, o: WorkloadOptions): Event[] {
  const rng = createRng(o.seed)
  const pickAuthor = weightedPicker(graph.followers.map((f) => (f.size + 1) ** o.postBias), rng)
  const pickReader = weightedPicker(graph.followers.map(() => (rng() < o.inactiveShare ? 0 : 1)), rng)
  const anyone = () => Math.floor(rng() * graph.users)
  // A shadow copy, so that we only unfollow accounts that are really followed at that moment.
  const following = graph.following.map((s) => new Set(s))
  const events: Event[] = []

  for (let id = 1; id <= o.posts; id++) {
    events.push({ type: 'post', user: pickAuthor(), id })
    // 3% of posts are followed by the deletion of some earlier post.
    if (rng() < 0.03) events.push({ type: 'delete', id: 1 + Math.floor(rng() * id) })
    if (rng() < 0.1) {
      const user = pickReader()
      const target = [...following[user]!][0]
      if (target !== undefined) {
        following[user]!.delete(target)
        events.push({ type: 'unfollow', user, target })
      }
    }
    if (rng() < 0.1) {
      const user = pickReader()
      const target = anyone()
      if (user !== target && !following[user]!.has(target)) {
        following[user]!.add(target)
        events.push({ type: 'follow', user, target })
      }
    }
    // Spread fractional rates too: 0.5 reads per post means a read after every second post.
    const reads = Math.floor(id * o.readsPerPost) - Math.floor((id - 1) * o.readsPerPost)
    for (let r = 0; r < reads; r++) events.push({ type: 'read', user: pickReader() })
  }
  return events
}

export interface Result {
  writes: number
  reads: number
  /** writes + reads: assumes one inserted row costs about as much as one range read */
  total: number
  timelineRows: number
  post: { p50: number; p99: number; max: number }
  read: { p50: number; p99: number; max: number }
}

export function run(
  graph: Graph,
  events: Event[],
  pushLimit: number,
  onFeed?: (ids: number[]) => void,
): Result {
  const store = new FeedStore(cloneGraph(graph), pushLimit)
  const postWork: number[] = []
  const readWork: number[] = []
  let writes = 0
  let reads = 0
  const count = (w: Work) => {
    writes += w.writes
    reads += w.reads
    return w.writes + w.reads
  }

  for (const e of events) {
    switch (e.type) {
      case 'post':
        postWork.push(count(store.publish(e.user, e.id)))
        break
      case 'read': {
        const { ids, work } = store.read(e.user)
        readWork.push(count(work))
        onFeed?.(ids)
        break
      }
      case 'delete':
        count(store.remove(e.id))
        break
      case 'follow':
        count(store.follow(e.user, e.target))
        break
      case 'unfollow':
        count(store.unfollow(e.user, e.target))
        break
    }
  }
  return {
    writes,
    reads,
    total: writes + reads,
    timelineRows: store.timelineRows,
    post: summary(postWork),
    read: summary(readWork),
  }
}

export interface Sweep {
  rows: { limit: number; result: Result }[]
  /** least total work */
  cheapest: number
  /** least total work among those whose biggest post stays within the budget */
  withinBudget: number | undefined
}

/** Try every threshold on the same events. */
export function findThreshold(graph: Graph, events: Event[], limits: number[], maxPostWork: number): Sweep {
  const rows = limits.map((limit) => ({ limit, result: run(graph, events, limit) }))
  const best = (candidates: typeof rows) =>
    candidates.toSorted((a, b) => a.result.total - b.result.total)[0]?.limit
  return {
    rows,
    cheapest: best(rows)!,
    withinBudget: best(rows.filter((r) => r.result.post.max <= maxPostWork)),
  }
}

/**
 * Pushing author a costs followers × posts(a) row inserts. Pulling a costs followers × reads-per-user
 * range reads. The follower count cancels: push while posts(a) < reads-per-user.
 *
 * Followers matter here only because popular accounts post more: posts(a) ∝ (followers + 1)^bias.
 * Solving posts(a) = reads-per-user for followers gives the break-even size.
 */
export function breakEven(graph: Graph, readsPerPost: number, postBias: number): number {
  if (postBias === 0) return readsPerPost >= 1 ? Infinity : 0
  const mean = graph.followers.reduce((sum, f) => sum + (f.size + 1) ** postBias, 0) / graph.users
  return Math.max(0, (readsPerPost * mean) ** (1 / postBias) - 1)
}

/** Nearest-rank percentile of an ascending array. */
export function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0
  return sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)]!
}

function summary(values: number[]) {
  const sorted = values.toSorted((a, b) => a - b)
  return { p50: percentile(sorted, 50), p99: percentile(sorted, 99), max: sorted.at(-1) ?? 0 }
}
