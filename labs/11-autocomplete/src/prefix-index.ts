// Prefix search over a sorted array. Every word start is a key ("oak table" is found by "oak" and "tab"),
// so all matches for a prefix are neighbours, and binary search finds both ends of the range.
import { normalizeQuery } from './combobox.ts'
import type { Product } from './dataset.ts'

interface Row {
  key: string
  item: Product
}

export class PrefixIndex {
  readonly #rows: Row[] = []
  readonly #hot = new Map<string, Product[]>()
  readonly #limit: number

  constructor(items: readonly Product[], limit = 8, hotLength = 2) {
    this.#limit = limit
    for (const item of items) {
      const text = normalizeQuery(item.label)
      for (let at = 0; at >= 0; at = text.indexOf(' ', at) + 1 || -1) this.#rows.push({ key: text.slice(at), item })
    }
    this.#rows.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : a.item.rank - b.item.rank))
    // Short prefixes match a large part of the data and are asked for most: answer them in advance.
    const short = new Set(this.#rows.flatMap((r) => Array.from({ length: hotLength }, (_, n) => r.key.slice(0, n + 1).trimEnd())))
    for (const prefix of short) this.#hot.set(prefix, this.scan(prefix).items)
  }

  get size(): number {
    return this.#rows.length
  }

  search(query: string): Product[] {
    const prefix = normalizeQuery(query)
    if (!prefix) return []
    return this.#hot.get(prefix) ?? this.scan(prefix).items
  }

  /** Walk the whole range and keep the best `limit`. `scanned` is what the request costs. */
  scan(prefix: string): { items: Product[]; scanned: number } {
    const best: Product[] = []
    let i = this.#lowerBound(prefix)
    const start = i
    for (; i < this.#rows.length && this.#rows[i]!.key.startsWith(prefix); i++) {
      const { item } = this.#rows[i]!
      if (best.length === this.#limit && item.rank >= best.at(-1)!.rank) continue
      if (best.includes(item)) continue // matched by two of its words
      const at = best.findIndex((b) => b.rank > item.rank)
      best.splice(at < 0 ? best.length : at, 0, item)
      if (best.length > this.#limit) best.pop()
    }
    return { items: best, scanned: i - start }
  }

  #lowerBound(prefix: string): number {
    let lo = 0
    let hi = this.#rows.length
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (this.#rows[mid]!.key < prefix) lo = mid + 1
      else hi = mid
    }
    return lo
  }
}
