# Lab 07: a consistent hash ring

Full guide: `docs/modules/07-data/lab.md`.

## Goal

Place 100,000 boards on a cluster with `hash % N` and with a hash ring. Measure how many boards move when the
cluster changes, how evenly they spread, and what to do about one very hot board.

## Run it

```bash
npm run dev         # all four sections
npm run movement    # keys moved when nodes come and go
npm run spread      # load spread by number of virtual nodes
npm run weights     # nodes of different sizes
npm run hotkeys     # one hot board, with and without bounded loads
npm test
npm run typecheck
```

Observed output (deterministic), without the bar charts:

```
1. Boards that change node when the cluster changes (100,000 boards, 128 vnodes)

  change                modulo   ring  minimum  ring, needless
  --------------------  ------  -----  -------  --------------
  add a node, 4 -> 5     80.2%  17.1%    20.0%            0.0%
  add a node, 10 -> 11   91.0%   8.7%     9.1%            0.0%
  lose a node, 10 -> 9   90.1%  10.8%    10.0%            0.0%
  double, 4 -> 8         50.0%  49.5%    50.0%            0.0%

2. Load spread by virtual nodes (10 nodes, 100,000 boards)

  placement          stddev  max / avg
  -----------------  ------  ---------
  ring, 1 vnodes      97.9%       2.92
  ring, 4 vnodes      32.2%       1.58
  ring, 16 vnodes     18.8%       1.39
  ring, 64 vnodes     11.8%       1.18
  ring, 256 vnodes     6.1%       1.11
  ring, 1024 vnodes    1.6%       1.03
  modulo               0.7%       1.01

3. Weighted nodes: node-1 is twice as big, node-4 half as big (256 vnodes per unit)

  node-1  ########################################  43,355
  node-2  ######################                    23,813
  node-3  #####################                     23,031
  node-4  #########                                 9,801

4. One board gets 30% of 100,000 requests (10 nodes, 256 vnodes)

  routing              max / avg  nodes for hot board  requests off home node
  -------------------  ---------  -------------------  ----------------------
  plain ring                3.62                    1                    0.0%
  bounded, 2 x avg          2.00                    3                   16.5%
  bounded, 1.25 x avg       1.25                    6                   29.7%
  bounded, 1.05 x avg       1.05                    9                   37.4%
```

## Code tour

| File | What it does |
| --- | --- |
| `src/hash.ts` | A small deterministic 32-bit string hash |
| `src/placement.ts` | `modulo`, and `HashRing` with virtual nodes, weights and `walk()` |
| `src/bounded.ts` | Routing with a cap on each node's load |
| `src/analysis.ts` | Loads, spread and movement |
| `src/traffic.ts`, `src/chart.ts` | Seeded skewed traffic; tables and bars |

## Exercises

1. **Rendezvous hashing.** Implement `Placement` without a ring: every node scores the key, the highest score wins.
2. **Replicas.** Place each board on N distinct nodes in distinct zones.
3. **Live reshard.** Move from 4 to 5 nodes while reads and writes continue, with dual writes, dual reads and a backfill.

<details>
<summary>Solution 1: rendezvous hashing</summary>

```ts
export function rendezvous(nodes: readonly string[]): Placement {
  if (nodes.length === 0) throw new RangeError('at least one node is required')
  return {
    nodes,
    nodeFor(key) {
      let best = nodes[0]!
      let bestScore = -1
      for (const node of nodes) {
        const score = hash32(`${node}|${key}`)
        if (score > bestScore || (score === bestScore && node < best)) {
          best = node
          bestScore = score
        }
      }
      return best
    },
  }
}
```

With 10 nodes: standard deviation 1.1%, max/avg 1.02, and 9.0% of keys move when an 11th node joins. The price is
one hash per node per lookup.
</details>

<details>
<summary>Solution 2: replicas in distinct zones</summary>

```ts
export function replicasFor(ring: HashRing, key: string, n: number, zoneOf: (node: string) => string): string[] {
  const chosen: string[] = []
  const zones = new Set<string>()
  for (const node of ring.walk(key)) {
    if (zones.has(zoneOf(node))) continue
    zones.add(zoneOf(node))
    chosen.push(node)
    if (chosen.length === n) return chosen
  }
  throw new Error(`need ${n} zones, found ${zones.size}`)
}
```
</details>

<details>
<summary>Solution 3: live reshard</summary>

Write to both placements, read the new one and fall back to the old one, and copy each key with
*insert if absent* so the copier never overwrites a newer dual write. The full program and its output are in the
course page.
</details>

## Troubleshooting

- **`Unknown file extension ".ts"`**: use Node 24 or newer.
- **`tsc` is not found**: run `npm install` once in the course root.
- **Your numbers differ**: the hash, the node names or the vnode count changed. Any of the three changes placement.
