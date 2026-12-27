// Virtual time and seeded randomness: ten simulated minutes take about a second,
// and the same seed always produces the same run.

export type Rng = () => number

/** mulberry32: a tiny seeded PRNG that returns numbers in [0, 1). */
export function createRng(seed: number): Rng {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

interface Event {
  at: number
  id: number
  run: () => void
}

const before = (a: Event, b: Event) => a.at < b.at || (a.at === b.at && a.id < b.id)

/** A discrete-event loop: a binary min-heap of callbacks ordered by virtual time. */
export class Sim {
  now = 0
  readonly rng: Rng
  private readonly heap: Event[] = []
  private nextId = 0

  constructor(seed: number) {
    this.rng = createRng(seed)
  }

  after(ms: number, run: () => void): void {
    const e = { at: this.now + ms, id: this.nextId++, run }
    const h = this.heap
    let i = h.push(e) - 1
    while (i > 0) {
      const parent = (i - 1) >> 1
      if (!before(e, h[parent]!)) break
      h[i] = h[parent]!
      i = parent
    }
    h[i] = e
  }

  runUntil(end: number): void {
    while (this.heap[0] && this.heap[0].at <= end) {
      const e = this.pop()
      this.now = e.at
      e.run()
    }
    this.now = end
  }

  private pop(): Event {
    const h = this.heap
    const top = h[0]!
    const last = h.pop()!
    if (h.length === 0) return top
    let i = 0
    for (;;) {
      let child = 2 * i + 1
      if (child >= h.length) break
      if (child + 1 < h.length && before(h[child + 1]!, h[child]!)) child++
      if (!before(h[child]!, last)) break
      h[i] = h[child]!
      i = child
    }
    h[i] = last
    return top
  }
}
