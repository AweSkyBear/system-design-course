# Decision guides

Defaults for common situations, with links to the lessons that explain the trade-offs. When two options would both
work, choose the one that is easier to undo.

## How should this route render?

| Situation | Default |
| --- | --- |
| Same content for everyone, changes on publish | **Static**, revalidated on change |
| Public, must load fast, mostly shared with a few personal parts | **Static or cached shell** with streamed or client-loaded holes |
| Personal and content-first (order page, inbox) | **Streaming SSR** |
| Behind login, long sessions, highly interactive (editor, board) | **Client rendering** with a light server-rendered shell |

Read: [Rendering strategies](/modules/02-frontend-architecture/01-rendering-strategies)

## Do we need micro-frontends?

| Situation | Default |
| --- | --- |
| One to three teams, one release train that works | **Modular monolith** with [enforced boundaries](/modules/02-frontend-architecture/02-boundaries) |
| Many teams block each other's releases, and domains are clearly separate | **Micro-frontends** by route or domain |
| Untrusted or third-party UI inside your app | **Sandboxed iframe** with a message contract |
| Teams want different frameworks because they like them | **No** |

Read: [Micro-frontends](/modules/02-frontend-architecture/03-micro-frontends)

## Where does this state live?

| Kind of data | Default home |
| --- | --- |
| Owned by the server | **Query or entity cache**, never copied into a global store |
| Filters, tabs, selection that someone may share or reload | **The URL** |
| Used by one component tree | **Local state** |
| Drafts and unsent writes that must survive a crash | **IndexedDB** ([offline & sync](/modules/03-client-data/04-offline-sync)) |
| Same entity shown in many places and edited often | **Normalized cache** ([client cache](/modules/03-client-data/02-normalized-cache)) |

Read: [A taxonomy of state](/modules/03-client-data/01-state-taxonomy)

## Which real-time channel?

| Situation | Default |
| --- | --- |
| Minutes of staleness are fine | **Polling**, or refetch on focus |
| Server to browser: notifications, live boards, token streams | **SSE** plus ordinary `POST` |
| Frequent, low-latency messages both ways: games, dense collaboration | **WebSocket** |
| Audio, video, peer-to-peer | **WebRTC** |
| The app is closed | **Web push** ([notifications](/modules/12-fullstack-cases/04-notifications)) |

Read: [Choosing a real-time channel](/modules/05-apis-realtime/03-realtime-channels)

## Which API style?

| Situation | Default |
| --- | --- |
| Public or partner API, clients you do not control | **REST** with an OpenAPI description |
| Many different screens over a connected domain, several client teams | **GraphQL**, with cost limits |
| One TypeScript team owns both ends | **Typed RPC** |
| Service to service | **gRPC** or plain HTTP |
| Screens need data from many services | **BFF** owned by the frontend team ([BFFs](/modules/05-apis-realtime/02-bff-gateway)) |

Read: [API styles & contracts](/modules/05-apis-realtime/01-api-contracts)

## Which data store?

| Access pattern | Default |
| --- | --- |
| Almost anything at the start | **PostgreSQL** |
| Huge key-based volume with simple queries | **Key-value or wide-column** store |
| Aggregations over billions of rows | **Columnar** store, fed from the primary |
| Ranked, typo-tolerant text search at scale | **Search engine** as derived data ([search](/modules/06-building-blocks/05-search)) |
| Files and media | **Object storage** behind a CDN ([blobs](/modules/06-building-blocks/04-blobs-cdn)) |
| Sessions, counters, rate limits | **In-memory store** such as Redis |

Read: [Choosing a database](/modules/07-data/01-choosing-a-database)

## The database is too slow. What next?

Work down the list and stop as soon as the problem is solved.

1. Fix the query and the index. [Access patterns](/modules/07-data/02-access-patterns)
2. Cache or precompute the hot reads. [Caching](/modules/06-building-blocks/02-caching)
3. Move slow or bursty work to a queue. [Queues](/modules/06-building-blocks/03-queues-streams)
4. Use a bigger machine. It is often cheaper than the engineering time.
5. Add read replicas, if reads are the problem and lag is acceptable. [Replication](/modules/07-data/03-replication)
6. Partition or shard, if writes or data size are the problem. [Partitioning](/modules/07-data/04-partitioning)

## Queue, log or pub/sub?

| Need | Default |
| --- | --- |
| Each job done by one worker | **Work queue** (a database table is fine at first) |
| Several consumers, replay, ordering per key | **Log** |
| Tell whoever is connected right now | **Pub/sub** ([fan-out](/modules/05-apis-realtime/04-realtime-fanout)) |

Read: [Queues, logs & streams](/modules/06-building-blocks/03-queues-streams)

## How consistent must it be?

| Operation | Weakest acceptable |
| --- | --- |
| Seat booking, unique username, balance check | **Linearizable** on one record |
| Seeing your own edit after saving | **Read-your-writes** ([replication](/modules/07-data/03-replication)) |
| Replies appear after the message they answer | **Causal** |
| Like counts, presence, analytics | **Eventual** |

Read: [Consistency models](/modules/08-distributed/01-consistency)

## How should conflicts resolve?

| Situation | Default |
| --- | --- |
| Independent fields on an object | **Last writer wins per field**, in server order ([sync](/modules/03-client-data/04-offline-sync)) |
| A form where silent loss is unacceptable | **Version check**, then show the conflict ([optimistic UI](/modules/03-client-data/03-optimistic-ui)) |
| Several people typing in the same text | **CRDT or OT**, preferably an existing library ([editor](/modules/11-frontend-cases/04-collaborative-editor)) |
| Money and inventory | **No merging**: a transaction with constraints ([ticketing](/modules/12-fullstack-cases/05-ticket-booking)) |

## How should the browser authenticate?

| Situation | Default |
| --- | --- |
| Your own web app | **`HttpOnly` cookie session** through a BFF |
| Sign in with a company or social account | **OIDC code flow with PKCE**, ending in the same session |
| Third parties calling your API | **OAuth** access tokens with scopes |
| Sharing single objects with people and groups | **Relationship-based** checks ([authorization](/modules/10-security/03-authorization-tenancy)) |

Read: [Auth architecture](/modules/10-security/02-auth-architecture)

## One region or several?

| Situation | Default |
| --- | --- |
| Most products | **One region, several zones**, tested backups elsewhere, CDN in front |
| A regional outage costs more than a standby | **Active-passive** |
| Residency rules, or users far apart who write a lot | **Home region** per tenant |

Read: [Multi-region](/modules/09-reliability/03-multi-region)

## Should this be an AI feature?

| Situation | Default |
| --- | --- |
| The answer is in your data and has one correct form | **Search or a query**, not a model |
| Answers must be grounded in private or changing documents | **Retrieval** with citations and permission checks ([RAG](/modules/13-ai-systems/02-rag)) |
| The steps are known in advance | **A fixed workflow** with model calls inside |
| The steps depend on what is found along the way | **An agent** with tools, limits and approvals ([agents](/modules/13-ai-systems/03-agents-tools)) |
