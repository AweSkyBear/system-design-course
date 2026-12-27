export type Key = number

/** Decides which key to give up when the cache is full. It never sees values or clocks. */
export interface EvictionPolicy {
  inserted(key: Key): void
  hit(key: Key): void
  removed(key: Key): void
  /** The key to evict next. The cache then calls removed() for it. */
  victim(): Key
}

function first<T>(items: Iterable<T>): T {
  for (const item of items) return item
  throw new Error('victim() called on an empty policy')
}

/** Evicts the oldest insertion. A Set iterates in insertion order, which is all we need. */
export function fifo(): EvictionPolicy {
  const order = new Set<Key>()
  return {
    inserted: (key) => void order.add(key),
    hit: () => {},
    removed: (key) => void order.delete(key),
    victim: () => first(order),
  }
}

/** Evicts the key that has gone unused for longest: a hit moves the key to the end of the Set. */
export function lru(): EvictionPolicy {
  const order = new Set<Key>()
  return {
    inserted: (key) => void order.add(key),
    hit: (key) => {
      order.delete(key)
      order.add(key)
    },
    removed: (key) => void order.delete(key),
    victim: () => first(order),
  }
}

/** Evicts the key with the fewest hits since insertion; among equals, the one that got there first. */
export function lfu(): EvictionPolicy {
  const counts = new Map<Key, number>()
  const buckets = new Map<number, Set<Key>>()
  const put = (key: Key, count: number) => {
    counts.set(key, count)
    const bucket = buckets.get(count)
    if (bucket) bucket.add(key)
    else buckets.set(count, new Set([key]))
  }
  const take = (key: Key): number => {
    const count = counts.get(key)!
    const bucket = buckets.get(count)!
    bucket.delete(key)
    if (bucket.size === 0) buckets.delete(count)
    counts.delete(key)
    return count
  }
  return {
    inserted: (key) => put(key, 1),
    hit: (key) => put(key, take(key) + 1),
    removed: (key) => void take(key),
    victim: () => {
      let lowest = Infinity
      if (buckets.has(1)) lowest = 1
      else for (const count of buckets.keys()) if (count < lowest) lowest = count
      return first(buckets.get(lowest) ?? [])
    },
  }
}

export const policies: Record<string, () => EvictionPolicy> = { FIFO: fifo, LRU: lru, LFU: lfu }
