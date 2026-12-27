# Design a collaborative editor

> After this lesson you can design a multi-user text editor, trace a concurrent insert through OT and through a CRDT by hand, and argue
> when to buy instead of build.

## Why it matters

"Can we make this field collaborative, like in Google Docs?" sounds like a feature. It changes the data model, the undo stack, the save button, permissions and the way the backend stores documents. The interview version tests the same thing: do you know which questions a merge algorithm answers, and which it leaves to you?

::: tip Try it first
**Prompt:** "Design a collaborative document editor for a company wiki: several people type at once, see each other's cursors, and can work offline."
Take **20 minutes**. Include this: the document is `HELO`. Ada inserts `L` at position 3, and Grace inserts `!` at position 4, at the same time. Write down which messages are sent, and what each of them sees.
:::

## 1. Clarify scope

| Question | Assumed answer | What it changes |
| --- | --- | --- |
| Rich text or plain? | Rich: headings, lists, bold, tables | The model is a tree with marks, not a string |
| How many at once? | Usually up to 5, cap 50 editing, more reading | Fan-out, and awareness limits |
| Offline? | Hours, sometimes days | Merging must work without the server |
| Is there a server? | Yes, always | Order, permissions and history live there |
| Comments, suggestions? | Comments in version 1 | Anchors must move with the text |
| Version history? | Yes, named versions | Snapshots are kept |

Out of scope: end-to-end encryption, layout for print. "Is there a trusted server?" decides most: with one, both OT and CRDTs are possible, and the server can say no.

## 2. Set the numbers

Assume a typical document has 20,000 characters, and a sender batches its edits.

- **Typing**: 5 characters/s for a fast typist. Batched every 250 ms, that is 4 messages/s for each active person.
- **Fan-out**: 5 editors × 4/s × 4 others = 80 deliveries/s, which is nothing. **50 editors** × 4/s × 49 others = 9,800 deliveries/s for *one* document. That explains the cap, and why awareness has to be limited.
- **Log**: 5 people typing for an hour each: 5 × 3,600 s × 4 = 72,000 ops. At 60 bytes, 4.3 MB for a 20 KB document. **Loading must not replay the log.**
- **Goals**: own keystroke painted within a frame (16 ms), remote edits visible within 300 ms at p95, open p75 under 2 s.

## 3. Define the contract

```ts
interface DocumentModel { blocks: Block[] }                      // an ordered list of blocks
interface Block { id: string; type: 'paragraph' | 'heading' | 'item' | 'table'; text: RichText; attrs: Attrs }

interface Snapshot { docId: string; version: number; state: Uint8Array; role: 'viewer' | 'commenter' | 'editor' }

type ClientMessage =
  | { type: 'update'; id: string; base: number; payload: Uint8Array }     // durable, ordered
  | { type: 'awareness'; cursor: Anchor | null; selection?: [Anchor, Anchor] }   // ephemeral

type ServerMessage =
  | { type: 'update'; version: number; author: string; payload: Uint8Array }
  | { type: 'ack'; id: string; version: number }
  | { type: 'awareness'; user: string; cursor: Anchor | null }
  | { type: 'refused'; id: string; reason: string }

/** A place in the text that survives edits by others: an element id, not an index. */
interface Anchor { element: string; side: 'before' | 'after' }
```

Two channels with different promises: **updates** are durable, ordered and acknowledged. **Awareness** (cursors, names, selections) is lossy, limited in rate, and forgotten when somebody leaves. Mixing them fills the history with cursor movements.

## 4. The simplest system that works

Before drawing a merge engine, ask whether you need one. **A lock per document or block** ("Ada is editing") works for many wikis and costs a week. **Autosave with a version check** and a merge dialog handles rare overlaps. Say this out loud, then explain why the requirement (typing in the same paragraph) rules it out.

<ArchDiagram
  title="Collaborative editor"
  :nodes="[
    { id: 'view', label: 'Editor view', icon: '📝', col: 2, row: 1, kind: 'client', note: 'Turns input into transactions on the model. The DOM is output and never the source of truth.' },
    { id: 'model', label: 'Local replica', icon: '🧬', col: 2, row: 2.1, kind: 'client', note: 'The document with pending local edits. Every keystroke is applied here first.' },
    { id: 'idb', label: 'IndexedDB', icon: '💾', col: 3.7, row: 2.1, kind: 'data', at: 3, note: 'Replica and unsent updates, for offline work and a fast start.' },
    { id: 'room', label: 'Document server', icon: '📡', col: 2, row: 3.3, kind: 'service', note: 'One process owns each open document. It orders, checks and relays updates.' },
    { id: 'peer', label: 'Other editors', icon: '👥', col: 1, row: 2.1, kind: 'client', note: 'Up to 50 editing. Readers can be served from a slower stream.' },
    { id: 'log', label: 'Update log', icon: '📜', col: 1, row: 4.4, kind: 'data', note: 'Append-only. Acknowledge only after an update is stored here.' },
    { id: 'snap', label: 'Snapshots', icon: '📸', col: 3, row: 4.4, kind: 'data', at: 2, note: 'Compacted state every few hundred updates. Opening a document needs one snapshot and a short tail.' },
  ]"
  :edges="[
    { from: 'view', to: 'model', label: 'transaction', both: true },
    { from: 'model', to: 'room', label: 'updates', both: true },
    { from: 'peer', to: 'room', label: 'updates', both: true },
    { from: 'room', to: 'log', label: 'append' },
    { from: 'room', to: 'snap', label: 'compact', kind: 'async', at: 2 },
    { from: 'model', to: 'idb', label: 'persist', at: 3 },
  ]"
  :stages="[
    { title: 'Live and ordered', say: 'One server process per document gives all updates one order. Edits are applied locally first.' },
    { title: 'Fast to open', say: 'Snapshots keep the time to open independent of the age of the document.' },
    { title: 'Offline', say: 'The replica survives a reload. Long offline phases are where the choice between OT and CRDT matters most.' },
  ]"
/>

## 5. What breaks first

1. **Opening old documents**, when all 72,000 updates are replayed.
2. **Undo**, which removes somebody else's words.
3. **One famous document** with 300 people in it.

## 6. Deep dives

### Why indexes are not enough

Start with `HELO`. Ada types `L` at 3 and sees `HELLO`. Grace types `!` at 4 and sees `HELO!`. Each sends her insert, and the other applies it as it is:

- Ada applies `insert(4, "!")` to `HELLO` and gets `HELL!O`.
- Grace applies `insert(3, "L")` to `HELO!` and gets `HELLO!`.

The replicas have **diverged**, and nobody sees an error. "Position 4" was correct in Grace's document, and means something else in Ada's.

### Operational transformation

OT keeps the indexes, and **adjusts an operation** for those that were applied before it without its author knowing.

```ts
interface Insert { at: number; text: string }

/** Shift `op` so that it means the same after `done` has been applied. */
function transform(op: Insert, done: Insert, doneWinsTies: boolean): Insert {
  const shift = done.at < op.at || (done.at === op.at && doneWinsTies)
  return shift ? { ...op, at: op.at + done.text.length } : op
}
```

- Ada receives `insert(4, "!")`. Her own insert was at 3, and 3 < 4, so it becomes `insert(5, "!")`. `HELLO` becomes `HELLO!`.
- Grace receives `insert(3, "L")`. Her own was at 4, which is not before 3, so it stays. `HELO!` becomes `HELLO!`.

Equal. With **ties**, both must decide the same way. In `AB`, Ada inserts `X` at 1 and Grace `Y` at 1, and the server orders Ada first, so the earlier op stays on the left. On Ada's side, `Y` moves to 2: `AXYB`. On Grace's side, `X` arrives and stays at 1, before her `Y`: `AXYB`.

A server that orders everything keeps this manageable: a client has at most one batch in flight, and transforms it and its buffer against what comes in. The price is in the pairs. Every kind of operation needs a rule for every other kind (insert, delete, format, split, merge, table row…), and for rich text that is where the bugs are.

### CRDT

A CRDT removes the index. **Each character gets a permanent id**, and an insert says "after the element with this id". An id is a counter plus a site name. The counter is higher than all counters seen so far.

```ts
interface Id { n: number; site: string }
interface Char { id: Id; ch: string; deleted: boolean }
interface Insert { id: Id; after: Id | null; ch: string }

const newer = (a: Id, b: Id) => a.n > b.n || (a.n === b.n && a.site > b.site)
const same = (a: Id, b: Id) => a.n === b.n && a.site === b.site

export function integrate(doc: Char[], op: Insert): void {
  if (doc.some((c) => same(c.id, op.id))) return            // a repeat: nothing to do
  let i = op.after ? doc.findIndex((c) => same(c.id, op.after!)) + 1 : 0
  while (i < doc.length && newer(doc[i]!.id, op.id)) i++    // concurrent inserts: newer id first
  doc.splice(i, 0, { id: op.id, ch: op.ch, deleted: false })
}
```

This is a simplified RGA, one of the classic sequence CRDTs. For `HELO`, the inserts are "after the first L" and "after O", so neither affects the other. The tie is more interesting. `A` has id `1s`, `B` has `2s`. Ada inserts `X` with id `3a` after `1s`. Grace inserts `Y` with id `3g` after `1s`. At equal counters, `g` is newer than `a`.

| Replica | Has | Receives | Steps | Result |
| --- | --- | --- | --- | --- |
| Ada | `A X B` | `Y 3g`, after A | Next is `X 3a`, not newer than `3g`: stop | `A Y X B` |
| Grace | `A Y B` | `X 3a`, after A | `Y 3g` is newer: skip. `B 2s` is not: stop | `A Y X B` |

Equal, without a server and in any order, as long as an insert arrives after the one it refers to. The result differs from the OT example (`AXYB`), and that is fine: the only requirement is that all replicas agree.

The price is metadata. Each character carries an id, and deleted ones stay as **tombstones**, because a late insert may refer to them. Naively that is tens of bytes per character. Good libraries store runs ("Ada typed these 40 characters") as one entry, which brings it down to a small factor of the text.

### Which one

| | OT with a server | CRDT |
| --- | --- | --- |
| Order | The server decides | Not needed |
| Long offline phases | Transform against everything that was missed: slow and complex | Merge like any other update |
| Server | Must understand operations | Can relay and store bytes, but should still validate |
| Metadata | None in the document | Ids and tombstones |
| Structure moves, invariants | Rules on the server | Hard: concurrent moves can create cycles or duplicates |
| State of tooling | Few complete open libraries | Mature: Yjs, Automerge |

For this scope (offline for days, rich text, a small team), I choose a **CRDT library with a server** that stores, orders for history, and checks permissions. With no offline requirement and an existing editor team, OT remains a sound choice. For objects with independent properties, such as sticky notes or design layers, you need
neither: last-writer-wins per property in server order is enough. That is Corkboard's decision.

### Cursors and awareness

Send an **anchor**, not an index, or the cursor of a colleague drifts by one with every character you type before it. Limit to about 10 updates per second and person, send only the latest, and expire after 30 seconds without a signal. With 50 people, show cursors only for those whose position is on the screen.

Name labels fade after some seconds, and they do not depend on colour alone. Do not announce remote typing to screen readers. Offer a command that says who is here and in which section.

### Undo

Users expect Ctrl+Z to revert **their own** last action. Ada types `X`, Grace types `Y`, Ada presses undo: `X` disappears and `Y` stays. A global stack would remove `Y`.

So each user has a stack of their own operations, and undo creates a **new** operation, the inverse, applied to the *current* document. Others receive it as a normal edit. Group by pauses in typing. One edge case shows depth: Ada deletes a paragraph, Grace has edited in it concurrently, and Ada undoes. Does the text return with or without Grace's edits? With tombstones it can include them. Decide, and test it.

### Snapshots and compaction

Write a snapshot every 500 updates or when the last person leaves, and load snapshot plus tail. For 60-byte updates that is at most 30 KB of tail. Keep the log for as long as devices may be offline, and named versions for as long as the product promises.

Tombstones can be collected only when no replica can refer to them any more, which is not knowable with unlimited offline time. Set a limit ("after 30 days offline, your changes become a copy"), and compaction gets a safe point.

### Permissions

The merge algorithm knows nothing about roles. The server drops updates from viewers, checks each message and not only the connection, and closes sessions when a role is revoked. "Commenters may add comments only" needs inspection of the payload, so either decode it on the server, or keep comments in a separate document with its own rules.

Rich text is input from strangers. Validate it against the schema on arrival, allow only known URL schemes in links, and never pass pasted HTML through.

### Large documents

A block model gives you units. Render the blocks near the viewport, load the text of far blocks on demand, and give each block its own CRDT or lock if documents become huge. Browser search and select-all then need your own implementation. For 300 people in one document, demote late arrivals to viewers and send them batches every second.

### Buy or build

Three layers, three decisions:

1. **Editing surface**: use ProseMirror (or Tiptap on top), Lexical or Slate. Building on raw `contenteditable` means years of IME, selection and clipboard bugs.
2. **Merge engine**: use Yjs or Automerge. Writing your own is justified for simple property models, and rarely for text.
3. **Server**: a room server with persistence is feasible to build. A hosted service is worth its price if collaboration is a feature of your product and not the product itself. Ask how you get your data out.

## 7. Trade-offs and next steps

- **CRDT over OT**: easy offline merges, paid with metadata, opaque binary storage and a dependency at the centre of the data model. Store a readable export (JSON or HTML) with each snapshot, for search and as the way out.
- **One process per document**: simple order, and a hot spot. Route by document id. If the process dies, clients reconnect and resend unacknowledged updates, which are idempotent.
- **Convergence is not agreement**: two people who rewrite a sentence offline get both versions. After a long offline phase, show what was merged and let them review it.

Measure keystroke-to-paint at p95, remote latency, time to open against document age, and **divergence**: clients send a hash of their state from time to time, and any difference at the same version is a bug report.

## ▶ Walkthrough

<SequencePlayer
  title="Two people type in HELO"
  :actors="[
    { id: 'a', label: 'Ada', icon: '👩' },
    { id: 's', label: 'Doc server', icon: '📡' },
    { id: 'g', label: 'Grace', icon: '👩‍💻' },
  ]"
  :steps="[
    { from: 's', to: 'a', label: 'snapshot: HELO, version 7', kind: 'res', say: 'Both open the document and receive the same snapshot, version seven.' },
    { from: 'a', to: 'a', label: 'types L: HELLO', say: 'Ada adds the missing letter. It appears within a frame, without asking the server.' },
    { label: 'Grace types !: HELO!', over: ['g'], say: 'At the same moment, Grace adds an exclamation mark after the O. She sees HELO with the mark at the end.' },
    { from: 'a', to: 's', label: 'L, after the first L', say: 'The update names a neighbour by its permanent id, and not the position three.' },
    { from: 's', to: 's', label: 'version 8', say: 'The server checks that Ada may edit, appends the update to the log and calls it version eight.' },
    { from: 'g', to: 's', label: '!, after O', say: 'The update from Grace names the letter O as its neighbour. It becomes version nine.' },
    { from: 's', to: 'g', label: 'v8: L, after the first L', kind: 'event', say: 'Grace receives the insert. Her own mark does not matter, since the neighbour is still there. She sees HELLO with an exclamation mark.' },
    { from: 's', to: 'a', label: 'v9: !, after O', kind: 'event', say: 'Ada looks for the letter O by id. It has moved from index three to index four, but the id is the same. She sees the same text.' },
    { label: 'both show HELLO!', over: ['a', 'g'], say: 'The replicas have converged. With plain positions, Ada would now see the mark in front of the O.' },
    { from: 'a', to: 'a', label: 'undo removes L only', say: 'Ada presses undo. Only her own insert is reverted, by a new operation. The mark from Grace stays.' },
    { from: 'a', to: 's', label: 'delete that L', say: 'The inverse travels like any other edit. The character becomes a tombstone, so late inserts next to it can still find their place.' },
  ]"
/>

## What interviewers look for

| Signal | Weak | Strong |
| --- | --- | --- |
| Need | Starts with CRDTs | Rules out locking and version checks first |
| Merging | Names an algorithm | Shows divergence with an example, then the fix |
| Guarantees | "CRDTs resolve conflicts" | Convergence, not intention; ties need a rule |
| Undo | The editor's own history | Own operations, inverse applied to the current state |
| Operations | Replays the log | Snapshot, tail, limit for offline time, tombstones |
| Judgement | Builds everything | Buys surface and engine, and says what stays in-house |

## Common pitfalls

::: warning Treating the DOM as the document
Diffing `innerHTML` to find out what changed breaks with extensions, IME and spell checkers. Input goes to the model, and the model renders the DOM.
:::

::: warning Two sources of truth
Saving the text through the old REST endpoint *and* syncing through the CRDT means that one of them overwrites the other. After the migration, all writes go through the document server, including those of scripts and imports.
:::

## Quiz

<Quiz :questions="[
  { q: 'In <code>ABC</code>, Ada inserts <code>X</code> at 1 and Grace inserts <code>Y</code> at 3, at the same time. How must Ada transform the insert from Grace?', options: ['It stays at 3, since it is further to the right', 'It becomes 4', 'It becomes 2', 'It becomes 5'], answer: 1, explain: 'One character was inserted before position 3, so it shifts by one. Ada has AXBC, and inserting at 4 gives AXBCY. Grace has ABCY and applies X at 1 unchanged: the same text.' },
  { q: 'A whiteboard stores shapes with position, size and colour. Two people rarely edit the same property. What do you choose?', options: ['A sequence CRDT for all properties', 'OT with transformation rules for each shape', 'A lock for the whole board', 'Last writer wins per property, in server order'], answer: 3, explain: 'There is no text to interleave. Losing one of two simultaneous colour changes is acceptable, and it needs no metadata.' },
  { q: 'What does a CRDT <em>not</em> give you?', options: ['Identical replicas after all updates have arrived', 'Tolerance for repeated updates', 'A sentence that makes sense after two concurrent rewrites', 'Merging without a central order'], answer: 2, explain: 'It guarantees equal results, not meaningful ones. The product has to show overlapping edits when that matters.' },
  { q: 'Opening a two-year-old document takes 12 seconds. What is the most likely fix?', options: ['Load a compacted snapshot plus the recent updates', 'Use WebAssembly for the merge', 'Send the log compressed', 'Limit documents to 20 editors'], answer: 0, explain: 'The cost grows with the history, not with the text. Compression and faster code only move the problem by some months.' },
  { q: 'Why are cursor positions sent on a separate channel?', options: ['They need stronger ordering', 'They are ephemeral: loss is harmless and they must not enter the history', 'They contain personal data', 'They are larger than text updates'], answer: 1, explain: 'Cursors change often and only the latest one matters. Durable, ordered delivery would fill the log and delay the edits.' },
]" />

## Key takeaways

- First show that you need character-level merging. Locks, or last-writer-wins per property, are often enough.
- **OT adjusts positions; a CRDT names neighbours by permanent id.** Both converge, and both need a rule for ties.
- Converged does not mean correct. Merges after long offline phases deserve a review step.
- Undo reverts your own operations through new ones.
- Snapshots keep documents quick to open, and a limit on offline time makes compaction safe.
- Buy the editing surface and the merge engine. Keep permissions, storage and the way out in your own hands.
