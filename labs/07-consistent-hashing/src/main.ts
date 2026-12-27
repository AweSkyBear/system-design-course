import { boardKeys, loads, movement, nodeNames, spread } from './analysis.ts'
import { BoundedRouter } from './bounded.ts'
import { bars, int, pct, table } from './chart.ts'
import { HashRing, modulo } from './placement.ts'
import { hotKeyRequests } from './traffic.ts'

const KEYS = boardKeys(100_000)

const sections: Record<string, () => void> = {
  movement() {
    console.log('\n1. Boards that change node when the cluster changes (100,000 boards, 128 vnodes)\n')
    const changes: [string, number, number][] = [
      ['add a node, 4 -> 5', 4, 5], ['add a node, 10 -> 11', 10, 11], ['lose a node, 10 -> 9', 10, 9], ['double, 4 -> 8', 4, 8],
    ]
    const rows = changes.map(([name, from, to]) => {
      const [a, b] = [nodeNames(from), nodeNames(to)]
      const mod = movement(modulo(a), modulo(b), KEYS)
      const ring = movement(new HashRing(a), new HashRing(b), KEYS)
      const ideal = Math.abs(to - from) / Math.max(from, to)
      return [name, pct(mod.moved), pct(ring.moved), pct(ideal), pct(ring.needless)]
    })
    console.log(table(['change', 'modulo', 'ring', 'minimum', 'ring, needless'], rows))
  },
  spread() {
    console.log('\n2. Load spread by virtual nodes (10 nodes, 100,000 boards)\n')
    const nodes = nodeNames(10)
    const rows = [1, 4, 16, 64, 256, 1024].map((vnodes) => {
      const s = spread(loads(new HashRing(nodes, { vnodes }), KEYS).values())
      return [`ring, ${vnodes} vnodes`, `${s.stddevPct.toFixed(1)}%`, s.maxOverMean.toFixed(2)]
    })
    const m = spread(loads(modulo(nodes), KEYS).values())
    rows.push(['modulo', `${m.stddevPct.toFixed(1)}%`, m.maxOverMean.toFixed(2)])
    console.log(table(['placement', 'stddev', 'max / avg'], rows))
    const one = loads(new HashRing(nodes, { vnodes: 1 }), KEYS)
    const many = loads(new HashRing(nodes, { vnodes: 256 }), KEYS)
    const scale = Math.max(...one.values())
    console.log(`\n  1 vnode per node\n${bars(one, scale)}\n\n  256 vnodes per node (same scale)\n${bars(many, scale)}`)
  },
  weights() {
    console.log('\n3. Weighted nodes: node-1 is twice as big, node-4 half as big (256 vnodes per unit)\n')
    const weights = { 'node-1': 2, 'node-4': 0.5 }
    const counts = loads(new HashRing(nodeNames(4), { vnodes: 256, weights }), KEYS)
    console.log(bars(counts, Math.max(...counts.values())))
  },
  hotkeys() {
    console.log('\n4. One board gets 30% of 100,000 requests (10 nodes, 256 vnodes)\n')
    const ring = new HashRing(nodeNames(10), { vnodes: 256 })
    const requests = hotKeyRequests(KEYS, 100_000, 0.3, 42)
    const plain = loads(ring, requests)
    const scale = Math.max(...plain.values())
    console.log(`  plain ring\n${bars(plain, scale)}`)
    const rows = [['plain ring', spread(plain.values()).maxOverMean.toFixed(2), '1', '0.0%']]
    for (const factor of [2, 1.25, 1.05]) {
      const router = new BoundedRouter(ring, factor)
      const hotNodes = new Set<string>()
      let displaced = 0
      for (const key of requests) {
        const node = router.route(key)
        if (key === KEYS[0]) hotNodes.add(node)
        if (node !== ring.nodeFor(key)) displaced++
      }
      if (factor === 1.25) console.log(`\n  bounded to 1.25 x average (same scale)\n${bars(router.load, scale)}`)
      rows.push([
        `bounded, ${factor} x avg`, spread(router.load.values()).maxOverMean.toFixed(2),
        int(hotNodes.size), pct(displaced / requests.length),
      ])
    }
    console.log('\n' + table(['routing', 'max / avg', 'nodes for hot board', 'requests off home node'], rows))
  },
}

const wanted = process.argv[2]
if (wanted && !sections[wanted]) {
  console.error(`Unknown section "${wanted}". Choose one of: ${Object.keys(sections).join(', ')}`)
  process.exitCode = 1
} else {
  for (const [name, run] of Object.entries(sections)) if (!wanted || wanted === name) run()
}
