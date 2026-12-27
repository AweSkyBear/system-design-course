# Offline-first & sync engines

> After this lesson you can choose how far offline support should go, design the sync protocol and conflict rule for it, and list
> the device problems that come with that choice.

## Why it matters

"It should work offline" is one line in a requirements document and anything from two days to two years of work. Filling in
forms in a basement, reading in a tunnel, and merging a week of parallel edits are all called "offline".

The cost sits in **writes**: where they wait, how they are replayed, who wins, and what
happens when the app is three versions older than the server.

## Three levels

| Level | Promise | Truth lives | Typical cost |
| --- | --- | --- | --- |
| **Offline tolerant** | The app opens, shows recent data, and does not lose typed text | Server | A service worker and persisted drafts |
| **Offline-first** | Reads and writes go to a local store; sync runs in the background | Server decides the order | A local database, an outbox, conflict rules, migrations |
| **Local-first** | The device's copy is complete and authoritative; servers relay and back up | Every device | CRDTs, peer identity, often end-to-end encryption, and no central place to enforce a rule |

In an offline-first system the server can still refuse a write. In a local-first system
nobody can, so rules such as "a seat is sold once" cannot be guaranteed. Most business software wants the first or second.

Ask *how long* people are offline and *what they do* meanwhile. Adding is easy to merge, editing shared things is not.

## The read side: service worker strategies

| Strategy | Order | Use for | Risk |
| --- | --- | --- | --- |
| Cache first | Cache, then network | Hashed assets (`app.3f9a.js`) | None: content never changes under a name |
| Network first, with a timeout | Network for 2 to 3 s, then cache | HTML, important data | Without the timeout, "lie-fi" hangs for a minute |
| Stale while revalidate | Cache now, update behind | Avatars, article lists | The user sees the previous version once |

The HTML must not be cache-first without an update path, or you ship a version you can never replace. And new
HTML must not run with old assets: precache per version, and switch versions as a unit. `skipWaiting()` while a tab is open can give a page from
version 5 the lazy chunks of version 6. Prompt for a reload.

A service worker caches **responses**. For queries, relations or local edits, put the data in IndexedDB and leave the service
worker the shell.

## Storage you do not control

- **Quota.** Limits are generous (Chromium and recent Safari allow an origin a share of the disk of around 60%, Firefox 10% up to 10 GB for
  best-effort storage), but a full disk gives you far less. Writes throw `QuotaExceededError`: handle it.
- **Eviction.** Under disk pressure, browsers delete best-effort storage for a whole origin. `navigator.storage.persist()` asks for an
  exemption, which each browser grants by its own rules.
- **The seven-day rule.** Safari deletes script-written storage of a site after seven days of browser use without user interaction with
  that site. Web apps added to the home screen are not affected.
- **Durability.** A transaction reported as complete may still be in an OS buffer. `durability: 'strict'` flushes it, more slowly. Use it for the outbox.

A **cache** can be fetched again. An **unsent write** exists nowhere else. Never delete the second to make room for the first,
and tell users how many changes are still unsent.

## The sync protocol

A server-ordered protocol has three verbs and one number.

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

- **Pull by cursor.** The cursor is a server sequence. A timestamp, "changed since 10:42:17", loses a row whose transaction started
  before and committed after that moment, and depends on clocks ([time and ordering](/modules/08-distributed/02-time-order-ids)). Deletions must
  appear as ops or tombstones, or deleted items come back.
- **Push ops, not state.** "Set colour to blue" can be merged, "here is my board" cannot.
- **Rebase** the pending ops on the new base after a pull, as in [lesson 3](/modules/03-client-data/03-optimistic-ui).
- **Results per op.** If op 3 of 40 is refused, ops 4 to 40 must still go through.

Limit how far back the log reaches. With 200-byte ops and a 50 KB snapshot, catching up costs more
than reloading from 50,000 / 200 = **250 missed ops** on.

<ArchDiagram
  title="Three steps towards offline"
  :nodes="[
    { id: 'ui', label: 'UI', icon: '🧩', col: 2, row: 1, kind: 'client', note: 'Reads from the closest store available.' },
    { id: 'sw', label: 'Service worker', icon: '⚙️', col: 3.6, row: 2, kind: 'client', note: 'Serves the app shell without a network.' },
    { id: 'db', label: 'Local database', icon: '💾', col: 1, row: 2, kind: 'data', at: 2, note: 'IndexedDB: the confirmed base with its cursor, and drafts.' },
    { id: 'out', label: 'Outbox', icon: '📤', col: 1, row: 3.3, kind: 'async', at: 3, note: 'Pending ops in order.' },
    { id: 'api', label: 'Sync API', icon: '🖥️', col: 2.6, row: 4.3, kind: 'service', note: 'Checks permissions and business rules for each op.' },
    { id: 'log', label: 'Op log', icon: '📜', col: 4, row: 4.3, kind: 'data', at: 3, note: 'Assigns the order. Kept as long as devices may stay away.' },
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
    { title: 'Shell', say: 'The app opens, data still needs the network. Often this is enough.' },
    { title: 'Local reads', say: 'The app shows persisted data at once and refreshes behind it. Now schema migrations are yours.' },
    { title: 'Local writes', say: 'Edits are stored and pushed later. Now conflicts, order and refusals are yours too.' },
  ]"
/>

## Resolving conflicts

| Strategy | Result | Costs | Fits |
| --- | --- | --- | --- |
| **LWW per record** | One change disappears | Nearly nothing | Single-user data on several devices |
| **LWW per field** | Loses only same-field conflicts | Ops with changed fields | Forms, cards, boards |
| **Domain merge** | A rule you write: add quantities, union tags, status only moves forward | Thinking, per type | Counters, sets, workflows |
| **Ask the user** | Correct, if they understand the question | A merge UI, and their time | Rare and valuable: contracts, code |
| **OT** | All text edits survive and converge | A central server, transformation functions that are hard to get right | Text with a server |
| **CRDT** | All edits converge in any order, without a server | Metadata per element, tombstones, a library in your bundle | Text and structures, peer-to-peer, long offline |

"Last" in LWW should mean **the order in which the server received the ops**, because device clocks are wrong by
minutes, sometimes by years. And **convergence is not correctness**. A CRDT guarantees that all replicas end up *equal*. If two people rewrite the
same sentence, every replica ends up with the same mixture of both.

[The collaborative editor case](/modules/11-frontend-cases/04-collaborative-editor) works through OT and CRDTs.

## Migrations on devices you do not control

A server migration runs once, on a database you can see. A client migration runs on every device, from whatever version it had.

1. **Migrate forward from any version**, step by step, in IndexedDB's `upgradeneeded`. Cached data is best deleted and pulled again.
2. **Never delete the outbox in a migration.** It holds ops in the *old* format. Put a format version in each op and convert on read.
3. **The server accepts old op formats** for as long as a device may stay offline, plus a margin. With seven days of offline that is an
   API compatibility promise of weeks.
4. **Old tabs block upgrades.** Your upgrade waits while a second tab keeps the old version open. On `versionchange`, close the connection and ask that
   tab to reload.

## Background Sync and expired sessions

The Background Sync API can wake a service worker when the network returns, with the tab closed. It is available in Chromium browsers only, so treat it as a bonus.
Flush after each write, on start, on the `online` event, when the tab becomes visible, and on a timer with backoff.
`navigator.onLine` can say that you are *certainly offline*. `true` means only that some network interface exists.

After a week offline the session has expired, and the first push returns 401. **Pause, sign in again, resume**, and check
that it is the same user, because replaying Ada's edits as Grace is worse than losing them. Ops can also come back as 403 if access was removed.

::: tip 🌉 Frontend bridge
A sync engine is database replication with the browser as a follower that also accepts writes. The cursor is a log position and the snapshot is
the base backup. The problems of [multi-region writes](/modules/09-reliability/03-multi-region) are the same, with laptops as regions.
:::

::: info 📌 Corkboard
Offline-first, with server order. Edits are accepted for up to 7 days. The outbox is small: 20 ops a day × 7 days × 200 bytes = 28 KB.
Catching up: 5 editors at that rate produce at most 5 × 20 × 7 = 700 ops, or 140 KB, on a shared board. That is above
the 250-op break-even, so the client loads a 50 KB snapshot and rebases its own 140 ops on it.

Conflicts are LWW per field in `seq` order. A week-old edit gets a *new* `seq` when it arrives and wins over yesterday's edit to the same field. Text merging with a CRDT is a later step, for the note body only.
:::

## Choosing

| Option | Choose it when | Avoid it when |
| --- | --- | --- |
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
    { from: 'ui', to: 'db', label: 'edit + op, one txn', say: 'The user edits offline. The change and its op are stored in one transaction. Only then does the interface say that it is saved on this device.' },
    { from: 'ui', to: 'api', label: 'push 140 ops', say: 'Seven days later the network is back.' },
    { from: 'api', to: 'ui', label: '401 session expired', kind: 'error', say: 'The queue is paused, not cleared, until the same user has signed in again.' },
    { from: 'api', to: 'ui', label: 'reset: use snapshot', kind: 'res', say: 'This time the app pulls first. It has missed hundreds of ops, so it must load a snapshot.' },
    { from: 'ui', to: 'db', label: 'new base, rebase', say: 'The snapshot becomes the confirmed base, with the pending ops replayed on top.' },
    { from: 'ui', to: 'api', label: 'push 140 ops', say: 'Each op keeps its original id.' },
    { from: 'api', to: 'log', label: 'append 138', say: 'The accepted ops get new sequence numbers.' },
    { from: 'api', to: 'ui', label: '138 ok, 2 refused', kind: 'res', say: 'Two edits belong to a deleted note. The app shows their text so the user can keep it.' },
  ]"
/>

## Common pitfalls

::: warning Two stores without a transaction
The entity is written, the tab crashes, the op is not, and the edit is never sent. Write both in one IndexedDB
transaction.
:::

::: warning A poison op at the head of the queue
One op always fails with a 500 and blocks everything behind it. Count attempts, set the op aside after a limit, tell the
user, and continue with independent ops.
:::

::: warning Testing offline with the DevTools checkbox
That checkbox gives you a clean, immediate failure. Test with requests that hang, responses that are lost after commit,
a clock set to last year, a full disk, and two tabs.
:::

## Quiz

<Quiz :questions="[
  { q: 'Technicians fill in new inspection reports in basements and never edit each other\'s. What do you build?', options: ['A CRDT document per report', 'A local-first app with peer-to-peer sync', 'An outbox with server order and idempotent creates', 'A service worker that caches the API responses'], answer: 2, explain: 'The work is append-only: it needs durable, repeatable writes and no merging.' },
  { q: 'Why should pull use a server sequence rather than a timestamp cursor?', options: ['It does not skip changes that commit late or carry a wrong clock', 'Numbers compress better than dates', 'Timestamps cannot be indexed', 'It allows deletions to be omitted'], answer: 0, explain: 'A row stamped before the cursor can become visible after you have read past it.' },
  { q: 'You change the op format. Devices may be offline for 7 days. What is required?', options: ['Clear the outbox in the IndexedDB upgrade', 'Block old clients with a forced update screen', 'Deploy client and server at the same time', 'Keep accepting the old format on the server for weeks'], answer: 3, explain: 'Ops in the old format are already waiting on devices you cannot reach.' },
  { q: 'What does a CRDT guarantee when two people rewrite the same sentence offline?', options: ['That the better sentence is kept', 'That all replicas show the same result, which may need manual repair', 'That the later edit wins', 'That the server detects a conflict'], answer: 1, explain: 'Convergence means equal, not sensible.' },
]" />

## Key takeaways

- Decide on the level first: **tolerant, offline-first, or local-first**.
- Unsent writes are the only irreplaceable data on the device. Protect them from eviction, migrations and logout.
- Sync is **pull by cursor, push ops, rebase**, with one result per op and a snapshot when the gap is large.
- Use the cheapest conflict rule that users accept. LWW per field goes a long way, in server order.
- Old clients come back with old formats and expired sessions. Compatibility is measured in weeks.
