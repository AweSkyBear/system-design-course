# SPEC — Module 06: Building Blocks

Parent: [../../../SPEC.md](../../../SPEC.md) · Authoring rules: [../../SPEC.md](../../SPEC.md) · Labs: [../../../labs/SPEC.md](../../../labs/SPEC.md)

## Objectives
Know the standard boxes well enough to choose, size and connect them, and to say when not to add one.

## Lessons
| File | Must cover |
| --- | --- |
| `01-scaling-load-balancing.md` | Vertical first; stateless services; L4 vs L7; round robin, least connections, power of two choices, hashing; health checks; percentiles, Little's law, utilization vs latency (queueing curve, M/M/1 intuition with numbers); autoscaling lag; what does not scale out. |
| `02-caching.md` | Every layer from client memory to DB buffer; hit-rate arithmetic (DB load = misses; 95%→99% is 5× less); cache-aside, read/write-through, write-behind; TTL + jitter; invalidation strategies; stampede (coalescing, locks, SWR); hot keys; negative caching; what never to cache; eviction LRU/LFU. |
| `03-queues-streams.md` | Work queue vs log vs pub/sub; delivery guarantees; ordering and partitions; consumer groups; visibility timeout, retries, DLQ, poison messages; lag as the key metric; backpressure; sync vs async UX (202 + status, progress); when a DB table is enough. |
| `04-blobs-cdn.md` | Object storage vs DB; direct uploads with presigned URLs, multipart/resumable; processing pipeline; CDN: cache keys, TTL, purge vs versioned URLs, origin shield, signed URLs; image transformation; egress cost arithmetic; security of user content (separate origin). |
| `05-search.md` | Inverted index idea; when Postgres full-text is enough; dedicated engines; derived data and keeping it in sync (dual write problem → outbox/CDC); relevance basics, typo tolerance, facets; reindexing with aliases; eventual consistency in the UI; vector search pointer to module 13. |

## Lab `labs/06-cache-simulator`
Trace-driven simulator with virtual time: LRU, LFU, FIFO, TTL; Zipf workload generator with seed; reports hit rate, origin load,
p50/p99 latency. A stampede scenario comparing none / coalescing / stale-while-revalidate. Tables printed by `npm run dev`.
Tests on policies and stampede counts. Exercises: TTL jitter; scan resistance (segmented LRU or TinyLFU-lite); two-tier cache.
