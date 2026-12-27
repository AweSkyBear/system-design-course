import type { Graph } from './graph.ts'

export const PAGE = 20

/** What one operation cost, in storage operations. */
export interface Work {
  /** rows inserted or deleted */
  writes: number
  /** range reads: "give me the newest N ids under this key" */
  reads: number
}

/**
 * One feed store for all three strategies. The only thing that differs is `pushLimit`:
 *   Infinity → fan-out on write (push), -1 → fan-out on read (pull), N → hybrid.
 *
 * Accounts with more than `pushLimit` followers are "pulled": their posts are not copied into
 * timelines, and readers merge them in at read time.
 *
 * Post ids are increasing integers, so a higher id means a newer post.
 */
export class FeedStore {
  readonly graph: Graph
  private readonly pulled: Set<number>
  /** author → own post ids, oldest first (the source of truth) */
  private readonly posts = new Map<number, number[]>()
  private readonly authorOf = new Map<number, number>()
  /** reader → copied post ids, oldest first (derived data) */
  private readonly timelines = new Map<number, number[]>()

  constructor(graph: Graph, pushLimit: number) {
    this.graph = graph
    // Decided once, not per post. If the class followed the live follower count, an account that
    // crossed the limit would have half its posts pushed and half pulled, and feeds would lose posts.
    this.pulled = new Set()
    graph.followers.forEach((f, user) => {
      if (f.size > pushLimit) this.pulled.add(user)
    })
  }

  publish(author: number, id: number): Work {
    append(this.posts, author, id)
    this.authorOf.set(id, author)
    if (this.pulled.has(author)) return { writes: 1, reads: 0 }
    const followers = this.graph.followers[author]!
    for (const reader of followers) append(this.timelines, reader, id)
    return { writes: 1 + followers.size, reads: 0 }
  }

  /** Deletes the source row only. Copies in timelines stay and are filtered at read time. */
  remove(id: number): Work {
    const author = this.authorOf.get(id)
    if (author === undefined) return { writes: 0, reads: 0 }
    this.authorOf.delete(id)
    const own = this.posts.get(author)!
    own.splice(own.indexOf(id), 1)
    return { writes: 1, reads: 0 }
  }

  /** Removes the edge only. Old copies stay and are filtered at read time. */
  unfollow(reader: number, author: number): Work {
    this.graph.following[reader]!.delete(author)
    this.graph.followers[author]!.delete(reader)
    return { writes: 1, reads: 0 }
  }

  /** A new follow must copy the author's existing posts, or the feed would miss them. */
  follow(reader: number, author: number): Work {
    this.graph.following[reader]!.add(author)
    this.graph.followers[author]!.add(reader)
    if (this.pulled.has(author)) return { writes: 1, reads: 0 }
    const timeline = this.timelines.get(reader) ?? []
    const known = new Set(timeline)
    const missing = (this.posts.get(author) ?? []).filter((id) => !known.has(id))
    this.timelines.set(reader, [...timeline, ...missing].sort((a, b) => a - b))
    return { writes: 1 + missing.length, reads: 1 }
  }

  /** The newest PAGE visible posts older than the cursor `before`. */
  read(reader: number, before = Infinity): { ids: number[]; work: Work } {
    const following = this.graph.following[reader]!
    const candidates: number[] = []
    let reads = 0

    // 1. Pushed part: one range read, plus another whenever filtering leaves the page short.
    const timeline = this.timelines.get(reader)
    if (timeline) {
      let end = lowerBound(timeline, before)
      do {
        reads++
        const start = Math.max(0, end - PAGE)
        for (let i = end - 1; i >= start; i--) {
          const id = timeline[i]!
          const author = this.authorOf.get(id) // undefined = deleted
          if (author !== undefined && following.has(author)) candidates.push(id)
        }
        end = start
      } while (candidates.length < PAGE && end > 0)
    }

    // 2. Pulled part: one range read per followed account that is not pushed.
    if (this.pulled.size > 0) {
      for (const author of following) {
        if (!this.pulled.has(author)) continue
        reads++
        const own = this.posts.get(author)
        if (!own) continue
        const end = lowerBound(own, before)
        for (let i = end - 1; i >= Math.max(0, end - PAGE); i--) candidates.push(own[i]!)
      }
    }

    // 3. Merge.
    candidates.sort((a, b) => b - a)
    return { ids: candidates.slice(0, PAGE), work: { writes: 0, reads } }
  }

  /** Rows copied into timelines: the storage price of pushing. */
  get timelineRows(): number {
    let rows = 0
    for (const t of this.timelines.values()) rows += t.length
    return rows
  }
}

function append(map: Map<number, number[]>, key: number, id: number): void {
  const list = map.get(key)
  if (list) list.push(id)
  else map.set(key, [id])
}

/** Index of the first element >= value in an ascending array. */
function lowerBound(list: number[], value: number): number {
  let lo = 0
  let hi = list.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (list[mid]! < value) lo = mid + 1
    else hi = mid
  }
  return lo
}
