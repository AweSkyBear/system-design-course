# Cheat sheets & numbers

## The seven steps

| Step | You leave it with |
| --- | --- |
| 1. Clarify scope | 3 to 5 features in, a list of things out |
| 2. Set the numbers | Requests/s, data size, latency and availability goals |
| 3. Define the contract | API and data model |
| 4. Draw the simplest system that works | One diagram, one request traced through it |
| 5. Find what breaks first | The named bottleneck or failure |
| 6. Deepen one or two parts | Mechanism, cost, alternative |
| 7. State trade-offs and next steps | What you gave up, what you would do at 10× |

Full version: [The seven-step method](/modules/01-method/01-framework). Timing for interviews:
[The 45-minute interview](/modules/14-interviews-reviews/01-the-interview).

## Numbers worth remembering

Orders of magnitude, not benchmarks. They tell you which options are even plausible.

| Operation | Roughly |
| --- | --- |
| Main memory access | 100 ns |
| Random read from an SSD | 100 µs |
| Round trip inside a data centre or zone | 0.5 ms |
| In-memory cache lookup over the network | 0.5–1 ms |
| Indexed query by primary key | 1–5 ms |
| Round trip across a continent | 30–70 ms |
| Round trip across an ocean | 80–200 ms |
| One frame at 60 fps | 16.7 ms |
| Feels instant to a person | under 100 ms |

| Capacity per node, before you measure | Order of magnitude |
| --- | --- |
| Simple requests on one app server | 1,000s per second |
| Simple indexed queries on one relational database | 1,000s to low 10,000s per second |
| Operations on an in-memory store | 100,000 per second |
| Idle connections on one gateway | 10,000s to 100,000s |

## Powers of ten

| Per day | Per second |
| --- | --- |
| 86,400 | 1 |
| 1 million | about 12 |
| 100 million | about 1,160 |
| 1 billion | about 11,600 |

Shortcut: a day has about 10⁵ seconds, so **divide the daily count by 100,000** and round up a little.

| Items × size | Total |
| --- | --- |
| 1 million × 1 KB | 1 GB |
| 1 million × 1 MB | 1 TB |
| 1 billion × 1 KB | 1 TB |

## Formulas

| What | Formula |
| --- | --- |
| Average rate | daily active users × actions per user ÷ 86,400 |
| Peak rate | average × peak factor (3 to 10; 5 if you know nothing) |
| Storage | writes per day × size × days kept × copies |
| Bandwidth | requests per second × response size |
| Concurrency (Little's law) | arrival rate × time in system |
| Origin load behind a cache | request rate × (1 − hit rate) |
| Queueing delay (one server, random arrivals) | service time × utilization ÷ (1 − utilization) |
| Any of *n* parallel calls is slow | 1 − (1 − p)ⁿ |
| All of *n* required dependencies are up | a₁ × a₂ × … × aₙ |
| At least one of *n* independent copies is up | 1 − (1 − a)ⁿ |
| Retry amplification | attempts per layer, to the power of layers |

Two results that surprise people: raising a hit rate from 95% to 99% cuts origin load **5×**, and with 100 parallel
calls that are each slow 1% of the time, **63%** of pages hit at least one slow call.

## Availability

| Target | Allowed downtime per 30 days | Per year |
| --- | --- | --- |
| 99% | 7.2 h | 3.65 days |
| 99.9% | 43 min | 8.8 h |
| 99.95% | 22 min | 4.4 h |
| 99.99% | 4.3 min | 53 min |
| 99.999% | 26 s | 5.3 min |

## Core Web Vitals

Measured at the 75th percentile of real page views.

| Metric | Good | What usually drives it |
| --- | --- | --- |
| LCP | 2.5 s or less | TTFB, resource discovery and priority, render-blocking code |
| INP | 200 ms or less | Long tasks, expensive renders, large DOM |
| CLS | 0.1 or less | Media without dimensions, late content, font swaps |

## Delivery guarantees

| Guarantee | What can happen | You need |
| --- | --- | --- |
| At most once | Messages get lost | Nothing, if loss is fine (cursors, metrics) |
| At least once | Messages repeat | Idempotent consumers |
| Exactly-once *effect* | Neither is visible | At-least-once delivery plus deduplication by id |

## IDs

| ID | Sortable by time | Client can create it | Watch out for |
| --- | --- | --- | --- |
| Auto-increment | Roughly | No | Reveals volume, easy to enumerate |
| UUIDv4 | No | Yes | Random inserts hurt B-tree locality |
| UUIDv7, ULID | Roughly | Yes | Reveals creation time |
| Snowflake | Roughly | No | Needs machine ids and sane clocks |
| Per-entity sequence | Exactly, per entity | No | Writes to one entity are serialized |

## Caching headers

| Asset | Header |
| --- | --- |
| Hashed JS, CSS, images | `Cache-Control: public, max-age=31536000, immutable` |
| HTML | `Cache-Control: no-cache` (stored, but revalidated) |
| Shared API response | `Cache-Control: public, s-maxage=60, stale-while-revalidate=300` |
| Sensitive personal data | `Cache-Control: no-store` |

## Questions to ask of every arrow

1. Is it synchronous? Who is waiting?
2. What is the timeout, and who retries?
3. What if it happens twice, or out of order?
4. What if the other side is slow rather than down?
5. What does the user see in each case?
6. Who is allowed to call it?

## Design review checklist

- The problem and the non-goals fit in one paragraph.
- Load, data size and latency targets are written as numbers, with assumptions.
- Every box has a reason, and at least one box was considered and left out.
- The data model answers the top queries.
- Retries are safe, and partial failure has a designed UI state.
- Old clients keep working after the change.
- Trust boundaries and permission checks are marked.
- There is a way to see that it works, and a way to turn it off.
- Rollout and rollback are described.
- The main alternative is there, with the reason it lost.
