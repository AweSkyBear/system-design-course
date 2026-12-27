# Capstone: Corkboard

> Design, build, load and defend a real-time collaborative board, with every decision from the course in one place.

You have met Corkboard in almost every module. Now you own it: write the design document, build the system
(or take the reference implementation apart), push it until something gives, and explain what you would do at
ten times the size.

## What you'll build

A shared board of sticky notes. People add, drag, edit, recolour and delete notes, see each other's changes and
cursors live, and keep working when the network does not.

| What the user sees | What makes it true |
| --- | --- |
| A note follows the finger, always | Optimistic apply; the network is never on the interaction path |
| Colleagues see the move moments later | One server-assigned order per board, pushed over Server-Sent Events |
| "Offline · 3 changes waiting", then all saved | A durable outbox and retries that cannot apply twice |
| Two people edit one note and nothing breaks | Last writer wins per field, in the same order everywhere |
| An editor becomes a viewer mid-edit | The change reaches the open stream, and unsent work rolls back |

The reference implementation has no runtime dependencies: `node:http`, `node:sqlite` in place of PostgreSQL, and
plain ES modules in the browser. The sync logic is one set of TypeScript files that the server, the browser and
the tests all import.

<LabLink lab="15-corkboard" />

## Skills you'll combine

| In Corkboard | Learned in |
| --- | --- |
| Scope, numbers, contract, simplest system, what breaks first | [The seven-step method](/modules/01-method/01-framework) |
| Peak ops, fan-out, storage | [Back-of-the-envelope estimation](/modules/01-method/03-estimation) |
| Pending overlay instead of saved "previous values" | [Optimistic UI & reconciliation](/modules/03-client-data/03-optimistic-ui) |
| IndexedDB outbox, replay, conflicts | [Offline-first & sync engines](/modules/03-client-data/04-offline-sync) |
| One op per drag, one render per frame | [Runtime](/modules/04-performance/03-runtime) |
| SSE for updates, POST for writes | [Choosing a real-time channel](/modules/05-apis-realtime/03-realtime-channels) |
| Resume by `seq`, slow consumers, reconnect jitter | [Connections & fan-out](/modules/05-apis-realtime/04-realtime-fanout) |
| Op log, snapshots, the indexes that serve them | [Modeling for access patterns](/modules/07-data/02-access-patterns) |
| Partitioning by board | [Partitioning & sharding](/modules/07-data/04-partitioning) |
| Why no clocks are involved | [Time, ordering & IDs](/modules/08-distributed/02-time-order-ids) |
| Exactly-once effect from at-least-once requests | [Idempotency, outbox & sagas](/modules/08-distributed/04-idempotency-sagas) |
| Backoff, load shedding, what an overload looks like | [Failure, retries & overload](/modules/09-reliability/02-failure-overload) |
| Session cookie, roles, revocation | [Auth architecture](/modules/10-security/02-auth-architecture) |
| Defending all of it | [Deep dives & trade-offs](/modules/14-interviews-reviews/02-deep-dives) |

## The architecture, in three stages

The lab is stage 1. The design document targets stage 2. The last lesson gets you to stage 3. Click the boxes.

<ArchDiagram
  title="Corkboard, from one process to sharded"
  :nodes="[
    { id: 'web', label: 'Browser', icon: '🌐', col: 2.5, row: 1, kind: 'client', note: 'Holds a replica: confirmed state plus pending ops, with an outbox in IndexedDB.' },
    { id: 'app', label: 'Corkboard server', icon: '🖥️', col: 2.5, row: 2.5, kind: 'service', until: 1, note: 'One Node process: page, API, event streams and an in-process hub for fan-out.' },
    { id: 'lite', label: 'SQLite', icon: '🗄️', col: 2.5, row: 4, kind: 'data', until: 1, note: 'Op log, snapshots, members and sessions behind a small storage interface.' },
    { id: 'edge', label: 'Edge + balancer', icon: '🛡️', col: 2.5, row: 2, kind: 'edge', at: 2, note: 'TLS, HTTP/2, static files from a CDN, and routing: short requests to the API, streams to the gateway.' },
    { id: 'api', label: 'Ops API', icon: '✍️', col: 1.5, row: 3.2, kind: 'service', at: 2, note: 'Stateless. Orders, checks and stores ops in one transaction, then publishes them.' },
    { id: 'gw', label: 'SSE gateway', icon: '📡', col: 3.5, row: 3.2, kind: 'service', at: 2, note: 'Holds the open connections. Scales with people online, not with writes.' },
    { id: 'redis', label: 'Redis pub/sub', icon: '📣', col: 2.5, row: 4.2, kind: 'async', at: 2, note: 'Carries hints between instances. It may lose messages; the log heals the gap.' },
    { id: 'pg', label: 'PostgreSQL', icon: '🐘', col: 2.5, row: 5.6, kind: 'data', at: 2, until: 2, note: 'The source of truth: the per-board order is decided here, under a row lock.' },
    { id: 'shards', label: 'PostgreSQL shards', icon: '🐘', col: 2.5, row: 5.6, kind: 'data', at: 3, note: 'Partitioned by board_id. A board lives on one shard, so its order never needs coordination.' },
    { id: 'cold', label: 'Object storage', icon: '🧊', col: 1, row: 5.4, kind: 'data', at: 3, note: 'Old ops, compressed. History stays available without keeping the hot tables large.' },
  ]"
  :edges="[
    { from: 'web', to: 'app', label: 'POST + SSE', both: true },
    { from: 'app', to: 'lite', label: 'SQL' },
    { from: 'web', to: 'edge', label: 'HTTP/2', both: true, at: 2 },
    { from: 'edge', to: 'api', label: 'ops', at: 2 },
    { from: 'edge', to: 'gw', label: 'events', at: 2 },
    { from: 'api', to: 'redis', label: 'publish', kind: 'async', at: 2 },
    { from: 'redis', to: 'gw', label: 'subscribe', kind: 'async', at: 2 },
    { from: 'api', to: 'pg', label: 'append', at: 2, until: 2 },
    { from: 'gw', to: 'pg', label: 'replay', at: 2, until: 2 },
    { from: 'api', to: 'shards', label: 'append', at: 3 },
    { from: 'gw', to: 'shards', label: 'replay', at: 3 },
    { from: 'api', to: 'cold', label: 'archive', kind: 'async', at: 3 },
  ]"
  :stages="[
    { title: 'The lab: one process', say: 'Everything in one Node process with SQLite. The protocol is already the final one, which is the point.' },
    { title: 'The design target', say: 'Connections and writes scale for different reasons, so they are separated. Redis connects them, and PostgreSQL remains the only truth.' },
    { title: 'Ten times the load', say: 'The log is partitioned by board and old ops move to object storage. The client does not notice.' },
  ]"
/>

## ▶ Walkthrough: one move, from finger to screen

<SequencePlayer
  title="Ada drops a note, Bo sees it"
  :actors="[
    { id: 'ada', label: 'Ada', icon: '👩' },
    { id: 'api', label: 'Ops API', icon: '✍️' },
    { id: 'db', label: 'Op log', icon: '🐘' },
    { id: 'gw', label: 'Gateway', icon: '📡' },
    { id: 'bo', label: 'Bo', icon: '🧑' },
  ]"
  :steps="[
    { label: 'dragging: no network at all', over: ['ada'], kind: 'note', say: 'While Ada drags, the note follows the pointer locally. A hundred pointer events cost zero requests.' },
    { from: 'ada', to: 'ada', label: 'pending: set pos', say: 'On drop, one op with a client-generated id goes into the pending list and the IndexedDB outbox. The board on screen is confirmed state plus pending ops.' },
    { from: 'ada', to: 'api', label: 'POST ops', say: 'The op is sent. If anything goes wrong from here on, the same op with the same id is sent again.' },
    { from: 'api', to: 'db', label: 'lock, append 42', say: 'In one transaction the API checks for a duplicate, checks the role, and gives the op the next sequence number of this board.' },
    { from: 'db', to: 'api', label: 'committed', kind: 'res', say: 'Now the move is real. Everyone will see it in the same place in the order.' },
    { from: 'api', to: 'gw', label: 'publish 42', kind: 'event', say: 'After the commit, never before it, the op is published to the gateways that serve this board.' },
    { from: 'gw', to: 'bo', label: 'ops, id 42', kind: 'event', say: 'Bo is at 41, so 42 fits and is applied. If Bo were at 40, the gateway would read 41 from the log first.' },
    { from: 'gw', to: 'ada', label: 'ops, id 42', kind: 'event', say: 'Ada receives the same event. The op moves from pending to confirmed and nothing on screen changes.' },
    { from: 'api', to: 'ada', label: 'applied, seq 42', kind: 'res', say: 'The answer may arrive before or after the event. Both orders have to work, and both are tested.' },
  ]"
/>

## Milestones

| # | Milestone | You'll have |
| --- | --- | --- |
| M1 | Pure op reducer | The rules of the board, tested without I/O |
| M2 | Op log and snapshots | A gap-free order that survives restarts |
| M3 | HTTP API | Batches that are safe to retry |
| M4 | Event stream | Live updates that resume where they stopped |
| M5 | Client store | Optimistic edits with rebase and rollback |
| M6 | Outbox and offline | Work that survives a closed tab |
| M7 | Presence | Cursors that cost no storage |
| M8 | Roles | Permissions that also hold for open streams |

## How to work

Plan for **8 to 12 hours**: one to two for your own design, six to eight for the build, one to two for load tests
and writing up. Two good ways:

* **Build mode**: start from an empty folder and open the reference only at each checkpoint.
* **Study mode**: run the reference, read it milestone by milestone, and do the exercises in the lab README. They
  change real behaviour, so you cannot do them without understanding the code.

In both modes, write your own design document **before** you read the next lesson, even if it is one page. Comparing
two designs teaches more than reading one.

**Prerequisites:** modules 01, 03, 05, 07 and 08. The rest helps, and is linked where it matters.

## Definition of done

- [ ] A design document with numbers, a contract, failure modes and at least three ADRs you can defend.
- [ ] Two browsers on one board stay in sync, including after one was offline.
- [ ] Killing the server mid-edit loses nothing and doubles nothing.
- [ ] A test with random edits and a hostile network shows that all clients converge.
- [ ] A viewer cannot write, and a demoted editor finds out without a reload.
- [ ] You ran the load script, found the first bottleneck and can explain it with arithmetic.
- [ ] You can present the system in ten minutes.
