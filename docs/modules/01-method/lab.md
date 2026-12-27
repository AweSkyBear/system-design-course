# Lab: a capacity model in code

> Turn a page of assumptions into rates, bytes, connections and servers, then find out which assumption your
> design depends on.

## Goal

By the end of this lab you will have:

- reproduced the Corkboard numbers from [the estimation lesson](/modules/01-method/03-estimation) in code;
- seen three products limited by three different resources, using the same formulas;
- ranked inputs by how far they move a result, and used that to decide what to measure first;
- extended the model with a cache, growth and cost.

<LabLink lab="01-estimator" />

The lab is a pure TypeScript model with no dependencies. The core is one function:

```ts
estimate(workload, server) // → { qps, peakQps, deliveries, storage, egress, connections, inFlight, servers }
```

Everything inside uses base units: users, bytes, seconds. Units are formatted at the very end, so a bit can never
meet a byte by accident.

## Step 1: run the tests and the Corkboard report

```bash
cd labs/01-estimator
npm test
npm run dev -- corkboard
```

The tests lock the canonical numbers of the course. The report prints:

```
=== Corkboard (real-time shared boards) ===

                       average          peak
  writes                 231/s       1,160/s
  reads                  116/s         579/s
  deliveries             926/s       4,630/s
  egress             5.97 MB/s     29.9 MB/s

  storage       4 GB/day → 1.46 TB retained → 4.38 TB with copies
  bandwidth     239 Mbit/s at peak
  connections   100,000
  in flight     174 requests at peak (Little's law, 100 ms each)
  servers       10 = max(6 for requests, 9 for connections) + 1 spare → limited by connections

  Assumptions
  - 10% of daily users are connected at the busiest moment (100,000 streams)
  - 5 people online per active board, so each op goes to 4 others
  - an op is 200 bytes stored; a snapshot of 50 notes is 50 KB
  - one server: 500 req/s or 20,000 connections, run at 60%

  Sensitivity: which input moves storage most?
  writeBytes          100 … 1,000               2.19 TB … 21.9 TB       ×10.0  █████████████
  writesPerUserDay    10 … 60                   2.19 TB … 13.1 TB       ×6.0   ██████████
  dau                 500,000 … 2,000,000       2.19 TB … 8.76 TB       ×4.0   ████████
  concurrentShare     0.05 … 0.2                4.38 TB … 4.38 TB       ×1.0
  readsPerUserDay     5 … 20                    4.38 TB … 4.38 TB       ×1.0
  readBytes           20,000 … 200,000          4.38 TB … 4.38 TB       ×1.0
  recipientsPerWrite  2 … 10                    4.38 TB … 4.38 TB       ×1.0
  peakFactor          3 … 10                    4.38 TB … 4.38 TB       ×1.0
```

Find these in the output before you go on:

1. **Deliveries are the largest rate**, four times the ops, and yet they are a small part of the egress.
2. **Servers are limited by connections, not by requests.** Six would handle the requests. Nine are needed to hold
   100,000 streams.
3. Five of eight inputs have a swing of ×1.0. They cannot change storage, however wrong they are.

The server limits (500 requests/s, 20,000 connections, run at 60%) are assumptions, not facts about Node. Replace
them with your own load-test results before you use the fleet size for anything.

## Step 2: ask a different question

The ranking depends on what you ask. Rank the same inputs by their effect on the number of servers:

```bash
npm run dev -- corkboard --metric servers
```

```
  Sensitivity: which input moves servers most?
  dau                 500,000 … 2,000,000       6 … 18                  ×3.0   ██████
  concurrentShare     0.05 … 0.2                7 … 18                  ×2.6   █████
  writesPerUserDay    10 … 60                   10 … 15                 ×1.5   ██
  peakFactor          3 … 10                    10 … 13                 ×1.3   ██
  readsPerUserDay     5 … 20                    10 … 10                 ×1.0
  writeBytes          100 … 1,000               10 … 10                 ×1.0
  readBytes           20,000 … 200,000          10 … 10                 ×1.0
  recipientsPerWrite  2 … 10                    10 … 10                 ×1.0
```

Op size was first for storage and does nothing here. Now the share of users who are connected at the same moment
matters most, after the number of users itself. Tripling the ops per user adds five servers; halving them saves
none, because connections still set the floor.

Try `egress` as well. The snapshot size (`readBytes`) comes first with a swing of ×9.3, which confirms where
bandwidth work would pay off.

## Step 3: compare with two other products

```bash
npm run dev -- photos --metric egress
npm run dev -- chat --metric connections
```

These two workloads are invented, but plausible. The interesting lines, side by side:

| | Corkboard | Photo sharing | Team chat |
| --- | --- | --- | --- |
| Peak requests | 1,740/s | 34,800/s | 13,900/s |
| Peak egress | 29.9 MB/s | 6.94 GB/s | 60.2 MB/s |
| Stored with copies | 4.38 TB | 10.9 PB | 110 TB |
| Live connections | 100,000 | 0 | 1,000,000 |
| Servers | 10 | 117 | 85 |
| Limited by | connections | requests | connections |

Each product points to a different first investment. Photo sharing needs a CDN and object storage before anything
else: 6.94 GB/s is 55.6 Gbit/s, and no sensible design sends that through application servers. Chat needs a
connection tier that scales on its own. Corkboard needs a small version of the same.

## Step 4: change an assumption and predict first

`--set` overrides any input and can be repeated. Before you run each command, write down what you expect.

```bash
npm run dev -- corkboard --set concurrentShare=0.05
npm run dev -- corkboard --set recipientsPerWrite=100
npm run dev -- corkboard --set dau=5000000 --metric servers
```

::: details What happens, and why
**Half as many connected users:** servers drop from 10 to 7, and the limit changes from connections to requests:
`max(6 for requests, 5 for connections) + 1`. The crossover is at 72,000 connections, which is 6 servers × 20,000
× 60%.

**100 recipients per op:** deliveries rise to 116,000/s and egress from 29.9 to 52.1 MB/s. The server count stays
at 10, and that should make you suspicious. The model charges nothing for pushing a message. At 4,600 deliveries
per second that simplification is harmless. At 116,000 it is not, and you would add a third limit, such as
deliveries per server. **A model is good for a range, and part of your job is to know the range.**

**Five times the users:** 43 servers and 5,790 ops/s at peak. The fleet is easy to grow. The write rate is where a
single database primary becomes the next question.
:::

## Read the results

Three habits to take from this into real estimates:

- **Ask for the binding constraint, not for a total.** "10 servers" is trivia. "Limited by connections" is a
  design input: it says that gateways and API should scale separately.
- **Use ranges for inputs you guessed.** A swing of ×10 on op size and ×1 on peak factor tells you to serialize a
  few realistic ops this afternoon, and to stop debating the peak factor when the topic is storage.
- **Write down assumptions where the result is.** The report prints them under the numbers on purpose. A number
  separated from its assumptions gets quoted for years.

One caution: the ranking changes one input at a time. If two inputs move together, such as more users *and* more
people per board, the combined effect is larger than either bar.

## Exercises

### 1. Add a cache hit rate

Photo sharing needs 117 servers when every view reaches your origin. Add a function that takes the share of reads
answered by a CDN. How many servers remain at 90%, 95% and 99%?

::: details Solution
```ts
import { estimate } from './model.ts'
import type { Workload } from './model.ts'

export function withCache(w: Workload, hitRate: number) {
  if (hitRate < 0 || hitRate > 1) throw new RangeError('hitRate must be between 0 and 1')
  const users = estimate(w) // what users receive: unchanged by a cache
  const origin = estimate({ ...w, readsPerUserDay: w.readsPerUserDay * (1 - hitRate) })
  return { userEgress: users.egress, originQps: origin.peakQps, originEgress: origin.egress, servers: origin.servers }
}
```

| Hit rate | Origin requests, peak | Servers | Origin egress, peak |
| --- | --- | --- | --- |
| 0% | 34,800/s | 117 | 6.94 GB/s |
| 90% | 3,540/s | 13 | 694 MB/s |
| 95% | 1,810/s | 8 | 347 MB/s |
| 99% | 417/s | 3 | 69 MB/s |

Going from 95% to 99% sounds like 4%, but it divides origin reads by five. Watch the **miss** rate. Users still
receive 6.94 GB/s in every row, so the CDN bill does not shrink.
:::

### 2. When do we outgrow one database?

Add monthly growth, and find the first month in which one primary is too small, by writes or by size. Assume a
limit of 5,000 writes/s and 10 TB.

::: details Solution
```ts
import { estimate } from './model.ts'
import type { Workload } from './model.ts'

export interface DatabaseLimits { writesPerSecond: number; bytes: number }

/** First month in which one primary is too small, and why. Logical bytes: every replica holds them all. */
export function outgrows(w: Workload, monthlyGrowth: number, limits: DatabaseLimits, horizonMonths = 120) {
  let stored = 0
  for (let month = 0; month <= horizonMonths; month++) {
    const e = estimate({ ...w, dau: w.dau * (1 + monthlyGrowth) ** month })
    if (e.peakQps.writes > limits.writesPerSecond) return { month, reason: 'writes' as const }
    stored += e.storage.perDay * (365 / 12)
    if (stored > limits.bytes) return { month, reason: 'storage' as const }
  }
  return undefined
}
```

For Corkboard: month 30 at 5% growth a month, month 16 at 10%, month 9 at 20%. Writes are the reason each time.
By hand for 10%: 1,157 × 1.1ⁿ > 5,000 gives n = ln(4.32) ÷ ln(1.1) = 15.4, so month 16.

The useful output is not the month but the **lead time**. If [partitioning](/modules/07-data/04-partitioning)
takes your team six months, 10% growth means starting around month 10.
:::

### 3. Add monthly cost bands

Return a low and a high cost for servers, storage and egress. Which line is the largest?

::: details Solution
```ts
import type { Estimate } from './model.ts'

type Band = readonly [low: number, high: number]
export interface Prices { serverMonth: Band; storageGbMonth: Band; egressGb: Band }

export function monthlyCost(e: Estimate, p: Prices) {
  const GB = 1e9
  const quantity = {
    serverMonth: e.servers.total,
    storageGbMonth: e.storage.withCopies / GB,
    egressGb: (e.egress.average * 86_400 * 30) / GB, // average, not peak: you pay for bytes, not for rate
  }
  const band = (key: keyof Prices): Band => [quantity[key] * p[key][0], quantity[key] * p[key][1]]
  const parts = { servers: band('serverMonth'), storage: band('storageGbMonth'), egress: band('egressGb') }
  const sum = (i: 0 | 1) => Object.values(parts).reduce((total, b) => total + b[i], 0)
  return { ...parts, total: [sum(0), sum(1)] as Band }
}
```

With placeholder prices of 50 to 150 per server-month, 0.10 to 0.25 per GB-month and 0.01 to 0.09 per GB sent,
Corkboard costs about 1,100 to 4,000 a month: servers 500 to 1,500, storage 438 to 1,095, egress 155 to 1,393.
These are not quotes from any provider. Look up yours.

Notice that egress has the widest band: a price question, not an engineering question, decides whether it is the
smallest or nearly the largest line. When you price the photo workload, set `copies` to 1 first, because managed
object storage usually includes its redundancy in the price.
:::

### 4. Find the threshold

At how many recipients per op does live fan-out send more bytes than board snapshots? Write a function that finds
such a crossover for any input.

::: details Solution
```ts
/** Smallest x in [low, high] for which `flipped` is true. It must go from false to true once. */
export function crossover(low: number, high: number, flipped: (x: number) => boolean): number | undefined {
  if (flipped(low)) return low
  if (!flipped(high)) return undefined
  while (high - low > 1e-6 * high) {
    const middle = (low + high) / 2
    if (flipped(middle)) high = middle
    else low = middle
  }
  return high
}
```

```ts
const quiet = estimate({ ...w, recipientsPerWrite: 0 }).egress.peak
crossover(0, 1_000, (r) => estimate({ ...w, recipientsPerWrite: r }).egress.peak > 2 * quiet) // ≈ 125
```

By hand: 579 opens/s × 50,000 bytes = 1,157 ops/s × 200 bytes × r, so r = 125. A typical board has 4 recipients.
A board with 1,000 viewers is far past the threshold, which is a good reason to batch ops for large audiences.
:::

## Stretch goals

- Add a `deliveriesPerServer` limit and let `limitedBy` report three possible constraints.
- Replace the one-at-a-time ranking with a seeded Monte Carlo run: draw every input from its range 10,000 times and
  report the 10th, 50th and 90th percentile.
- Model a product you work on. Compare the estimate with its metrics, and find the input that was most wrong.

## What you practiced

- Turning product behavior into **rates, bytes and concurrency** with explicit units.
- Finding the **binding constraint** of a system.
- Using **sensitivity** to decide what to measure and what to stop discussing.
- Recognising where a model stops being valid.
