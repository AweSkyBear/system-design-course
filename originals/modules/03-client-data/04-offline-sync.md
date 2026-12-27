# Offline-first & sync engines

> After this lesson you can choose how far offline support should go, design the sync protocol and conflict rule for it, and list
> the device problems that come with that choice.

## Why it matters

"It should work offline" is one line in a requirements document and anything from two days to two years of work. A field technician who fills in
forms in a basement, a commuter who reads in a tunnel, and a design team that merges a week of parallel edits all say "offline".

Showing cached pages without a network is the easy part. The cost sits in **writes**: where they wait, how they are replayed, who wins, and what
happens when the app that wrote them is three versions older than the server.

## Three levels

| Level | Promise | Truth lives | Typical cost |
| --- | --- | --- | --- |
| **Offline tolerant** | The app opens, shows recent data, and does not lose typed text | Server | A service worker and persisted drafts |
| **Offline-first** | Reads and writes go to a local store; sync runs in the background | Server decides the order | A local database, an outbox, conflict rules, migrations |
| **Local-first** | The device's copy is complete and authoritative; servers relay and back up | Every device | CRDTs, peer identity, often end-to-end encryption, and no central place to enforce a rule |

The second and third are different architectures, not degrees. In an offline-first system the server can still refuse a write. In a local-first system
nobody can, so rules such as "a seat is sold once" cannot be guaranteed. Most business software wants the first or second.

Ask *how long* people are offline, and *what they do* meanwhile. Adding things is easy to merge, editing shared things is not.

## The read side: service worker strategies

| Strategy | Order | Use for | Risk |
| --- | --- | --- | --- |
| Cache first | Cache, then network | Hashed assets (`app.3f9a.js`) | None, since the content never changes under a name |
| Network first, with a timeout | Network for 2 to 3 s, then cache | HTML, important data | Without the timeout, "lie-fi" hangs for a minute |
| Stale while revalidate | Cache now, update behind | Avatars, article lists | The user sees the previous version once |

Two rules avoid most incidents. The HTML must not be cache-first without an update path, or you ship a version you can never replace. And new
HTML must not run with old assets: precache per version, and switch versions as a unit. `skipWaiting()` while a tab is open can give a page from
version 5 the lazy chunks of version 6. Prompt for a reload.

A service worker caches **responses**. Once you need queries, relations or local edits, put the data in IndexedDB and leave the service
worker the shell.

## Storage you do not control

- **Quota.** Limits are generous (Chromium and recent Safari allow an origin a share of the disk of around 60%, Firefox 10% up to 10 GB for
  best-effort storage), but a full disk gives you far less. Writes throw `QuotaExceededError`: handle it, and drop caches before user data.
- **Eviction.** Under disk pressure, browsers delete best-effort storage for a whole origin. `navigator.storage.persist()` asks for an
  exemption, which each browser grants by its own rules.
- **The seven-day rule.** Safari deletes script-written storage of a site after seven days of browser use without user interaction with
  that site. Web apps added to the home screen are not affected.
- **Durability.** A transaction reported as complete may still be in an OS buffer. `durability: 'strict'` flushes it, more slowly. Use it for the outbox.

So local data has two classes. A **cache** can be fetched again. An **unsent write** exists nowhere else. Never delete the second to make room for the first,
and tell users how many changes are still only on their device.

## The sync protocol

A good protocol for a server-ordered system has three verbs and one number.

```ts
interface SyncApi {
  /** Everything after a cursor. `reset` means: too old, load a snapshot instead. */
  pull(cursor: number): Promise<{ ops: OpEvent[]; cursor: number; reset?: boolean }>
  /** Pending ops, oldest first, each with its own id. One result per op. */
  push(ops: Op[]): Promise<Array<{ id: string; seq: number } | { id: string; refused: string }>>
  /** Optional: a hint that something changed. The data still comes from pull. */
  poke(onChange: () => void): () => void
}
```

- **Pull by cursor.** The cursor is a server sequence, not a timestamp. "Changed since 10:42:17" loses a row whose transaction started
  before and committed after that moment, and depends on clocks ([time and ordering](/modules/08-distributed/02-time-order-ids)). Deletions must
  appear as ops or tombstones, or deleted items come back.
- **Push ops, not state.** "Set colour to blue" can be merged, "here is my board" cannot. Ops keep their order and their ids.
- **Rebase.** After a pull, replay the pending ops on the new base, exactly as in [lesson 3](/modules/03-client-data/03-optimistic-ui).
- **Results per op.** If op 3 of 40 is refused, ops 4 to 40 must still go through, or one bad record blocks the queue forever.

Limit how far back the log reaches, and know when a snapshot is cheaper. With 200-byte ops and a 50 KB snapshot, catching up costs more
than reloading from 50,000 / 200 = **250 missed ops** on.

<ArchDiagram
  title="Three steps towards offline"
  :nodes="[
    { id: 'ui', label: 'UI', icon: '🧩', col: 2, row: 1, kind: 'client', note: 'Reads from the closest store available. In stage 3 it never waits for the network.' },
    { id: 'sw', label: 'Service worker', icon: '⚙️', col: 3.6, row: 2, kind: 'client', note: 'Serves the app shell without a network. Versioned as a unit.' },
    { id: 'db', label: 'Local database', icon: '💾', col: 1, row: 2, kind: 'data', at: 2, note: 'IndexedDB: the confirmed base with its cursor, and drafts. The browser may evict it.' },
    { id: 'out', label: 'Outbox', icon: '📤', col: 1, row: 3.3, kind: 'async', at: 3, note: 'Pending ops in order. The only data on the device that exists nowhere else.' },
    { id: 'api', label: 'Sync API', icon: '🖥️', col: 2.6, row: 4.3, kind: 'service', note: 'Push ops, pull by cursor. Checks permissions and business rules for each op.' },
    { id: 'log', label: 'Op log', icon: '📜', col: 4, row: 4.3, kind: 'data', at: 3, note: 'Assigns the order. Kept as long as devices may stay away, with snapshots for the rest.' },
  ]"
  :edges="[
    { from: 'ui', to: 'sw', label: 'load app' },
    { from: 'ui', to: 'api', label: 'fetch' },
    { from: 'ui', to: 'db', label: 'read', at: 2 },
    { from: 'db', to: 'out', label: 'same transaction', at: 3 },
    { from: 'out', to: 'api', label: 'push', kind: 'async', at: 3 },
    { from: 'api', to: 'log', label: 'append', at: 3 },
  ]"
  :stages="[
    { title: 'Shell', say: 'A service worker makes the app open. Data still needs the network. Often this is enough.' },
    { title: 'Local reads', say: 'Data is persisted, so the app shows something useful at once and refreshes behind it. Now schema migrations are yours.' },
    { title: 'Local writes', say: 'Edits are stored with their op in one transaction and pushed later. Now conflicts, order and refusals are yours too.' },
  ]"
/>

## Resolving conflicts

Two people changed the same thing without knowing about each other. The options, by growing cost:

| Strategy | Result | Costs | Fits |
| --- | --- | --- | --- |
| **LWW per record** | One change disappears | Nearly nothing | Single-user data on several devices |
| **LWW per field** | Loses only same-field conflicts | Ops with changed fields | Forms, cards, boards |
| **Domain merge** | A rule you write: add quantities, union tags, status only moves forward | Thinking, per type | Counters, sets, workflows |
| **Ask the user** | Correct, if they understand the question | A merge UI, and their time | Rare and valuable: contracts, code |
| **OT** | All text edits survive and converge | A central server, transformation functions that are hard to get right | Text with a server |
| **CRDT** | All edits converge in any order, without a server | Metadata per element, tombstones, a library in your bundle | Text and structures, peer-to-peer, long offline |

Two clarifications save long meetings. First, "last" in LWW should mean **the order in which the server received the ops**. Device clocks are wrong by
minutes, sometimes by years. Second, **convergence is not correctness**. A CRDT guarantees that all replicas end up *equal*. If two people rewrite the
same sentence, every replica ends up with the same mixture of both.

[The collaborative editor case](/modules/11-frontend-cases/04-collaborative-editor) works through OT and CRDTs with the same concurrent insert.

## Migrations on devices you do not control

A server migration runs once, on a database you can see. A client migration runs on every device, when *it* next opens the app, from
whatever version it had, with no one watching.

1. **Migrate forward from any version**, step by step, in IndexedDB's `upgradeneeded`. For cached data the best migration is to delete it and pull again.
2. **Never delete the outbox in a migration.** It holds ops in the *old* format. Put a format version in each op and convert on read.
3. **The server accepts old op formats** for as long as a device may stay offline, plus a margin. With seven days of offline that is an
   API compatibility promise of weeks, not one deploy.
4. **Old tabs block upgrades.** A second tab keeps the old version open and your upgrade waits. Listen for `versionchange`, close the connection, and ask that
   tab to reload.

## Background Sync and expired sessions

The Background Sync API can wake a service worker when the network returns, with the tab closed. It is available in Chromium browsers only, so treat it as a bonus. The
dependable moments to flush are: after each write, on start, on the `online` event, when the tab becomes visible, and on a timer with backoff.
`navigator.onLine` can say that you are *certainly offline*. `true` means only that there is some network interface. Trust requests, not the flag.

After a week offline the session has expired, and the first push returns 401. The queue must survive this: **pause, sign in again, resume**. Then check
that it is the same user, because replaying Ada's edits as Grace is worse than losing them. Ops can also come back as 403 because access was
removed in the meantime. Show the refused content and let the user copy it.

::: tip 🌉 Frontend bridge
A sync engine is database replication with the browser as a follower that also accepts writes. The cursor is a log position, the snapshot is
the base backup, and the poke is a notification with no guarantee. The problems of
[multi-region writes](/modules/09-reliability/03-multi-region) are the same, with laptops as regions.
:::

::: info 📌 Corkboard
Offline-first, with server order. Edits are accepted for up to 7 days. Estimate the outbox: 20 ops a day × 7 days × 200 bytes = 28 KB. Storage is not the
problem. Catching up is no problem either: 5 editors at that rate produce at most 5 × 20 × 7 = 700 ops, or 140 KB, on a shared board. That is above
the 250-op break-even, so the client loads a 50 KB snapshot and rebases its own 140 ops on it.

Conflicts are LWW per field in `seq` order. A week-old edit therefore gets a *new* `seq` when it arrives and wins over yesterday's edit to the same field. That is a deliberate simplification. Text merging with a CRDT is a later step, for the note body only.
:::

## Choosing

| Option | Choose it when | Avoid it when |
| --- | --- | --- |
| Persisted drafts only | Users are online and occasionally lose the connection | Whole tasks happen without a network |
| Persisted query cache and a service worker | Reading offline is the need | Users must edit |
| Own outbox with server order | A few op types, simple merge rules, an existing backend | Rich text, or dozens of entity types with permissions |
| A sync engine product | Many entities need live and offline behaviour | You cannot accept its data model or its operation |
| CRDT library | Text, canvas structures, peer-to-peer, long divergence | Global invariants (stock, money, uniqueness) |

## ▶ Walkthrough

<SequencePlayer
  title="A week offline, then sync"
  :actors="[
    { id: 'ui', label: 'App', icon: '🧩' },
    { id: 'db', label: 'IndexedDB', icon: '💾' },
    { id: 'api', label: 'Sync API', icon: '🖥️' },
    { id: 'log', label: 'Op log', icon: '📜' },
  ]"
  :steps="[
    { from: 'ui', to: 'db', label: 'edit + op, one txn', say: 'The user edits without a network. The change and its op are stored in one transaction, so neither exists without the other.' },
    { from: 'db', to: 'ui', label: 'saved on this device', kind: 'res', say: 'Only after the transaction completes does the interface say that the change is saved on this device.' },
    { label: 'seven days pass', over: ['ui', 'db'], say: 'The queue grows. Other people keep working on the same board.' },
    { from: 'ui', to: 'api', label: 'push 140 ops', say: 'The network is back, and the app tries to push its queue.' },
    { from: 'api', to: 'ui', label: '401 session expired', kind: 'error', say: 'The session has expired in the meantime. The queue is paused, not cleared.' },
    { from: 'ui', to: 'api', label: 'sign in, same user', say: 'The user signs in, and the app checks that it is the same account that made the edits.' },
    { from: 'ui', to: 'api', label: 'pull after seq 3120', say: 'First it asks for what it has missed, by sequence number.' },
    { from: 'api', to: 'ui', label: 'reset: use snapshot', kind: 'res', say: 'Too much has happened. The server tells the client to load a snapshot instead of replaying hundreds of ops.' },
    { from: 'ui', to: 'db', label: 'new base, rebase', say: 'The snapshot becomes the confirmed base and the pending ops are replayed on top. The user sees both.' },
    { from: 'ui', to: 'api', label: 'push 140 ops', say: 'Now the queue is pushed in order, each op with its original id.' },
    { from: 'api', to: 'log', label: 'append 138', say: 'The server checks each op. It accepts one hundred and thirty-eight and gives them new sequence numbers.' },
    { from: 'api', to: 'ui', label: '138 ok, 2 refused', kind: 'res', say: 'Two edits belong to a note that was deleted. The app shows their text so that the user can keep it.' },
  ]"
/>

## Common pitfalls

::: warning Two stores without a transaction
The entity is written, the tab crashes, the op is not. The device now shows an edit that will never be sent. Write both in one IndexedDB transaction. This is the
transactional outbox pattern, on a phone.
:::

::: warning A poison op at the head of the queue
One op always fails with a 500, the queue retries it forever, and everything behind it waits. Count attempts, set the op aside after a limit, tell the
user, and continue with ops that do not depend on it.
:::

::: warning Testing offline with the DevTools checkbox
That checkbox gives you a clean, immediate failure. Real networks accept the connection and then say nothing. Test with requests that hang, responses that are lost after commit,
a clock set to last year, a full disk, and two tabs.
:::

## Quiz

<Quiz :questions="[
  { q: 'Technicians fill in new inspection reports in basements and never edit each other\'s. What do you build?', options: ['A CRDT document per report', 'A local-first app with peer-to-peer sync', 'An outbox with server order and idempotent creates', 'A service worker that caches the API responses'], answer: 2, explain: 'The work is append-only, so there are no conflicts to merge. It needs durable, repeatable writes. Cached responses alone would not accept new reports.' },
  { q: 'Why should pull use a server sequence rather than a timestamp cursor?', options: ['It is guaranteed not to skip changes that commit late or carry a wrong clock', 'Numbers compress better than dates', 'Timestamps cannot be indexed', 'It allows deletions to be omitted'], answer: 0, explain: 'A row stamped before the cursor can become visible after you have read past it. A gap-free sequence assigned at commit has no such hole.' },
  { q: 'You change the op format. Devices may be offline for 7 days. What is required?', options: ['Clear the outbox in the IndexedDB upgrade', 'Block old clients with a forced update screen', 'Deploy client and server at the same time', 'Keep accepting the old format on the server for weeks'], answer: 3, explain: 'Ops in the old format are already waiting on devices you cannot reach. Clearing the outbox deletes user work, and a simultaneous deploy does not change what is stored.' },
  { q: 'What does a CRDT guarantee when two people rewrite the same sentence offline?', options: ['That the better sentence is kept', 'That all replicas show the same result, which may need manual repair', 'That the later edit wins', 'That the server detects a conflict'], answer: 1, explain: 'Convergence means equal, not sensible. Both sets of insertions survive and the text may read badly on every device.' },
]" />

## Key takeaways

- Decide on the level first: **tolerant, offline-first, or local-first**. They are different architectures with different guarantees.
- Unsent writes are the only irreplaceable data on the device. Protect them from eviction, migrations and logout.
- Sync is **pull by cursor, push ops, rebase**, with one result per op and a snapshot when the gap is large.
- Use the cheapest conflict rule that users accept. LWW per field goes a long way, in server order and never by device clock.
- Convergence is not correctness.
- Old clients come back with old formats and expired sessions. Compatibility is measured in weeks.
