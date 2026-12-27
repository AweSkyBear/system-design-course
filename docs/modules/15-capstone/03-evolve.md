# Load it, break it, scale it 10×

> After this lesson you can find a system's first bottleneck with a load test, prove its failure behaviour, and plan the next order of magnitude without a rewrite.

## Why it matters

"Will it scale?" deserves this answer: "It handles X today. At Y this part gives first, because of Z. The next step
costs this much, and it buys us that much." That takes a system you have loaded and broken yourself.

## Load it

```bash
cd labs/15-corkboard
npm run load
```

100 clients on 20 boards make two edits per second each, and each holds an event stream. Real output from a laptop;
yours will differ:

```text
                                    p50        p95        p99        max
accepted (POST answered)         5.8 ms    13.1 ms    15.9 ms    19.0 ms
delivered (other screens)        6.1 ms    13.4 ms    16.3 ms    20.5 ms

ops accepted     2000  (200/s)
deliveries       8000 of 8000 expected  (800/s)
errors 0, seq gaps 0
load generator busy 17% of the time
```

Read it from the bottom:

1. **Is the measurement valid?** The generator was busy 17% of the time. Near 100%, you would be measuring the script.
2. **Is the system correct?** 8,000 of 8,000 deliveries, no gaps.
3. **Is it fast?** Delivery trails acceptance by well under a millisecond, so the time goes into the write.

The script is **open loop**: edits are due on a fixed schedule, and latency counts from the due time. A script that
waits for each answer would slow down together with the server and hide the problem.

### Find the first bottleneck

Now the product's peak, 1,160 ops/s, on one laptop process: `--clients 500 --boards 100 --rate 2.32`.

| Run | Ops/s reached | Delivered p50 | Delivered p95 |
| --- | --- | --- | --- |
| 500 clients at 1 edit/s | 500 | 6.9 ms | 21.9 ms |
| 500 clients at 2.32 edits/s | 632 | 4,354 ms | 7,912 ms |
| Same, `SQLITE_SYNC=NORMAL` | 1,086 | 147 ms | 617 ms |
| Same, full sync, commits grouped | 1,159 | 7.4 ms | 34.9 ms |

The second row is overload: no errors, every message delivered, and p95 at eight seconds. Ops arrive at 1,160/s and
leave at 632/s, so after 10 seconds about 5,280 are waiting, and the last one waits 5,280 ÷ 632 ≈ 8.4 s. The longest
delivery measured was 8.27 s.

The third row names the cause. `NORMAL` stops forcing every commit to disk, and throughput nearly doubles. In a tight
loop, one `submit` took 0.64 ms with the sync and 0.07 ms without. So the first thing to break is **one disk sync per
edit**, not fan-out.

The fourth row is the right fix. Turning off the sync breaks the promise that `applied` survives a crash. Letting
requests that arrive together share one transaction and sync keeps it (exercise 2 in the lab README). PostgreSQL does
it for you across concurrent transactions.

::: details Your numbers are very different
Disk sync times vary a lot. On this laptop, repeated runs of the second row reached about 350 to 630 ops/s, and a
second run of the last row had a p95 of 95 ms. Compare your runs with each other, not with mine.
:::

## Break it

Predict each result first.

**Kill the server mid-edit.** Open two windows, stop the server, move two notes. The status shows "Reconnecting… 2 changes
waiting", and editing still works. Start the server: both windows return to "all changes saved" with the same board.

**Remove the duplicate check.** In `src/board-service.ts`, change `if (known !== undefined)` to `if (false)` and run the
tests. The retry test fails on both storages, and so does the simulation:

```text
Error: seed 2 failed: client 0 has nothing pending
```

One op id was sent twice, the database refused the second insert, and the batch could never succeed. You want both the
check and the unique constraint.

**Stay away for a while.** Turn on Offline as Bo and edit a note's text. As Ada, change the colour **and** the text of
the same note. Bring Bo back: Ada's colour stays, Bo's text wins, because it was sequenced last (ADR 3).

**Demote someone who is working.** While Bo is offline with a change waiting, make Bo a viewer under **Members**. When
Bo returns, the change is refused, and the message contains Bo's text.

## Take it to 10×

Ten times the users means 10 M daily, ≈ 11,600 ops/s at peak, 1 M open streams, ≈ 46,000 deliveries/s, and about 15 TB
of log per year (44 TB with three copies). Change one thing at a time, triggered by a measurement:

| Step | Trigger | What changes | What it costs |
| --- | --- | --- | --- |
| 1. PostgreSQL | A second instance, or real backups | The storage adapter; row lock per board | A network round trip per query |
| 2. Redis + gateway tier | A deploy disconnects everyone | The hub's `publish` goes through pub/sub | Two more things to run |
| 3. Archive old ops | Hot tables outgrow memory | Ops older than 30 days move to object storage | Slow access to old history |
| 4. Shard by board | Writes near one primary's limit | A directory maps `board_id` to a shard | "My boards" needs its own index |
| 5. Home regions | Users far away, or residency rules | Each board is written in one region | Forwarded writes, failover drills |

<ArchDiagram
  title="Scaling Corkboard, one trigger at a time"
  :nodes="[
    { id: 'web', label: 'Browsers', icon: '🌐', col: 2.5, row: 1, kind: 'client', note: 'Same protocol in every stage.' },
    { id: 'edge', label: 'Edge + balancer', icon: '🛡️', col: 2.5, row: 2, kind: 'edge', note: 'Splits writes and streams.' },
    { id: 'api', label: 'Ops API', icon: '✍️', col: 1.5, row: 3.1, kind: 'service', note: 'Stateless.' },
    { id: 'gw', label: 'SSE gateways', icon: '📡', col: 3.5, row: 3.1, kind: 'service', note: 'At an assumed 20,000 streams each, 1 M streams need 50 instances plus headroom.' },
    { id: 'redis', label: 'Redis pub/sub', icon: '📣', col: 2.5, row: 4.1, kind: 'async', note: 'One channel per board.' },
    { id: 'pg', label: 'PostgreSQL', icon: '🐘', col: 2.5, row: 5.5, kind: 'data', until: 2, note: 'One primary with a standby.' },
    { id: 'cold', label: 'Object storage', icon: '🧊', col: 1, row: 5.3, kind: 'data', at: 2, note: 'Ops older than 30 days.' },
    { id: 'shards', label: 'PostgreSQL shards', icon: '🐘', col: 2.5, row: 5.5, kind: 'data', at: 3, note: 'All rows of one board live on one shard.' },
    { id: 'dir', label: 'Board directory', icon: '🗂️', col: 4, row: 5.3, kind: 'data', at: 3, note: 'Maps boards to shards and regions.' },
  ]"
  :edges="[
    { from: 'web', to: 'edge', label: 'HTTP/2', both: true },
    { from: 'edge', to: 'api', label: 'ops' },
    { from: 'edge', to: 'gw', label: 'events' },
    { from: 'api', to: 'redis', label: 'publish', kind: 'async' },
    { from: 'redis', to: 'gw', label: 'subscribe', kind: 'async' },
    { from: 'api', to: 'pg', label: 'append', until: 2 },
    { from: 'gw', to: 'pg', label: 'replay', until: 2 },
    { from: 'api', to: 'cold', label: 'archive', kind: 'async', at: 2 },
    { from: 'api', to: 'shards', label: 'append', at: 3 },
    { from: 'gw', to: 'shards', label: 'replay', at: 3 },
    { from: 'gw', to: 'dir', label: 'where?', at: 3 },
  ]"
  :stages="[
    { title: 'Separate tiers', say: 'Writes and connections scale on their own.' },
    { title: 'Bound the hot data', say: 'Old ops leave the primary. Less work than sharding.' },
    { title: 'Shard by board', say: 'Only when one primary cannot handle the writes.' },
  ]"
/>

**Gateways.** Losing one instance with 20,000 streams means 20,000 reconnects. The lab client's first random wait is
up to 500 ms, which makes 40,000 requests/s. Spread over 10 s it would be 2,000/s. For planned deploys, tell clients
to move within a window; for crashes, use a larger first wait and accept a slower recovery.

**Sharding by `board_id`** is easy here because no transaction crosses boards. The list "my boards" spans shards, so
keep membership in the directory or in an index per user. Practise moving a board while someone edits it.

**Several regions.** A distance of 6,000 km is at least 30 ms one way in fibre (200,000 km/s), so 60 ms per round
trip. One order per board means one region decides it, the board's **home region**. Forward writes there, and stream
through a gateway near the user. Optimistic apply hides the write distance. Replication is asynchronous, so a failover
can lose the last ops, and you need the board `epoch` from [the design](/modules/15-capstone/01-design).

**Collaborative text.** Only the `text` field becomes a CRDT document, and a new op kind carries its updates:

```ts
type TextOp = { id: string; kind: 'text'; noteId: string; update: string } // base64 CRDT update
```

The costs: a CRDT library in the bundle, metadata for deleted text, snapshots you can no longer read with SQL, and a
slow rollout: send the new op only when every client on the board supports it.

::: tip 🌉 Frontend bridge
You migrate a large frontend the same way: keep the interface stable and replace one side of it. Here the seams are
`Transport` and `Storage`.
:::

::: info 📌 Corkboard
At the canonical size, stage 1 with archiving is enough: 1,160 ops/s and 4 GB a day do not need shards. Partitioning
by `board_id` is a *later* decision.
:::

## Production checklist

| Area | Ready when |
| --- | --- |
| Correctness | The simulation runs in CI with fresh seeds; failing seeds become permanent tests |
| Data | A restore has been practised, the board `epoch` exists, op ids are kept longer than 7 days |
| Overload | Rate limits per user and board; cursors are shed first |
| Streams | HTTP/2 to the browser, no proxy buffering, idle timeouts longer than the heartbeat |
| Deploys | Gateways drain over a window; old clients work with the new server and the reverse |
| Security | `Secure` cookies, CSP, cross-site writes refused, real sign-in |
| Client telemetry | Reconnects, rejected ops by code, delivery latency, and above all the **age of the oldest unsent op** |
| Alerts | "Edits saved within 5 s", measured in the client |

## Present it in ten minutes

| Minutes | Say and show |
| --- | --- |
| 0–1 | The problem and the two requirements that shape it |
| 1–3 | 1,160 ops/s, 100,000 streams, cursors at 86 times the ops |
| 3–5 | The path of one edit, as a sequence diagram |
| 5–8 | Deep dive: an answer is lost. Live demo: kill the server |
| 8–9 | What breaks first, with your load table |
| 9–10 | One decision you would revisit, and the signal (ADR 3) |

Prepare for: *Why not WebSocket? Why not a CRDT? What if Redis goes down? What if one board has 1,000 people?* For the
last one: 50 editors at one edit per second and 1,050 people make about 52,000 deliveries per second, so batch ops for
100 ms and spread the viewers over many gateways.

## Extension ideas

* **Undo**: send the inverse op. Decide what it means if someone else changed the note since.
* **Offline start**: a service worker for the shell and the last snapshot in IndexedDB.
* **An assistant** that groups notes, as a normal member with a role.

## Choosing

| Next investment | Choose it when | Avoid it when |
| --- | --- | --- |
| Group commits | Writes wait for the disk | Reads or CPU are the limit |
| Bigger primary | You need two to four times the capacity | You already run the largest reasonable machine |
| Read replicas | Snapshot reads dominate, slightly old data is fine | You need the seq you have just written |
| Second region | Latency or residency is a stated requirement | The reason is availability alone: use several zones first |

## ▶ Walkthrough

<SequencePlayer
  title="A gateway dies at peak"
  :actors="[
    { id: 'c', label: '20,000 tabs', icon: '🌐' },
    { id: 'lb', label: 'Balancer', icon: '⚖️' },
    { id: 'gw', label: 'Gateways', icon: '📡' },
    { id: 'pg', label: 'Op log', icon: '🐘' },
  ]"
  :steps="[
    { from: 'gw', to: 'c', label: 'streams break', kind: 'error', say: 'One gateway crashes, and 20,000 streams end at once.' },
    { label: 'editing continues', over: ['c'], kind: 'note', say: 'Edits go to the API, a different tier.' },
    { from: 'c', to: 'c', label: 'random wait', say: 'Random delays keep clients from returning together.' },
    { from: 'c', to: 'lb', label: 'GET events, 41', say: 'Each asks for the stream after its last op.' },
    { from: 'gw', to: 'pg', label: 'ops after 41', say: 'One short index range read each.' },
    { from: 'gw', to: 'c', label: 'replay, ready', kind: 'event', say: 'Live again.' },
    { label: 'no edits lost, none doubled', over: ['c', 'pg'], kind: 'note', say: 'The incident was a few seconds of delay.' },
  ]"
/>

## Common pitfalls

::: warning Weakening durability to win a benchmark
`SQLITE_SYNC=NORMAL` is for diagnosis only: it changes what `applied` means.
:::

::: warning Sharding as a first step
It is hard to reverse and complicates every query. Take the cheaper steps first.
:::

::: warning Testing failure only once
An unexercised recovery path breaks unnoticed. Put the kill-and-restart test into CI; the lab has one.
:::

## Quiz

<Quiz :questions="[
  { q: 'A load test shows p95 at 8 s, no errors and all messages delivered. What is the likely cause?', options: ['Work arrives faster than it completes', 'The network is slow', 'Clients reconnect and replay the log', 'The percentile is computed wrongly'], answer: 0, explain: 'A growing queue delays everything and loses nothing.' },
  { q: 'Skipping the disk sync nearly doubles throughput. What do you ship?', options: ['Ship it, since crashes are rare', 'Ship it, and add a replica', 'Let concurrent writes share one sync', 'Keep the sync and shard'], answer: 2, explain: 'Grouping commits removes most syncs and keeps the promise.' },
  { q: 'The hot log fills the storage, but write throughput is fine. What comes first?', options: ['Shard by <code>board_id</code>', 'Archive old ops to object storage', 'Move the log to Redis', 'Take snapshots more often'], answer: 1, explain: 'This is a retention problem, not a write problem.' },
  { q: 'Which part of the client must change when the backend moves to shards with home regions?', options: ['The op format', 'The outbox', 'The reducer', 'None: the contract is per board'], answer: 3, explain: 'Every endpoint and seq belongs to one board, and a board lives in one place.' },
]" />

## Key takeaways

* Check that a load test is valid, then that the system is correct, then whether it is fast.
* The first bottleneck was a disk sync per edit, not fan-out. Measure before you add machines.
* Each step to 10× has a trigger. Without it, the right answer is "not yet".
* The client did not change in any stage, because the contract is per board and resumes by `seq`.
