// Four ways to answer the two questions a virtual list asks on every scroll event:
//   offsetOf(i)  where does row i start?
//   indexAt(y)   which row is at pixel y?
// They differ in what those questions cost, and in what it costs to learn a row's real height.

export interface OffsetIndex {
  readonly count: number
  readonly total: number
  sizeOf(i: number): number
  /** Distance from the top of the list to the top of row i. offsetOf(count) === total. */
  offsetOf(i: number): number
  /** The row that contains pixel y, clamped to [0, count - 1]. */
  indexAt(y: number): number
  setSize(i: number, size: number): void
}

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n))

/** Every row has the same height: arithmetic, no storage. Use it whenever the design allows. */
export class FixedOffsets implements OffsetIndex {
  readonly count: number
  readonly size: number

  constructor(count: number, size: number) {
    this.count = count
    this.size = size
  }
  get total() {
    return this.count * this.size
  }
  sizeOf() {
    return this.size
  }
  offsetOf(i: number) {
    return i * this.size
  }
  indexAt(y: number) {
    return clamp(Math.floor(y / this.size), 0, Math.max(0, this.count - 1))
  }
  setSize(_i: number, size: number) {
    if (size !== this.size) throw new Error('FixedOffsets: rows cannot change height')
  }
}

/** Baseline: add up heights from the top each time. Lookup O(n), update O(1). */
export class LinearOffsets implements OffsetIndex {
  readonly count: number
  #sizes: Float64Array

  constructor(count: number, estimate: number) {
    this.count = count
    this.#sizes = new Float64Array(count).fill(estimate)
  }
  get total() {
    return this.offsetOf(this.count)
  }
  sizeOf(i: number) {
    return this.#sizes[i]!
  }
  offsetOf(i: number) {
    let sum = 0
    for (let k = 0; k < i; k++) sum += this.#sizes[k]!
    return sum
  }
  indexAt(y: number) {
    let end = 0
    for (let k = 0; k < this.count; k++) {
      end += this.#sizes[k]!
      if (y < end) return k
    }
    return Math.max(0, this.count - 1)
  }
  setSize(i: number, size: number) {
    this.#sizes[i] = size
  }
}

/** Running totals: offsetOf O(1), indexAt O(log n) by binary search, but an update rewrites the tail: O(n). */
export class PrefixSumOffsets implements OffsetIndex {
  readonly count: number
  #starts: Float64Array // #starts[i] is the top of row i, and #starts[count] is the total

  constructor(count: number, estimate: number) {
    this.count = count
    this.#starts = Float64Array.from({ length: count + 1 }, (_, i) => i * estimate)
  }
  get total() {
    return this.#starts[this.count]!
  }
  sizeOf(i: number) {
    return this.#starts[i + 1]! - this.#starts[i]!
  }
  offsetOf(i: number) {
    return this.#starts[i]!
  }
  indexAt(y: number) {
    // The last row whose top is <= y.
    let lo = 0
    let hi = Math.max(0, this.count - 1)
    while (lo < hi) {
      const mid = (lo + hi + 1) >>> 1
      if (this.#starts[mid]! <= y) lo = mid
      else hi = mid - 1
    }
    return lo
  }
  setSize(i: number, size: number) {
    const delta = size - this.sizeOf(i)
    if (delta) for (let k = i + 1; k <= this.count; k++) this.#starts[k]! += delta
  }
}

/** Fenwick (binary indexed) tree: lookups and updates are both O(log n). */
export class FenwickOffsets implements OffsetIndex {
  readonly count: number
  #sizes: Float64Array
  #tree: Float64Array // 1-based; node k holds the sum of the (k & -k) rows that end at row k
  #top: number // highest power of two <= count

  constructor(count: number, estimate: number) {
    this.count = count
    this.#sizes = new Float64Array(count).fill(estimate)
    this.#tree = Float64Array.from({ length: count + 1 }, (_, k) => (k & -k) * estimate)
    this.#top = count ? 2 ** Math.floor(Math.log2(count)) : 0
  }
  get total() {
    return this.offsetOf(this.count)
  }
  sizeOf(i: number) {
    return this.#sizes[i]!
  }
  offsetOf(i: number) {
    let sum = 0
    for (let k = i; k > 0; k -= k & -k) sum += this.#tree[k]!
    return sum
  }
  indexAt(y: number) {
    // Walk down from the largest block: skip a block when it ends at or above y.
    let pos = 0
    let rest = Math.max(0, y)
    for (let step = this.#top; step > 0; step >>= 1) {
      const next = pos + step
      if (next <= this.count && this.#tree[next]! <= rest) {
        pos = next
        rest -= this.#tree[next]!
      }
    }
    return Math.min(pos, Math.max(0, this.count - 1))
  }
  setSize(i: number, size: number) {
    const delta = size - this.#sizes[i]!
    if (!delta) return
    this.#sizes[i] = size
    for (let k = i + 1; k <= this.count; k += k & -k) this.#tree[k]! += delta
  }
}
