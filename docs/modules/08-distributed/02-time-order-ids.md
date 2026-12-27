# Time, ordering & IDs

> After this lesson you can order events without trusting clocks, and choose an ID format knowing what it costs.

## Why it matters

Two people edit the same sticky note. Each client attaches `updatedAt: Date.now()`, and the server keeps the later one.
It works in every demo. In production, one person's laptop is four minutes fast. For four minutes after each of their
edits, nobody else can change that note: every other edit "happened earlier" and is discarded, with a 200 response.

Timestamps look like an ordering. They are measurements, taken by different instruments that disagree.

## Two kinds of clock

| | Wall clock | Monotonic clock |
| --- | --- | --- |
| Browser and Node | `Date.now()` | `performance.now()` |
| Answers | "What time is it?" | "How long since…?" |
| Can go backwards | Yes, when it is corrected | No |
| Comparable across machines | Approximately | Not at all |
| Use it for | Display, audit, rough expiry | Durations, timeouts, latency |

Ordinary quartz drifts by tens of parts per million. At 20 ppm that is 20 × 86,400 / 1,000,000 ≈ **1.7 seconds per
day**. NTP keeps servers close, typically within milliseconds, but a misconfigured machine can be far off without any
error. User devices are worse: people set clocks by hand.

Two rules follow. Measure durations with the monotonic clock. Never let a **client's** wall clock decide which write wins.

## Order without clocks

### Happened-before

Event A **happened before** B if they are on the same node and A came first, or A is the sending of a message and B is
its receipt, or there is a chain of such steps. If neither happened before the other, they are **concurrent**: neither
could have known about the other. Concurrent does not mean simultaneous. Two offline edits made three days apart are
concurrent.

### Lamport clocks

Each node keeps a counter. Add one for every event. Attach the counter to messages. On receipt, set the counter to
`max(mine, received) + 1`.

```ts
class LamportClock {
  private t = 0
  tick(): number { return ++this.t }                                   // local event or send
  receive(remote: number): number { return (this.t = Math.max(this.t, remote) + 1) }
}
```

If A happened before B, then `L(A) < L(B)`. The reverse does **not** hold: a smaller number may belong to a concurrent
event. With the node ID as a tie-breaker you get a total order everyone agrees on and that respects causality. You cannot
use it to detect conflicts.

### Version vectors

To detect concurrency, keep one counter **per writer**. Compare entry by entry: if one vector is at least as large
everywhere, it is newer. If each is larger somewhere, they are concurrent.

```
start      {ann: 1}                      both have read this
Ann saves  {ann: 2}                      has not seen Ben's edit
Ben saves  {ann: 1, ben: 1}              has not seen Ann's second edit
compare    ann: 2 > 1, ben: 0 < 1   →    concurrent: keep both and merge
merged     {ann: 3, ben: 1}              newer than both
```

(Strictly, *vector clocks* timestamp events and *version vectors* describe the state of copies. The comparison is the
same.) The cost is size: one entry per writer. With thousands of browser clients, keep entries per server replica instead,
or give a single server the job of ordering.

### Hybrid logical clocks

A hybrid logical clock (HLC) pairs the wall-clock time with a small counter: `(physical, logical)`. It takes the maximum of
its own clock and every timestamp it receives, and bumps the counter when physical time has not advanced. The result
respects causality like a Lamport clock and stays close to real time, so "changes since 14:00" still means something.
Several distributed databases use this idea. It still orders concurrent events arbitrarily, and a node whose clock is far
ahead drags the others with it, so implementations reject timestamps too far in the future.

## The simple answer: let one place assign the order

If every write to an entity already passes through one database row, use it:

```sql
-- inside the transaction that stores the op
UPDATE boards SET head_seq = head_seq + 1 WHERE id = $1 RETURNING head_seq;
INSERT INTO ops (board_id, seq, op_id, actor_id, body) VALUES ($1, $2, $3, $4, $5);
```

The row lock serializes writers of **that board only**. The result is a gap-free sequence: a client that has 41 and
receives 43 *knows* it missed one.

A PostgreSQL `SEQUENCE` or `bigserial` does not give you this. A rolled-back transaction leaves a permanent gap. Worse,
numbers are handed out before commit, so 102 can become visible before 101. A reader polling `WHERE id > 102` then skips 101
forever. The per-entity counter avoids both, because the lock is held until commit. The cost is a ceiling on writes per
entity: at 2 ms per transaction, about 500 per second for one board. That is plenty for a board and far too little for one
global counter.

::: tip 🌉 Frontend bridge
You have solved a small version of this. When responses to "ca" and "cat" race, you attach a request number and ignore
anything older than the latest. You ordered by a **counter from one place**, not by arrival time or timestamps. Per-entity
sequence numbers are that trick, assigned by the server for everyone.
:::

## Choosing an ID

An ID can carry information. Decide which information you want it to carry.

| Format | Size | Sorted by time | Created on the client | Reveals |
| --- | --- | --- | --- | --- |
| Auto-increment | 8 bytes | Roughly | No | Volume and neighbors: `/orders/1042` |
| UUIDv4 | 16 bytes, 122 random bits | No | Yes | Nothing |
| UUIDv7 | 16 bytes: 48-bit ms time, 74 bits mostly random | Yes, to the ms | Yes | Creation time |
| ULID | 16 bytes: 48-bit ms time, 80 random bits; 26 characters | Yes, to the ms | Yes | Creation time |
| Snowflake style | 8 bytes: 41-bit ms time, 10-bit machine, 12-bit counter | Yes, roughly | No, needs machine IDs | Time and machine |

**Index locality.** A B-tree keeps keys sorted. Time-ordered keys are inserted at the right edge, so recent pages stay in
memory. UUIDv4 inserts land on random pages; once the index is larger than memory, each insert may need a disk read, and
pages end up partly empty. For a large table with a random-looking key, UUIDv7 is the better default. In a hash-partitioned
store the concern reverses: time-ordered *partition* keys may send all new writes to one place.

**Collisions.** With UUIDv4 the chance of any collision among n IDs is about n² / 2¹²³. For a trillion IDs that is
10²⁴ / 10³⁷ ≈ 10⁻¹³. Do not worry about it. Do keep the unique constraint, because buggy or hostile clients repeat IDs on
purpose.

**Snowflake arithmetic.** 12 bits is 4,096 IDs per machine per millisecond. 41 bits of milliseconds is about 69.7 years from
the epoch you pick. These IDs exceed `Number.MAX_SAFE_INTEGER` (2⁵³ − 1), so `JSON.parse` silently rounds them. **Send 64-bit
IDs as strings.**

**Client-generated IDs** are what make optimistic UI and offline work simple. The note has its final ID before the server
hears about it, so there is no temporary ID to replace, and a retry carries the same ID and can be recognized. Treat them as
untrusted input: check the format, enforce uniqueness, and never let knowing an ID replace a permission check.

### Decision table

| Option | Choose it when | Avoid it when |
| --- | --- | --- |
| Auto-increment | Internal tables, one database, small keys matter | IDs are public, or clients create rows |
| UUIDv7 or ULID | Default for client-created entities and big tables | Creation time is sensitive |
| UUIDv4 | The ID must reveal nothing | It is the primary key of a huge, insert-heavy table |
| Snowflake style | You need 8 bytes, time order and many writers | Nobody wants to manage machine IDs |
| Per-entity `seq` | Clients must detect gaps or resume | Writes to the entity cannot pass through one place |

## Last-writer-wins, honestly

LWW keeps the write with the highest timestamp and drops the rest. It always converges and needs no user interaction. The
price is that **it discards acknowledged writes by design**. It is fine when the values are independent replacements, such as
a color or a position. It is wrong for anything accumulated: text, lists, counters, balances.

Two improvements remove most of the pain. Make the unit small, so that moving a note and recoloring it do not conflict. And
make "last" mean "last in the server's order", so that clocks are not involved.

::: info 📌 Corkboard
Every op has two identifiers with different jobs. The **op ID** is generated on the client and answers "have I processed this
before?". The **`seq`** is assigned by the server and answers "in what order?". Conflicts resolve last-writer-wins **per
field in `seq` order**, so a clock four minutes fast has no effect. An op queued offline for three days gets its `seq` when it
arrives, so it counts as the newest. That is a product decision: the client should show the user what their old edit
replaced.
:::

## ▶ Walkthrough

<SequencePlayer
  title="Same two edits: ordered by clocks, then by the server"
  :actors="[
    { id: 'ann', label: 'Ann (fast)', icon: '👩' },
    { id: 'api', label: 'API', icon: '🖥️' },
    { id: 'ben', label: 'Ben', icon: '👨' },
  ]"
  :steps="[
    { over: ['ann', 'ben'], label: 'Ann\'s clock: 4 min fast', say: 'Ann and Ben share a board. The clock on her laptop is four minutes ahead, and nobody knows.' },
    { from: 'ann', to: 'api', label: 'color=red, at 12:04', say: 'It is really noon. Ann sets the note to red, stamped with four minutes past.' },
    { from: 'ben', to: 'api', label: 'color=blue, at 12:01', say: 'One minute later Ben makes it blue, stamped correctly.' },
    { from: 'api', to: 'ben', label: '200 OK', kind: 'res', say: 'The server accepts the request.' },
    { from: 'api', to: 'ben', label: 'color is red', kind: 'error', say: 'But red has the higher timestamp, so blue is dropped. Ben can keep trying until four minutes past.' },
    { over: ['ann', 'ben'], label: 'again, with server order', say: 'Now the server assigns a sequence number and ignores client clocks.' },
    { from: 'ann', to: 'api', label: 'color=red, op a1', say: 'The op carries a client-generated ID, used only to recognize retries.' },
    { from: 'api', to: 'ben', label: 'seq 41: red', kind: 'event', say: 'The server gives it number 41 and broadcasts it.' },
    { from: 'ben', to: 'api', label: 'color=blue, op b7', say: 'Ben changes the color.' },
    { from: 'api', to: 'ann', label: 'seq 42: blue', kind: 'event', say: 'It becomes number 42. The later arrival wins for everyone, whatever any clock says.' },
    { from: 'api', to: 'ann', label: 'seq 44: moved', kind: 'event', say: 'Later, Ann receives 44 straight after 42. The numbers have no gaps, so she knows 43 is missing.' },
    { from: 'ann', to: 'api', label: 'send me after 42', say: 'She asks for everything after 42. Timestamps could not have told her anything was lost.' },
  ]"
/>

## Common pitfalls

::: warning Measuring durations with the wall clock
`Date.now() - start` can be negative or hours long if the clock is adjusted in between, or if a laptop sleeps in between.
Use `performance.now()` for durations, and discard implausible values in telemetry.
:::

::: warning Using updated_at as a sync cursor
Rows may share a timestamp, and transactions commit out of timestamp order. `WHERE updated_at > $last` will skip rows. Use a
sequence assigned under a lock, or re-read an overlapping window and deduplicate.
:::

::: warning Treating a random ID as authorization
An unguessable URL still ends up in logs, screenshots and browser history. Check permissions on every request.
:::

::: warning Rounding big IDs
`JSON.parse('{"id":9007199254740993}')` gives 9007199254740992. The bug appears only when IDs get large enough. Use strings at
the API boundary.
:::

## Quiz

<Quiz :questions="[
  { q: 'A collaborative app keeps the edit with the highest client timestamp. Some users report that their edits never stick. What do you change first?', options: ['Order edits by arrival, using a number the server assigns', 'Ask clients to sync their clocks before editing', 'Use a more precise timestamp, with microseconds', 'Reject any edit more than one second old'], answer: 0, explain: 'Precision does not help when the clock is wrong. If writes pass through one server per document, let it define the order.' },
  { q: 'Two version vectors are {ann: 3, ben: 1} and {ann: 2, ben: 2}. What do you know?', options: ['The first is newer, since 3 is the highest entry', 'They are equal, since both add up to 4', 'They are concurrent, so neither saw the other', 'The second is newer, since Ben wrote last'], answer: 2, explain: 'Each is larger in one entry. That is the definition of concurrent, and the application has to merge or choose.' },
  { q: 'You need a primary key for a table of billions of rows, created by offline clients. Creation time is not secret. Which do you choose?', options: ['Auto-increment, mapped from temporary IDs', 'UUIDv4, since it reveals nothing', 'Snowflake IDs, with a machine ID per browser', 'UUIDv7, since it is client-made and time-ordered'], answer: 3, explain: 'It can be generated offline, and time order keeps inserts at the end of the index. Browsers cannot be assigned 10-bit machine IDs.' },
  { q: 'A consumer polls a bigserial column with WHERE id &gt; last_id and occasionally misses rows. Why?', options: ['Sequences restart after a crash', 'A lower number can commit after a higher one', 'The index is not updated immediately', 'The column overflowed and wrapped'], answer: 1, explain: 'Numbers are handed out before commit. The poller sees 102, moves its cursor, and never looks at 101, which commits a moment later.' },
  { q: 'What does it mean that Lamport timestamps satisfy L(A) &lt; L(B)?', options: ['A happened before B', 'A and B are concurrent', 'B did not happen before A', 'A was earlier in real time'], answer: 2, explain: 'If B had happened before A, its number would be smaller. A may have come before B or be concurrent with it, and Lamport clocks cannot tell which.' },
]" />

## Key takeaways

- Wall clocks are for people. Use the **monotonic** clock for durations and neither one to pick winners.
- **Concurrent** means "neither knew of the other". Lamport clocks give an order; **version vectors** detect concurrency.
- When writes to an entity pass through one place, a **per-entity sequence number** is the simplest correct order, and it
  exposes gaps.
- Database sequences can have gaps and can commit out of order.
- Use **UUIDv7** by default for client-created rows and UUIDv4 when creation time must stay private. Send 64-bit IDs as strings.
- LWW drops acknowledged writes by design. Keep the unit small and the order server-assigned.
