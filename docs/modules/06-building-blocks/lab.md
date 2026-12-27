# Lab: a cache simulator

> Replay seeded traffic through a cache in virtual time, and learn to predict what a cache size, an eviction
> policy, a TTL or a stampede defence will do before you deploy it.

## Goal

By the end you will have seen, in numbers:

- LRU beaten by LFU on stable traffic, and LFU collapse when popularity moves.
- A 14-point difference in hit rate turn a 3.6-second median into 1 ms.
- One expired key cause about 200 simultaneous loads, and two ways to make that one.
- Thousands of keys expire together, and why the average load tells you nothing about it.

<LabLink lab="06-cache-simulator" />

## The model

```
trace (seeded) ──▶ cache (policy, capacity, TTL) ──miss──▶ origin (20 workers + a queue)
                         ▲                                        │
                         └────────── fill when the load ends ─────┘
```

Three details make it behave like a real system:

- **A fill is visible only when its load finishes.** Requests that arrive in between are misses too. That gap *is*
  the stampede.
- **The origin has a fixed number of workers.** Extra loads wait in line, so misses become latency.
- **Time is virtual.** A 100-second trace replays in well under a second and gives the same answer every time.

## Step 1: choose a policy

```bash
cd labs/06-cache-simulator
npm run policies
```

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
```

**Read the results.** Skewed popularity makes small caches useful: holding 1% of the keys answers 29% of the
requests. It also makes them saturate: going from 20% to 50% of the keys costs 2.5 times the memory for 17 points.

The second table is the argument against choosing a policy from the first. Plain LFU never forgets, so yesterday's
hot keys keep their high counts and today's are evicted at once. Real LFU implementations age their counters for this
reason. LRU adapts, but a crawler that reads 2,000 cold keys flushes a 1,000-entry LRU cache completely.

## Step 2: turn hit rate into latency

```bash
npm run latency
```

```
3. Hit rate becomes latency (LRU, 2,000 requests/s, origin capacity 1,000 loads/s)

  cache holds  hit rate  origin load        p50        p99
  -----------  --------  -----------  ---------  ---------
  1% of keys      24.7%      1,507/s  23,679 ms  50,344 ms
  5% of keys      43.8%      1,125/s   3,614 ms  12,319 ms
  10% of keys     57.4%        852/s     1.0 ms    78.3 ms
  20% of keys     68.4%        634/s     1.0 ms    69.9 ms
  50% of keys     85.5%        291/s     1.0 ms    54.5 ms
```

**Read the results.** The origin can do 20 workers ÷ 20 ms = 1,000 loads per second. The hit rate that keeps you
below that at 2,000 requests per second is 50%. The rows on either side of it are different systems, not slightly
different speeds.

In the 5% row the origin is asked for 1,125 loads/s and completes 1,000. The surplus of about 125/s builds up over
the 100-second trace to about 12,500 waiting loads, and draining those takes about 12.5 s. That is the p99. Run a longer
trace and it gets worse: above capacity there is no steady state.

One more effect: the 1% row has a hit rate of 24.7% here and 29.1% in step 1. Same trace, same policy. The overloaded
origin delivers fills so late that more requests miss in the meantime. Overload feeds itself.

## Step 3: cause and cure a stampede

```bash
npm run stampede
```

```
4. Stampede: one hot key, 1,000 requests/s, TTL 10 s, 200 ms to load, 20 workers, 60 s

  strategy                instances  loads  peak queue  hit rate     p99       max  oldest data
  ----------------------  ---------  -----  ----------  --------  ------  --------  -----------
  none                            1    996         218     98.3%  753 ms  2,021 ms       10.0 s
  coalescing                      1      6           1     98.0%  100 ms    201 ms       10.0 s
  coalescing                     10     60          10     97.9%  107 ms    201 ms       10.0 s
  stale-while-revalidate          1      6           1     99.6%  1.0 ms    201 ms       10.2 s
  stale-while-revalidate         10     60          10     99.6%  1.0 ms    201 ms       10.2 s
```

**Read the results.**

- With no protection, each expiry causes 1,000 requests/s × 0.2 s ≈ 200 identical loads. Twenty workers need ten
  rounds of 200 ms for them, hence the 2-second maximum.
- The **hit rate barely changes**, and is even slightly better without protection. A dashboard that shows only hit
  rate would call this system healthy. Look at origin concurrency and p99 instead. (The late duplicate loads keep
  renewing the TTL, so there are 5 expiries rather than 6.)
- Coalescing is per instance, so ten instances produce ten loads. That is usually good enough; a shared lock
  brings it to one at the cost of another failure mode.
- Stale-while-revalidate costs 0.2 s of extra age and removes the wait for everyone but the first visitor.

## Step 4: synchronized expiry

```bash
npm run expiry
```

```
5. Synchronized expiry: 5,000 keys warmed together, TTL 30 s, 2,000 requests/s, 120 s

  TTL              hit rate  avg origin load  peak origin load     p99
  ---------------  --------  ---------------  ----------------  ------
  30 s, no jitter     93.4%            125/s           1,644/s  539 ms
```

The average load is 12.5% of capacity and the peak is 164%. No single key is hot here, so coalescing (which is on)
cannot help. Exercise 1 fixes it.

## Step 5: run the tests

```bash
npm test
```

```
ℹ tests 25
ℹ pass 25
ℹ fail 0
```

Start with `a fill becomes visible when the load finishes, not when it starts` in `test/simulate.test.ts`. It is the
smallest description of the whole model.

## Exercises

### 1. Add TTL jitter

Add a `jitter` option to `Cache` so that each TTL is shortened by a random share, and measure 10%, 20% and 50% in
`synchronizedExpiry`. Predict the 50% result first.

::: details Solution
In `CacheOptions` add `jitter?: number` and `random?: () => number`, then in `set`:

```ts
const { capacity, policy, ttlMs = Infinity, staleMs = 0, jitter = 0, random = () => 0 } = this.#options
const freshUntil = now + ttlMs * (1 - jitter * random())
```

Pass `random: createRandom(9)` so the run stays repeatable. Observed:

| Jitter | Average load | Peak load | p99 |
| --- | --- | --- | --- |
| none | 125/s | 1,644/s | 539 ms |
| 10% | 134/s | 1,129/s | 22.8 ms |
| 20% | 152/s | 803/s | 21.0 ms |
| 50% | 181/s | 348/s | 21.0 ms |

With 50% jitter, 5,000 expiries spread over 15 s, about 333 per second, which predicts the peak well. The cost is a
slightly higher average, because the mean TTL is shorter.
:::

### 2. Make it scan resistant

Write a segmented LRU: new keys enter a *probation* segment, and only a second access moves them to a *protected*
one. Evict from probation first. Compare it with table 2.

::: details Solution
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

With `slru(800)` in the 1,000-entry cache: 56.6% stable, 45.6% with a moving hot set, 56.6% with the crawler. It
matches LFU where LFU is good and stays within two points of LRU where LFU fails. Avoiding the worst case is why
production caches use variations of this idea.
:::

### 3. Add an in-process tier

Put a small LRU with a 5-second TTL inside each of 10 instances, in front of a shared cache of 4,000 entries with a 60-second
TTL. Which load does it reduce?

::: details Solution
```ts
const INSTANCES = 10
const trace = zipfTrace({ requests: 200_000, keys: 20_000, skew: 0.9, ratePerSecond: 2_000, seed: 42 })

for (const l1Size of [0, 50, 200, 1_000]) {
  const l2 = new Cache({ capacity: 4_000, policy: lru(), ttlMs: 60_000 })
  const l1 = Array.from({ length: INSTANCES }, () =>
    new Cache({ capacity: Math.max(1, l1Size), policy: lru(), ttlMs: 5_000 }))
  let l1Hits = 0
  let l2Hits = 0
  trace.forEach(({ key, at }, i) => {
    const near = l1[i % INSTANCES]!
    if (l1Size && near.get(key, at) === 'hit') return void l1Hits++
    if (l2.get(key, at) === 'hit') l2Hits++
    else l2.set(key, at)
    near.set(key, at)
  })
  const share = (n: number) => `${((n / trace.length) * 100).toFixed(1)}%`
  console.log(`L1 ${l1Size}: L1 hits ${share(l1Hits)}, L2 hits ${share(l2Hits)}, origin ${share(trace.length - l1Hits - l2Hits)}`)
}
```

```
L1 0: L1 hits 0.0%, L2 hits 67.7%, origin 32.3%
L1 50: L1 hits 16.2%, L2 hits 51.4%, origin 32.3%
L1 200: L1 hits 28.3%, L2 hits 39.4%, origin 32.3%
L1 1000: L1 hits 37.3%, L2 hits 30.1%, origin 32.6%
```

Origin load does not improve: whatever the small tier holds, the shared one held already. What drops is traffic to
the shared cache, and with it the hot-key problem. The price is up to 5 more seconds of staleness, different on each
instance. With 1,000 entries the origin does slightly *more* work, because the shared LRU no longer sees the hits on
popular keys and evicts some of them.
:::

## Stretch goals

- Make LFU age: halve every count after each 10,000 hits. How close does it get to LRU in the moving row?
- Add a fourth strategy, a shared lock across instances, and then let the lock holder crash. What do the others do?
- Record a real trace, such as the URLs in an access log, and replay it instead of Zipf.

## What you practiced

- Predicting origin load from hit rate, and latency from origin capacity.
- Judging an eviction policy by its worst traffic, not its best.
- Recognising the two stampedes, one hot key and many synchronized keys, and matching each to its cure.
- Separating what a cache tier saves: network trips, shared-cache load or database load.
