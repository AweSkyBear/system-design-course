# Caching across the whole stack

> After this lesson you can say what a hit rate is worth, choose where a cache belongs, and design how it goes stale, fills
> and fails.

## Why it matters

A teammate proposes Redis because "the board list is slow". You already have an HTTP cache, a TanStack Query cache and a CDN. Will a fourth copy help,
or will it only give the "I renamed it and it still says the old name" bug one more place to hide?

Caching looks like a performance feature. It is a **consistency decision**: you accept answers that may be wrong for a while, and get speed and
capacity in return. Design the *while*.

## One request, seven caches

| Layer | Shared by | A hit costs | How you invalidate it |
| --- | --- | --- | --- |
| Client memory (query cache, store) | One tab | ~0 ms | You own it: invalidate after mutations or pushes |
| Browser HTTP cache, service worker | One user | Up to a few ms | You cannot reach it. Use new URLs or short TTLs |
| CDN | Everyone near the edge | 10–50 ms | Purge API, or new URLs |
| In-process on the server | One instance | Under 0.01 ms | Hard across instances, so use a TTL of seconds |
| Shared cache (Redis, Valkey, Memcached) | All instances | 0.5–1 ms | Delete the key |
| Precomputed data (materialized view, read model) | All queries | A query | Rebuild or update incrementally |
| Database buffer pool | All queries | Memory instead of disk | Automatic, always correct |

Read it from the top: closer to the user is faster, cheaper, and **harder to take back**. Read it from the bottom: the database already keeps hot
pages in memory, so "the database is slow" often means a missing index, and a cache would only hide that.

## Hit-rate arithmetic

The number that matters is not the hit rate. It is what gets through:

> origin load = request rate × (1 − hit rate)

| Hit rate | Load at 10,000 requests/s | Compared with 95% |
| --- | --- | --- |
| 0% | 10,000/s | 20× |
| 90% | 1,000/s | 2× |
| 95% | 500/s | 1× |
| 99% | 100/s | **5× less** |

Two consequences. First, going from 95% to 99% sounds like polish, and it cuts the database load five times. Second, and more
dangerous: with a 99% hit rate, the database sees 1% of the traffic and is sized for it. If the cache restarts empty, load jumps **100×**.
At that point the cache is not an optimization. It is part of your capacity, and you need a plan for losing it.

For latency, average = hit rate × hit time + (1 − hit rate) × miss time. With 1 ms hits and 50 ms misses (including the failed lookup), 95% gives
0.95 + 2.5 = 3.45 ms. The p99 is still a miss: **a cache improves the median, and rarely the tail**, until the hit
rate passes 99%.

What hit rate can you get? It depends on how skewed the traffic is and how long entries live. For one key, with a TTL, there is about one miss per
TTL window. A key read 100 times a minute with a 60-second TTL hits 99% of the time. A key read once an hour never does. Caches
work for the popular head, and long-tail traffic defeats them at any size you can afford.

## Reading and writing through a cache

| Pattern | How it works | Cost |
| --- | --- | --- |
| **Cache-aside** | The app looks in the cache, loads on a miss, stores the result. On a write: update the database, then delete the key | First reader pays; a small race can store an old value |
| Read-through | The same, but the cache library loads for you | The loading logic lives in the cache layer |
| Write-through | Writes go to cache and database together | Slower writes; caches data nobody reads |
| Write-behind | Write to the cache, flush to the database later | Fast, and it **loses acknowledged writes** if the cache dies |

Cache-aside is the default because its failure mode is mild: without the cache, you are slow but correct. Write-behind fits view counters and cursor
positions, and nothing a user would call "my work".

Why *delete* and not *update* the key on a write? Two concurrent writers can reach the database in one order and the cache in the
other, and the wrong value stays. Deletes can arrive in any order.

One race remains: a reader misses and reads the old row, a writer updates and deletes the key, then the slow reader stores its old value. It is rare, and it is
why every entry gets a **TTL even if you invalidate explicitly**. The TTL is the upper bound on every invalidation bug you have not found.

## Going stale on purpose

Ask for each kind of data: *who notices if this is old, and after how long?*

| Strategy | Staleness | Use it for |
| --- | --- | --- |
| TTL only | Up to the TTL | Data nobody edits interactively: rankings, public pages |
| TTL + delete on write | Milliseconds, TTL if a delete is lost | Records with one clear key |
| Versioned key (`board:42:v817`) | None: a new version is a new key | Immutable content, hashed assets, snapshots by `seq` |
| Tags or surrogate keys | Until the purge arrives | Pages composed of many records |
| Push invalidation | Delivery time of the event | Client caches with an open stream |

Versioned keys are the only strategy with no race. Whenever you can turn "the current X" into "X at version N", caching becomes easy, and the only thing
left to look up fresh is the small pointer to N.

**Add jitter to TTLs.** Keys stored together expire together. Shortening each TTL by a random 0–20% spreads the reload. In the lab, that cuts the peak
origin load in half.

::: tip 🌉 Frontend bridge
`staleTime` is a TTL, `invalidateQueries` is delete-on-write, a deduplicated `useQuery` is request coalescing, and showing cached data during a refetch is
stale-while-revalidate. The difference on the server is the blast radius. A bad entry in your query cache confuses one user. The same entry in a shared cache
confuses everybody, and under the wrong key it shows one customer another customer's data.
:::

## When caches fail

**Stampede.** A popular key expires. At 1,000 requests/s and 200 ms to rebuild, 200 requests miss before the first one finishes, and all of them run the
expensive query. Three defences:

- **Coalescing**: concurrent misses on one instance share one load. Ten instances still make ten loads, which is fine.
- **A short lock** in the shared cache: one load in total. Give it an expiry, because the holder can crash.
- **Stale-while-revalidate**: serve the old value while one request refreshes it. Best latency, slightly older data.

A minimal coalescer is a map of promises:

```ts
const inflight = new Map<string, Promise<unknown>>()

export function coalesce<T>(key: string, load: () => Promise<T>): Promise<T> {
  const running = inflight.get(key) as Promise<T> | undefined
  if (running) return running
  const started = load().finally(() => inflight.delete(key))
  inflight.set(key, started)
  return started
}
```

**Hot key.** One key gets more traffic than one cache node can serve. More nodes do not help, because the key lives on one of them. Put a small
in-process cache with a TTL of a few seconds in front: 20 instances then send at most 20 reads per TTL to the shared cache, whatever the traffic.

**Missing keys.** Requests for ids that do not exist miss every time and always reach the database. Cache the "not found" too (**negative
caching**), with a short TTL of seconds, and remove it when the record is created. Otherwise a new board is a 404 for its creator.

**Full memory.** Something must be evicted. **LRU** drops what was unused for longest and adapts quickly, but a crawler reading a million cold pages
flushes it. **LFU** keeps what is frequently used and resists scans, but must age its counts or it hoards last week's favourites. Start with LRU, and
compare on your own traffic. A steady stream of evictions with a falling hit rate means the cache is too small or caching the wrong thing.

## What not to cache

- **Decisions that must be current**: permissions, balances, stock at checkout. If you cache them, use seconds, and re-check at the moment of the write.
- **Personal data under a shared key.** The key must contain everything the response depends on: user or tenant, locale, role. If it is personal, keep
  it out of the CDN (`Cache-Control: private` or `no-store`).
- **Errors, by accident.** One failed load must not become 60 seconds of failure for everyone.
- **What is already fast.** A 1 ms primary-key lookup behind a 0.7 ms cache lookup is a new bug for no gain.

::: info 📌 Corkboard
Board opens peak at 580/s, each reading a snapshot of about 50 KB: 29 MB/s, and well within reach of one PostgreSQL primary. So version one has **no
shared cache**. If opens grow 10×, cache snapshots under a versioned key, `board:{id}:snap:{seq}`: a snapshot at a given `seq` never
changes, so nothing needs invalidating. The client then replays newer ops from the log. The **role check is never cached with the snapshot**; it runs
on every request, so a removed member loses access at once.
:::

## Choosing

| Option | Choose it when | Avoid it when |
| --- | --- | --- |
| No new cache | An index or a smaller query fixes it | You measured, and the same reads repeat |
| Client cache | One user revisits the same data | Others change it and nothing pushes updates |
| CDN | The same response serves many users | The response varies per user |
| In-process cache | Small, hot, tolerates seconds of staleness | Instances must agree |
| Shared cache | Expensive results reused across instances | It would become the only copy of the data |
| Precomputed read model | The query is always slow, for everyone | Freshness must be exact |

## ▶ Walkthrough

<SequencePlayer
  title="A hot key expires: stale-while-revalidate with coalescing"
  :actors="[
    { id: 'a', label: 'User A', icon: '👩' },
    { id: 'b', label: 'User B', icon: '🧑' },
    { id: 'api', label: 'API', icon: '🖥️' },
    { id: 'cache', label: 'Cache', icon: '🧠' },
    { id: 'db', label: 'Database', icon: '🐘' },
  ]"
  :steps="[
    { from: 'a', to: 'api', label: 'GET /popular', say: 'A popular page. Its cache entry became stale a moment ago.' },
    { from: 'api', to: 'cache', label: 'get popular', say: 'The API asks the shared cache.' },
    { from: 'cache', to: 'api', label: 'stale, 61 s old', kind: 'res', say: 'The entry is past its fresh time, but inside the window in which old data is acceptable.' },
    { from: 'api', to: 'a', label: '200 old copy', kind: 'res', say: 'User A gets an answer at cache speed. Nobody waits for the database.' },
    { from: 'api', to: 'db', label: 'reload', kind: 'event', say: 'In the background, one reload starts. It takes 200 milliseconds.' },
    { from: 'b', to: 'api', label: 'GET /popular', say: 'User B arrives during the reload, along with 200 others.' },
    { from: 'api', to: 'api', label: 'already loading', kind: 'self', say: 'The API finds the running reload in its map of promises and does not start another.' },
    { from: 'api', to: 'b', label: '200 old copy', kind: 'res', say: 'User B also gets the old copy immediately.' },
    { from: 'db', to: 'api', label: 'fresh rows', kind: 'res', say: 'The reload finishes. One query served everyone.' },
    { from: 'api', to: 'cache', label: 'set, TTL + jitter', say: 'The fresh value is stored with a slightly random lifetime, so it does not expire together with its neighbours.' },
  ]"
/>

## 🎬 Watch

<VideoEmbed id="dGAgxozNWFE" title="Cache Systems Every Developer Should Know" author="ByteByteGo" />

## Common pitfalls

::: warning The cache you cannot turn off
If a cold cache means an outage, you have a dependency without a fallback. Test an empty cache before production does. Limit concurrent loads, so that a
cold start is slow instead of fatal.
:::

::: warning Trusting the hit rate alone
In the lab's stampede, the hit rate stays at 98% while 200 identical queries hit the database at once. Watch origin concurrency and p99 next to it, and
split hit rate by key family.
:::

::: warning Stacking TTLs
Sixty seconds in the CDN on top of 60 in Redis and 60 in the client is up to three minutes of staleness. Add the layers up before you promise "updates within a minute".
:::

## Quiz

<Quiz :questions="[
  { q: 'Your cache hit rate rises from 90% to 98%. What happens to the database load?', options: ['It falls by 8%', 'It falls by about half', 'It falls to a fifth', 'It stays the same, only latency changes'], answer: 2, explain: 'Misses go from 10% to 2% of requests, which is five times fewer.' },
  { q: 'After a write you must keep a cached record correct under concurrent writers. What do you do?', options: ['Write the new value to the cache, then the database', 'Update the database, then delete the cache key', 'Update both in parallel to shorten the race', 'Delete the cache key, then update the database'], answer: 1, explain: 'Deletes are safe in any order. Deleting first lets a reader put the old row back before the write commits.' },
  { q: 'One celebrity profile overloads a single node of your cache cluster. What helps most?', options: ['A few seconds of in-process caching per instance', 'Doubling the number of cache nodes', 'Switching eviction from LRU to LFU', 'A longer TTL on the shared entry'], answer: 0, explain: 'The key lives on one node however many you add. A small tier in front turns thousands of reads per second into a few per instance.' },
  { q: 'Which cache key is safe for a board list that depends on the user, their role and the locale?', options: ['<code>boards</code> with a 5-second TTL', '<code>boards:{locale}</code>, purged on role change', '<code>boards:{role}:{locale}</code>', '<code>boards:{userId}:{locale}</code>, deleted on role change'], answer: 3, explain: 'The list depends on the user, so the user must be in the key. A short TTL limits how long a leak lasts, not whether it happens.' },
]" />

## Key takeaways

- Origin load is **1 − hit rate**. From 95% to 99% is 5× less, and losing a 99% cache is 100× more.
- Closer to the user is faster and harder to take back. Pick the layer by who shares the data and how you invalidate it.
- Default to **cache-aside**: write the database, delete the key, and always set a TTL with jitter.
- **Versioned keys** have no invalidation race. Look for ways to make cached data immutable.
- Plan for stampedes, hot keys, missing keys and an empty cache before you need to.
