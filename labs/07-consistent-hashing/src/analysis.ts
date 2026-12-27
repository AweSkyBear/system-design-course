import type { Placement } from './placement.ts'

export function boardKeys(count: number): string[] {
  return Array.from({ length: count }, (_, i) => `board:${i + 1}`)
}

export function nodeNames(count: number): string[] {
  return Array.from({ length: count }, (_, i) => `node-${i + 1}`)
}

export function loads(placement: Placement, keys: readonly string[]): Map<string, number> {
  const counts = new Map(placement.nodes.map((node) => [node, 0]))
  for (const key of keys) {
    const node = placement.nodeFor(key)
    counts.set(node, counts.get(node)! + 1)
  }
  return counts
}

export interface Spread {
  mean: number
  stddevPct: number // standard deviation as a percentage of the mean
  maxOverMean: number // how much hotter the hottest node runs than the average
}

export function spread(counts: Iterable<number>): Spread {
  const values = [...counts]
  const mean = values.reduce((a, b) => a + b, 0) / values.length
  const variance = values.reduce((a, v) => a + (v - mean) ** 2, 0) / values.length
  return { mean, stddevPct: (Math.sqrt(variance) / mean) * 100, maxOverMean: Math.max(...values) / mean }
}

export interface Movement {
  moved: number // share of keys whose node changed
  needless: number // share of keys that moved between two nodes present both before and after
}

export function movement(before: Placement, after: Placement, keys: readonly string[]): Movement {
  let moved = 0
  let needless = 0
  for (const key of keys) {
    const from = before.nodeFor(key)
    const to = after.nodeFor(key)
    if (from === to) continue
    moved++
    if (after.nodes.includes(from) && before.nodes.includes(to)) needless++
  }
  return { moved: moved / keys.length, needless: needless / keys.length }
}
