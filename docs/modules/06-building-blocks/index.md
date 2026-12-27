# Module 06 · Building Blocks

> Know the standard boxes well enough to choose them, size them and connect them, and to say when not to add one.

## What you'll learn

- How load turns into **latency**: Little's law, the queueing curve, and why a server at 95% is not "a bit slower" than one
  at 80%.
- How to **scale out**: what makes a service stateless, how load balancers choose, and which parts refuse to scale.
- **Caching** as arithmetic: what a hit rate means for the database, how entries go stale, and how caches fail.
- When work belongs in a **queue**, when in a **log**, and when a database table will do.
- Moving **bytes** past your servers: object storage, direct uploads, CDNs and what egress costs.
- **Search** as derived data: what an inverted index does, and how to keep a second copy of your data honest.

## Why it matters for frontend developers

You meet these boxes every day from the outside. The spinner that appears only on Monday morning is a queueing curve. "I
renamed it and the search still shows the old name" is an index that lags. "The new logo shows for me but not for the
customer" is a CDN cache key.

Adding a box is easy. Each one also brings a new way to be stale, a new thing to run out of, and a new
failure your UI has to express. After this module you should be able to look at a diagram with nine boxes and ask, for each
one, which number justifies it.

## Lessons

| # | Lesson | In one line |
| --- | --- | --- |
| 1 | [Scaling out & load balancing](/modules/06-building-blocks/01-scaling-load-balancing) | Utilization against latency, stateless services, balancing algorithms |
| 2 | [Caching across the whole stack](/modules/06-building-blocks/02-caching) | Hit-rate arithmetic, invalidation, stampedes, hot keys |
| 3 | [Queues, logs & streams](/modules/06-building-blocks/03-queues-streams) | Delivery guarantees, ordering, lag, and honest async UX |
| 4 | [Object storage, uploads & CDNs](/modules/06-building-blocks/04-blobs-cdn) | Presigned uploads, cache keys, egress cost, user content |
| 5 | [Search & derived data](/modules/06-building-blocks/05-search) | Inverted indexes, the dual-write problem, reindexing |
| Lab | [A cache simulator](/modules/06-building-blocks/lab) | Eviction policies, latency and stampedes in virtual time |

## Prerequisites

- [Back-of-the-envelope estimation](/modules/01-method/03-estimation). Every lesson here starts from requests per second
  and bytes.
- [The delivery path](/modules/04-performance/02-delivery) helps for lesson 4.
- [Real-time at scale](/modules/05-apis-realtime/04-realtime-fanout) helps for the gateway examples, but is not required.

## The lab

You'll run a **trace-driven cache simulator**. It replays 200,000 seeded requests against FIFO, LRU and LFU, shows the hit rate at
which an origin tips from 1 ms to several seconds, and then lets one hot key expire so you can compare doing nothing,
request coalescing and stale-while-revalidate. The exercises add TTL jitter, a scan-resistant policy and a two-tier cache.
