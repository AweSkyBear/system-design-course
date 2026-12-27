import type { HashRing } from './placement.ts'

/**
 * Consistent hashing with bounded loads: no node may exceed `factor` times the average load.
 * A request whose node is full moves on to the next distinct node on the ring, so one hot key
 * spreads over as many nodes as it needs, and always the same ones.
 */
export class BoundedRouter {
  readonly load: Map<string, number>
  readonly #ring: HashRing
  readonly #factor: number
  #total = 0

  constructor(ring: HashRing, factor: number) {
    if (factor <= 1) throw new RangeError('factor must be greater than 1')
    this.#ring = ring
    this.#factor = factor
    this.load = new Map(ring.nodes.map((node) => [node, 0]))
  }

  /** Picks a node for one unit of work and counts it. */
  route(key: string): string {
    const limit = Math.ceil((this.#factor * (this.#total + 1)) / this.load.size)
    for (const node of this.#ring.walk(key)) {
      const current = this.load.get(node)!
      if (current >= limit) continue
      this.load.set(node, current + 1)
      this.#total++
      return node
    }
    throw new Error('unreachable: the limits always add up to more than the total load')
  }
}
