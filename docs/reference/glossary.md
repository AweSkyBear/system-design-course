# Glossary

107 terms, in one or two sentences each. Every entry links to the lesson that explains it.

## A

- **[ABR (adaptive bitrate)](/modules/12-fullstack-cases/06-video-streaming)**: The player picks a video quality per segment from measured bandwidth and buffer level.
- **[Admission control](/modules/09-reliability/02-failure-overload)**: Deciding at the door whether to accept work, before spending resources on it.
- **[ADR](/modules/01-method/05-diagrams-adrs)**: Architecture decision record: one short page with context, decision and consequences.
- **[At-least-once delivery](/modules/06-building-blocks/03-queues-streams)**: Messages are redelivered until acknowledged, so consumers must tolerate duplicates.

## B

- **[Backpressure](/modules/05-apis-realtime/04-realtime-fanout)**: A slow consumer telling its producer to slow down, instead of buffering without limit.
- **[BFF](/modules/05-apis-realtime/02-bff-gateway)**: Backend for frontend: a server layer shaped for one client and usually owned by its team.
- **[Blast radius](/modules/09-reliability/02-failure-overload)**: How much stops working when one part fails.
- **[Bulkhead](/modules/09-reliability/02-failure-overload)**: Isolating resources so one failing dependency cannot use them all.
- **[Burn rate](/modules/09-reliability/01-slos)**: How fast an error budget is being spent compared with the planned pace.

## C

- **[C4 model](/modules/01-method/05-diagrams-adrs)**: Diagrams at four zoom levels: context, containers, components, code.
- **[Cache key](/modules/06-building-blocks/04-blobs-cdn)**: Everything that distinguishes one cached response from another. Too little leaks data, too much kills the hit rate.
- **[Cache-aside](/modules/06-building-blocks/02-caching)**: The application reads the cache, falls back to the source and fills the cache.
- **[CAP](/modules/08-distributed/01-consistency)**: During a network partition, a system must give up either linearizability or availability.
- **[Cardinality](/modules/09-reliability/04-observability-cost)**: The number of distinct values of a field, or of label combinations on a metric.
- **[Causal consistency](/modules/08-distributed/01-consistency)**: Effects are never seen before their causes. Unrelated events may be seen in any order.
- **[CDC](/modules/06-building-blocks/05-search)**: Change data capture: turning a database's change log into a stream of events.
- **[CDN](/modules/06-building-blocks/04-blobs-cdn)**: Servers near users that cache content.
- **[Circuit breaker](/modules/09-reliability/02-failure-overload)**: Stops calling a failing dependency for a while, so callers fail fast and it can recover.
- **[Compensation](/modules/08-distributed/04-idempotency-sagas)**: A new action that undoes the business effect of an earlier one, as in a refund.
- **[Consensus](/modules/08-distributed/03-coordination)**: Getting several machines to agree on one value or one order, despite failures.
- **[Consistent hashing](/modules/07-data/04-partitioning)**: Mapping keys to nodes so that adding or removing a node moves only a small share of keys.
- **[Core Web Vitals](/modules/04-performance/01-budgets-vitals)**: LCP, INP and CLS: loading, responsiveness and visual stability on real devices.
- **[CQRS](/modules/07-data/02-access-patterns)**: Separate models for writing and reading, often with the read side updated later.
- **[CRDT](/modules/11-frontend-cases/04-collaborative-editor)**: A data type whose concurrent changes merge to the same result in any order, without a coordinator.
- **[CSP](/modules/10-security/01-threat-modeling)**: Content Security Policy: a header limiting what a page may load and run.
- **[Cursor pagination](/modules/05-apis-realtime/01-api-contracts)**: Continuing a list from the last item seen instead of skipping a number of rows.

## D

- **[Deadline propagation](/modules/09-reliability/02-failure-overload)**: Passing the remaining time budget along, so no one works on a request that has already expired.
- **[Denormalization](/modules/07-data/02-access-patterns)**: Storing data redundantly so that a frequent read becomes cheap.
- **[Derived data](/modules/06-building-blocks/05-search)**: Anything you could rebuild from the source of truth: caches, indexes, feeds.
- **[Design token](/modules/02-frontend-architecture/04-design-systems)**: A named design decision, such as a colour role, shared by design and code.
- **[DLQ](/modules/06-building-blocks/03-queues-streams)**: Dead-letter queue: where messages go after failing too often.
- **[Downsampling](/modules/11-frontend-cases/05-live-dashboard)**: Reducing a series to fewer points while keeping its visible shape.
- **[Dual write](/modules/08-distributed/04-idempotency-sagas)**: Writing to two systems without a shared transaction. Sooner or later they disagree.

## E

- **[Error budget](/modules/09-reliability/01-slos)**: The unreliability an SLO allows. Spend it on change.
- **[Eventual consistency](/modules/08-distributed/01-consistency)**: If writes stop, all copies become equal. It promises nothing about when.
- **[Expand/contract](/modules/14-interviews-reviews/04-evolving-systems)**: Changing a schema in compatible steps: add, migrate, then remove.

## F

- **[Fan-out](/modules/05-apis-realtime/04-realtime-fanout)**: One event becoming many deliveries or many calls.
- **[Fan-out on write](/modules/12-fullstack-cases/02-news-feed)**: Copying a post into each follower's feed when it is published.
- **[Fencing token](/modules/08-distributed/03-coordination)**: An increasing number issued with a lock, so storage can reject a holder whose lock has expired.
- **[Full jitter](/modules/09-reliability/02-failure-overload)**: Waiting a random time between zero and the backoff limit, so clients do not retry together.

## G

- **[Goodput](/modules/09-reliability/02-failure-overload)**: Work completed in time to be useful, as opposed to all work attempted.

## H

- **[Hot partition](/modules/07-data/04-partitioning)**: One shard receiving far more traffic than the others.
- **[Hydration](/modules/02-frontend-architecture/01-rendering-strategies)**: Attaching client behaviour to server-rendered HTML.

## I

- **[Idempotency key](/modules/08-distributed/04-idempotency-sagas)**: A client-generated id that lets a server recognize a repeated request.
- **[INP](/modules/04-performance/01-budgets-vitals)**: Interaction to Next Paint: how long the page takes to show a response to input.
- **[Inverted index](/modules/06-building-blocks/05-search)**: A map from each term to the documents that contain it.
- **[Islands](/modules/02-frontend-architecture/01-rendering-strategies)**: Mostly static HTML with small, independently hydrated interactive parts.

## K

- **[Keyset pagination](/modules/07-data/02-access-patterns)**: Cursor pagination implemented as an indexed range condition.

## L

- **[Lamport clock](/modules/08-distributed/02-time-order-ids)**: A counter that orders events consistently with cause and effect.
- **[Lease](/modules/08-distributed/03-coordination)**: A lock that expires by itself.
- **[Linearizability](/modules/08-distributed/01-consistency)**: Every operation appears to happen at one instant, so reads always see the latest completed write.
- **[Little's law](/modules/01-method/03-estimation)**: Items in a system equal arrival rate multiplied by time spent inside.
- **[Load shedding](/modules/09-reliability/02-failure-overload)**: Rejecting some requests early to serve the rest well.
- **[Local-first](/modules/03-client-data/04-offline-sync)**: The device holds the primary copy, and sync happens when it can.
- **[LSM tree](/modules/07-data/01-choosing-a-database)**: Storage that buffers writes and merges sorted files later. Good for heavy writes.
- **[LWW](/modules/03-client-data/04-offline-sync)**: Last writer wins: keep one of two concurrent writes and silently drop the other.

## M

- **[Metastable failure](/modules/09-reliability/02-failure-overload)**: An outage that sustains itself after its trigger is gone, often through retries.
- **[Modular monolith](/modules/02-frontend-architecture/02-boundaries)**: One deployable application with strictly enforced internal boundaries.
- **[Module federation](/modules/02-frontend-architecture/03-micro-frontends)**: Loading separately built modules, and their shared dependencies, at runtime.
- **[Monotonic reads](/modules/07-data/03-replication)**: Once you have seen a value, you never see an older one.

## N

- **[Noisy neighbour](/modules/10-security/03-authorization-tenancy)**: One tenant's load degrading the service for others.
- **[Normalized cache](/modules/03-client-data/02-normalized-cache)**: A client cache that stores each entity once and refers to it by id.

## O

- **[Offline outbox](/modules/03-client-data/04-offline-sync)**: A durable local queue of writes that are waiting to be sent.
- **[Optimistic UI](/modules/03-client-data/03-optimistic-ui)**: Showing the expected result before the server confirms it.
- **[Origin shield](/modules/06-building-blocks/04-blobs-cdn)**: One extra cache layer that collapses misses from many edge locations.
- **[OT](/modules/11-frontend-cases/04-collaborative-editor)**: Operational transformation: adjusting concurrent operations so they can be applied in different orders.
- **[Outbox](/modules/08-distributed/04-idempotency-sagas)**: Saving an event in the same transaction as the change it describes, and publishing it afterwards.

## P

- **[p99](/modules/06-building-blocks/01-scaling-load-balancing)**: The value that 99% of measurements stay under.
- **[PACELC](/modules/08-distributed/01-consistency)**: If partitioned, choose availability or consistency. Else, choose latency or consistency.
- **[Performance budget](/modules/04-performance/01-budgets-vitals)**: A limit on size or time that a build or release must respect.
- **[PKCE](/modules/10-security/02-auth-architecture)**: A proof that the app finishing an OAuth sign-in is the one that started it.
- **[Presigned URL](/modules/06-building-blocks/04-blobs-cdn)**: A temporary link that lets a client upload to or download from storage directly.
- **[Prompt injection](/modules/13-ai-systems/03-agents-tools)**: Text in the input that makes a model follow someone else's instructions.

## Q

- **[Quorum](/modules/08-distributed/01-consistency)**: The number of replicas that must take part in a read or a write.

## R

- **[RAG](/modules/13-ai-systems/02-rag)**: Retrieval-augmented generation: fetching relevant sources and giving them to the model.
- **[Read model](/modules/07-data/02-access-patterns)**: A copy of data arranged for a specific query.
- **[Read-your-writes](/modules/07-data/03-replication)**: After you save something, you always see it.
- **[ReBAC](/modules/10-security/03-authorization-tenancy)**: Authorization based on relations, such as "editor of the folder that contains this file".
- **[Rebase](/modules/03-client-data/03-optimistic-ui)**: Reapplying pending local changes on top of newly confirmed state.
- **[Replication lag](/modules/07-data/03-replication)**: How far a replica is behind its leader.
- **[Retry budget](/modules/09-reliability/02-failure-overload)**: A cap on retries as a share of normal traffic.
- **[RPO](/modules/09-reliability/03-multi-region)**: Recovery point objective: how much recent data you may lose in a disaster.
- **[RTO](/modules/09-reliability/03-multi-region)**: Recovery time objective: how long recovery may take.
- **[RUM](/modules/04-performance/04-rum)**: Real-user monitoring: performance measured in users' browsers.

## S

- **[Saga](/modules/08-distributed/04-idempotency-sagas)**: A business transaction made of local steps with compensations.
- **[Seat hold](/modules/12-fullstack-cases/05-ticket-booking)**: A reservation that expires unless it is confirmed.
- **[Semantic cache](/modules/13-ai-systems/04-cost-quality-safety)**: Reusing a model's answer for a question with similar meaning. Useful and risky.
- **[Server-Sent Events](/modules/05-apis-realtime/03-realtime-channels)**: A one-way stream from server to browser over plain HTTP, with built-in reconnect.
- **[Shard](/modules/07-data/04-partitioning)**: A partition of the data that lives on its own node.
- **[SLI, SLO, SLA](/modules/09-reliability/01-slos)**: What you measure, the target you set for it, and what you promise by contract.
- **[Snapshot](/modules/07-data/02-access-patterns)**: A saved state that makes replaying the whole history unnecessary.
- **[Split brain](/modules/07-data/03-replication)**: Two nodes that both believe they are the leader.
- **[Stale-while-revalidate](/modules/06-building-blocks/02-caching)**: Serve the old value now and refresh it in the background.
- **[Stampede](/modules/06-building-blocks/02-caching)**: Many requests rebuilding the same expired cache entry at once.
- **[Strangler fig](/modules/14-interviews-reviews/04-evolving-systems)**: Replacing an old system piece by piece behind a stable entry point.
- **[Streaming SSR](/modules/02-frontend-architecture/01-rendering-strategies)**: Sending HTML in parts as the server finishes them.
- **[STRIDE](/modules/10-security/01-threat-modeling)**: Six threat categories: spoofing, tampering, repudiation, information disclosure, denial of service, elevation of privilege.

## T

- **[Tail latency](/modules/05-apis-realtime/02-bff-gateway)**: The slowest few percent of requests. With enough parallel calls, everybody meets them.
- **[Thundering herd](/modules/05-apis-realtime/04-realtime-fanout)**: Many clients acting at the same moment, for example reconnecting after a deploy.
- **[Time to first token](/modules/13-ai-systems/01-streaming-chat)**: How long until a model's answer starts to appear.
- **[Two-way door](/modules/01-method/04-tradeoffs)**: A decision you can cheaply reverse.

## U

- **[UUIDv7](/modules/08-distributed/02-time-order-ids)**: A UUID that begins with a timestamp, so new values sort roughly by time.

## V

- **[Vector clock](/modules/08-distributed/02-time-order-ids)**: One counter per node, which reveals whether two events were concurrent.
- **[Virtual node](/modules/07-data/04-partitioning)**: One of many positions a server occupies on a hash ring, to even out load.
- **[Virtualization](/modules/04-performance/03-runtime)**: Rendering only the visible part of a long list.
- **[Visibility timeout](/modules/06-building-blocks/03-queues-streams)**: How long a queue hides a message while a worker processes it.

## W

- **[Write amplification](/modules/07-data/01-choosing-a-database)**: Bytes physically written per byte of data the application wrote.
