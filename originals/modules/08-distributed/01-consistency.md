# Consistency models, CAP & PACELC

> After this lesson you can name the guarantee each operation needs, state CAP without the usual mistakes, and
> choose the weakest model your users will not notice.

## Why it matters

A user renames a board, returns to the board list and sees the old name. They rename it again. Support files
"renaming is broken". The backend team says "it's eventually consistent, that's expected". Both are right, and
nobody can fix anything, because "consistent" has not been defined.

There is a precise name for what the user missed: **read-your-writes**. It is far cheaper to provide than strong
consistency everywhere. Knowing the names turns an argument into a choice.

## What a consistency model is

A consistency model is a contract about **which results reads may return** when data is copied and operations
overlap. It is not about whether data is valid (that is the C in ACID, a different word that looks the same).

From strongest to weakest, for operations on individual objects:

| Model | Promise | What a user could still see |
| --- | --- | --- |
| **Linearizable** | Every operation appears to take effect at one instant between its start and its end. Once a write completes, or any read has returned it, every later read sees it or something newer | Nothing odd: it behaves like one copy |
| **Sequential** | Everyone sees the same single order, and each client's operations appear in the order it issued them. That order need not match real time | You save, phone a colleague, and they still see the old version |
| **Causal** | If one operation could have influenced another, everyone sees them in that order. Unrelated operations may be seen in different orders | Two unrelated edits appear in a different order on two screens |
| **Eventual** | If writes stop, replicas converge. No promise about when, or about what you see until then | Old values, values going backwards, answers before questions |

The key words for linearizable are **real time**. It is the only model here that respects events outside the
system, such as Ann telling Ben "I saved it" on a call.

Do not confuse it with **serializable**. That is a promise about *transactions* over many objects: the result
equals some one-at-a-time order, not necessarily the real-time one. Having both is called *strict
serializability*. A database can be serializable and still serve you a stale snapshot from a replica.

### Session guarantees

Most "eventual consistency bugs" that users report are violations of one of four promises made to a *single
session*:

| Guarantee | Without it |
| --- | --- |
| **Read your writes** | You save, reload, and your change is gone |
| **Monotonic reads** | You refresh and a comment you already read disappears |
| **Monotonic writes** | Your second edit is applied before your first |
| **Writes follow reads** | Your reply shows up for people who cannot see the question yet |

These are cheap. A client remembers the highest version it has seen and sends it along. A replica that is behind
waits, or passes the request to the primary. Held together for a session, the four give that session causal
consistency.

::: tip 🌉 Frontend bridge
You have implemented these. `setQueryData` after a mutation is read-your-writes. Ignoring a response older than
the one on screen is monotonic reads. An outbox that sends edits one at a time is monotonic writes. The server
versions of these ideas are the same, with "tab" replaced by "session".
:::

## CAP, stated correctly

CAP describes one situation: the network has **partitioned**, so some nodes cannot reach others. A write arrives
on one side and a read on the other. The reading node has two choices:

- **Refuse or wait**, because it cannot be sure it has the latest value. You keep **C**, which in CAP means
  linearizability, and lose availability.
- **Answer with what it has.** You keep **A**, which in CAP means every request to a working node gets a
  non-error response, and lose linearizability.

That is the whole theorem. The usual mistakes:

- **"Pick two of three."** You do not get to decline partitions; they happen to you. The choice is between C and A,
  and only while a partition lasts. "CA" describes a system whose designers have not said what it will do.
- **"Our database is CP."** Systems expose many operations with different behavior. One store may offer
  linearizable writes and stale reads side by side. Label operations, not products.
- **"AP means highly available."** CAP's A is strict: *every* working node must answer. A majority system that rejects
  the minority side is not "A", yet it can easily deliver 99.99% in practice.
- **"We're CP or AP."** Many are neither. A primary with asynchronous replicas refuses writes to those cut off
  from the primary, and serves stale reads from replicas.

### PACELC: the other 99.9% of the time

Partitions are rare. Copies are always apart. PACELC adds the everyday trade-off: **if Partitioned, choose A or C;
Else, choose Latency or Consistency.**

The "else" is what you design around daily. Confirming that a value is current means talking to other replicas. In one
region that is around a millisecond. Between Europe and the US east coast it is roughly 80 ms per round trip, on
every such operation, with a perfectly healthy network.

## Quorums, and what R + W > N really gives you

In a leaderless replicated store, each key lives on **N** replicas. A write waits for **W** acknowledgements and a read
for **R** replies, keeping the newest. If `R + W > N`, any read set and any write set share at least one replica:

```
N = 3, W = 2, R = 2     write set {n1, n2}     read set {n2, n3}     overlap: n2
```

So a read that starts after a write **completed** will meet at least one replica that has it. That is valuable, and it
is all you get. `R + W > N` alone is **not** linearizable:

- **A write in progress.** The value has reached `n1` only. Ann reads `{n1, n2}` and sees it. Ben then reads
  `{n2, n3}` and does not. Time ran backwards between them.
- **A failed write.** It reached one replica and timed out. It was reported as failed, but it is still there and may
  surface later.
- **Which copy is "newest"?** If versions come from wall clocks, a slow clock makes a later write lose
  ([next lesson](/modules/08-distributed/02-time-order-ids)).
- **Sloppy quorums.** If stand-in nodes may accept writes, the read and write sets are no longer drawn from the same N
  replicas, and may not overlap.

The first is fixable: a reader writes the newest value back to a quorum *before* returning it. With a safe way to choose
versions, that gives a linearizable read/write register. It still cannot do "set if unchanged", which needs consensus
([lesson 3](/modules/08-distributed/03-coordination)). In the [lab](/modules/08-distributed/lab) you will watch the
anomaly happen and disappear.

<ArchDiagram
  title="Overlapping quorums, and the gap that remains"
  :nodes="[
    { id: 'w', label: 'Writer', icon: '✍️', col: 1, row: 1, kind: 'client', note: 'Sends the new value to all three replicas and waits for two acknowledgements.' },
    { id: 'n1', label: 'Replica n1', icon: '💾', col: 1, row: 2.5, kind: 'data', note: 'Received the new value first.' },
    { id: 'n2', label: 'Replica n2', icon: '💾', col: 2.5, row: 2.5, kind: 'data', note: 'In both read sets. Whether it already has the new value decides what Ben sees.' },
    { id: 'n3', label: 'Replica n3', icon: '💾', col: 4, row: 2.5, kind: 'data', note: 'Receives the new value last.' },
    { id: 'ann', label: 'Ann reads', icon: '👩', col: 1.7, row: 4, kind: 'client', note: 'Her read quorum is n1 and n2.' },
    { id: 'ben', label: 'Ben reads', icon: '👨', col: 3.3, row: 4, kind: 'client', note: 'His read quorum is n2 and n3. He starts after Ann has finished.' },
  ]"
  :edges="[
    { from: 'w', to: 'n1', label: 'v2 ✓' },
    { from: 'w', to: 'n2', label: 'v2 ✓', at: 2 },
    { from: 'ann', to: 'n1', label: 'v2' },
    { from: 'ann', to: 'n2', label: 'read' },
    { from: 'ben', to: 'n2', label: 'read' },
    { from: 'ben', to: 'n3', label: 'v1' },
  ]"
  :stages="[
    { title: 'Write still in progress', say: 'Only n1 has version 2. Ann overlaps with n1 and sees it. Ben asks n2 and n3 later and gets version 1. The write had not completed, so the quorum rule promised nothing.' },
    { title: 'Write completed', say: 'Two replicas hold version 2, so the write is acknowledged. Every read set of two replicas now contains at least one of them.' },
  ]"
/>

## Choosing: per operation, not per system

Start with the weakest model and move up only when you can name the harm.

| Feature | Weakest acceptable model | Why |
| --- | --- | --- |
| Like and view counts | Eventual | Nobody can tell 10,412 from 10,409 |
| Profile or board rename | Eventual, plus read-your-writes for the author | Others can wait seconds; the author cannot |
| Comments and chat | Causal | A reply must not appear before its question |
| Refreshing a feed or inbox | Monotonic reads | Items must not vanish on refresh |
| Collaborative board edits | One agreed order per board | Everyone must converge on the same result |
| Claiming a username, last seat | Linearizable compare-and-set, or a unique constraint on one primary | Two winners is a business error |
| Removing someone's access | Linearizable, or a short stated bound | Staleness here is a security hole |

| Option | Choose it when | Avoid it when |
| --- | --- | --- |
| Read from the primary | The primary has room and is near users | Reads dominate and users are far away |
| Read from a replica with a session token | Users must see their own work, and others may lag | Users coordinate through another channel |
| Quorum reads and writes | You need to survive a node loss without a failover pause | You need uniqueness or compare-and-set |
| Consensus-backed operation | Two winners would be a real error | It is a counter, a feed, or anything mergeable |

::: info 📌 Corkboard
Corkboard uses three models at once. **Ops on a board** go through one PostgreSQL primary that assigns a gap-free `seq`,
so all clients agree on one order per board. **The author's own edits** appear in under 50 ms from local state:
read-your-writes, provided by the client. **The board list** may lag for others by a few seconds. Between boards there is
no ordering promise at all, which is what allows partitioning by `board_id` later.
:::

## ▶ Walkthrough

<SequencePlayer
  title="Reading your own write from a lagging replica"
  :actors="[
    { id: 'ui', label: 'Browser', icon: '🌐' },
    { id: 'api', label: 'API', icon: '🖥️' },
    { id: 'pri', label: 'Primary', icon: '🐘' },
    { id: 'rep', label: 'Replica', icon: '💾' },
  ]"
  :steps="[
    { from: 'ui', to: 'api', label: 'PATCH name', say: 'The user renames a board.' },
    { from: 'api', to: 'pri', label: 'UPDATE', say: 'The write goes to the primary, which commits it at log position 90.' },
    { from: 'api', to: 'ui', label: '200, version 90', kind: 'res', say: 'The response carries that position. The client keeps it as its session token.' },
    { from: 'ui', to: 'api', label: 'GET list (no token)', say: 'First, the broken version. The client reloads the list and does not mention what it has seen.' },
    { from: 'rep', to: 'api', label: 'old name, at 87', kind: 'error', say: 'The replica has replayed only up to 87, so it returns the old name. The user believes the rename failed.' },
    { from: 'ui', to: 'api', label: 'GET list, min 90', say: 'Now the fixed version. The client says it has already seen position 90.' },
    { from: 'api', to: 'rep', label: 'are you at 90?', say: 'The API checks the position of the replica before trusting it.' },
    { from: 'rep', to: 'api', label: 'only at 88', kind: 'res', say: 'It is still behind.' },
    { from: 'api', to: 'pri', label: 'SELECT', say: 'So this one read goes to the primary. Only sessions that wrote recently pay this price.' },
    { from: 'api', to: 'ui', label: 'new name', kind: 'res', say: 'The user sees their own change. Everyone else may still read the replica.' },
  ]"
/>

## 🎬 Watch

A short visual summary of CAP. Compare its wording with the list of common mistakes above.

<VideoEmbed id="BHqjEjzAicA" title="CAP Theorem Simplified" author="ByteByteGo" />

## Common pitfalls

::: warning Calling a quorum "strongly consistent"
`R + W > N` rules out missing a completed write, given sound versioning and a strict quorum. It does not stop values
going backwards while a write is in progress. Say which guarantee you mean.
:::

::: warning Asking "does this need to be consistent?"
Everyone says yes. Ask "who may see the old value, for how long, and what goes wrong if they do?" The answers map
directly to a row in the table.
:::

::: warning Fixing staleness with a delay
Waiting 500 ms before refetching works until replication lag is 600 ms, which is when the system is already struggling.
Use a version, not a timer.
:::

::: warning Forgetting the client cache is a replica
A linearizable database behind a CDN with a 60 s TTL gives users 60 s of staleness. The guarantee that counts is the one
measured at the screen.
:::

## Quiz

<Quiz :questions="[
  { q: 'Users edit their profile and sometimes see the old one after a reload. Other people seeing it late is fine. What do you add?', options: ['Linearizable reads for all profile requests', 'Read-your-writes using a version the client sends back', 'A two-second delay before the page reloads', 'A quorum with W equal to N on the profile store'], answer: 1, explain: 'Only the author has a problem, so only the author needs a guarantee. A session token sends just the reads that need it to a current copy.' },
  { q: 'A store uses N = 3, W = 2, R = 2. During a write, Ann reads the new value and Ben, reading afterwards, gets the old one. What happened?', options: ['A replica must have lost data', 'The network was partitioned', 'The clocks of two replicas disagreed', 'Nothing broke: the write had not completed yet'], answer: 3, explain: 'Overlap only covers completed writes. Preventing this needs readers to write the newest value back to a quorum before returning it.' },
  { q: 'Which statement about CAP is accurate?', options: ['During a partition, a node must give up linearizability or refuse some requests', 'A system must permanently choose two of the three properties', 'Choosing availability means a system has more nines of uptime', 'CAP explains why cross-region writes are slow on a healthy network'], answer: 0, explain: 'CAP is only about behavior during a partition. The cost on a healthy network is the else branch of PACELC.' },
  { q: 'A comment thread is replicated to several regions. What is the weakest model that keeps replies sensible?', options: ['Eventual, since threads settle quickly', 'Linearizable, since order matters', 'Causal, since a reply depends on its question', 'Serializable, since several rows change'], answer: 2, explain: 'A reply is causally after the comment it answers. Unrelated comments can be seen in different orders without confusing anyone.' },
  { q: 'Two people try to claim the same username at the same moment. What do you use?', options: ['Last-writer-wins on the username record', 'A quorum read followed by a quorum write', 'Causal consistency with conflict detection', 'A unique constraint or linearizable compare-and-set'], answer: 3, explain: 'Read, then write leaves a gap in which both see the name as free. Uniqueness needs an atomic decision in one place.' },
]" />

## Key takeaways

- A consistency model says which results reads may return. **Linearizable** means "behaves like one copy, in real time".
- Most reported staleness bugs are missing **session guarantees**, which cost far less than strong consistency.
- CAP applies **during a partition**: refuse, or risk a non-linearizable answer. PACELC adds the everyday price, latency.
- `R + W > N` means a read cannot miss a **completed** write. It is not linearizability.
- Choose **per operation**: the weakest model whose anomaly you can explain to a user.
- The client cache and the CDN are replicas too. Judge consistency at the screen.
