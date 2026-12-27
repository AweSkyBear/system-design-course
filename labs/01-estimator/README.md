# Lab 01 · A capacity model in code

Terse version of the [lab page](../../docs/modules/01-method/lab.md).

## Goal

Turn a workload (users, actions, sizes, peak) into rates, storage, egress, connections and servers, then ask
which guess the answer depends on. Pure functions, no dependencies, same output on every machine.

## Run it

Node 24 or newer, after one `npm install` in the course root.

```bash
npm run dev                                          # all three workloads
npm run dev -- corkboard --metric servers            # rank inputs by effect on servers
npm run dev -- corkboard --set dau=5000000           # override any input, repeatable
npm test
npm run typecheck
```

Real output of `npm run dev -- corkboard --metric servers`:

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

Metrics: `peakQps`, `storage`, `egress`, `deliveries`, `connections`, `servers`.

## Code tour

| File | What to read it for |
| --- | --- |
| `src/model.ts` | `estimate(workload, server)`: every formula, in base units |
| `src/workloads.ts` | Corkboard, photo sharing and chat, with written assumptions and plausible ranges |
| `src/sensitivity.ts` | Moves one input at a time across its range and ranks the swing |
| `src/format.ts`, `src/report.ts` | Units and presentation, kept out of the model |
| `test/estimator.test.ts` | Locks the canonical Corkboard numbers |

Photo sharing and chat are invented workloads. The server limits (500 requests/s, 20,000 connections) are
assumptions too: replace them with your own load-test results.

## Exercises

### 1. Add a cache hit rate

How many photo-sharing servers remain if a CDN answers 90%, 95% or 99% of reads?

<details><summary>Solution</summary>

`src/cached.ts`:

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

Servers go from 117 to 13 (90%), 8 (95%) and 3 (99%). User egress does not change; origin egress does.

</details>

### 2. When do we outgrow one database?

Add monthly growth and find the first month in which one primary is too small.

<details><summary>Solution</summary>

`src/growth.ts`:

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

With assumed limits of 5,000 writes/s and 10 TB, Corkboard outgrows one primary in month 30 at 5% monthly
growth, month 16 at 10% and month 9 at 20%. Writes are the reason each time.

</details>

### 3. Add monthly cost bands

Return a low and a high monthly cost, and find the largest line.

<details><summary>Solution</summary>

`src/cost.ts`:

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

With placeholder prices of 50–150 per server-month, 0.10–0.25 per GB-month and 0.01–0.09 per GB of egress,
Corkboard costs about 1,100–4,000 a month. Replace the prices with your provider's. Managed object storage
prices usually include redundancy: set `copies: 1` before pricing photos.

</details>

### 4. Find the threshold

At how many recipients per op does live fan-out send more bytes than board snapshots?

<details><summary>Solution</summary>

`src/crossover.ts`:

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

By hand: 579 opens/s × 50,000 bytes = 1,157 ops/s × 200 bytes × r, so r = 125.

</details>

## Troubleshooting

| Symptom | Cause |
| --- | --- |
| `ERR_UNKNOWN_FILE_EXTENSION` for `.ts` | Node is older than 24: check `node --version` |
| `concurrentShare is a fraction of DAU` | Use `0.1`, not `10`, for 10% |
| `tsc` not found | Run `npm install` in the course root |
| Flags are ignored | Put `--` between `npm run dev` and the flags, or call `node src/main.ts` directly |
