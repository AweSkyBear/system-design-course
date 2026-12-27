# The design document

> After this lesson you can write a complete design document for a collaborative product and defend each decision with a number or a failure mode.

## Why it matters

A product manager asks for "a shared board, like sticky notes, but live". You could have a demo by Friday: a
WebSocket, a broadcast, a `useState`. It would also lose edits on the train, show two people different boards after
a dropped message, and apply a move twice when a request is retried. None of that appears in a demo.

This lesson is the document that prevents it, organised by the [seven steps](/modules/01-method/01-framework). Read
it as an example of the format: decisions first, each with its cost.

## Step 1: clarify scope

**Must:** create boards; add, move, edit, recolour and delete notes; see others' changes and cursors live; keep
working offline; owner, editor and viewer roles.
**Won't, for now:** merging of simultaneous typing in one note, comments, version history UI, public links, mobile
apps.

| Quality | Target |
| --- | --- |
| Responsiveness | Local echo under 50 ms; remote changes p95 under 300 ms in region |
| Loading | Board open: p75 LCP under 2.5 s |
| Availability | 99.9% monthly, about 43 minutes of error budget |
| Durability | An op answered with `applied` survives a crash |
| Offline | Edits accepted for up to 7 days, then synced |
| Limits | 5,000 notes, 50 concurrent editors and 1,000 viewers per board |

Two of these do most of the design work. "Local echo under 50 ms" means the network cannot be on the interaction
path. "Offline for 7 days" means the client is a replica with its own writes, not a view of the server.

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

What they say:

* **Writes fit one PostgreSQL primary.** 1,160 small transactions per second is not a reason to shard.
* **Connections, not requests, size the live tier.**
* **Cursors are about 86 times the op traffic.** The 10% is my assumption, but at any plausible value cursors dwarf
  everything else. They must never touch the database, and they are the first thing to shed under load.

## Step 3: define the contract

An **op** is the unit of everything: what the user did, what is sent, what is stored, what is broadcast.

```ts
export type Op =
  | ({ id: string; kind: 'add'; noteId: string } & NoteFields)
  | { id: string; kind: 'set'; noteId: string; fields: Partial<NoteFields> }
  | { id: string; kind: 'delete'; noteId: string }

/** An op after the server accepted it: it now has a place in the board's total order. */
export type SequencedOp = Op & { seq: number; actor: string; at: number }
```

`NoteFields` is `pos`, `text` and `color`. Position is **one** field: with separate `x` and `y`, two simultaneous
moves could combine into a spot nobody chose.

| Endpoint | Purpose |
| --- | --- |
| `GET /api/boards/:id` | Snapshot: notes, title, your role, and the `seq` it reflects |
| `POST /api/boards/:id/ops` | 1 to 100 ops, one result per op |
| `GET /api/boards/:id/ops?after=41` | The log after a `seq`, in pages, for tools and polling clients |
| `GET /api/boards/:id/events` | SSE stream, resumed with `Last-Event-ID` |
| `POST /api/boards/:id/presence` | Cursor position or `null`; never stored |
| `PUT`, `DELETE /api/boards/:id/members/:user` | Owner only |

A batch answers `200` when it was **processed**, with a result per op. This is real output, sending the same op twice
and then editing a note that does not exist:

```json
{"results":[{"id":"demo-op-0001","status":"applied","seq":8}]}
{"results":[{"id":"demo-op-0001","status":"applied","seq":8,"duplicate":true}]}
{"results":[{"id":"demo-op-0002","status":"rejected","code":"note_gone"}]}
```

Per-op results matter because of the outbox. If one bad op failed the whole request, it would sit at the head of a
user's queue and block every later edit, forever. Whole-request errors are `problem+json` and mean one of two things
to the client: retry (network, `408`, `429`, `5xx`) or stop (everything else).

### Data model

Production PostgreSQL. The lab uses the same tables in SQLite.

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

Opening a board reads the newest snapshot plus the ops after it. With a snapshot every 100 ops, the tail is never
longer than 99. Keep only the newest two per board: 20 M ops a day make 200,000 snapshots, and at 50 KB each that is
10 GB a day, more than the log itself.

## Step 4: draw the simplest system that works

<ArchDiagram
  title="The design target"
  :nodes="[
    { id: 'web', label: 'Browser', icon: '🌐', col: 2.5, row: 1, kind: 'client', note: 'SPA board view with a normalized store, a pending overlay and an IndexedDB outbox.' },
    { id: 'bff', label: 'BFF + edge', icon: '🛡️', col: 2.5, row: 2.1, kind: 'edge', note: 'Serves the shell and static files, turns the HttpOnly session cookie into an identity, refuses cross-site writes.' },
    { id: 'api', label: 'Ops API', icon: '✍️', col: 1.4, row: 3.2, kind: 'service', note: 'Stateless. One transaction per batch: deduplicate, authorize, validate, sequence, append.' },
    { id: 'gw', label: 'SSE gateway', icon: '📡', col: 3.6, row: 3.2, kind: 'service', note: 'Open connections, replay after a reconnect, presence. Deployed and scaled separately from the API.' },
    { id: 'redis', label: 'Redis pub/sub', icon: '📣', col: 2.5, row: 4.2, kind: 'async', note: 'Tells gateways that something happened. Loss is fine, because gateways check the seq and read the log.' },
    { id: 'pg', label: 'PostgreSQL', icon: '🐘', col: 2.5, row: 5.5, kind: 'data', note: 'Members, op log, snapshots, sessions. The only place where truth is decided.' },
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
| Request or answer lost | "Saving 1 change…" a little longer | Resend the same op id; the unique key makes it harmless |
| Stream drops | "Reconnecting…", still editable | Reopen from the last `seq`; replay from the log |
| Redis loses a message | A remote change is late | The next message or the heartbeat shows the gap; the gateway reads the log |
| Gateway instance dies | Its users reconnect | Backoff with full jitter spreads them out |
| PostgreSQL primary fails over | Editing continues, saving waits | The outbox holds ops; `applied` was only sent after a commit |
| API overloaded | Slower saving | Shed cursors first, then snapshots; ops last |
| Client a week offline | Old edits arrive and win | Accepted by design (ADR 3); older than 7 days is dropped, with a message |
| Backup restored | The client is ahead of the server | `reset`: load a snapshot and resend what is unconfirmed |
| Role removed | The board closes | Stream ended, later requests get `404` |

One row deserves honesty. After a restore, if the board grows past the client's old `seq` before the client returns,
its position looks valid but refers to a different history. The cure is an `epoch` per board, bumped on restore and
sent with every `seq`. The lab leaves it out; a production design needs it.

## Step 6: deepen one part, the sync protocol

**Opening.** Load the snapshot at `seq` S, then open the stream from S. Anything accepted in between is in the log,
so it is replayed. Subscribing first and loading second also works, but forces the client to buffer.

**Applying.** The client accepts exactly `confirmed + 1`. Lower is a repeat: skip. Higher is a gap: reopen the
stream. Ops never skip a number, because rejected ops do not consume one.

**Lost tail.** A gap is only visible when a *later* op arrives. If the very last op is lost, nothing would reveal it,
so the heartbeat carries the current `seq`.

**Rebase.** `view = pending ops applied on top of confirmed state`. When Bo's op arrives under Ada's unsent one, the
view is recomputed. Ada's op will be sequenced later than Bo's, so her screen already shows the final outcome.

**Conflicts.** Bo and Ada edit note 5 at the same time:

| `seq` | Op | text | color | pos |
| --- | --- | --- | --- | --- |
| 41 | | Try canary | yellow | 580, 320 |
| 42 | Bo: `set color` | Try canary | **pink** | 580, 320 |
| 43 | Ada: `set text` | **Try canary on 1%** | pink | 580, 320 |
| 44 | Bo: `set text` | **Skip the canary** | pink | 580, 320 |

Different fields merge. On the same field the later `seq` wins and Ada's sentence is gone from the board, though not
from the log. An edit to a deleted note is rejected with `note_gone`, and the interface hands the text back.

**Roles.** Checked for every op inside the write transaction, after the duplicate check. That order matters: if an
editor is demoted between a lost answer and the retry, the op *did* happen, and answering `forbidden` would tell the
user that an edit everyone can see was undone.

## Step 7: state trade-offs, as ADRs

**ADR 1: SSE plus POST instead of WebSocket.** *Context:* updates flow mostly from server to client; writes need
status codes, retries and idempotency. *Decision:* writes are ordinary requests, updates are an SSE stream.
*Consequences:* standard tooling and trivial resume; HTTP/2 is required, because browsers allow only about six
HTTP/1.1 connections per host; every cursor update is a full request. *Revisit when* cursor traffic dominates the
bill: move presence alone to a WebSocket.

**ADR 2: the server assigns the order.** *Context:* clients' clocks are wrong and offline edits arrive days late.
*Decision:* a per-board `seq`, assigned under a lock on the board row. *Consequences:* one number gives order, gap
detection and resume; writes to one board are serialized, which 50 editors will not notice; a write needs the board's
primary. *Revisit when* one board needs writes in two regions at once.

**ADR 3: last writer wins per field, not a CRDT.** *Context:* most edits touch different notes or fields. *Decision:*
plain assignment in `seq` order. *Consequences:* a reducer of 20 lines and readable data; simultaneous typing in one
note loses one version, and a stale offline edit can overwrite newer text. *Revisit when* support tickets show lost
text: only the `text` field moves to a CRDT.

**ADR 4: op log plus snapshots, not a `notes` table.** *Context:* clients resume from a position, so the server needs
"everything since". *Decision:* the log is the source of truth, snapshots are derived. *Consequences:* resume, audit
and history from one table; "find all pink notes" needs a separate read model; the log needs archiving.

::: tip 🌉 Frontend bridge
You have built most of this already. The reducer is a Redux reducer, the log is the action history, and the snapshot
is persisted state. What is new is who dispatches: many people, with one server deciding the order.
:::

::: info 📌 Corkboard
This page **is** the Corkboard design. All numbers and decisions come from the running example, so you can reuse them
when you practise the ten-minute version in [the last lesson](/modules/15-capstone/03-evolve).
:::

## Choosing

| Option | Choose it when | Avoid it when |
| --- | --- | --- |
| Poll the board every few seconds | Internal tool, few users, seconds of delay are fine | You need live cursors or offline edits |
| **Server order + LWW per field** (this design) | Structured objects, small fields, a server that is usually reachable | People write long text together |
| CRDT for everything | Rich text, peer-to-peer, long offline periods | You need server-side validation and simple queries |
| Hosted sync service | A small team, and collaboration is not your core product | Data residency, cost at scale or custom rules rule it out |

## ▶ Walkthrough

<SequencePlayer
  title="A lost answer, a conflict and a clean end"
  :actors="[
    { id: 'ada', label: 'Ada', icon: '👩' },
    { id: 'api', label: 'Ops API', icon: '✍️' },
    { id: 'gw', label: 'Gateway', icon: '📡' },
    { id: 'bo', label: 'Bo', icon: '🧑' },
  ]"
  :steps="[
    { from: 'ada', to: 'ada', label: 'pending: text A', say: 'Ada edits the text of a note. Her screen shows it at once, on top of confirmed state 41.' },
    { from: 'bo', to: 'api', label: 'POST color pink', say: 'At the same moment Bo changes the colour of the same note.' },
    { from: 'gw', to: 'ada', label: '42: color pink', kind: 'event', say: 'Bo was first and gets 42. Ada applies it to confirmed state and recomputes. She now sees pink, with her own text.' },
    { from: 'ada', to: 'api', label: 'POST op a1', say: 'Ada sends her op. The server gives it 43 and commits.' },
    { from: 'api', to: 'ada', label: 'answer lost', kind: 'error', say: 'The network drops, and with it both the answer and her stream. Ada cannot know whether the op arrived.' },
    { from: 'ada', to: 'api', label: 'POST op a1 again', say: 'After a random wait she sends the same op with the same id.' },
    { from: 'api', to: 'ada', label: '43, duplicate', kind: 'res', say: 'The server recognises the id and repeats its first answer. Nothing is appended.' },
    { from: 'ada', to: 'gw', label: 'resume after 42', say: 'Her stream reopens from the last seq she has.' },
    { from: 'gw', to: 'ada', label: 'replay 43', kind: 'event', say: 'Her own op arrives in its place in the order, leaves the pending list, and everyone shows the same board.' },
  ]"
/>

## 🎬 Watch

<VideoEmbed id="4HlNv1qpZFY" title="Server-Sent Events Crash Course" author="Hussein Nasser" />

## Common pitfalls

::: warning Publishing before the commit
If the broadcast goes out first and the transaction rolls back, every other screen shows an edit that never happened,
under a `seq` that will be used again.
:::

::: warning Deduplicating for less time than clients can be offline
A phone can retry an op after 7 days. If op ids are forgotten after 24 hours, that retry becomes a second edit. The
idempotency window must be longer than the offline window.
:::

::: warning Ordering by client timestamp
A laptop whose clock is an hour ahead would win every conflict for an hour. Timestamps are for display, `seq` is for order.
:::

::: warning Making presence durable
Storing cursors "because we have a table anyway" multiplies the write load by almost a hundred for data that is
worthless after a second.
:::

## Quiz

<Quiz :questions="[
  { q: 'A colleague suggests storing <code>x</code> and <code>y</code> as separate fields, for finer merging. What is your answer?', options: ['Agree: finer fields always lose less data', 'Agree, but only if both carry timestamps', 'Decline: two moves could mix into a spot nobody chose', 'Decline: two fields double the storage'], answer: 2, explain: 'A field should be the smallest unit that makes sense on its own. An x from one move with a y from another is a merge that satisfies nobody.' },
  { q: 'The stream drops a message, and it was the last op of the day. Which mechanism reveals it?', options: ['The heartbeat, because it carries the current <code>seq</code>', 'Gap detection, because seq numbers have no holes', 'The retry of the author, because it reuses the op id', 'The next snapshot written by the server'], answer: 0, explain: 'A gap is only visible when a later op arrives. With no later op, something has to state the expected position, and here that is the heartbeat.' },
  { q: 'An editor is demoted. A retry then arrives for an op that was accepted before the demotion. What should the server answer?', options: ['403 for the request, since the role is checked first', 'Rejected with <code>forbidden</code>, to be safe', 'Nothing, and close the connection', 'Applied, with the original <code>seq</code>'], answer: 3, explain: 'The op is part of the board. A retry asks what happened, not for permission. Check for duplicates first, then the role.' },
  { q: 'Which number argues most strongly for a gateway tier separate from the API?', options: ['1.5 TB of log growth per year', '100,000 open streams next to 1,160 short writes per second', '580 board opens per second at peak', '50 KB per snapshot'], answer: 1, explain: 'The two loads grow for different reasons and fail differently. A deploy of the API should not disconnect 100,000 people.' },
  { q: 'When would you revisit last-writer-wins for note text?', options: ['When the board count passes one million', 'When ops exceed what one primary can write', 'When users report text lost to simultaneous edits', 'When a second region is added'], answer: 2, explain: 'The cost of this decision is lost text, so lost text is the signal. Scale and regions affect other decisions, not this one.' },
]" />

## Key takeaways

* Two requirements shaped the design: instant local echo, and a week offline. Both make the client a replica.
* One server-assigned, gap-free number per board gives order, gap detection, resume and conflict resolution.
* Idempotency has a lifetime. It must outlast the longest time a client can stay away.
* Estimate the ephemeral traffic too. Here cursors, not ops, are the largest flow.
* An ADR is complete when it names its cost and the signal that would make you change your mind.
