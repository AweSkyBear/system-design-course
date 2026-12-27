// Virtual time and seeded randomness. Nothing in this lab sleeps for real or calls Math.random(),
// so the same seed always produces the same run.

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
  id: number // breaks ties, so events at the same time run in the order they were scheduled
  run: () => void
}

export class Sim {
  now = 0
  readonly rng: Rng
  readonly trace: string[] = []
  private events: Event[] = [] // binary min-heap on (at, id)
  private nextId = 0

  constructor(seed = 1) {
    this.rng = createRng(seed)
  }

  after(ms: number, run: () => void): void {
    this.push({ at: this.now + ms, id: this.nextId++, run })
  }

  sleep(ms: number): Promise<void> {
    return new Promise((resolve) => this.after(ms, resolve))
  }

  /** Add a line to the timeline, stamped with virtual time. */
  log(who: string, text: string): void {
    this.trace.push(`${this.now.toFixed(1).padStart(8)} ms  ${who.padEnd(6)} ${text}`)
  }

  /** Run events until none are left. */
  async run(): Promise<void> {
    await settle() // let already started async functions schedule their first event
    for (let e = this.pop(); e; e = this.pop()) {
      this.now = e.at
      e.run()
      await settle() // promise continuations run "now", before virtual time moves on
    }
  }

  private push(e: Event): void {
    const h = this.events
    let i = h.push(e) - 1
    while (i > 0) {
      const parent = (i - 1) >> 1
      if (!before(e, h[parent]!)) break
      h[i] = h[parent]!
      i = parent
    }
    h[i] = e
  }

  private pop(): Event | undefined {
    const h = this.events
    const top = h[0]
    const last = h.pop()
    if (!top || !last || h.length === 0) return top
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

const before = (a: Event, b: Event) => a.at < b.at || (a.at === b.at && a.id < b.id)
const settle = () => new Promise<void>((resolve) => setImmediate(resolve))
