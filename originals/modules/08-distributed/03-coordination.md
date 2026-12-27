# Consensus, leaders & locks

> After this lesson you can recognize when nodes must agree, rent that agreement safely, and design so that most
> work never needs it.

## Why it matters

A nightly job emails each workspace a summary. It runs on one server. You scale to three servers and everyone gets three
emails. Someone adds a lock in Redis with a 30-second expiry, and the problem goes away. Two months later, some customers get
the email twice. The logs show both servers held the lock.

Nothing in Redis malfunctioned. A lock with an expiry **cannot** guarantee that only one process acts. This lesson explains
why, what does give that guarantee, and how to avoid needing it.

## Why agreement is hard

Send a request and wait. No answer comes. The other node may have crashed before processing it, after processing it, or it may
be alive and slow. From outside **these look the same**. Every timeout is a guess.

Now suppose a leader goes silent and a new one is chosen. If the old one was only slow, there are two leaders, and both accept
writes. That is **split brain**. Agreement therefore needs a rule that stays safe even when the guess was wrong.

Theory sets the limit. The FLP result says that no deterministic algorithm can *guarantee* a decision in a fully asynchronous
network if even one node may crash. Practical systems accept this by separating two properties: they are **always safe** (never two
different decisions) and they make **progress** only when messages arrive reasonably on time.

## The rule that works: majorities

Any two majorities of the same group share a member. If every decision needs a majority, two conflicting decisions would need one
member to vote for both, and members refuse to.

| Nodes | Majority | Crashes tolerated |
| --- | --- | --- |
| 1 | 1 | 0 |
| 2 | 2 | 0 (worse than one: either crash stops you) |
| 3 | 2 | 1 |
| 4 | 3 | 1 (no better than three) |
| 5 | 3 | 2 |

Hence three or five nodes, placed in different availability zones. Adding nodes adds fault tolerance, **not** write throughput: every
decision still goes through one leader and a majority.

## Raft in five ideas

Raft is the consensus algorithm behind etcd and many databases. You will not implement it, but you will read incident reports that
use its words.

1. **Leader.** One node orders all writes. Everyone else copies it.
2. **Term.** A number that increases with each election. A node that sees a higher term steps down, and messages from a lower term
   are rejected. This is what disarms an old leader that wakes up.
3. **Log.** The leader appends each command to an ordered log and sends it to the followers.
4. **Commit by majority.** An entry is committed once a majority has stored it. Only then is the client told "done".
5. **Election.** A follower that hears nothing for a randomized timeout starts a new term and asks for votes. A node votes once per
   term, and only for a candidate whose log is at least as up to date as its own. So a new leader always has every committed entry.

What this means for your design: a write costs a round trip from the leader to the nearest majority, plus a disk flush. That is a few
milliseconds across zones and tens to hundreds across continents. During an election there are no writes, typically for a second or a few. And the
minority side of a partition stops accepting writes: consensus systems choose C over A.

One subtlety: a leader that answers reads from memory might already have been replaced. Linearizable reads need the leader to confirm it
still leads, or to hold a time-based lease. Some systems also offer cheaper, possibly stale reads. Check which one is the default.

::: tip 🌉 Frontend bridge
You have elected leaders in the browser. With one SSE connection per user and five open tabs, you want one tab to hold the
connection and share it. The **Web Locks API** does that: `navigator.locks.request('realtime', holdConnection)` runs in one tab, and when
that tab closes the browser hands the lock to the next. It is safe because the browser is a single, reliable referee that knows when a tab
is gone. Servers have no such referee. That is the whole difference.
:::

## Locks, leases and fencing

A distributed lock without an expiry is stuck forever if its holder dies. So locks have a time limit, which makes them **leases**:
"this is yours for 30 seconds; renew it to keep it".

Now the failure from the opening story:

1. Worker A takes the lease and starts working.
2. A pauses: a long garbage collection, a frozen virtual machine, a slow network call.
3. The lease expires. Worker B takes it, correctly, and writes.
4. A resumes, still believing it holds the lease, and writes too.

Checking the lease just before writing does not help, because the pause can come between the check and the write. No longer timeout fixes it
either. **The holder cannot know it is still the holder.**

The fix is to let the *resource* decide. The lock service issues a **fencing token**, a number that increases with every grant. The holder
sends it with each write, and the resource rejects any token lower than the highest it has seen:

```sql
UPDATE reports
SET    body = $1, fence = $2
WHERE  id = $3 AND fence <= $2;      -- 0 rows updated: we were replaced, stop
```

The term number in Raft is this same idea. So is an `If-Match` header.

If the resource cannot check a token, such as an email provider, then a lock can only make duplicates **rare**. Decide whether rare is
acceptable, or pass an idempotency key if the provider supports one.

| Why you want the lock | What you need |
| --- | --- |
| **Efficiency**: avoid doing the same work twice | A simple lease. A rare duplicate costs money, not correctness |
| **Correctness**: two holders would corrupt something | Fencing, or a constraint enforced by the resource |

<ArchDiagram
  title="A lease alone, then a lease with fencing"
  :nodes="[
    { id: 'lock', label: 'Lock service', icon: '🔐', col: 2.5, row: 1, kind: 'service', note: 'Grants a lease to one worker at a time. It is backed by consensus or a database, so it never grants the same lease twice at once. It cannot stop a worker that has not noticed the expiry.' },
    { id: 'a', label: 'Worker A', icon: '😴', col: 1, row: 2.5, kind: 'service', note: 'Took the lease, then paused for longer than the lease lasts. It still believes it is in charge.' },
    { id: 'b', label: 'Worker B', icon: '🏃', col: 4, row: 2.5, kind: 'service', note: 'Received the lease after it expired. It is the rightful holder.' },
    { id: 'db', label: 'Resource', icon: '🗄️', col: 2.5, row: 4, kind: 'data', note: 'The only place that sees every write in order. That is why the final check must happen here.' },
  ]"
  :edges="[
    { from: 'lock', to: 'a', label: 'lease', until: 1 },
    { from: 'lock', to: 'b', label: 'lease', until: 1 },
    { from: 'a', to: 'db', label: 'late write ✓', until: 1 },
    { from: 'b', to: 'db', label: 'write ✓', until: 1 },
    { from: 'lock', to: 'a', label: 'token 33', at: 2 },
    { from: 'lock', to: 'b', label: 'token 34', at: 2 },
    { from: 'a', to: 'db', label: '33: rejected', at: 2 },
    { from: 'b', to: 'db', label: '34: accepted', at: 2 },
  ]"
  :stages="[
    { title: 'Lease only', say: 'A pauses, its lease expires, B takes over and writes. Then A wakes up and overwrites the result. Both writes are accepted.' },
    { title: 'Lease plus fencing token', say: 'Each grant carries a higher number. The resource has already seen 34, so it rejects 33. The guarantee now lives where the data is.' },
  ]"
/>

## Rent agreement, do not build it

| Need | Good enough | Notes |
| --- | --- | --- |
| Unique name, one booking per seat | A **unique constraint** in your primary database | No lock needed. Usually the right answer |
| One worker per job row | `SELECT … FOR UPDATE SKIP LOCKED` | The lock ends with the transaction or connection |
| One scheduler among a few servers | A Postgres **advisory lock**, or a lease row with a token | Uses what you already run |
| Leader election, service discovery, shared configuration | **etcd**, **ZooKeeper** or Consul, or your platform's lease API | Small data, watched by many |
| A database that survives losing its primary | A managed database with failover | Someone else tests the failover |

These coordination stores are made for small, important facts: kilobytes per key and thousands of writes per second at most. Do not
put user data in them.

A lease row needs nothing new:

```sql
UPDATE leases
SET    holder = $1, token = token + 1, expires_at = now() + interval '30 seconds'
WHERE  name = 'digest' AND expires_at < now()
RETURNING token;                      -- a row: you lead, with this token. No row: somebody else does
```

It uses the database's clock only, so skew between workers does not matter. If the holder pauses, `token` protects the writes that check it.

## Better: avoid coordinating

Coordination costs a round trip, a dependency and a failure mode. Before adding it, try these in order:

1. **Give each piece one owner.** If all writes for board 7 go through one row or one partition, that place orders them. Nodes do not
   need to agree, because only one is asked.
2. **Make duplicates harmless.** If the digest insert is unique on `(workspace_id, date)`, three schedulers may run and one row results.
   See [idempotency](/modules/08-distributed/04-idempotency-sagas).
3. **Use operations that commute.** Adding 1 and adding 5 give the same total in any order. "Set to 6" does not. Set unions, maximums
   and CRDTs belong here.
4. **Reserve in batches.** Give each server 1,000 IDs, or 50 of the remaining tickets, and coordinate once per batch.

## Choosing

| Option | Choose it when | Avoid it when |
| --- | --- | --- |
| Unique constraint or conditional update | The rule concerns data in one database | The rule spans several systems |
| Idempotent work, no lock | Work can be keyed by what it achieves | The effect is external and has no key |
| Lease | Duplicates are only wasteful | Duplicates corrupt data |
| Lease plus fencing | Exactly one writer matters and the resource can check | The resource cannot compare tokens |
| Consensus store | Many services need leader election or shared configuration | One Postgres already covers it |

::: info 📌 Corkboard
Corkboard uses no lock service. Ordering per board comes from the row lock on `boards.head_seq`: one owner per board. Compacting ops
into a snapshot could run twice, so the snapshot is keyed by `(board_id, seq)`, and the second attempt changes nothing. In the browser, Web
Locks choose one tab to own the SSE connection and flush the outbox. Even that is only an optimization: if two tabs flush the same op, the
unique op ID absorbs it.
:::

## ▶ Walkthrough

<SequencePlayer
  title="A paused leader meets a fencing token"
  :actors="[
    { id: 'a', label: 'Worker A', icon: '😴' },
    { id: 'lock', label: 'Lease store', icon: '🔐' },
    { id: 'db', label: 'Database', icon: '🗄️' },
    { id: 'b', label: 'Worker B', icon: '🏃' },
  ]"
  :steps="[
    { from: 'a', to: 'lock', label: 'acquire digest', say: 'Worker A asks for the lease on the digest job.' },
    { from: 'lock', to: 'a', label: 'yes, token 33', kind: 'res', say: 'It gets the lease for thirty seconds, with token thirty-three.' },
    { from: 'a', to: 'a', label: 'pauses for 45 s', kind: 'self', say: 'Then the whole process freezes. It cannot renew, and it cannot notice that time passes.' },
    { from: 'b', to: 'lock', label: 'acquire digest', say: 'The lease has expired, so worker B may take it.' },
    { from: 'lock', to: 'b', label: 'yes, token 34', kind: 'res', say: 'Every grant gets a higher number. B holds token thirty-four.' },
    { from: 'b', to: 'db', label: 'write, fence 34', say: 'B does the work and sends its token with the write.' },
    { from: 'db', to: 'b', label: '1 row', kind: 'res', say: 'The database stores the result and remembers thirty-four.' },
    { from: 'a', to: 'a', label: 'resumes', kind: 'self', say: 'A wakes up. As far as it knows, no time has passed and it still holds the lease.' },
    { from: 'a', to: 'db', label: 'write, fence 33', say: 'It writes with the old token.' },
    { from: 'db', to: 'a', label: '0 rows updated', kind: 'error', say: 'Thirty-three is lower than thirty-four, so nothing changes. A learns that it was replaced and stops.' },
    { over: ['a', 'b'], label: 'two holders, one winner', say: 'For a while two workers believed they were in charge. That cannot be prevented. What matters is that only one could have an effect.' },
  ]"
/>

## 🎬 Watch

The assumptions about networks that make all of this necessary.

<VideoEmbed id="UZxLYv5RFyI" title="Lesson 18 - The Fallacies of Distributed Computing" author="Software Architecture Monday" />

## Common pitfalls

::: warning Releasing somebody else's lock
Worker A runs past its lease, finishes, and deletes the lock key, which now belongs to B. Store a random owner value and delete only if it
still matches, atomically. This fixes the release. It does not replace fencing.
:::

::: warning Two nodes for high availability
With two nodes, neither can tell "the other died" from "the link died". Either both lead or neither does. You need a third vote, even if it
is a small witness that stores no data.
:::

::: warning Locking around a slow external call
Holding a lock while calling a payment provider makes your throughput the provider's latency, and its outage your outage. Record the
intention, release, call, then record the result.
:::

::: warning Consensus for data that did not need it
Presence, cursors and view counts do not need agreement. Putting them in a consensus store makes it slow for the few facts that do.
:::

## Quiz

<Quiz :questions="[
  { q: 'Two workers sometimes process the same export despite a 30 s lock. Exports overwrite one file, and duplicates waste compute. What is the most reasonable response?', options: ['Move the lock to a five-node consensus cluster', 'Accept it, or renew the lease during long exports', 'Raise the lock expiry to one hour', 'Add a second lock around the first one'], answer: 1, explain: 'The lock is for efficiency here. A rare duplicate that produces the same file is not a correctness problem, so a stronger mechanism buys little.' },
  { q: 'Why is checking that you still hold the lease immediately before writing not enough?', options: ['The lock service may be slow to answer', 'Leases cannot be read by their holder', 'The process can pause between the check and the write', 'The check itself extends the lease'], answer: 2, explain: 'Any gap between check and effect can be stretched by a pause. The resource must do the check as part of the write.' },
  { q: 'You run a three-node consensus store and add a fourth node. What changes?', options: ['It tolerates one crash, as before, and each write needs three votes', 'It tolerates two crashes instead of one', 'Write throughput rises by about a third', 'Elections are no longer needed'], answer: 0, explain: 'The majority of four is three, so only one node may fail. You pay more per write and gain nothing.' },
  { q: 'Only one user may own a given workspace slug. All workspaces live in one PostgreSQL database. What do you use?', options: ['A Redis lock per slug during sign-up', 'Leader election for the sign-up service', 'A read to check the slug, then an insert', 'A unique constraint, handling the violation'], answer: 3, explain: 'The database already has one place that decides. Read, then insert leaves a race, and a lock adds a dependency without making it safer.' },
  { q: 'Which change removes the need for coordination in a page-view counter spread over many servers?', options: ['Each server adds its increments to its own row, summed on read', 'Each server takes a lock, reads, adds one, and writes', 'One leader is elected to do all counting', 'Servers agree on each new total by majority'], answer: 0, explain: 'Additions commute, so servers can count independently. The only cost is a slightly more expensive read.' },
]" />

## Key takeaways

- Slow and dead look the same from outside, so every timeout is a guess. Safety must not depend on the guess.
- **Majorities** overlap, which is why consensus uses three or five nodes. More nodes add tolerance, not throughput.
- A lock with an expiry is a **lease**. Its holder can be wrong about holding it.
- For correctness, the resource must check a **fencing token** or a constraint. For efficiency, a plain lease is fine.
- Prefer a unique constraint or a conditional update in the database you already have. Never write your own consensus.
- Best of all, avoid it: one owner per entity, idempotent work, operations that commute.
