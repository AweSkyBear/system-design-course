# Lab 06: a cache simulator

Full guide: `docs/modules/06-building-blocks/lab.md`.

## Goal

Replay seeded traffic through a cache in virtual time and see how eviction policy, cache size, TTLs and
stampede protection change hit rate, origin load and p50/p99 latency.

## Run it

```bash
npm run dev         # all five tables, a few seconds
npm run policies    # tables 1 and 2
npm run latency     # table 3
npm run stampede    # table 4
npm run expiry      # table 5
npm test
npm run typecheck
```

Observed output (identical on every machine, because the traffic is seeded):

```
1. Hit rate by cache size (20,000 keys, Zipf 0.9)

  cache holds   FIFO    LRU    LFU
  -----------  -----  -----  -----
  1% of keys   25.4%  29.1%  40.1%
  5% of keys   43.4%  47.8%  56.5%
  10% of keys  53.0%  57.5%  64.7%
  20% of keys  64.1%  68.4%  73.4%
  50% of keys  82.2%  85.5%  86.7%

2. Hit rate by traffic shape (cache holds 5% of keys)

  traffic                        FIFO    LRU    LFU
  ----------------------------  -----  -----  -----
  stable popularity             43.4%  47.8%  56.5%
  hot set moves 10 times        43.0%  47.1%  13.7%
  crawler every 5,000 requests  41.4%  44.6%  56.7%

3. Hit rate becomes latency (LRU, 2,000 requests/s, origin capacity 1,000 loads/s)

  cache holds  hit rate  origin load        p50        p99
  -----------  --------  -----------  ---------  ---------
  1% of keys      24.7%      1,507/s  23,679 ms  50,344 ms
  5% of keys      43.8%      1,125/s   3,614 ms  12,319 ms
  10% of keys     57.4%        852/s     1.0 ms    78.3 ms
  20% of keys     68.4%        634/s     1.0 ms    69.9 ms
  50% of keys     85.5%        291/s     1.0 ms    54.5 ms

4. Stampede: one hot key, 1,000 requests/s, TTL 10 s, 200 ms to load, 20 workers, 60 s

  strategy                instances  loads  peak queue  hit rate     p99       max  oldest data
  ----------------------  ---------  -----  ----------  --------  ------  --------  -----------
  none                            1    996         218     98.3%  753 ms  2,021 ms       10.0 s
  coalescing                      1      6           1     98.0%  100 ms    201 ms       10.0 s
  coalescing                     10     60          10     97.9%  107 ms    201 ms       10.0 s
  stale-while-revalidate          1      6           1     99.6%  1.0 ms    201 ms       10.2 s
  stale-while-revalidate         10     60          10     99.6%  1.0 ms    201 ms       10.2 s

5. Synchronized expiry: 5,000 keys warmed together, TTL 30 s, 2,000 requests/s, 120 s

  TTL              hit rate  avg origin load  peak origin load     p99
  ---------------  --------  ---------------  ----------------  ------
  30 s, no jitter     93.4%            125/s           1,644/s  539 ms
```

## Code tour

| File | What it does |
| --- | --- |
| `src/random.ts`, `src/workload.ts` | Seeded PRNG; Zipf, shifting, crawler and hot-key traces |
| `src/policies.ts` | FIFO, LRU and LFU behind one `EvictionPolicy` interface |
| `src/cache.ts` | Capacity, TTL and stale window on top of a policy |
| `src/origin.ts` | A pool of workers with a queue, which is where bad latency comes from |
| `src/simulate.ts` | The virtual-time loop: apply finished loads, look up, load or join, record |
| `src/scenarios.ts` | The parameters behind each table: change them here |

## Exercises

1. **TTL jitter.** Add `jitter` and `random` options to `Cache` and flatten the peak in table 5.
2. **Scan resistance.** Add a segmented LRU to `src/policies.ts` that survives both the crawler and the moving hot set.
3. **Two tiers.** Give each of 10 instances a small in-process cache in front of the shared one. How much
   shared-cache traffic disappears, and how much origin load?

<details>
<summary>Solution 1: jitter</summary>

In `CacheOptions` add `jitter?: number` and `random?: () => number`, then in `set`:

```ts
const { capacity, policy, ttlMs = Infinity, staleMs = 0, jitter = 0, random = () => 0 } = this.#options
const freshUntil = now + ttlMs * (1 - jitter * random())
```

Pass `random: createRandom(9)` in `synchronizedExpiry`. Observed peak origin load: 1,644/s without jitter,
1,129/s with 10%, 803/s with 20%, 348/s with 50%. p99 falls from 539 ms to 21 ms at 20%.
</details>

<details>
<summary>Solution 2: segmented LRU</summary>

```ts
export function slru(protectedCapacity: number): EvictionPolicy {
  const probation = new Set<Key>()
  const safe = new Set<Key>()
  const oldest = (set: Set<Key>) => set.values().next().value
  return {
    inserted: (key) => void probation.add(key),
    hit(key) {
      if (!safe.delete(key)) probation.delete(key)
      safe.add(key)
      if (safe.size <= protectedCapacity) return
      const demoted = oldest(safe)!
      safe.delete(demoted)
      probation.add(demoted) // back on probation as the most recent entry, not evicted
    },
    removed(key) {
      if (!probation.delete(key)) safe.delete(key)
    },
    victim: () => (oldest(probation) ?? oldest(safe))!,
  }
}
```

With `slru(800)` in a 1,000-entry cache: 56.6% on stable traffic, 45.6% when the hot set moves, 56.6% with the
crawler. Close to the best policy in every row.
</details>

<details>
<summary>Solution 3: two tiers</summary>

The full program is in the course page. With 200 entries per instance and a 5 s TTL, the shared cache answers
39.4% of requests instead of 67.7%, while origin load stays at 32.3%. The first tier saves network trips and
protects the shared cache from hot keys; it does not save the database.
</details>

## Troubleshooting

- **`Unknown file extension ".ts"`**: you are on an old Node. Use Node 24 or newer.
- **`tsc` is not found**: run `npm install` once in the course root.
- **Your numbers differ from the tables**: a parameter or seed in `src/scenarios.ts` was changed.
