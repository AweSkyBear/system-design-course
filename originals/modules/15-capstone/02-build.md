# Build guide (milestones)

> After this lesson you can build Corkboard in eight steps, each verified on its own, and compare every step with a working reference.

## Why it matters

The usual way to build real-time collaboration is to start with the socket, because that is the exciting part. Then
the reconnect bug appears, then the duplicate, then the flicker, and each fix adds a flag. The order below is the
reverse: rules first, truth second, network third, interface last. By the time a browser is involved, the hard
questions have been answered in tests that run in a second.

<LabLink lab="15-corkboard" />

Everything in `src/shared/` is pure TypeScript that the server, the tests and the browser import. The server strips
the types when it serves those files, so there is no build step and no second copy of the rules.

## M1: a pure op reducer

**Goal.** Given notes and ops, compute notes. No I/O, no clock, no randomness.

```ts
// src/shared/ops.ts
export function applyOps(notes: Notes, ops: Iterable<Op>): Notes {
  const next = new Map(notes) // copied once per batch, not once per op
  for (const op of ops) {
    const note = next.get(op.noteId)
    switch (op.kind) {
      case 'add':
        if (!note) next.set(op.noteId, { id: op.noteId, pos: op.pos, text: op.text, color: op.color })
        break
      case 'set':
        if (note) next.set(op.noteId, { ...note, ...op.fields })
        break
      case 'delete':
        next.delete(op.noteId)
        break
    }
  }
  return next
}
```

`{ ...note, ...op.fields }` is the entire conflict resolution. It is last-writer-wins per field **because** ops are
applied in `seq` order. The same line would be wrong in a system without a total order.

**Checkpoint.** `node --test test/ops.test.ts`

**Pitfall.** Put validation in two functions. `parseOp` asks whether the input is well formed; `checkOp` asks whether
it is possible on this board now. Only the server's answer to the second counts.

## M2: the op log and snapshots

**Goal.** Accept ops, give them a gap-free order, survive a restart. This is the most important function in the system.

```ts
// src/board-service.ts, inside one transaction per batch
const known = this.#storage.seqOf(boardId, raw.id)
if (known !== undefined) return { id: raw.id, status: 'applied', seq: known, duplicate: true }
if (!allowed) return { id: raw.id, status: 'rejected', code: 'forbidden' }
const op = parseOp(raw)
if (!op) return { id: raw.id, status: 'rejected', code: 'invalid' }
const code = checkOp(notes, op)
if (code) return { id: op.id, status: 'rejected', code }
const sequenced: SequencedOp = { ...op, seq: ++seq, actor, at: this.#now() }
this.#storage.append(boardId, sequenced)
```

The board state is cached in memory, but `current()` always asks the log for newer ops first, so a second instance
cannot make the cache lie. After the commit, and only then, the cache is updated and the ops are published.

SQLite serializes writers with `BEGIN IMMEDIATE`. In PostgreSQL the same role is played by
`SELECT head_seq FROM boards WHERE id = $1 FOR UPDATE`, which locks one board instead of the whole database.

**Checkpoint.** `node --disable-warning=ExperimentalWarning --test test/board-service.test.ts` runs the same tests on
both storage implementations, plus a rollback when the disk is "full".

**Pitfall.** Rejected ops must not consume a `seq`. If they did, clients would see a gap that nobody can fill.

## M3: the HTTP API

**Goal.** Expose M2 so that any request can be repeated without thinking.

```ts
// src/app.ts
case 'POST boards/:id/ops': {
  const { ops } = await readJson(req)
  if (!Array.isArray(ops) || !ops.length || ops.length > LIMITS.opsPerBatch || !hasUsableIds(ops)) {
    throw new HttpError(400, 'bad_batch', `Send 1 to ${LIMITS.opsPerBatch} ops, each with an id`)
  }
  // 200 means "processed": viewers get one `forbidden` result per op, like any other rejection.
  return sendJson(res, 200, { results: boards.submit(boardId, user.id, ops) })
}
```

**Checkpoint.** With `npm run dev` running (Git Bash, macOS or Linux):

```bash
curl -s -c jar localhost:3000/api/session -H 'content-type: application/json' -d '{"userId":"bo"}'
OP='{"ops":[{"id":"demo-op-0001","kind":"set","noteId":"seed-note-5","fields":{"pos":{"x":640,"y":420}}}]}'
curl -s -b jar localhost:3000/api/boards/demo-board/ops -H 'content-type: application/json' -d "$OP"
curl -s -b jar localhost:3000/api/boards/demo-board/ops -H 'content-type: application/json' -d "$OP"
```

```json
{"results":[{"id":"demo-op-0001","status":"applied","seq":8}]}
{"results":[{"id":"demo-op-0001","status":"applied","seq":8,"duplicate":true}]}
```

**Pitfall.** Do not return `409` for a duplicate. The client did nothing wrong, and an error status sends it into its
failure path for an edit that succeeded.

## M4: an event stream that resumes

**Goal.** Push ops in order, and continue after any interruption.

The hub follows one rule: **a published op is a hint, the log is the truth.** Each connection remembers the last `seq`
it was sent.

```ts
// src/hub.ts
publish(boardId: string, ops: SequencedOp[]) {
  for (const connection of [...(this.#boards.get(boardId)?.values() ?? [])]) {
    const fresh = ops.filter((op) => op.seq > connection.seq)
    if (!fresh.length) continue
    if (fresh[0]!.seq === connection.seq + 1) this.#write(connection, fresh)
    else this.#catchUp(connection)
  }
}
```

`#catchUp` reads the log. The same function serves a new connection, a reconnect, a lost message and the heartbeat. A
connection registers **before** it reads the log, so an op cannot fall between the two. If a client is more than
1,000 ops behind, or ahead of the log, it gets a `reset` event and loads a snapshot instead.

**Checkpoint.** Resume after 6, using the cookie from M3 (long lines shortened):

```bash
curl -sN -b jar -H 'Last-Event-ID: 6' 'localhost:3000/api/boards/demo-board/events?client=curl-client-1'
```

```text
id: 8
event: ops
data: {"ops":[{"id":"seed-op-7", … "seq":7, … },{"id":"demo-op-0001", … "seq":8, … }]}

event: ready
data: {"seq":8,"role":"editor","peers":[],"heartbeatMs":10000}
```

**Pitfall.** Cap what you buffer. When a reader stops reading, `res.write` keeps filling memory. The lab closes a
connection with more than 1 MB waiting; resuming is cheap, an out-of-memory crash is not.

## M5: the client store

**Goal.** Instant edits that survive everything the server says. Two inputs, one derived view:

<ArchDiagram
  title="Inside the client"
  :nodes="[
    { id: 'ui', label: 'Board UI', icon: '🖱️', col: 2.5, row: 1, kind: 'client', note: 'Renders the view, and only the view. It never edits notes directly.' },
    { id: 'view', label: 'view (derived)', icon: '👁️', col: 2.5, row: 2.2, kind: 'client', note: 'applyOps(confirmed, pending). Recomputed when either input changes.' },
    { id: 'pend', label: 'pending ops', icon: '⏳', col: 1.3, row: 3.2, kind: 'async', note: 'My edits that the stream has not brought back yet. Rejecting one means removing it.' },
    { id: 'conf', label: 'confirmed + seq', icon: '✅', col: 3.7, row: 3.2, kind: 'data', note: 'Changes only through sequenced ops, one number at a time.' },
    { id: 'box', label: 'IndexedDB', icon: '💾', col: 1.3, row: 4.6, kind: 'data', note: 'The durable copy of unanswered ops, scoped by user and board.' },
    { id: 'srv', label: 'Server', icon: '🖥️', col: 2.7, row: 5.4, kind: 'external', note: 'Orders and stores ops. Its answers and its stream are the only way to change confirmed state.' },
  ]"
  :edges="[
    { from: 'view', to: 'ui', label: 'render' },
    { from: 'ui', to: 'pend', label: 'submit(op)' },
    { from: 'pend', to: 'view', label: 'overlay' },
    { from: 'conf', to: 'view', label: 'base' },
    { from: 'pend', to: 'box', label: 'persist' },
    { from: 'pend', to: 'srv', label: 'POST ops', both: true },
    { from: 'srv', to: 'conf', label: 'SSE ops' },
  ]"
/>

```ts
// src/shared/client-store.ts
get view(): Notes {
  this.#view ??= this.#pending.length
    ? applyOps(this.#confirmed.notes, this.#pending.map((p) => p.op))
    : this.#confirmed.notes
  return this.#view
}
```

Rebase is "a remote op changed `confirmed`". Rollback is "an op left `pending`". Neither needs its own code, and no
"previous value" is saved anywhere. That matters: restoring a saved value would also undo whatever others did since.

The subtle case is the answer that arrives before the stream event. Removing the op from `pending` right away would
make the edit vanish until the event comes. So the store records the `seq` and keeps the overlay:

```ts
if (result.seq <= this.#confirmed.seq) return false // already part of confirmed state
// Accepted, but the stream is behind. Keep the overlay, or the edit would flicker away and back.
p.ackedSeq = result.seq
```

**Checkpoint.** `node --test test/client-store.test.ts`

## M6: outbox and offline

**Goal.** Unsent work survives a closed tab, and retries stay correct.

Offline is not a mode. Edits always go through the outbox; when the network is there, it empties in milliseconds. One
batch is in flight at a time, so ops arrive in the order the user made them.

Unsent edits to the same note are merged, so holding an arrow key does not produce 40 ops. But only **unsent** ones:

```ts
const last = this.#pending.at(-1)
if (last && !last.sent && last.op.kind === 'set' && op.kind === 'set' && last.op.noteId === op.noteId) {
  last.op = { ...last.op, fields: { ...last.op.fields, ...op.fields } }
```

Once an op may have left the device, its id stands for that exact content. If you changed it, the server might already
hold the old version, answer `duplicate`, and silently ignore the new one. Ops restored from IndexedDB count as sent,
because the tab that died cannot tell us.

**Checkpoint.** In the browser: switch on **Offline**, move a note, reload the page. The move is still there and is sent.

**Pitfall.** Scope the outbox by user as well as board. Otherwise the next person who signs in on a shared computer
sends your edits under their name.

## M7: presence

**Goal.** Live cursors that cost no storage. Positions are kept in the memory of the gateway, sent at most ten times a
second, cleared by a heartbeat once they are ten seconds old, and not sent at all when nobody else is on the board. Presence events
carry **no** SSE `id`, because there is nothing to resume.

```ts
// public/app.js
if (client.status === 'live' && client.peers.size && canEdit(client.role)) transport.cursor(cursor).catch(() => {})
```

A lost cursor update is not an error; the next one replaces it. That is why the `catch` is empty here and nowhere else
on the write path.

**Checkpoint.** Open `127.0.0.1:3000` as Ada and `localhost:3000` as Bo. Different host names have separate cookies, so
one browser can be two people.

## M8: roles

**Goal.** Permissions that hold for work already in progress. Hiding buttons is courtesy; the check in M2 is security.
What is easy to forget is the stream: it was authorized when it opened and may stay open for hours.

```ts
// src/hub.ts, roleChanged()
if (!role) {
  connection.sink.send({ type: 'revoked' })
  this.#drop(connection)
  continue
}
connection.role = role
```

A demoted editor's interface becomes read-only at once, and unsent ops are refused and roll back with a message.
Signing out ends streams too. Boards you may not see answer `404`, not `403`, so ids cannot be probed.

**Checkpoint.** `npm test`. All eight milestones together:

```text
ℹ 150 runs: 9193 ops made, 6821 applied, 2372 rejected
ℹ tests 49
ℹ pass 49
ℹ fail 0
```

## The test that finds what you did not think of

The first of those lines comes from `test/convergence.test.ts`. It runs three real sync clients against the real
service on a simulated network that drops requests, loses answers, delays, repeats and swallows events, crashes tabs
and changes roles. Then the network heals, and every client must show exactly the server's board. Time is virtual and
randomness is seeded, so 150 runs take about a second and `SEED=14` replays one of them.

It found two design errors in this implementation before any browser did:

* When the `ready` event was lost, heartbeats kept the connection looking healthy while the client waited forever. Now
  a heartbeat before `ready` triggers a reconnect.
* The role was checked for the whole request before duplicates were. The totals of applied and rejected ops added up to
  more than the ops made: some edits were on the board *and* reported as undone.

It also missed one. All its clients had an outbox, so `outbox?.put(store.enqueue(op))` looked fine; without an outbox,
optional chaining skips the argument too, and the edit was never recorded. An integration test caught that.

::: tip 🌉 Frontend bridge
`SyncClient` gets its network, clock and storage passed in, for the same reason you mock `fetch` in a component test.
Here the reward is larger: the fake network can be far nastier than the real one, and fails the same way every time.
:::

::: info 📌 Corkboard
All canonical decisions are visible in the code: `POST` with client-generated op ids, SSE resumed by `seq`, LWW per
field, an op log with snapshots, a session in an `HttpOnly` cookie. The in-process hub stands where Redis goes, and
SQLite where PostgreSQL goes.
:::

## Choosing

| Decision in the code | Choose it when | Avoid it when |
| --- | --- | --- |
| Reading SSE with `fetch` (the lab) | You need HTTP status codes, headers and one resume position | You want the smallest client: `EventSource` reconnects by itself |
| Reconnect as the only recovery | Replay is cheap, as with a short log tail | Reconnects are expensive: fetch only the missing range |
| One batch in flight | Order matters and round trips are short | High latency and high volume: use numbered parallel batches |
| Sharing code between client and server | Both sides run TypeScript and deploy together | Old clients live for months: version the rules explicitly |

## ▶ Walkthrough

<SequencePlayer
  title="A tab dies with an op in flight"
  :actors="[
    { id: 'tab', label: 'Tab', icon: '🌐' },
    { id: 'idb', label: 'IndexedDB', icon: '💾' },
    { id: 'api', label: 'Ops API', icon: '✍️' },
    { id: 'gw', label: 'Hub', icon: '📡' },
  ]"
  :steps="[
    { from: 'tab', to: 'idb', label: 'put op a1', say: 'The user drops a note. The op is applied locally and written to IndexedDB.' },
    { from: 'tab', to: 'api', label: 'POST a1', say: 'It is sent at once.' },
    { from: 'api', to: 'api', label: 'append as 43', say: 'The server stores it as number 43 and publishes it.' },
    { from: 'tab', to: 'tab', label: 'crash', kind: 'error', say: 'The tab is killed before the answer arrives. Memory is gone, IndexedDB is not.' },
    { from: 'idb', to: 'tab', label: 'restore a1', kind: 'res', say: 'The user reopens the page. The op is restored and marked as sent, so nothing will be merged into it.' },
    { from: 'api', to: 'tab', label: 'snapshot, seq 43', kind: 'res', say: 'The snapshot already contains the move. Applying a1 on top changes nothing.' },
    { from: 'tab', to: 'gw', label: 'events after 43', say: 'The stream opens from the snapshot position.' },
    { from: 'tab', to: 'api', label: 'POST a1 again', say: 'The client still has no answer for a1, so it asks again.' },
    { from: 'api', to: 'tab', label: '43, duplicate', kind: 'res', say: 'The id is known. Since 43 is already confirmed, the op leaves pending.' },
    { from: 'tab', to: 'idb', label: 'remove a1', say: 'The outbox forgets it. One edit, sent twice, applied once.' },
  ]"
/>

## Common pitfalls

::: warning Mutating state from two places
If the drag handler writes to the notes and the stream does too, there is no state you can trust. Local edits go into
`pending`, server ops into `confirmed`, and rendering reads the view.
:::

::: warning Replacing the text someone is typing
A remote change must not overwrite an open `textarea`. In the lab the field belongs to the user until they leave it.
:::

::: warning A backoff without jitter
When a gateway restarts, all its clients fail in the same second. With equal waits they also return in the same second.
:::

::: warning Rendering once per event
Ops and cursors arrive in bursts. Mark the view as changed and draw once per animation frame.
:::

## Quiz

<Quiz :questions="[
  { q: 'Why does the store not save the previous value of a field to restore after a rejection?', options: ['It would use too much memory on large boards', 'It would undo changes that others made in the meantime', 'IndexedDB cannot store partial objects', 'The server already sends the previous value back'], answer: 1, explain: 'The previous value is outdated as soon as a remote op arrives. Removing the op from the overlay reveals current confirmed state instead.' },
  { q: 'The POST answer says <code>seq</code> 50, but the stream has only reached 47. What should the client do with the op?', options: ['Remove it from pending, since it was accepted', 'Apply it to confirmed state and set the position to 50', 'Send it again until the stream delivers it', 'Keep showing it as an overlay until 50 arrives'], answer: 3, explain: 'Removing it causes a flicker. Jumping to 50 would skip 48 and 49. The overlay stays, but the op is no longer sent or counted as unsaved.' },
  { q: 'Why does a connection register with the hub before it reads the log?', options: ['An op committed between the two steps would otherwise be missed', 'Registration is slower than reading the log', 'The log can only be read by registered connections', 'It lets the server count editors for the cap'], answer: 0, explain: 'Read first and an op can slip in after the read and before the subscription. Subscribe first and the worst case is overlap, which the seq check removes.' },
  { q: 'A user moves a note, the request times out, and they move it again. What goes into the outbox?', options: ['One op with the first id and the new position', 'One op with a new id, replacing the first', 'Two ops, each with its own id', 'Nothing until the first op is answered'], answer: 2, explain: 'The first op may already be applied, so its id is frozen. Changing its content would make the server ignore the second move as a duplicate.' },
]" />

## Key takeaways

* Build in the order rules, truth, network, interface. Each layer is testable before the next exists.
* `view = confirmed + pending` turns rebase and rollback into consequences instead of features.
* Treat published messages as hints and the log as truth. One catch-up function then covers every kind of loss.
* An op id names its content. After it may have been sent, never change it.
* Authorization needs an answer for connections that are already open.
* A seeded, hostile simulation finds protocol errors that no amount of clicking will.
