# The design document

> After this lesson you can write a complete design document for a collaborative product and defend each decision with a number or a failure mode.

## Why it matters

A product manager asks for "sticky notes, but live". A demo by Friday would lose edits on the train, show two people
different boards after a dropped message, and apply a move twice when a request is retried. This document prevents
that, organised by the [seven steps](/modules/01-method/01-framework). Each decision comes with its cost.

## Step 1: clarify scope

**Must:** create boards; add, move, edit, recolour and delete notes; see others' changes and cursors live; keep
working offline; owner, editor and viewer roles.
**Won't, for now:** merging of simultaneous typing in one note, comments, version history UI, public links, mobile
apps.

| Quality | Target |
| --- | --- |
| Speed | Local echo under 50 ms; remote changes p95 under 300 ms in region; board open p75 LCP under 2.5 s |
| Availability | 99.9% monthly, about 43 minutes of error budget |
| Durability | An op answered with `applied` survives a crash |
| Offline | Edits accepted for up to 7 days, then synced |
| Limits | 5,000 notes, 50 concurrent editors and 1,000 viewers per board |

Two of these shape the design. "Local echo under 50 ms" keeps the network off the interaction path. "Offline for 7
days" makes the client a replica with its own writes.

## Step 2: set the numbers

| Quantity | Arithmetic | Result |
| --- | --- | --- |
| Ops | 1 M users × 20 ÷ 86,400 s, × 5 at peak | ≈ 230/s, ≈ 1,160/s peak |
| Board opens | 1 M × 10 ÷ 86,400 s, × 5 | ≈ 116/s, ≈ 580/s peak |
| Snapshot traffic | 580/s × 50 KB | ≈ 29 MB/s before compression |
| Op deliveries | 1,160/s × 4 other people | ≈ 4,600/s |
| Log growth | 20 M ops/day × 200 bytes | 4 GB/day, ≈ 1.5 TB/year |
| Open streams | peak concurrent users | 100,000 |
| Cursor messages | if 10% of them move at 10/s | 100,000/s in, 400,000/s out |

* **Writes fit one PostgreSQL primary.** 1,160 small transactions per second is not a reason to shard.
* **Connections, not requests, size the live tier.**
* **Cursors are about 86 times the op traffic.** The 10% is my assumption, but at any plausible value cursors dwarf
  the rest. They never touch the database. Under load, shed them first, then snapshots, and ops last.

## Step 3: define the contract

An **op** is the unit of what is done, sent, stored and broadcast.

```ts
export type Op =
  | ({ id: string; kind: 'add'; noteId: string } & NoteFields)
  | { id: string; kind: 'set'; noteId: string; fields: Partial<NoteFields> }
  | { id: string; kind: 'delete'; noteId: string }

/** An op after the server accepted it: it now has a place in the board's total order. */
export type SequencedOp = Op & { seq: number; actor: string; at: number }
```

`NoteFields` is `pos`, `text` and `color`. Position is **one** field: with separate `x` and `y`, two moves could
combine into a spot nobody chose.

| Endpoint | Purpose |
| --- | --- |
| `GET /api/boards/:id` | Snapshot: notes, title, your role, `seq` |
| `POST /api/boards/:id/ops` | 1 to 100 ops, one result per op |
| `GET /api/boards/:id/ops?after=41` | The log after a `seq`, in pages |
| `GET /api/boards/:id/events` | SSE stream, resumed with `Last-Event-ID` |
| `POST /api/boards/:id/presence` | Cursor position or `null`; never stored |
| `PUT`, `DELETE /api/boards/:id/members/:user` | Owner only |

A batch answers `200` when it was **processed**, with a result per op. Real output for an op, its retry, and an edit
to a missing note:

```json
{"results":[{"id":"demo-op-0001","status":"applied","seq":8}]}
{"results":[{"id":"demo-op-0001","status":"applied","seq":8,"duplicate":true}]}
{"results":[{"id":"demo-op-0002","status":"rejected","code":"note_gone"}]}
```

If one bad op failed the whole request, it would sit at the head of the outbox and block every later edit.
Whole-request errors are `problem+json`, and the client either retries (network, `408`, `429`, `5xx`) or stops
(everything else).

### Data model

This is production PostgreSQL. The lab uses the same tables in SQLite.

```sql
CREATE TABLE users (
  id   uuid PRIMARY KEY,
  name text NOT NULL
);
CREATE TABLE boards (
  id         uuid PRIMARY KEY,
  title      text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 100),
  head_seq   bigint NOT NULL DEFAULT 0,      -- the row every write to this board locks
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE board_members (
  board_id uuid NOT NULL REFERENCES boards (id),
  user_id  uuid NOT NULL REFERENCES users (id),
  role     text NOT NULL CHECK (role IN ('owner', 'editor', 'viewer')),
  PRIMARY KEY (board_id, user_id)
);
CREATE INDEX board_members_by_user ON board_members (user_id);  -- "my boards"

CREATE TABLE ops (
  board_id uuid NOT NULL REFERENCES boards (id),
  seq      bigint NOT NULL,
  op_id    uuid NOT NULL,
  actor_id uuid NOT NULL,
  at       timestamptz NOT NULL DEFAULT now(),
  body     jsonb NOT NULL,
  PRIMARY KEY (board_id, seq),    -- the order, and the resume query
  UNIQUE (board_id, op_id)        -- idempotency
);
CREATE TABLE board_snapshots (
  board_id uuid NOT NULL REFERENCES boards (id),
  seq      bigint NOT NULL,
  notes    jsonb NOT NULL,
  PRIMARY KEY (board_id, seq)
);
```

Opening a board reads the newest snapshot plus the ops after it, at most 99 with a snapshot every 100 ops. Keep only
the newest two per board: 20 M ops a day make 200,000 snapshots of 50 KB, or 10 GB a day, more than the log.

## Step 4: draw the simplest system that works

<ArchDiagram
  title="The design target"
  :nodes="[
    { id: 'web', label: 'Browser', icon: '🌐', col: 2.5, row: 1, kind: 'client', note: 'Store, pending overlay and IndexedDB outbox.' },
    { id: 'bff', label: 'BFF + edge', icon: '🛡️', col: 2.5, row: 2.1, kind: 'edge', note: 'Static files, sessions, refusal of cross-site writes.' },
    { id: 'api', label: 'Ops API', icon: '✍️', col: 1.4, row: 3.2, kind: 'service', note: 'One transaction per batch.' },
    { id: 'gw', label: 'SSE gateway', icon: '📡', col: 3.6, row: 3.2, kind: 'service', note: 'Open connections, replay, presence.' },
    { id: 'redis', label: 'Redis pub/sub', icon: '📣', col: 2.5, row: 4.2, kind: 'async', note: 'Loss is fine: gateways check the seq and read the log.' },
    { id: 'pg', label: 'PostgreSQL', icon: '🐘', col: 2.5, row: 5.5, kind: 'data', note: 'The only source of truth.' },
  ]"
  :edges="[
    { from: 'web', to: 'bff', label: 'HTTP/2', both: true },
    { from: 'bff', to: 'api', label: 'POST ops' },
    { from: 'bff', to: 'gw', label: 'SSE' },
    { from: 'api', to: 'redis', label: 'publish', kind: 'async' },
    { from: 'redis', to: 'gw', label: 'subscribe', kind: 'async' },
    { from: 'api', to: 'pg', label: 'append' },
    { from: 'gw', to: 'pg', label: 'replay' },
  ]"
/>

## Step 5: find what breaks first

| Failure | What the user sees | What the design does |
| --- | --- | --- |
| Request or answer lost | "Saving 1 change…" for longer | Resend the same op id; the unique key makes it harmless |
| Stream drops | "Reconnecting…" | Reopen from the last `seq` |
| Redis loses a message | A change is late | The next message or heartbeat shows the gap; the gateway reads the log |
| PostgreSQL primary fails over | Editing continues, saving waits | The outbox holds ops |
| Client a week offline | Old edits arrive and win | Accepted (ADR 3); older than 7 days is dropped, with a message |
| Backup restored | The client is ahead of the server | `reset`: load a snapshot and resend what is unconfirmed |

If a restored board has grown past the client's old `seq`, that position looks valid but refers to a different
history. A production design needs an `epoch` per board, bumped on restore and sent with every `seq`. The lab leaves
it out.

## Step 6: deepen one part, the sync protocol

**Opening.** Load the snapshot at `seq` S, then open the stream from S. Anything accepted in between is replayed from
the log.

**Applying.** The client accepts exactly `confirmed + 1`. It skips a lower number and reopens the stream on a higher
one. Rejected ops do not consume a number.

**Lost tail.** A gap is only visible when a *later* op arrives. To reveal a lost last op, the heartbeat carries the
current `seq`.

**Rebase.** `view = pending ops applied on top of confirmed state`. When Bo's op arrives under Ada's unsent one, the
view is recomputed. Ada's op will come later, so she already sees the outcome.

**Conflicts.** Bo and Ada edit note 5 at the same time:

| `seq` | Op | text | color |
| --- | --- | --- | --- |
| 41 | | Try canary | yellow |
| 42 | Bo: `set color` | Try canary | **pink** |
| 43 | Ada: `set text` | **Try canary on 1%** | pink |
| 44 | Bo: `set text` | **Skip the canary** | pink |

Different fields merge. On the same field the later `seq` wins: Ada's sentence is gone from the board, though not from
the log. An edit to a deleted note is rejected with `note_gone`, and the interface hands the text back.

**Roles.** Checked for every op inside the write transaction, after the duplicate check. If an editor is demoted
between a lost answer and the retry, the op *did* happen, and the answer must say so.

## Step 7: state trade-offs, as ADRs

**ADR 1: SSE plus POST instead of WebSocket.** *Context:* updates flow mostly from server to client; writes need
status codes, retries and idempotency. *Decision:* writes are ordinary requests, updates are an SSE stream.
*Consequences:* standard tooling, trivial resume; HTTP/2 is required, because browsers allow only about six HTTP/1.1
connections per host; every cursor update is a full request. *Revisit when* cursor traffic dominates the bill: move
presence alone to a WebSocket.

**ADR 2: the server assigns the order.** *Context:* clients' clocks are wrong and offline edits arrive days late.
*Decision:* a per-board `seq`, assigned under a lock on the board row. *Consequences:* one number gives order, gap
detection and resume; writes to one board are serialized, which 50 editors will not notice, and need its primary.
*Revisit when* one board needs writes in two regions at once.

**ADR 3: last writer wins per field, not a CRDT.** *Context:* most edits touch different notes or fields. *Decision:*
plain assignment in `seq` order. *Consequences:* a reducer of 20 lines and readable data; simultaneous typing in one
note loses one version, and a stale offline edit can overwrite newer text. *Revisit when* support tickets show lost
text: only the `text` field moves to a CRDT.

**ADR 4: op log plus snapshots, not a `notes` table.** *Context:* clients resume from a position. *Decision:* the log
is the source of truth, snapshots are derived. *Consequences:* resume, audit and history from one table; "find all
pink notes" needs a separate read model; the log needs archiving.

::: tip 🌉 Frontend bridge
The reducer is a Redux reducer, the log is the action history, and the snapshot is persisted state. What is new: many
people dispatch, and one server decides the order.
:::

::: info 📌 Corkboard
This page **is** the Corkboard design. Reuse it for the ten-minute version in [the last
lesson](/modules/15-capstone/03-evolve).
:::

## Choosing

| Option | Choose it when | Avoid it when |
| --- | --- | --- |
| Poll every few seconds | Internal tool, few users, delay is fine | You need live cursors or offline edits |
| **Server order + LWW per field** | Small structured fields, a server that is usually reachable | People write long text together |
| CRDT for everything | Rich text, peer-to-peer, long offline periods | You need server-side validation and simple queries |
| Hosted sync service | Collaboration is not your core product | Data residency, cost at scale or custom rules forbid it |

## ▶ Walkthrough

<SequencePlayer
  title="A lost answer, a conflict and a clean end"
  :actors="[
    { id: 'ada', label: 'Ada', icon: '👩' },
    { id: 'api', label: 'Ops API', icon: '✍️' },
    { id: 'gw', label: 'Gateway', icon: '📡' },
  ]"
  :steps="[
    { from: 'ada', to: 'ada', label: 'pending: text A', say: 'Ada edits a note. Her screen shows it at once, on top of state 41.' },
    { from: 'gw', to: 'ada', label: '42: color pink', kind: 'event', say: 'Bo was first and got 42. Ada sees pink, with her own text.' },
    { from: 'ada', to: 'api', label: 'POST op a1', say: 'The server gives it 43 and commits.' },
    { from: 'api', to: 'ada', label: 'answer lost', kind: 'error', say: 'The network drops, and with it the answer and her stream.' },
    { from: 'ada', to: 'api', label: 'POST op a1 again', say: 'After a random wait she sends it again.' },
    { from: 'api', to: 'ada', label: '43, duplicate', kind: 'res', say: 'The server repeats its first answer.' },
    { from: 'gw', to: 'ada', label: 'replay after 42', kind: 'event', say: 'Her stream reopens. Her own op arrives and leaves the pending list.' },
  ]"
/>

## 🎬 Watch

<VideoEmbed id="4HlNv1qpZFY" title="Server-Sent Events Crash Course" author="Hussein Nasser" />

## Common pitfalls

::: warning Publishing before the commit
If the transaction then rolls back, other screens show an edit that never happened, under a `seq` that is used again.
:::

::: warning Deduplicating for less time than clients can be offline
A phone can retry an op after 7 days. If op ids are forgotten after 24 hours, that retry becomes a second edit.
:::

::: warning Ordering by client timestamp
A laptop whose clock is an hour ahead would win every conflict for an hour.
:::

## Quiz

<Quiz :questions="[
  { q: 'A colleague suggests separate <code>x</code> and <code>y</code> fields, for finer merging. Your answer?', options: ['Agree: finer fields lose less data', 'Agree, if both carry timestamps', 'Decline: two moves could mix', 'Decline: it doubles the storage'], answer: 2, explain: 'An x from one move with a y from another is a spot nobody chose.' },
  { q: 'The stream drops the last op of the day. Which mechanism reveals it?', options: ['The heartbeat', 'Gap detection', 'The retry of the author', 'The next snapshot'], answer: 0, explain: 'Without a later op there is no visible gap, so something has to state the expected position.' },
  { q: 'An editor is demoted. A retry then arrives for an op accepted before that. What is the answer?', options: ['403 for the whole request', 'Rejected with <code>forbidden</code>', 'Nothing', 'Applied, with the original <code>seq</code>'], answer: 3, explain: 'A retry asks what happened, not for permission.' },
  { q: 'Which number argues most strongly for a separate gateway tier?', options: ['1.5 TB of log per year', '100,000 streams next to 1,160 writes/s', '580 board opens per second', '50 KB per snapshot'], answer: 1, explain: 'An API deploy should not disconnect 100,000 people.' },
]" />

## Key takeaways

* One gap-free number per board gives order, gap detection, resume and conflict resolution.
* Idempotency must outlast the longest time a client can stay away.
* Estimate ephemeral traffic too. Here cursors dominate.
* An ADR is complete when it names its cost and the signal that would change your mind.
