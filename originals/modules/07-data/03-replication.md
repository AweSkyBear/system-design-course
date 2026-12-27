# Replication & what lag does to your UI

> After this lesson you can recognize replication lag from a bug report, choose the cheapest fix that restores the guarantee
> users expect, and say what a replica will and will not do for you.

## Why it matters

A bug report: "I renamed my board, pressed refresh, and the old name came back. I refreshed again and the new name was there. Then the old one again." You check the client cache and the CDN. Both are innocent. The write succeeded, too.

Last week, somebody added two read replicas "for performance". The rename went to one machine, and each refresh read from a different one. Nothing is broken. Nobody had decided what the *user* should see.

## Three ways to keep copies

| Topology | Writes go to | You gain | You pay |
| --- | --- | --- | --- |
| **Leader–follower** | One node, which streams changes to the others | One order of writes, no conflicts | Failover when the leader dies; writes limited to one machine |
| **Multi-leader** | Any of several leaders, typically one per region | Local writes everywhere, works through a cut link | **Conflicts**: two leaders accept different values for one field |
| **Leaderless** | Several nodes at once; reads ask several too | No failover step; survives slow nodes | Quorum rules, repair, weaker guarantees |

Leader–follower is the default in PostgreSQL and MySQL and should be yours. Multi-leader is justified by regions that must accept writes on their own, or by devices that work offline: **each browser with an outbox is a leader**. Leaderless
systems such as Cassandra are covered through [quorums](/modules/08-distributed/01-consistency).

### Synchronous or asynchronous

When may the leader tell the client "saved"?

- **Asynchronous**: after its own disk. Fast, and a crash of the leader can lose the most recent writes, although users were told they were saved.
- **Synchronous**: after a follower has confirmed too. Nothing acknowledged is lost when one node dies. Each write waits for the network, about 0.5–2 ms within a region and 80 ms or more across an ocean. And if the only synchronous follower is down, writes stop.
- **In between**: any *one* of several followers must confirm. This is the usual production choice inside a region.

What does asynchronous cost? **Lag × write rate.** With 0.5 s of lag at 1,160 ops/s, losing the leader loses about 580 acknowledged ops. For a like button, fine. For "All changes saved" in the corner of your screen, you should know which mode you have.

## Lag is three different bugs

Followers apply changes a little later than the leader: usually milliseconds, but seconds during a bulk import, a long query on the replica or a network problem. Users do not see "lag". They see one of three anomalies, and each has its own fix.

### 1. My change disappeared: read-your-writes

*Symptom:* you save, the page reloads, the old value is back. Users re-enter their change or contact support, because it looks like data loss.

*Guarantee needed:* I always see my own writes. Others may wait.

| Fix | How | Cost |
| --- | --- | --- |
| Use the write's response | The mutation returns the new object, and the client puts it in its cache without refetching | None. Solves the common case, not a reload |
| Pin to the leader | After a write, that user reads from the leader for a few seconds | Needs a marker (cookie or session). Fails if lag exceeds the window |
| Wait for a position | The write returns a position in the log; reads send it; a replica that is behind waits, or passes the read on | Exact, and more plumbing |

### 2. Time runs backwards: monotonic reads

*Symptom:* a comment appears, then vanishes on refresh, then appears again. Each request hits a different replica with a different delay.

*Guarantee needed:* once I have seen something, I never see an older state.

*Fix:* send each user to the **same replica**, by a hash of the user id. It may be behind, but it only moves forward. On the client, keep the highest version seen for each record and ignore anything older.

### 3. The answer before the question: consistent prefix

*Symptom:* in a thread, the reply shows up before the message it replies to. Or a note's color change arrives for a note that does not exist yet.

*Guarantee needed:* I see writes in an order that makes sense, possibly without the latest ones.

*Cause:* one leader with one follower preserves the order. The anomaly appears when related data travels on **different paths**, such as two shards, or two parallel consumers.

*Fix:* keep related data on one path (same partition key), or give it a sequence number and let the reader hold back anything that arrives early.

::: tip 🌉 Frontend bridge
You produce all three in the client without a single replica. Refetching right after a mutation can overwrite the optimistic value with old data (1). Two overlapping requests that finish in the wrong order take the list back in time (2). Events from the stream
that arrive before the initial load has finished refer to things you do not have (3). The cures match too: use the response, compare versions, buffer until the base is there.
:::

A version check in the client is short and catches a whole class of bugs, whatever the backend does:

```ts
interface Versioned { id: string; version: number }

/** Never replace what the user has already seen with something older. */
export function mergeNewer<T extends Versioned>(cache: Map<string, T>, incoming: readonly T[]): void {
  for (const item of incoming) {
    const known = cache.get(item.id)
    if (!known || item.version > known.version) cache.set(item.id, item)
  }
}
```

It needs a version from the server. Ask for one in the API review.

## When the leader dies

Failover sounds like one step. It is four: **notice** (is it dead or slow?), **choose** the most up-to-date follower, **redirect** all clients, and **make sure the old leader stays down**. Managed databases do this in roughly 30 seconds to two minutes. Writes fail meanwhile, so your UI needs to queue or to say so.

Two things can go wrong for good:

- **Lost writes.** With asynchronous replication, whatever the new leader had not received is gone, although clients saw "saved".
- **Split brain.** The old leader was only cut off, comes back and still accepts writes. Now there are two histories. The remedy is **fencing**: the old leader must be blocked from storage or network *before* the new one starts. [Consensus, leaders & locks](/modules/08-distributed/03-coordination) explains why this requires a majority.

There is a subtle third one. A new leader that lost the last few inserts may **hand out the same ids again**. If a client stored "I have everything up to 818" and the new leader is at 815, the next op, written by someone else, also becomes 816. The client believes it already has it. Any protocol with resumable positions
needs an *epoch* that changes at a failover, so that clients know to start over.

## Read capacity or availability

These are two reasons to have replicas, and they pull in different directions. A replica for **availability** should be close to idle and in sync, ready to take over. A replica for **reads** is busy. If you have two nodes at 70% load each and one dies, the survivor needs 140%.

What read replicas do **not** solve:

- **Write load.** Every replica applies every write. Ten replicas perform each write eleven times.
- **Data size.** Each one stores everything.
- **Backups.** A mistaken `DELETE` reaches all replicas within milliseconds. You still need backups and point-in-time recovery.

The arithmetic tells you when they do help. Suppose a node can handle 10,000 operations/s, with 8,000 reads and 1,000 writes today. Each node must spend 1,000 on writes, which leaves 9,000 for reads. One is enough. At four times the load, it is 32,000 reads and 4,000 writes: 6,000 left per node, so six nodes. At ten times, the 10,000 writes fill every node completely, and no number of replicas
will help. That is when [partitioning](/modules/07-data/04-partitioning) starts.

Look at caching first: it takes repeated reads away for less money. Replicas suit *varied* queries, reports and readers on another continent.

<ArchDiagram
  title="Routing reads by what the user expects"
  :nodes="[
    { id: 'me', label: 'Author', icon: '✍️', col: 1, row: 1, kind: 'client', note: 'Just renamed the board. Must see the new name on every screen.' },
    { id: 'you', label: 'Other users', icon: '👥', col: 3, row: 1, kind: 'client', note: 'Will not notice if the new name arrives a second later.' },
    { id: 'api', label: 'API', icon: '🧭', col: 2, row: 2.2, kind: 'service', note: 'Decides per read: did this user write recently, and does this query need the latest state? The default is the replica, and the leader is the exception.' },
    { id: 'lead', label: 'Leader', icon: '👑', col: 1, row: 3.8, kind: 'data', note: 'Takes all writes, reads that follow a write, and reads that a decision depends on, such as permissions.' },
    { id: 'rep', label: 'Read replica', icon: '📖', col: 3, row: 3.8, kind: 'data', note: 'Serves lists, public pages and reports. Usually milliseconds behind. Watch the lag and stop using it above a limit.' },
    { id: 'sb', label: 'Sync standby', icon: '🛟', col: 1, row: 5.2, kind: 'data', note: 'Confirms each commit and is ready to take over. Kept idle on purpose.' },
  ]"
  :edges="[
    { from: 'me', to: 'api', label: 'write, read' },
    { from: 'you', to: 'api', label: 'read' },
    { from: 'api', to: 'lead', label: 'writes, own' },
    { from: 'api', to: 'rep', label: 'the rest' },
    { from: 'lead', to: 'rep', label: 'async', kind: 'async' },
    { from: 'lead', to: 'sb', label: 'sync' },
  ]"
/>

::: info 📌 Corkboard
One leader and one synchronous standby in another zone, because the UI says "saved". Version one has **no read replicas**. Opening a board and catching up need the exact `seq`, so they read from the leader, and 580 opens/s fit. The first candidate for a replica is the board list. There, the client merges boards
the user has just created or renamed. Clients tolerate everything else by design: they apply ops strictly in `seq` order, hold back early ones and fetch gaps.
:::

## Choosing

| Option | Choose it when | Avoid it when |
| --- | --- | --- |
| Single node + backups | Internal tools, an hour of downtime is fine | Users depend on it all day |
| Leader + sync standby | You promise "saved" | You cannot accept the extra write latency |
| Async read replicas | Many varied reads, some staleness is fine | Writes are the bottleneck |
| Multi-leader | Regions or devices must write while disconnected | You have no conflict rule for every field |

## ▶ Walkthrough

<SequencePlayer
  title="The rename that came and went"
  :actors="[
    { id: 'ui', label: 'Browser', icon: '🌐' },
    { id: 'api', label: 'API', icon: '🖥️' },
    { id: 'lead', label: 'Leader', icon: '👑' },
    { id: 'rep', label: 'Replica', icon: '📖' },
  ]"
  :steps="[
    { from: 'ui', to: 'api', label: 'PATCH title', say: 'A user renames a board from Draft to Launch.' },
    { from: 'api', to: 'lead', label: 'UPDATE', say: 'The write goes to the leader and commits.' },
    { from: 'api', to: 'ui', label: '200 Launch, v9', kind: 'res', say: 'The interface shows the new name.' },
    { from: 'ui', to: 'api', label: 'reload: GET board', say: 'The user refreshes 200 milliseconds later.' },
    { from: 'api', to: 'rep', label: 'SELECT', say: 'Reads are routed to the replica, to spare the leader.' },
    { from: 'rep', to: 'ui', label: 'Draft, v8', kind: 'error', say: 'The replica is 500 milliseconds behind. The user sees the old name and concludes that the save has failed.' },
    { from: 'lead', to: 'rep', label: 'change v9', kind: 'event', say: 'The change arrives at the replica a moment later.' },
    { label: 'fix: read your own writes', over: ['ui', 'api'], say: 'The write now also sets a short cookie that says: this user wrote something, use the leader for five seconds.' },
    { from: 'ui', to: 'api', label: 'reload + cookie', say: 'The same reload, with the marker.' },
    { from: 'api', to: 'lead', label: 'SELECT', say: 'This user reads from the leader.' },
    { from: 'api', to: 'ui', label: '200 Launch, v9', kind: 'res', say: 'The new name stays.' },
  ]"
/>

## Common pitfalls

::: warning Testing against a single node
Development has one database and no lag, so all three anomalies are invisible until production. Give the replica in staging an artificial delay (PostgreSQL has `recovery_min_apply_delay`) and use the app.
:::

::: warning Deciding on stale data
Reading a permission, a balance or stock from a replica and then writing to the leader is a race with a wide window. Reads that a write depends on belong in the same transaction, on the leader.
:::

## Quiz

<Quiz :questions="[
  { q: 'After posting a comment the client refetches the list, and the comment is missing for a second. What is the cheapest good fix?', options: ['Send all comment reads to the leader', 'Insert the created comment from the POST response', 'Refetch again after a fixed delay of one second', 'Make replication to all replicas synchronous'], answer: 1, explain: 'The response already contains what the user expects to see. A fixed delay is a guess that fails when the lag is larger, and the other two make everyone pay for one user\'s need.' },
  { q: 'On repeated refreshes, a dashboard shows 120, 118 and 121 orders. Which guarantee is missing?', options: ['Read-your-writes', 'Consistent prefix', 'Monotonic reads', 'Durability'], answer: 2, explain: 'Orders do not disappear, so 120 followed by 118 means an older replica answered. Routing each user to a fixed replica stops time from running backwards.' },
  { q: 'Reads are fine, but writes keep the leader at 95%. Someone proposes three more read replicas. What do you expect?', options: ['Little relief, since every replica applies every write', 'About a quarter of the write load per node', 'Faster writes, because reads move elsewhere', 'Lower lag, since the load is shared'], answer: 0, explain: 'Replicas copy the write load and do not divide it. You need fewer or cheaper writes, a bigger machine, or partitioning.' },
  { q: 'Replication is asynchronous and the leader is lost with 2 s of lag at 300 writes/s. The UI had shown all of them as saved. What is true?', options: ['Nothing is lost, the followers have it all', 'About 150 writes are lost', 'The writes return when the old leader restarts', 'About 600 acknowledged writes are lost'], answer: 3, explain: '2 s × 300/s = 600. The old leader must not simply rejoin, because its history has diverged. If that is unacceptable, one follower must confirm before you say saved.' },
]" />

## Key takeaways

- Default to **one leader**, with a follower that confirms commits if you tell users their work is saved.
- Lag shows up as three bugs: **my change vanished, time ran backwards, effect before cause**. Name the bug, then choose the fix.
- The cheapest fixes are in the client: use the write response, compare versions, hold back early events.
- Asynchronous failover loses **lag × write rate**, and can reuse sequence numbers. Plan for an epoch.
- Replicas scale **reads and availability**, not writes, size or bad queries, and they are not backups.
- Write down for each screen how old its data may be. Then routing is a rule and not an argument.
