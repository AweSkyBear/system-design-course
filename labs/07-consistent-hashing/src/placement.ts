import { hash32 } from './hash.ts'

export interface Placement {
  readonly nodes: readonly string[]
  nodeFor(key: string): string
}

/** hash(key) mod N. Perfectly even, and it reshuffles almost everything when N changes. */
export function modulo(nodes: readonly string[]): Placement {
  if (nodes.length === 0) throw new RangeError('at least one node is required')
  return { nodes, nodeFor: (key) => nodes[hash32(key) % nodes.length]! }
}

export interface RingOptions {
  vnodes?: number // points on the ring per unit of weight. Default 128
  weights?: Readonly<Record<string, number>> // relative capacity. Default 1
}

/**
 * Consistent hashing. Every node owns many points on a circle of 2^32 positions; a key belongs to
 * the first point at or after its own hash, wrapping around at the end.
 */
export class HashRing implements Placement {
  readonly nodes: readonly string[]
  readonly #options: RingOptions
  readonly #points: readonly { position: number; node: string }[]

  constructor(nodes: readonly string[], options: RingOptions = {}) {
    if (nodes.length === 0) throw new RangeError('at least one node is required')
    if (new Set(nodes).size !== nodes.length) throw new RangeError('node names must be unique')
    const { vnodes = 128, weights = {} } = options
    this.nodes = nodes
    this.#options = options
    this.#points = nodes
      .flatMap((node) =>
        Array.from({ length: Math.max(1, Math.round(vnodes * (weights[node] ?? 1))) }, (_, i) => ({
          position: hash32(`${node}#${i}`),
          node,
        })),
      )
      // Break position ties by name, so the result never depends on the order nodes were listed in.
      .sort((a, b) => a.position - b.position || (a.node < b.node ? -1 : 1))
  }

  with(node: string): HashRing {
    return new HashRing([...this.nodes, node], this.#options)
  }

  without(node: string): HashRing {
    return new HashRing(this.nodes.filter((n) => n !== node), this.#options)
  }

  nodeFor(key: string): string {
    return this.#points[this.#indexFor(key)]!.node
  }

  /** Distinct nodes in ring order, starting at the owner of the key. */
  *walk(key: string): Generator<string> {
    const seen = new Set<string>()
    const start = this.#indexFor(key)
    for (let i = 0; i < this.#points.length && seen.size < this.nodes.length; i++) {
      const { node } = this.#points[(start + i) % this.#points.length]!
      if (seen.has(node)) continue
      seen.add(node)
      yield node
    }
  }

  /** Binary search for the first point at or after the key's position. */
  #indexFor(key: string): number {
    const position = hash32(key)
    let lo = 0
    let hi = this.#points.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (this.#points[mid]!.position < position) lo = mid + 1
      else hi = mid
    }
    return lo % this.#points.length
  }
}
