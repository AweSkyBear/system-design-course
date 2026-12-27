# Lab: a consistent hash ring

> Place 100,000 boards on a cluster, change the cluster, and measure what moves, how evenly the load spreads and
> what a single hot board does to all of it.

## Goal

By the end you will have seen, in numbers:

- `hash % N` moving 91% of the boards when an 11th node joins, and a ring moving 9%.
- A ring *without* virtual nodes doing worse than you would ever accept.
- Weighted nodes, for a cluster of mixed machine sizes.
- A hot board that no hash function can fix, and bounded loads that can, at a price.

<LabLink lab="07-consistent-hashing" />

## The model

A `Placement` answers one question: which node owns this key?

```ts
interface Placement {
  readonly nodes: readonly string[]
  nodeFor(key: string): string
}
```

`modulo` computes `hash(key) % N`. `HashRing` gives every node many positions on a circle of 2³² values, and a key
belongs to the first position at or after its own hash. Everything is deterministic: two gateways that know the same
node list agree without talking to each other.

## Step 1: change the cluster

```bash
cd labs/07-consistent-hashing
npm run movement
```

```
1. Boards that change node when the cluster changes (100,000 boards, 128 vnodes)

  change                modulo   ring  minimum  ring, needless
  --------------------  ------  -----  -------  --------------
  add a node, 4 -> 5     80.2%  17.1%    20.0%            0.0%
  add a node, 10 -> 11   91.0%   8.7%     9.1%            0.0%
  lose a node, 10 -> 9   90.1%  10.8%    10.0%            0.0%
  double, 4 -> 8         50.0%  49.5%    50.0%            0.0%
```

**Read the results.** When N becomes N + 1, a key keeps its modulo node only if both remainders agree, which happens
for 1 key in N + 1. So 10 of 11 keys move, 90.9%.

"Minimum" is what a perfectly even cluster requires: the new node must receive its fair share and nothing else has
to move. The ring moves 17.1% instead of 20% in the first row because the new node ended up slightly underloaded, not
because it beat the minimum. "Needless" counts keys that moved between two nodes that were there before and after.
For a ring it is always zero, and that is the property you are paying for.

The last row explains an old trick: with modulo, **doubling** moves only the half that must move.

## Step 2: spread the load

```bash
npm run spread
```

```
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

  1 vnode per node
  node-1   #                                         389
  node-2   #####                                     3,573
  node-3   ###                                       2,025
  node-4   ########################################  29,239
  node-5   ###############################           22,665
  node-6   #########                                 6,485
  node-7   ###########################               19,901
  node-8   #######                                   5,050
  node-9   ##############                            10,450
  node-10                                            223

  256 vnodes per node (same scale)
  node-1   #############                             9,813
  node-2   ##############                            10,000
  node-3   ############                              9,011
  node-4   ##############                            10,133
  node-5   #############                             9,389
  node-6   #############                             9,294
  node-7   ###############                           11,052
  node-8   ###############                           10,750
  node-9   ##############                            10,298
  node-10  ##############                            10,260
```

**Read the results.** Ten random points cut a circle into very unequal arcs. The hottest node holds 131 times as many
boards as the coldest. More points average the luck out: the deviation shrinks roughly with the square root of the
vnode count, about 1/√256 ≈ 6% at 256.

`max / avg` is the number to plan with. The cluster is full when its **hottest** node is full, so 1.39 means
buying 39% more machines than the average suggests. Virtual nodes also decide what happens on failure: with one point
per node a dead node's whole load lands on a single neighbour; with many it is shared by all.

## Step 3: machines of different sizes

```bash
npm run weights
```

```
3. Weighted nodes: node-1 is twice as big, node-4 half as big (256 vnodes per unit)

  node-1  ########################################  43,355
  node-2  ######################                    23,813
  node-3  #####################                     23,031
  node-4  #########                                 9,801
```

A weight is just more points on the ring. The targets are 2, 1, 1 and 0.5 parts of 4.5, or 44.4%, 22.2%, 22.2% and
11.1%. Weights are also a safe way to introduce a node: start at 0.1 and raise it while you watch.

## Step 4: one hot board

```bash
npm run hotkeys
```

```
  plain ring
  node-1   ########                                  6,801
  node-2   ########                                  6,837
  node-3   ########################################  36,162
  node-4   ########                                  7,084
  node-5   #######                                   6,546
  node-6   #######                                   6,520
  node-7   #########                                 7,883
  node-8   ########                                  7,661
  node-9   ########                                  7,283
  node-10  ########                                  7,223

  routing              max / avg  nodes for hot board  requests off home node
  -------------------  ---------  -------------------  ----------------------
  plain ring                3.62                    1                    0.0%
  bounded, 2 x avg          2.00                    3                   16.5%
  bounded, 1.25 x avg       1.25                    6                   29.7%
  bounded, 1.05 x avg       1.05                    9                   37.4%
```

**Read the results.** The ring is well balanced by *boards* and badly balanced by *requests*. Hashing spreads keys;
it cannot split one. Bounded loads cap each node and pass the excess to the next node on the ring. The tighter the
cap, the more nodes serve the hot board, and the more unrelated boards get pushed off their home node as well.

Now the question that matters: **is it safe for six nodes to serve one board?** For cached snapshots, yes: that is
six copies of a 50 KB value. For the place that assigns `seq` to ops, no: two nodes assigning numbers to one board
would break the ordering. Bounded loads fit reads and caches, not ownership.

## Step 5: run the tests

```bash
npm test
```

```
ℹ tests 16
ℹ pass 16
ℹ fail 0
```

`placement does not depend on the order in which nodes are listed` looks trivial. Without it, two routers with
differently sorted configuration would send the same board to different places.

## Exercises

### 1. Rendezvous hashing

Implement `Placement` with no ring at all: every node computes a score for the key, and the highest score wins.
Compare spread, movement and speed.

::: details Solution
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

With 10 nodes: standard deviation 1.1%, max/avg 1.02, 9.0% moved when adding an 11th, none needlessly. No virtual
nodes to tune and no ring in memory. The cost is one hash per node per lookup. On one laptop it took about 2.4 µs with
10 nodes and 40 µs with 100, against well under 1 µs for the ring. For tens of nodes, rendezvous is the simpler choice.
:::

### 2. Replicate to distinct zones

Store every board on three nodes. No two copies may share a zone.

::: details Solution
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

`walk` already skips repeated virtual nodes of the same machine. Forgetting that is the classic bug: three "replicas"
on one physical node. Walking in ring order has a bonus: when the owner dies, the next node on the ring becomes the
new owner, and (ignoring zones) it already holds a replica. Test that with `ring.without(owner)`.
:::

### 3. A live reshard with dual reads

Move from 4 to 5 nodes while reads and writes continue. No read may return an old or missing value.

::: details Solution
```ts
class Resharder {
  readonly stores = new Map<string, Map<string, number>>()
  readonly from: Placement
  readonly to: Placement
  fallbacks = 0

  constructor(from: Placement, to: Placement) {
    this.from = from
    this.to = to
    for (const node of new Set([...from.nodes, ...to.nodes])) this.stores.set(node, new Map())
  }
  #at(placement: Placement, key: string) {
    return this.stores.get(placement.nodeFor(key))!
  }
  write(key: string, version: number) {
    this.#at(this.from, key).set(key, version) // still the source of truth, so rollback is free
    this.#at(this.to, key).set(key, version)
  }
  read(key: string): number | undefined {
    const value = this.#at(this.to, key).get(key)
    if (value !== undefined) return value
    this.fallbacks++
    return this.#at(this.from, key).get(key)
  }
  backfill(key: string) {
    const target = this.#at(this.to, key)
    const value = this.#at(this.from, key).get(key)
    // Insert only if absent: a dual write may already have stored something newer.
    if (value !== undefined && !target.has(key)) target.set(key, value)
  }
}
```

Driving it with 10,000 boards, one backfill, one write and one checked read per step:

```
2500 copied, 307 fallback reads so far, 0 wrong
5000 copied, 473 fallback reads so far, 0 wrong
7500 copied, 535 fallback reads so far, 0 wrong
10000 copied, 543 fallback reads so far, 0 wrong
verification: 0 mismatches
```

The fallback counter flattening out is your progress bar. This model is kinder than reality in two ways: its dual write cannot
half fail, and nothing is deleted. A real copier can read a row, lose a race with a delete, and bring the row
back; that is why migrations write tombstones and compare both sides before the cutover.
:::

## Stretch goals

- Lower the number of vnodes to 1 and remove a node. Who inherits its load, and what is their new `max / avg`?
- Split the hot board into 4 sub-keys (`board:1:0` to `board:1:3`). What does a reader have to do now?
- Feed `BoundedRouter` a leaving request as well as an arriving one, so it tracks open connections instead of totals.

## What you practiced

- Predicting how much data a cluster change moves, before making it.
- Reading `max / avg` as money: the share of the cluster you cannot use.
- Telling a distribution problem (fixed by hashing and vnodes) from a hot-key problem (not fixed by either).
- Moving live data with dual writes, fallback reads and an idempotent backfill.
