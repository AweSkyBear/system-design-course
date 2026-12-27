# Search & derived data

> After this lesson you can decide when your database is enough for search, keep a separate index in sync without losing
> updates, and design a search UI that copes with an index that runs slightly behind.

## Why it matters

You ship board search as `WHERE title ILIKE '%road%'`. It works in review. Six months later it takes two seconds, "raodmap" finds nothing, and the
board called "Roadmap" is on page three, below forty boards that mention roads.

Somebody proposes a search engine. That solves all three problems and creates a new one: from now on there are **two copies** of every board title, and users will find the moments when they differ.
This lesson is about search, and about the general pattern behind it, **derived data**.

## Turning the question around

A normal table answers "which words are in this board?". Search asks the reverse: "which boards contain this word?" An **inverted index** stores that answer in advance:

| Term | Boards (posting list) |
| --- | --- |
| `road` | 7, 42 |
| `roadmap` | 42, 58, 91 |
| `q3` | 42, 91, 107 |

The query "roadmap q3" looks up two short lists and intersects them: 42 and 91. It never reads the other ten million boards. `ILIKE '%road%'` has to look at each row, because a B-tree is sorted by the
*beginning* of the value and a leading wildcard has none.

The interesting part is what happens before the lookup. **Analysis** turns text into terms: split into words, lowercase, remove accents, reduce "planning" and "plans" to a stem. Query and document must go through
compatible analysis, or they never meet. Most "search is broken" reports are analysis bugs: `C++` becomes `c`, a product code is split at its hyphen, or a German compound is never split.

## What makes results good

**Relevance** in most engines starts with BM25, which scores a document higher when it contains the term more often, when the term is rare overall, and when the field is short. Then you add what you
know about the product: a title match counts more than a body match, and a board you opened yesterday beats a stranger's. For search *inside* an app, **recency and ownership usually matter more** than text scoring.

**Typo tolerance** matches terms within a small edit distance, usually one or two. It is expensive and creates noise on short words ("cat" is one edit from "car"), so allow one typo from about four or five letters and two from about eight.

**Prefix search** serves results while typing. It needs its own index structure or an engine built for it. The client side is a case study of its own: [Design an autocomplete](/modules/11-frontend-cases/01-autocomplete).

**Facets** ("Owner: Ana (12)") count matches per category for the current query. They are cheap in a search engine and painful in SQL, and they are often the feature that justifies the engine.

Measure instead of arguing. Collect 50 real queries with the result each should find, and check how often it is in the top three. Log searches with zero results and searches with no click.

## Postgres first

Postgres has real full-text search, and it is enough more often than people expect:

```sql
ALTER TABLE boards ADD COLUMN search tsvector
  GENERATED ALWAYS AS (to_tsvector('english', title)) STORED;
CREATE INDEX boards_search ON boards USING gin (search);

SELECT b.id, b.title
FROM boards b
JOIN board_members m ON m.board_id = b.id AND m.user_id = $1
WHERE b.search @@ websearch_to_tsquery('english', $2)
ORDER BY ts_rank(b.search, websearch_to_tsquery('english', $2)) DESC
LIMIT 20;
```

The `pg_trgm` extension adds typo tolerance and makes `ILIKE '%road%'` use an index. The strongest argument is not speed. The index changes **in the same transaction** as the row, so it is never
stale, and permissions are a join.

The rough limits: up to a few million modest documents, search is not your main traffic, and simple ranking is acceptable. Ranking is the first thing to hurt, because `ts_rank` must read every match before it can sort.

A **dedicated engine** (Elasticsearch, OpenSearch, Typesense, Meilisearch, or a hosted one) wins with facets on every query, strong typo and language support, relevance that a team tunes, or search
load that disturbs the primary database. In exchange you run a second stateful system and own its synchronization.

::: tip 🌉 Frontend bridge
A search index is a memoized selector over the database: computed from the source, shaped for one kind of read, never edited by hand. The rule you follow with `useMemo` holds here as well. If it cannot be
thrown away and recomputed, it is not derived. It is a second source of truth, and one day the two will disagree.
:::

## Keeping two copies honest

The obvious code is wrong:

```ts
await db.updateBoard(id, { title })
await search.index(id, { title }) // the process can die on this line
```

This is the **dual-write problem**. If the second call fails, the index is wrong until someone edits that board again. Swapping the lines does not help, and retrying in memory does not survive a crash. Even without failures,
two concurrent edits can reach the database as A, B and the index as B, A, and then the old title wins *permanently*.

The fix is to write once and derive the rest from what was committed:

| Approach | How it works | Trade-off |
| --- | --- | --- |
| **Outbox table** | The same transaction writes the row and a "board 42 changed" record. A relay sends it on | Simple and explicit; you own the relay |
| **Change data capture (CDC)** | A tool reads the database's replication log | No application code; more infrastructure, tied to your table layout |
| Periodic scan by `updated_at` | A job copies recent changes every minute | Easiest; misses deletes and rows that commit late |
| Rebuild every night | Recompute everything | Very robust; up to a day stale |

All of them deliver **at least once** and possibly out of order, so the indexer must cope. Send only the id, let the indexer read the *current* row and write the whole document. Repeats are then harmless. Add the row's
version, and have the engine reject older ones, so a slow worker cannot overwrite a newer document. [Idempotency, outbox & sagas](/modules/08-distributed/04-idempotency-sagas) covers the relay in detail.

Keep a nightly comparison of counts and a sample of documents, however good the pipeline is. Derived data drifts, and it is better that you find out first.

### Rebuilding without downtime

You will change the analyzer or add a field, and most such changes need a complete rebuild. Point the application at an **alias** instead of an index:

1. Create `boards_v2` with the new mapping.
2. Send live changes to both `v1` and `v2`.
3. Backfill `v2` from the database. Versions keep the backfill from overwriting newer changes.
4. Compare counts and run your 50 test queries against both.
5. Move the alias from `v1` to `v2` in one atomic step. Keep `v1` for a day as your rollback.

At 5,000 documents/s, ten million boards take 2,000 seconds, about 33 minutes. Know this number for your system. It is also your recovery time if the index is lost.

## The UI on top of a late index

Freshness has two parts: the pipeline delay, and the engine's own refresh interval (one second by default in Elasticsearch). Two seconds in total is typical and fine for *other people's* changes. It is not fine for your
own: you create "Launch plan", search for it, and it does not exist.

- **Do not route "my things" through search.** The board list after creating a board comes from the database.
- **Merge local knowledge.** The client knows what this user just created or renamed. Add matching recent items on top.
- **Expect dead results.** A result may point to something deleted a second ago. Handle that 404 with "This board no longer exists" and remove the row.
- **Fetch the display data fresh.** Let the search return ids and load titles from the source. It costs a query, and stale names disappear.

**Permissions** need more care than freshness. Filter *inside* the query by an indexed list of allowed teams or users. Filtering afterwards breaks page sizes and leaks through counts: "3 results, 0 shown" says something exists. And because
the index is late, re-check access when a result is opened.

::: info 📌 Corkboard
Board titles and members are searched in **Postgres**: users search among the dozens or hundreds of boards they belong to, so the membership join shrinks the problem before text matching starts. Searching *note content* across
ten million boards would justify an engine, fed from the `ops` log, which is already an ordered change stream. `seq` is the document version, so stale updates are rejected without extra work.
:::

Searching by *meaning* ("boards about hiring" finding "interview pipeline") uses vectors and has its own trade-offs. That is in [Retrieval-augmented generation](/modules/13-ai-systems/02-rag).

## Choosing

| Option | Choose it when | Avoid it when |
| --- | --- | --- |
| Filter in the client | A few hundred items, already loaded | The list is paged, so results would be incomplete |
| `ILIKE` with `pg_trgm` | Names, codes, short strings | Long text, ranking matters |
| Postgres full text | Documents in one database, moderate traffic | Facets, heavy tuning, many languages |
| Dedicated engine | Search is a core feature with an owner | Nobody will own the sync and the relevance |
| Hosted search | Small team, fast instant search | Data may not leave, or cost per query matters |

## ▶ Walkthrough

<SequencePlayer
  title="A rename reaches the search index"
  :actors="[
    { id: 'ui', label: 'Browser', icon: '🌐' },
    { id: 'api', label: 'API', icon: '🖥️' },
    { id: 'db', label: 'PostgreSQL', icon: '🐘' },
    { id: 'ix', label: 'Indexer', icon: '⚙️' },
    { id: 'se', label: 'Search', icon: '🔎' },
  ]"
  :steps="[
    { from: 'ui', to: 'api', label: 'rename board', say: 'A user renames board 42 to Launch plan.' },
    { from: 'api', to: 'db', label: 'row + outbox', say: 'One transaction updates the row and records that board 42 changed. Both happen or neither does.' },
    { from: 'api', to: 'ui', label: '200, version 9', kind: 'res', say: 'The user has the answer. The index is still old, and that is accepted.' },
    { from: 'ui', to: 'api', label: 'search launch', say: 'One second later the same user searches for the new name.' },
    { from: 'api', to: 'ui', label: 'no match', kind: 'res', say: 'The index has not caught up yet.' },
    { from: 'ui', to: 'ui', label: 'merge recent', kind: 'self', say: 'The client adds its own recently renamed boards that match, so the user sees Launch plan anyway.' },
    { from: 'db', to: 'ix', label: 'board 42 changed', kind: 'event', say: 'The indexer picks up the outbox record.' },
    { from: 'ix', to: 'db', label: 'read board 42', say: 'It reads the current row instead of trusting the event, so repeated or old events do no harm.' },
    { from: 'ix', to: 'se', label: 'put, version 9', say: 'It writes the whole document with its version. The engine refuses anything older than what it has.' },
    { label: 'index has caught up', over: ['ix', 'se'], say: 'After the next refresh, everybody finds the board under its new name.' },
  ]"
/>

## 🎬 Watch

<VideoEmbed id="ZP0NmfyfsoM" title="What is Elasticsearch?" author="IBM Technology" />

## Common pitfalls

::: warning Using the search engine as the database
It starts with one field that exists only in the index. Then a rebuild loses data. Everything in the index must be reproducible from the source.
:::

::: warning Deep pages
Page 500 forces the engine to collect and sort everything before it, on each shard. Cap the depth, or use a cursor. People who reach page five need a filter.
:::

::: warning Forgetting deletes
Creates and updates get tested, deletes do not. A deleted board that still shows its title in search is a privacy incident and not a sync delay.
:::

## Quiz

<Quiz :questions="[
  { q: 'An internal tool needs search over 200,000 tickets, filtered by team permissions. What would you start with?', options: ['A search engine fed by CDC', 'A nightly export to a hosted search', 'Postgres full-text search with a GIN index', 'Loading all titles into the client'], answer: 2, explain: 'The size is modest, permissions are a join, and the index is never stale. A second system would add sync work without solving a problem you have.' },
  { q: 'The code saves to the database and then calls the search engine. Retries are in place. What can still go permanently wrong?', options: ['Nothing, since retries cover failures', 'A crash between the two calls loses the update', 'The engine rejects duplicate documents', 'The database rolls back when search fails'], answer: 1, explain: 'An in-memory retry dies with the process. Only a record committed in the same transaction survives, which is what an outbox provides.' },
  { q: 'Users complain that a board they just created is missing from the results. What do you do first?', options: ['Merge the user\'s recent changes in the UI', 'Refresh the index after every write', 'Wait two seconds before the create call returns', 'Move search back into the database'], answer: 0, explain: 'Only the author notices a two-second delay, and the client already knows what they changed. Forcing a refresh on every write makes indexing expensive for everybody.' },
  { q: 'You change the analyzer and need to rebuild 10 million documents while users search. What is the safe order?', options: ['Delete the index, then backfill quickly', 'Update documents in place, oldest first', 'Backfill a new index, switch, then send live changes', 'Send live changes to both, backfill, compare, switch'], answer: 3, explain: 'Live changes must reach the new index before the backfill begins. Otherwise edits made during the backfill are missing after the switch.' },
]" />

## Key takeaways

- An **inverted index** maps terms to documents. Analysis decides what counts as the same term, and most bugs live there.
- Start with **Postgres**: always fresh, and permissions are a join. Move when facets, tuning or load require it.
- A search index is **derived data**: written from one source, never edited, always rebuildable.
- Never write to two systems from application code. Commit once, then derive through an **outbox or CDC**, with versions.
- Rebuild behind an **alias**, and know how long a complete rebuild takes.
- Hide the delay from the person who made the change, and check permissions again when a result is opened.
