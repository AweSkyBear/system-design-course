# Choosing a database

> After this lesson you can match a workload to a kind of database, say which guarantees you would lose, and defend PostgreSQL as
> the default or make the case against it.

## Why it matters

In a design review somebody writes "MongoDB, because the data is JSON" on the board. Somebody else says "Cassandra, because it scales". You suspect both are bad reasons,
but "I've only used Postgres" is not a good one either.

A useful answer has a different shape: *these are the five queries, this is how often each runs, this must never be wrong, and therefore…* The database is the hardest choice to reverse in the
whole diagram. Replacing a cache takes a sprint. Replacing the primary store takes quarters, because every query and every assumption about consistency was written against it.

## Families, by the question they answer well

| Family | Answers well | You give up | Examples |
| --- | --- | --- | --- |
| Relational | Anything you can join, filter and sort, with transactions | Easy horizontal writes | PostgreSQL, MySQL |
| Document | "Give me this aggregate, whole" | Joins and constraints across documents, to varying degrees | MongoDB, Firestore |
| Key-value | "Give me the value for this key", very fast | Any other question | Redis, DynamoDB |
| Wide-column | "Rows of this partition, in this order", at huge write rates | Ad-hoc queries, general transactions | Cassandra, ScyllaDB, Bigtable |
| Time-series | "This metric, by minute, for last week" | Updates, general relations | TimescaleDB, InfluxDB |
| Graph | "Who is connected to whom, several hops away" | Simple scaling, cheap bulk scans | Neo4j |
| Columnar (OLAP) | "Sum of X by Y over a billion rows" | Fast single-row reads and writes | ClickHouse, BigQuery, Snowflake |
| Search | "Best matches for these words, with facets" | Being the source of truth | Elasticsearch, OpenSearch |
| Vector | "The 20 items most similar to this one" | Exact answers | pgvector, dedicated engines |

Two remarks on the borders. They have become blurry: PostgreSQL stores JSON, searches text and holds vectors, MongoDB has multi-document transactions, and DynamoDB offers sorted
ranges within a partition key. So choose by what a database does *cheaply by design*, not by what its feature list says is possible. And "schemaless" does not exist. Either the database knows the
schema, or every version of your application code that ever ran does.

## Two trade-offs beneath the labels

**Row or column: OLTP or OLAP.** Your product reads and writes a few complete rows at a time (online *transaction* processing). A report reads two columns of every row (online
*analytical* processing). Take Corkboard's ops after one year: 7.3 billion rows of 200 bytes, 1.46 TB. "Ops per kind per day" on a row store reads everything, about 24 minutes at 1 GB/s. A column store reads only
the two columns, about 16 bytes per row and perhaps 5× smaller after compression. That is 23 GB, or 23 seconds. No index closes a gap like that, and running the report on the primary slows
every user down meanwhile. Send analytics to a separate store, one-way.

**B-tree or LSM tree.** This is about how a database writes.

| | B-tree (PostgreSQL, MySQL) | LSM tree (Cassandra, RocksDB) |
| --- | --- | --- |
| A write | Finds the page and changes it in place, after logging it | Appends to memory and a log; sorted files are written later |
| Strong at | Reads and range scans with predictable latency | Sustained high write rates |
| Weak at | Random inserts across many large indexes | Reads that check several files; background compaction competes for disk |

So "Cassandra is good at writes" is a statement about LSM trees and about partitioning.

## What a transaction is worth

**ACID** in one line each: *atomic*, all or nothing. *Consistent*, your constraints hold. *Isolated*, concurrent transactions do not see each other's half-finished work. *Durable*,
committed means it survives a crash.

The letter people get wrong is **I**. The default level in PostgreSQL is *read committed*, and it permits this:

```sql
-- Two requests at the same time, last free seat on a board with 50 editors
SELECT count(*) FROM active_editors WHERE board_id = 42;  -- both read 49
INSERT INTO active_editors (board_id, user_id) VALUES (42, 7);  -- both insert: 51
```

It is the same bug as a stale closure in a click handler: read, decide, write, while the world changed in between. The options, roughly in order of preference:

1. **Let one statement decide**: `UPDATE boards SET editor_count = editor_count + 1 WHERE id = 42 AND editor_count < 50`. No row updated means the board is full.
2. **A constraint**: a unique index cannot be raced.
3. **Lock the row** you decide on, with `SELECT … FOR UPDATE`.
4. **Serializable isolation**, with code that retries aborted transactions.

When you evaluate a database, ask what is the **largest thing it can change atomically**. In a relational database it is anything on one primary. In many distributed stores it is one document or one
partition, and everything larger becomes application code: [sagas and outboxes](/modules/08-distributed/04-idempotency-sagas).

::: tip 🌉 Frontend bridge
Normalized or nested, that is the choice between a relational and a document model, and you have made it in client stores. Nested state is great while each screen owns its tree. As soon as the same note appears in three
places, you normalize by id. Documents are attractive for the same reason, and hurt for the same reason.
:::

## Postgres until proven otherwise

Default to a relational database, and to PostgreSQL if you have no other preference. This is not nostalgia. Early in a product you do not know your queries, and a relational database is the one that handles queries you did not plan for. It also
means one system to back up, monitor and understand.

"Proven otherwise" needs evidence. These are orders of magnitude for one well-equipped primary, to be replaced by your own measurements:

| Signal | Usually fine | Look closer |
| --- | --- | --- |
| Simple indexed reads | Up to low 10,000s per second | Beyond that, even after caching and replicas |
| Small write transactions | 1,000s per second | Sustained 10,000s per second |
| Data in active use | Fits in memory, or hundreds of GB | Several TB, and backups or index builds hurt |
| One table | Up to hundreds of millions of rows | Billions: partition or archive old rows |
| Connections | Hundreds, through a pooler | Thousands of direct connections |

What is **not** proof: "we might get big", "the data is JSON", "NoSQL is faster", and a slow query nobody has run `EXPLAIN` on. What is: a measured limit that remains after indexes, a bigger machine, archiving and caching. Or a
requirement the model cannot satisfy, such as writes accepted in three regions at once.

There are good reasons to start elsewhere. A managed key-value store makes sense when the access patterns are few, known and stable, and you want no servers to operate. A time-series or columnar store makes sense when the product *is*
analytics.

## The price of a second database

"Use the right tool for each job" sounds wise, and each tool adds: backups with a tested restore, upgrades, monitoring, on-call knowledge, access control, deletion of personal data in one more place, and a **synchronization path** that can lag or
lose data. There is no transaction across the two, and no consistent backup either.

So a second store should remove a pain you have measured, and it should be **derived**: PostgreSQL stays the source of truth, and the search index, the cache and the warehouse can be rebuilt from it. Then their failure is an inconvenience, not a loss.

<ArchDiagram
  title="One source of truth, added to for a reason"
  :nodes="[
    { id: 'api', label: 'API', icon: '🖥️', col: 2, row: 1, kind: 'service', note: 'All writes go to the primary database, in transactions.' },
    { id: 'pg', label: 'PostgreSQL', icon: '🐘', col: 2, row: 2.6, kind: 'data', note: 'The only source of truth. Relations, JSON columns, simple full-text search and even a jobs table all fit here at first.' },
    { id: 'redis', label: 'Redis', icon: '🧠', col: 3.6, row: 1.8, kind: 'data', at: 2, note: 'Pub/sub and hot values. If it is wiped, the system is slower and nothing is lost.' },
    { id: 'cdc', label: 'Outbox or CDC', icon: '📤', col: 2, row: 4, kind: 'async', at: 3, note: 'The one road from the truth to the copies. Delivers at least once, so every consumer must be idempotent.' },
    { id: 'search', label: 'Search engine', icon: '🔎', col: 1, row: 5.2, kind: 'data', at: 3, note: 'Added when facets and typo tolerance became product requirements. Can be rebuilt.' },
    { id: 'olap', label: 'Column store', icon: '📊', col: 3, row: 5.2, kind: 'data', at: 3, note: 'Added when reports slowed down the product. Minutes behind, which is fine for reports.' },
  ]"
  :edges="[
    { from: 'api', to: 'pg', label: 'SQL' },
    { from: 'api', to: 'redis', label: 'get, publish', at: 2 },
    { from: 'pg', to: 'cdc', label: 'changes', kind: 'async', at: 3 },
    { from: 'cdc', to: 'search', kind: 'async', at: 3 },
    { from: 'cdc', to: 'olap', kind: 'async', at: 3 },
  ]"
  :stages="[
    { title: 'One database', say: 'It handles more than most teams expect, and every question is one query away.' },
    { title: 'Something fast and disposable', say: 'Redis joins for live fan-out. It holds nothing that cannot be recreated.' },
    { title: 'Copies for other questions', say: 'Search and analytics get their own shape of the data, fed from the changes. Truth still lives in one place.' },
  ]"
/>

::: info 📌 Corkboard
Peak load is 1,160 op writes and 580 board opens per second, and the log grows by 1.5 TB a year. The first two fit one PostgreSQL primary. The third will need attention within the first year, and the answer is archiving old ops, not a new database.
Two needs decide the choice. Checking a role, assigning the next `seq` and inserting the op must be **one transaction**. And "my boards" is a join. Op bodies are `jsonb`, because their
shape differs per kind.
:::

## Choosing

| Option | Choose it when | Avoid it when |
| --- | --- | --- |
| Relational | You are unsure, or need joins, constraints, transactions | Writes exceed one primary even after tuning |
| Document | Aggregates are read and written whole | The same data appears in many documents |
| Key-value | Few, known lookups at high volume | Product wants a new filter every month |
| Wide-column | Very high write rate, queries fixed per table | You need ad-hoc queries or multi-row invariants |
| Column store | Aggregates over billions of rows | Serving single records to users |

## ▶ Walkthrough

<SequencePlayer
  title="Two editors, one free seat"
  :actors="[
    { id: 'a', label: 'Ana', icon: '👩' },
    { id: 'b', label: 'Ben', icon: '🧑' },
    { id: 'api', label: 'API', icon: '🖥️' },
    { id: 'db', label: 'PostgreSQL', icon: '🐘' },
  ]"
  :steps="[
    { label: '49 of 50 seats taken', over: ['db'], say: 'A board allows fifty concurrent editors. Forty-nine are in.' },
    { from: 'a', to: 'api', label: 'join as editor', say: 'Ana joins.' },
    { from: 'b', to: 'api', label: 'join as editor', say: 'Ben joins in the same millisecond, on another instance.' },
    { from: 'api', to: 'db', label: 'both: count = 49', say: 'The naive version first counts. Both requests read forty-nine, so both are told there is room.' },
    { label: 'both insert: 51 editors', over: ['api', 'db'], kind: 'error', say: 'Both insert. Each transaction was correct alone, and together they broke the rule.' },
    { from: 'api', to: 'db', label: 'Ana: +1 if &lt; 50', say: 'The better version decides and writes in one statement: add one, but only if the count is below fifty.' },
    { from: 'db', to: 'api', label: '1 row updated', kind: 'res', say: 'Ana gets the last seat. The row is locked until she commits.' },
    { from: 'api', to: 'db', label: 'Ben: +1 if &lt; 50', say: 'Ben\'s statement waits for the lock and then checks the condition again.' },
    { from: 'db', to: 'api', label: '0 rows updated', kind: 'res', say: 'The board is full.' },
    { from: 'api', to: 'b', label: 'viewer mode', kind: 'res', say: 'Ben gets a clear answer and opens the board as a viewer.' },
  ]"
/>

## 🎬 Watch

<VideoEmbed id="W2Z7fbCLSTw" title="7 Database Paradigms" author="Fireship" />

## Common pitfalls

::: warning Choosing for the scale you hope for
A store that shards by itself asks you to fix your queries on day one, exactly when you know least about them. The common failure is a product that cannot change, not one that cannot grow.
:::

::: warning Trusting the word "transaction"
Ask what it covers: one row, one partition, one region? And which isolation level is the default? The marketing page and the documentation often use the word differently.
:::

## Quiz

<Quiz :questions="[
  { q: 'A new product stores configurable forms as nested JSON. Reports, permissions and billing will join on them. What do you choose?', options: ['A document database, since the data is JSON', 'PostgreSQL with a <code>jsonb</code> column', 'A key-value store with one key per form', 'A document database plus a relational one'], answer: 1, explain: 'The shape of one field does not decide the database. Everything around the forms is relational, and jsonb covers the flexible part inside the same transaction.' },
  { q: 'Which of these is real evidence that one primary is no longer enough?', options: ['The largest table has 80 million rows', 'The board list query takes 900 ms', 'The company expects 10× growth', 'Writes still saturate it after tuning and archiving'], answer: 3, explain: '80 million rows are ordinary, a slow query calls for EXPLAIN, and a forecast is not a measurement. A limit that survives the cheap fixes is proof.' },
  { q: 'A nightly report scans two columns of seven billion rows and slows the app down. What is the right long-term home for it?', options: ['A column store fed from the primary', 'The primary, with an index on both columns', 'A document store with one document per day', 'The primary, with a longer timeout'], answer: 0, explain: 'A column store reads only the two columns and compresses them well. An index on seven billion rows is still a huge scan, and it slows down every write.' },
  { q: 'Usernames must be unique under concurrent sign-ups. What is the most reliable approach?', options: ['Check with a SELECT before the INSERT', 'Check in the form while the user types', 'Create a unique index and handle the error', 'Use a lock in Redis around the sign-up'], answer: 2, explain: 'Checking first leaves a gap for another request. The unique index is enforced at the moment of the write. The check in the form is still good UX, but it guarantees nothing.' },
]" />

## Key takeaways

- Choose from **queries and guarantees**, not from data shape or reputation.
- Relational is the default because you do not know your future queries. Demand **measured** proof before you leave it.
- Rows or columns decides product or analytics. Do not run both on the primary.
- "Read, decide, write" is a race at the default isolation level. Let **one statement or a constraint** decide.
- Know the largest thing your store can change atomically. Beyond that, consistency is your code.
- Every additional store should be **derived** and rebuildable.
