# Partitioning & sharding

> After this lesson you can say whether you need to shard, choose a key that keeps most queries on one shard, and plan a move
> to new shards while users keep working.

## Why it matters

Your company's product is growing, and the word "sharding" comes up. A few months later there are requests for the UI: the global activity page "will not be possible any more", sorting all boards by size "needs to go", and moving a board to another workspace "now takes a while".

These are not backend details. Sharding divides data by one key. Everything that follows the key stays fast, and everything that crosses it becomes slow, approximate or a project.

## Two words, two problems

- **Partitioning** splits a *table* into pieces, possibly on the same server. PostgreSQL can split `ops` by month. The gain is manageable pieces: dropping an old month is instant, and queries can skip most pieces.
- **Sharding** spreads the pieces over *several servers*. The gain is more writes and more storage than one machine can offer. The price is that joins, transactions and unique constraints now stop at a server's edge.

## Before you shard

Sharding is the most expensive tool in this module. Try the cheaper ones first, in this order:

1. **Fix the queries.**
2. **Buy a bigger machine.** Often a day of work for another year or two.
3. **Cache** repeated reads, and add **replicas** for varied ones. This helps reads only.
4. **Archive.** Move cold rows to object storage, or partition by time and detach old months. Usually a small part of the data is in use.
5. **Split by function.** Put a big, independent table, such as events or notifications, in its own database.
6. **Shard.**

For Corkboard, step 4 changes the picture. The log grows 4 GB a day, 1.5 TB a year. Keep 30 days in PostgreSQL, move the rest to files, and the hot log stays at about 120 GB for as long as traffic stays the same.

## How to split

| Method | Rule | Good | Bad |
| --- | --- | --- | --- |
| **Range** | `A–F` here, `G–M` there; or by date | Range scans stay on one shard | New data has the newest date, so one shard takes all writes |
| **Hash** | `hash(key)` decides | Even spread of keys | Range scans must ask every shard |
| **Directory** | A lookup table says where each key lives | Any key can be moved individually | The table must be fast, cached and always available |

A combination is common: **hash the entity, order within it**. All ops of a board share a shard because of `hash(board_id)`, and inside it they are sorted by `seq`.

## Choosing the key

Everything depends on this decision, and it is hard to undo. Test a candidate with three questions:

1. **Cardinality**: are there enough distinct values? `country` has about 200, and one of them may be a third of your users.
2. **Distribution**: is any single value too big? With `tenant_id`, the largest customer may not fit on a shard.
3. **Query alignment**: do your frequent queries, and *all your transactions*, contain the key?

| Candidate for `ops` | Cardinality | Distribution | Queries that stay on one shard |
| --- | --- | --- | --- |
| `created_at` (range) | High | Terrible: all writes hit the newest shard | Time reports |
| `tenant_id` | Medium | Skewed: one giant, many tiny | Everything within a company |
| **`board_id`** | High | Good: 50 editors at most | Append, open, catch up, permissions |

Go back to the [query list](/modules/07-data/02-access-patterns). Queries 1, 2, 3, 4 and 6 contain `board_id`. Query 5, "my boards", does not.

**Tenant sharding** is the natural choice in B2B. Nearly every query is inside one company, and a customer can be moved, restored or placed in a region as a unit. The answer to giants is a directory: small tenants share shards, and the largest get their own.

### Hot keys

A good key spreads *keys* evenly. It does not spread *traffic*: one celebrity account sits on one shard, however many you add.

- **Reads**: cache, or serve copies from several nodes.
- **Writes**: split the key (`post:9:0` to `post:9:15`) and let the reader combine 16 parts. Only for the few keys that need it.
- **Limits**: a product rule can solve it. Corkboard's cap of 50 editors also caps the write rate of any one key.

## Where does a key live?

`hash(key) % N` is the obvious function, and it fails at the moment you need it. When N goes from 10 to 11, a key stays only if both remainders agree, so 10 of 11 keys move. In [the lab](/modules/07-data/lab) you will measure 91%.

**Consistent hashing** puts nodes and keys on a ring. A key belongs to the next node clockwise. A new node takes over the arc before it and nothing else changes, so about 1/N of the keys move. With one point per node the arcs are very unequal, so each node gets 100 or more points, called **virtual nodes**. In the lab, the busiest of ten nodes has 2.9× the average load with one point, and 1.1× with 256.

For databases, a simpler scheme often wins: **many fixed logical partitions**. Create 1,024 partitions, `hash(key) % 1024`, and never change that number. A small table maps partitions to servers. Four servers hold 256 each. A fifth takes about 51 from each, 205 in total. Moving data now means moving whole partitions,
which is easy to plan, pause and check. Use a ring for caches and connection routing, where nodes come and go without anyone planning it.

::: tip 🌉 Frontend bridge
Code splitting is sharding a bundle. Split by route, and each navigation loads one chunk. Split along the wrong line, and each page needs six. The question is the same: what is used *together*?
:::

## What gets hard

**Queries without the key** must ask every shard and merge the answers (scatter-gather). The slowest shard decides: with 16 shards, the chance that at least one responds slower than its p99 is 1 − 0.99¹⁶ ≈ 15%. The query also costs 16 times the work, so it does not scale by adding shards. Accept it for rare admin pages only.

**Secondary access paths** are the usual solution. "My boards" gets its own table, sharded by `user_id`:

```sql
-- shard key: user_id. A derived copy, updated through events
CREATE TABLE boards_by_user (
  user_id    uuid, board_id uuid, title text, role text, last_op_at timestamptz,
  PRIMARY KEY (user_id, board_id)
);
```

One write now becomes several, on different shards, with a delay. The alternative, a **local index** on each shard, is always current, but searching it is scatter-gather.

**Transactions across shards** need two-phase commit, which holds locks until the slowest participant answers, or a [saga](/modules/08-distributed/04-idempotency-sagas), which exposes intermediate states. The best answer is a key that makes them rare.

**Sorting and counting globally** become approximate or precomputed. "Page 3 of all boards by size", at 20 per page, needs the top 60 of *every* shard.

**Uniqueness and ids**: a unique e-mail address can be enforced on one shard only if the e-mail is the shard key. Auto-increment ids collide across shards. Let clients or servers generate [unique ids](/modules/08-distributed/02-time-order-ids).

## Moving data while users work

Whether you go from 1 to 4 shards or 4 to 5, the steps are the same:

1. **Write to both.** The old location remains the truth.
2. **Backfill** existing rows with *insert if absent*, so the copier never overwrites something newer.
3. **Compare.** Run reads against both and log differences until there are none for days.
4. **Switch reads**, for 1% of keys, then 10%, then all.
5. **Switch the truth**, wait, and then delete the old copy.

If the map also allows exceptions for single boards, there is a simpler version: block writes to *that board* for a moment, copy it, change its entry, unblock. A 50 KB snapshot and a few ops take milliseconds, and the client's outbox hides the pause.

<ArchDiagram
  title="Corkboard when one primary is not enough"
  :nodes="[
    { id: 'api', label: 'API', icon: '🖥️', col: 2, row: 1, kind: 'service', note: 'Computes the partition from the board id, looks up the shard and sends the query there.' },
    { id: 'pg', label: 'PostgreSQL', icon: '🐘', col: 2, row: 2.6, kind: 'data', until: 2, note: 'One primary for everything. At 1,160 ops per second it is far from its limit.' },
    { id: 'arch', label: 'Op archive', icon: '🗄️', col: 3.6, row: 2.6, kind: 'data', at: 2, note: 'Ops older than 30 days as files in object storage. Read for history and audits, never to open a board.' },
    { id: 'map', label: 'Partition map', icon: '🗺️', col: 3.4, row: 1, kind: 'service', at: 3, note: '1,024 logical partitions mapped to shards. Small and rarely changed, so every API instance keeps a copy.' },
    { id: 's1', label: 'Shard 1', icon: '🐘', col: 1, row: 2.6, kind: 'data', at: 3, note: 'Boards, members, ops and snapshots for its partitions. Everything about a board is here, so transactions stay local.' },
    { id: 's2', label: 'Shard 2', icon: '🐘', col: 2.2, row: 2.9, kind: 'data', at: 3, note: 'Same tables, other boards. Shards never talk to each other.' },
    { id: 'ev', label: 'Changes', icon: '📤', col: 1.6, row: 4.2, kind: 'async', at: 3, note: 'Membership changes and activity, delivered at least once.' },
    { id: 'mine', label: 'Boards by user', icon: '📇', col: 1.6, row: 5.4, kind: 'data', at: 3, note: 'A derived table keyed by user id, for the one hot query that does not know a board id.' },
  ]"
  :edges="[
    { from: 'api', to: 'pg', label: 'SQL', until: 2 },
    { from: 'pg', to: 'arch', label: 'old ops', kind: 'async', at: 2, until: 2 },
    { from: 'api', to: 'map', label: 'lookup', at: 3 },
    { from: 'api', to: 's1', label: 'board A', at: 3 },
    { from: 'api', to: 's2', label: 'board B', at: 3 },
    { from: 's2', to: 'arch', label: 'old ops', kind: 'async', at: 3 },
    { from: 's1', to: 'ev', kind: 'async', at: 3 },
    { from: 's2', to: 'ev', kind: 'async', at: 3 },
    { from: 'ev', to: 'mine', kind: 'async', at: 3 },
  ]"
  :stages="[
    { title: 'One primary', say: 'Correct, simple and enough for the first year of growth.' },
    { title: 'Archive cold data', say: 'The log stops growing in the database. For most products the story ends here.' },
    { title: 'Shard by board', say: 'Writes and storage now scale. My boards needs its own derived table, and reports across boards leave the main database.' },
  ]"
/>

::: info 📌 Corkboard
Sharding by `board_id` is recorded as a **later** decision with a trigger: sustained writes above half of the measured capacity of the largest practical primary, after archiving. Two choices keep the door open at no cost. Every table and every API call carries `board_id`, and no transaction touches two boards.
:::

## Choosing

| Option | Choose it when | Avoid it when |
| --- | --- | --- |
| No sharding | One primary fits after archiving | Writes are at the limit of the largest machine |
| Partition by time | Logs and events with retention | Queries do not filter by time |
| Hash on the entity id | Entities are independent and similar in size | A few entities dominate the traffic |
| By tenant, with a directory | B2B, data residency, moving customers | Consumer products without tenants |

## ▶ Walkthrough

<SequencePlayer
  title="Moving one board to a new shard"
  :actors="[
    { id: 'ui', label: 'Browser', icon: '🌐' },
    { id: 'api', label: 'API', icon: '🖥️' },
    { id: 'old', label: 'Shard 1', icon: '🐘' },
    { id: 'new', label: 'Shard 5', icon: '🆕' },
  ]"
  :steps="[
    { from: 'old', to: 'new', label: 'copy up to seq 900', kind: 'event', say: 'In the background, the snapshot and all ops of board 42 are copied. Users notice nothing.' },
    { from: 'ui', to: 'api', label: 'op, becomes 901', say: 'Editing continues, and writes still go to shard one.' },
    { from: 'api', to: 'old', label: 'freeze board 42', say: 'Now the short part. New writes to this one board are refused, all other boards continue.' },
    { from: 'ui', to: 'api', label: 'op', say: 'A user moves a note at exactly this moment.' },
    { from: 'api', to: 'ui', label: '503, retry soon', kind: 'error', say: 'The API asks the client to retry. The op stays in the outbox, and the note has already moved on screen.' },
    { from: 'old', to: 'new', label: 'copy 901', kind: 'event', say: 'Only the last few ops remain to be copied. This takes milliseconds, and both sides now agree on the last number.' },
    { label: 'map: board 42 is on shard 5', over: ['api'], say: 'The directory entry changes. From now on, shard five holds the truth.' },
    { from: 'api', to: 'new', label: 'insert 902', say: 'The outbox retries with the same id. The op is stored on the new shard, and the sequence continues without a gap.' },
    { from: 'api', to: 'ui', label: '200, seq 902', kind: 'res', say: 'The user saw nothing but a sync indicator that took a second longer.' },
  ]"
/>

## 🎬 Watch

<VideoEmbed id="hdxdhCpgYo8" title="What is Database Sharding?" author="Be A Better Dev" />

## Common pitfalls

::: warning Sharding too late
Copying terabytes adds load to a database that is already at its limit. Act while 30–50% of the capacity is left.
:::

::: warning One stale router
An API instance with an old partition map writes to the old shard after the move, and the data is lost to everybody else. The old shard must *reject* writes for keys it no longer owns.
:::

## Quiz

<Quiz :questions="[
  { q: 'Your event table has 3 TB, and queries read only the last week. Writes are at 20% of capacity. What do you do?', options: ['Shard by a hash of the user id', 'Shard by date across four servers', 'Partition by time and archive old parts', 'Add read replicas for the recent data'], answer: 2, explain: 'The problem is size, not writes. Time partitions let you detach old data instantly. Sharding would cost joins and transactions to solve a problem you do not have.' },
  { q: 'A B2B product shards by a hash of <code>tenant_id</code>. One customer is 30% of all traffic. What is the best next step?', options: ['Place that tenant on its own shard through a directory', 'Increase the number of virtual nodes', 'Double the number of shards', 'Switch the key to the creation date'], answer: 0, explain: 'One key stays on one shard, whatever the hash or the number of shards. A directory lets you treat the giant differently and keep its queries local.' },
  { q: 'Orders are sharded by <code>customer_id</code>. The product team wants a live page with the newest orders of all customers. What do you propose?', options: ['Query all shards on each page view', 'Shard the orders by date instead', 'Join the shards in the API layer', 'Feed a separate recent-orders view from events'], answer: 3, explain: 'A derived view answers the one question that crosses the key. Sharding by date would send all writes to one shard and break the per-customer queries.' },
  { q: 'A cache cluster places keys with <code>hash(key) % N</code>. You go from 10 to 11 nodes at peak. What happens?', options: ['About 9% of the keys miss once', 'About 91% of the keys miss, and the database gets the load', 'The new node stays empty until a restart', 'Keys move only from the fullest node'], answer: 1, explain: 'Only 1 key in 11 keeps its node. The cache is practically empty at the worst moment. A ring or rendezvous hashing would move about 9%.' },
]" />

## Key takeaways

- Sharding is the **last** step: queries, hardware, caching, archiving and functional splits come first.
- The **key** decides which screens stay fast. Check cardinality, distribution and whether every transaction contains it.
- Hashing spreads keys and not traffic. Hot keys need caching, splitting or a product limit.
- Use a **ring** where nodes come and go, and **many fixed partitions** where you move data deliberately.
- Plan for the **hottest** shard. Whatever crosses the key becomes a derived copy, a scatter-gather query or a saga.
- Live moves are copy, catch up, brief freeze, switch. Idempotent writes and an outbox make them invisible.
