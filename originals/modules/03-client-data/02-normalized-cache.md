# Designing the client cache

> After this lesson you can choose between a query cache and a normalized entity cache, and specify its keys, staleness,
> invalidation, memory limits and hydration instead of inheriting a library's defaults.

## Why it matters

A user renames a project. The page title updates, the sidebar does not, and the search result shows the old name until a
reload. Somebody adds a third `invalidateQueries` call and closes the ticket. Next month a fourth screen shows project names.

The client cache is a **replica of server data**, and "which copies does this write affect?" is the question every cache has to
answer. Storing responses makes that question hard and everything else easy. Storing entities does the reverse.

## Two shapes

A **query cache** (TanStack Query, SWR, RTK Query) stores each response under the key of its request. The same project may exist in
six entries. A **normalized cache** (Apollo, Relay, urql with Graphcache, or your own) stores each entity once by type and id,
and each query as a list of references.

```ts
// Query cache: responses by request
{ '["projects"]':            [{ id: 7, name: 'Atlas', owner: { id: 1, name: 'Ada' } }, …],
  '["project",7]':           { id: 7, name: 'Atlas', owner: { id: 1, name: 'Ada' }, notes: […] } }

// Normalized: entities by identity, queries as references
{ entities: { 'Project:7': { id: 7, name: 'Atlas', owner: 'User:1' }, 'User:1': { id: 1, name: 'Ada' } },
  queries:  { projects: { ids: ['Project:7', …] }, 'project:7': { ids: ['Project:7'] } } }
```

| | Query cache | Normalized cache |
| --- | --- | --- |
| Rename one user shown in 6 results | Invalidate up to 6 keys, 6 refetches | 1 write, 0 refetches |
| Add an item that belongs in some lists | Invalidate the lists | **Still must decide which lists**, or invalidate them |
| A live event `{ id, changes }` | Find every entry that embeds it | Write the entity |
| Needs from the API | Nothing | Stable ids and types on everything |
| Partial data | Each response is complete | Two queries fetch different fields: is `phone` absent or not loaded? |
| Eviction | Drop the entry | Trace which entities are still referenced |

The second row is the one design discussions miss. Normalization solves **identity** ("this is the same project") and not
**membership** ("does it now belong in *open projects sorted by name*?"). To answer that, the client would need the server's
filter, its sort order and its permission rules. Unless you want to reimplement those, lists are invalidated in both designs.

So the default is a query cache. Move to a normalized one when the same entities appear in many views at once, updates arrive as
events per entity, or you need optimistic edits across views. A board, a chat client and an issue tracker qualify. A CRUD
back office does not.

## Keys and identity

A key must contain **everything that changes the answer**: resource, parameters, and often tenant and locale. Leave something out
and the wrong answer is served. Add something irrelevant, such as the current time, and the hit rate falls to zero.

- Build keys in one place (`keys.projects.list(filter)`), hierarchically, so that a prefix can invalidate a family.
- Normalize parameters: sort the object keys, drop defaults, trim strings.
- For entities, use `Type:id`. Ids that are unique only per type collide in a shared map, and entities without an id cannot be
  normalized: store them inside their parent.

A **version** on each entity (a number, or the sequence of its last change) is worth asking your backend for. With it, a late response
cannot overwrite newer data: keep the higher version. Without it, "last response wins", and responses do not arrive in the order the
server computed them.

## Staleness, deduplication, memory

Two durations are often confused. **Stale time** says how long data is used without asking again. **GC time** says how long
*unused* data stays in memory. In TanStack Query they are `staleTime` (default 0) and `gcTime` (default 5 minutes).

Choose stale time per resource by asking what a wrong value costs:

| Data | Stale time | Reason |
| --- | --- | --- |
| Country list | Infinity | Changes with a deploy |
| Project list | 30 to 60 s | A late rename costs nothing |
| Stock level on a product page | A few seconds | Checked again at checkout anyway |
| Anything pushed over a live channel | Infinity, while connected | The channel is the invalidation; refetch after a gap |

**Deduplicate** by key: components that mount together share one promise. This is single flight, the same protection a server cache
uses against a stampede ([caching](/modules/06-building-blocks/02-caching)). Twelve widgets that each
ask for the current user are 12 requests, or one.

**Memory** needs an estimate, not a guess. Take 2,000 entities of 1 KB JSON. That is 2 MB on the wire, and parsed objects usually
take a small multiple of that on the heap, so call it 5 to 10 MB. Harmless. An endless feed in a
tab that stays open for a week is not. Bound the number of entries or pages, and measure with a heap snapshot before you optimize.

In a normalized cache, dropping a query leaves orphans. Collect them by marking: walk from the mounted queries through the
references, and delete what was not reached. Run it when idle, not on every unmount, or Back will refetch everything.

## Invalidation

| Strategy | How | Good for | Fails when |
| --- | --- | --- | --- |
| **Time** | Stale after N seconds, refetch on focus | Everything, as the safety net | Users must see their own write now |
| **Key** | After a mutation, invalidate named keys | A few screens, one team | A new screen is added and nobody updates the mutation |
| **Tag** | Queries declare `provides: Project:7`, mutations `invalidates: Project:7` | Many screens; the dependency sits next to the query | The server changes something the client did not know about |
| **Entity write** | The mutation returns the changed entities; write them | Normalized stores | Membership and derived fields (counts, totals) |
| **Event** | The server pushes `project.updated` | Several users on the same data | The connection drops: needs a sequence number or a refetch |

Combine them: write the mutation's result, invalidate lists by tag, listen to events where people collaborate, and keep a time limit
under all of it, for the path somebody forgot.

## Pagination

Pages are where caches go wrong quietly. With offset paging, an insert at the top shifts every page, so page 2 repeats the last item
of page 1. Use cursors, store each list as an ordered set of ids, and decide:

- **Merging**: append the page's ids and drop ids already present. Entities are upserted, so an older page may refresh a newer item.
- **Refetching**: re-requesting 10 loaded pages one after the other at 100 ms each takes a second and may produce a mixture of old and new.
  Refetch the first page. If it does not connect to what you have, drop the rest.
- **Inserting locally**: put your own new item at the top even when the sort order says otherwise, or users think that it is lost.

## Subscriptions

One store with everything in it means every change can wake every component. **Selectors with stable identity** prevent this: a
component subscribes to a derived value and re-renders only if `Object.is` says that it changed. This works only if writes preserve the
identity of what did not change, which is **structural sharing**.

This is a complete, small normalized store with both properties:

```ts
type Entity = { id: string; version: number }
type Ref = `${string}:${string}`

export class EntityStore {
  #entities = new Map<Ref, Entity>()
  #lists = new Map<string, { refs: readonly Ref[]; fetchedAt: number }>()
  #listeners = new Set<() => void>()

  /** Store a response: entities once, the list as references. */
  writeList(key: string, type: string, items: readonly Entity[], now: number): void {
    for (const item of items) this.#upsert(`${type}:${item.id}`, item)
    this.#lists.set(key, { refs: items.map((i) => `${type}:${i.id}` as const), fetchedAt: now })
    this.#notify()
  }

  writeEntity(ref: Ref, entity: Entity): void {
    if (this.#upsert(ref, entity)) this.#notify()
  }

  get(ref: Ref): Entity | undefined {
    return this.#entities.get(ref)
  }

  isStale(key: string, staleMs: number, now: number): boolean {
    const list = this.#lists.get(key)
    return !list || now - list.fetchedAt > staleMs
  }

  /** Calls back only when the selected value changes. */
  watch<T>(select: (s: EntityStore) => T, onChange: (value: T) => void): () => void {
    let last = select(this)
    const check = () => {
      const next = select(this)
      if (!Object.is(next, last)) onChange((last = next))
    }
    this.#listeners.add(check)
    return () => this.#listeners.delete(check)
  }

  #upsert(ref: Ref, entity: Entity): boolean {
    const known = this.#entities.get(ref)
    if (known && known.version >= entity.version) return false // late or repeated: keep what we have
    this.#entities.set(ref, { ...known, ...entity })
    return true
  }
  #notify = () => this.#listeners.forEach((l) => l())
}
```

What it leaves out is the real cost: nested responses, garbage collection, partial entities (the version check drops a response that adds
fields at the same version), optimistic writes, persistence, devtools. Write your own only when
the replica *is* the product.

::: tip 🌉 Frontend bridge
The two shapes are the two sides of database modeling. A query cache is a set of **denormalized read models**: fast to read, duplicated,
and every write must find the copies. A normalized cache is third normal form with joins at render time. The server faces the
same choice in [modeling for access patterns](/modules/07-data/02-access-patterns).
:::

## Hydrating a cache from the server

With SSR, the data fetched on the server should seed the client cache. Otherwise the first paint is followed by a refetch of everything
on the page. Four details decide whether this helps:

1. **One cache per request on the server.** A module-level singleton is shared by all users of that process. This is a data leak.
2. **Carry the timestamp.** If the HTML was cached for 60 seconds, the data is 60 seconds old on arrival. Set `fetchedAt` to the server's
   fetch time, not to hydration time.
3. **You pay twice.** The content is in the HTML and again in the serialized cache: 40 KB of JSON doubles 40 KB of content before
   compression, and has to be parsed. Hydrate only what interactive parts read.
4. **Escape it.** JSON inside a `<script>` ends at the first `</script>` in user content. Escape `<` as `\u003c`.

<ArchDiagram
  title="Growing a client cache"
  :nodes="[
    { id: 'views', label: 'Views', icon: '🧩', col: 2, row: 1, kind: 'client', note: 'Components subscribe to selected values, not to the store as a whole.' },
    { id: 'queries', label: 'Query cache', icon: '🗂️', col: 2, row: 2.1, kind: 'data', note: 'Request key to result. Holds staleness and status. In stage 2 the result is a list of references.' },
    { id: 'entities', label: 'Entity table', icon: '🧬', col: 3.6, row: 2.1, kind: 'data', at: 2, note: 'Each entity once, by type and id, with a version so that late responses cannot win.' },
    { id: 'api', label: 'API', icon: '🖥️', col: 2, row: 3.3, kind: 'service', note: 'Returns nested responses. A normalizer splits them on the way in.' },
    { id: 'live', label: 'Live channel', icon: '📡', col: 3.6, row: 3.3, kind: 'async', at: 3, note: 'Pushes entity changes. While it is connected, polling is unnecessary. After a gap, refetch.' },
  ]"
  :edges="[
    { from: 'views', to: 'queries', label: 'useQuery(key)' },
    { from: 'queries', to: 'api', label: 'on miss or stale' },
    { from: 'queries', to: 'entities', label: 'refs', at: 2 },
    { from: 'views', to: 'entities', label: 'select(ref)', at: 2 },
    { from: 'live', to: 'entities', label: 'upsert', kind: 'async', at: 3 },
  ]"
  :stages="[
    { title: 'Query cache', say: 'Responses by key. Simple and honest. A write invalidates keys, and entities that appear twice are fetched twice.' },
    { title: 'Normalize', say: 'Entities move into one table. An edit is one write, visible everywhere. Lists still need invalidation.' },
    { title: 'Push', say: 'Events write entities directly. The cache is now a live replica, and gaps in the event stream become your problem.' },
  ]"
/>

::: info 📌 Corkboard
The board view uses a **normalized** store, for the event reason: every op names one note and a few fields, at a peak of 1,160 ops per
second across all boards. The numbers are small on one client, about 50 notes and 50 KB per board, so one or two open boards need no
eviction at all. The hard cap of 5,000 notes (about 5 MB at the same 1 KB per note) is what the renderer must be tested with.

The board *list* is an ordinary query with a stale time of 30 seconds. One application can use both.
:::

## Choosing

| Option | Choose it when | Avoid it when |
| --- | --- | --- |
| Query cache with key invalidation | The default for product UI | Every mutation invalidates a dozen keys |
| Query cache with tags | Many teams and screens over the same resources | Changes arrive per entity, many per second |
| Normalized cache from a GraphQL client | GraphQL with global ids | The schema has no stable ids, or REST only |
| Own normalized replica with a sequence | The product is a live, editable, shared data set | Anything a library already does for you |

## ▶ Walkthrough

<SequencePlayer
  title="One rename, three views"
  :actors="[
    { id: 'ui', label: 'Views', icon: '🧩' },
    { id: 'q', label: 'Queries', icon: '🗂️' },
    { id: 'e', label: 'Entities', icon: '🧬' },
    { id: 'api', label: 'API', icon: '🖥️' },
  ]"
  :steps="[
    { from: 'ui', to: 'q', label: 'projects list', say: 'The sidebar and the page both ask for the project list at the same moment.' },
    { from: 'q', to: 'api', label: 'one GET /projects', say: 'Both share one key, so the cache sends a single request.' },
    { from: 'api', to: 'q', label: 'nested response', kind: 'res', say: 'The response is nested, and the owner Ada appears in many of its projects.' },
    { from: 'q', to: 'e', label: 'upsert by id', say: 'The normalizer writes every project and every user once, and keeps the list as references.' },
    { from: 'ui', to: 'api', label: 'PATCH project 7', say: 'The user renames project seven on its detail page.' },
    { from: 'api', to: 'e', label: 'project 7, v13', kind: 'res', say: 'The mutation returns the changed entity with version thirteen. It is written once.' },
    { from: 'e', to: 'ui', label: '3 views update', kind: 'event', say: 'The title, the sidebar and the search result all select this entity, so all three change. No other row re-renders.' },
    { from: 'q', to: 'api', label: 'refetch sorted list', say: 'The list is sorted by name, so its order may be wrong now. Membership and order belong to the server, so the list is invalidated.' },
    { from: 'api', to: 'q', label: 'late: project 7, v12', kind: 'error', say: 'An older request answers last and still carries version twelve. Without versions this would bring the old name back.' },
    { label: 'v12 is older than v13: ignored', over: ['q', 'e'], say: 'The entity table keeps the higher version and drops the late one.' },
  ]"
/>

## Common pitfalls

::: warning Keys that omit an input
The key says `['orders']` and the function reads `tenantId` from a closure. Switching tenants shows the previous tenant's orders. Lint for
it: everything the fetch function reads must be in the key.
:::

::: warning Invalidate everything, always
`invalidateQueries()` without a key is correct and hides the design problem. Each mutation now refetches every mounted query.
:::

::: warning Normalizing what has no identity
Search snippets, aggregates and "price for this customer" depend on the query, not only on the entity. Written into the shared entity, the last
query wins and shows its values in all views. Keep such fields on the query result.
:::

## Quiz

<Quiz :questions="[
  { q: 'You add a normalized cache. Creating a task still does not show it in the &quot;Due this week&quot; list. Why?', options: ['The new entity lacks a version', 'Normalization handles identity, not which lists an entity belongs to', 'The list selector is not memoized', 'The GC time of the list is too short'], answer: 1, explain: 'The store knows the task exists. Whether it matches a server-side filter is a membership question, answered by invalidating the list or repeating the filter on the client.' },
  { q: 'An internal admin tool has 30 CRUD screens that rarely share entities. Which cache do you choose?', options: ['A normalized store, to be ready for growth', 'A global store with one slice per screen', 'No cache, fetch on every mount', 'A query cache with tag or key invalidation'], answer: 3, explain: 'There is little duplication for normalization to remove, and its costs start on day one. A query cache gives dedupe, staleness and invalidation at once.' },
  { q: 'SSR HTML is cached at the CDN for 5 minutes and carries a dehydrated cache. Stale time is 60 s. What must you check?', options: ['That the cache carries the time of the server fetch, so old data is refetched', 'That the client refetches everything on hydration', 'That GC time is longer than 5 minutes', 'That the CDN varies by cookie'], answer: 0, explain: 'If hydration stamps the data with the current time, five-minute-old data counts as fresh for another minute.' },
  { q: 'Live events keep your entities up to date and stale time is infinite. The laptop sleeps for an hour. What is the right reaction on wake?', options: ['Nothing, the channel reconnects by itself', 'Ask for the events since the last sequence number, or refetch', 'Set stale time to 30 seconds for all queries', 'Reload the page'], answer: 1, explain: 'Reconnecting delivers new events only. The gap must be filled explicitly, which is why event-driven invalidation needs a sequence number or a refetch.' },
]" />

## Key takeaways

- A client cache is a replica. Specify its **keys, staleness, invalidation and limits** as you would for a server cache.
- Query caches are the default. Normalize when entities are shared by many views, or when changes arrive per entity.
- Normalization solves identity, **not list membership**. Lists are still invalidated.
- Versions make writes order-independent, and structural sharing makes subscriptions cheap.
- Combine invalidation strategies, with a time limit as the safety net for the path somebody forgets.
- When hydrating: one cache per request, the real fetch time, escaped JSON, and only the data the client needs.
