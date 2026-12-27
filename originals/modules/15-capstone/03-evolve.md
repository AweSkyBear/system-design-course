# Load it, break it, scale it 10×

> After this lesson you can find a system's first bottleneck with a load test, prove its failure behaviour, and plan the next order of magnitude without a rewrite.

## Why it matters

"Will it scale?" is usually answered with a list of technologies. A better answer has the form: "It handles X today.
At Y this part gives first, because of Z. The next step costs this much, and it buys us that much." You can only say
that about a system you have loaded and broken yourself, so that is where this lesson starts.

## Load it

```bash
cd labs/15-corkboard
npm run load
```

100 clients on 20 boards, two edits per second each. Every client also holds an event stream. This is real output from
a laptop; yours will differ, and that is part of the exercise.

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

1. **Is the measurement valid?** The generator was busy 17% of the time. Near 100%, you would be measuring the script. My
   first version of it opened a connection per overlapping request, reached 95%, and reported 10-second latencies for a
   server that was fine.
2. **Is the system correct?** 8,000 of 8,000 deliveries, no gaps. Latency means nothing if messages are missing.
3. **Is it fast?** Delivery trails acceptance by well under a millisecond, so fan-out is almost free and time goes into
   the write.

The script is **open loop**: edits are due on a fixed schedule, and latency counts from the due time. A script that waits
for each answer before sending the next would slow down together with the server and hide the problem you are looking for.

### Find the first bottleneck

Now the peak of the whole product, 1,160 ops/s, on one laptop process: `--clients 500 --boards 100 --rate 2.32`.

| Run | Ops/s reached | Delivered p50 | Delivered p95 |
| --- | --- | --- | --- |
| 500 clients at 1 edit/s | 500 | 6.9 ms | 21.9 ms |
| 500 clients at 2.32 edits/s | 632 | 4,354 ms | 7,912 ms |
| Same, `SQLITE_SYNC=NORMAL` | 1,086 | 147 ms | 617 ms |
| Same, full sync, commits grouped | 1,159 | 7.4 ms | 34.9 ms |

The second row is what overload looks like: no errors, every message delivered, and p95 at eight seconds. The arithmetic
confirms a queue. Ops arrive at 1,160/s and leave at 632/s, so after 10 seconds about 5,280 are waiting, and the last one
waits 5,280 ÷ 632 ≈ 8.4 s. The longest delivery measured was 8.27 s.

The third row names the cause. `NORMAL` stops forcing every commit to disk, and throughput nearly doubles. In a tight loop
on the same machine, one `submit` took 0.64 ms with the sync and 0.07 ms without. So the first thing to break is not
fan-out, not the event loop and not JavaScript. It is **one disk sync per edit**.

The fourth row is the right fix. Turning off the sync breaks the promise that `applied` survives a crash. Letting requests
that arrive together share one transaction, and one sync, keeps the promise. That is exercise 2 in the lab README, with
the solution I measured. PostgreSQL does it for you across concurrent transactions.

::: details Your numbers are very different
Disk sync times vary a lot between machines, and with whatever else is running. Repeated runs of the second row on
this same laptop reached anything from about 350 to 630 ops/s, and a second run of the last row had a p95 of 95 ms. Compare the runs with each other, not with mine.
:::

## Break it

Predict each result before you try it.

**Kill the server mid-edit.** Open two windows, stop the server, move two notes. The status shows "Reconnecting… 2 changes
waiting", and editing still works. Start the server: both windows return to "all changes saved" with the same board.
Sessions live in the database, so nobody signs in again. In a real incident the outbox is what turns five minutes of
downtime into five minutes of "waiting".

**Remove the duplicate check.** In `src/board-service.ts`, change `if (known !== undefined)` to `if (false)` and run the
tests. The retry test fails on both storages, and so does the simulation:

```text
Error: seed 2 failed: client 0 has nothing pending
```

One op id was sent twice, the database refused the second insert, and the batch could never succeed. The unique constraint
held the line where the code did not. That is why you want both.

**Stay away for a while.** Turn on Offline as Bo and edit the text of a note. As Ada, change the colour **and** the text of
the same note. Bring Bo back: Ada's colour stays, Bo's text wins, because it was sequenced last. This is ADR 3 doing exactly
what it says. Decide whether you would accept it in your product, and for which fields.

**Demote someone who is working.** While Bo is offline with a change waiting, make Bo a viewer under **Members**. When Bo
returns, the change is refused, the note goes back, and the message contains Bo's text so that it can be copied.

## Take it to 10×

Ten times the users means 10 M daily, ≈ 11,600 ops/s at peak, 1 M open streams, ≈ 46,000 deliveries/s, and about
15 TB of log per year (44 TB with three copies). Change one thing at a time, each triggered by a measurement:

| Step | Trigger | What changes | What it costs |
| --- | --- | --- | --- |
| 1. PostgreSQL | A second instance, or real backups | The storage adapter, now async; row lock per board | A network round trip per query |
| 2. Redis + gateway tier | A deploy disconnects everyone | The hub's `publish` goes through pub/sub | Two more things to run |
| 3. Archive old ops | Hot tables outgrow memory | Ops older than 30 days move to object storage | Slow access to old history |
| 4. Shard by board | Write load nears what one primary sustains | A directory maps `board_id` to a shard | "My boards" needs its own index |
| 5. Home regions | Users far away, or residency rules | Each board is written in one region | Forwarded writes, failover drills |

<ArchDiagram
  title="Scaling Corkboard, one trigger at a time"
  :nodes="[
    { id: 'web', label: 'Browsers', icon: '🌐', col: 2.5, row: 1, kind: 'client', note: 'The client protocol does not change in any stage. That is the best evidence that the contract was right.' },
    { id: 'edge', label: 'Edge + balancer', icon: '🛡️', col: 2.5, row: 2, kind: 'edge', note: 'Sends writes and streams to different tiers. With home regions it also routes a board to its region.' },
    { id: 'api', label: 'Ops API', icon: '✍️', col: 1.5, row: 3.1, kind: 'service', note: 'Stateless. Its cache of board state is checked against the log on every write.' },
    { id: 'gw', label: 'SSE gateways', icon: '📡', col: 3.5, row: 3.1, kind: 'service', note: 'At an assumed 20,000 streams each, 1 M streams need 50 instances plus headroom.' },
    { id: 'redis', label: 'Redis pub/sub', icon: '📣', col: 2.5, row: 4.1, kind: 'async', note: 'One channel per board. A gateway subscribes only to boards that someone connected to it has open.' },
    { id: 'pg', label: 'PostgreSQL', icon: '🐘', col: 2.5, row: 5.5, kind: 'data', until: 2, note: 'One primary with a standby. Concurrent transactions share disk syncs.' },
    { id: 'cold', label: 'Object storage', icon: '🧊', col: 1, row: 5.3, kind: 'data', at: 2, note: 'Ops older than 30 days. The hot log then holds about 30 days instead of years.' },
    { id: 'shards', label: 'PostgreSQL shards', icon: '🐘', col: 2.5, row: 5.5, kind: 'data', at: 3, note: 'All rows of one board live on one shard, so the order of a board never spans machines.' },
    { id: 'dir', label: 'Board directory', icon: '🗂️', col: 4, row: 5.3, kind: 'data', at: 3, note: 'Maps a board to its shard and home region. Small, cached, rarely changed.' },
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
    { title: 'Separate tiers', say: 'Writes and connections scale and deploy on their own. One primary still handles all writes.' },
    { title: 'Bound the hot data', say: 'Old ops leave the primary. This buys more time than sharding, for much less work.' },
    { title: 'Shard by board', say: 'Only when one primary is not enough for the writes. The access pattern already contains the key.' },
  ]"
/>

**Gateways.** Losing one instance with 20,000 streams means 20,000 reconnects. The lab client's first random wait is up to
500 ms, which makes 40,000 requests/s. Spread over 10 s it would be 2,000/s. For planned deploys, tell clients to move within a
window that you choose; for crashes, use a larger first wait and accept a slower recovery.

**Sharding by `board_id`** is easy here because no transaction crosses boards. The hard parts are elsewhere: the list "my
boards" spans shards, so keep membership in the directory or in an index per user, and practise moving a board while someone
edits it.

**Several regions.** A distance of 6,000 km is at least 30 ms one way in fibre (200,000 km/s), so 60 ms per round trip
before any processing. One order per board means one region decides it. Give each board a **home region**, forward writes
there, and stream through a gateway near the user. Optimistic apply hides the write distance completely. Replication between
regions is asynchronous, so a failover can lose the last ops. This is where the board `epoch` from
[the design](/modules/15-capstone/01-design) stops being optional.

**Collaborative text.** Only the `text` field changes. It becomes a CRDT document, and a new op kind carries its updates:

```ts
type TextOp = { id: string; kind: 'text'; noteId: string; update: string } // base64 CRDT update
```

The server still orders and stores it, position and colour stay last-writer-wins, and the outbox stays as it is. The costs: a
CRDT library in the bundle, documents that keep some metadata for deleted text, snapshots you can no longer read with SQL, and
a rollout in which old clients must keep working. Send the new op only when every client on the board supports it.

::: tip 🌉 Frontend bridge
This is how you migrate a large frontend: keep the interface stable, replace one side of it, and let a measurement choose the
next step. `Transport` and `Storage` in the lab are the two seams that make it possible.
:::

::: info 📌 Corkboard
At the canonical size, stage 1 with archiving is enough: 1,160 ops/s and 4 GB a day do not need shards. Partitioning by
`board_id` is recorded as a *later* decision on purpose. Being able to say "not yet, and here is the trigger" is a sign of a
good design.
:::

## Production checklist

| Area | Ready when |
| --- | --- |
| Correctness | The simulation runs in CI with fresh seeds every night, and failing seeds become permanent tests |
| Data | A restore has been practised, the board `epoch` exists, op ids are kept longer than 7 days |
| Overload | Rate limits per user and board; cursors are shed first; the size of a batch is capped |
| Streams | HTTP/2 to the browser, no proxy buffering, idle timeouts longer than the heartbeat |
| Deploys | Gateways drain over a window; old clients work with the new server and the reverse |
| Security | `Secure` cookies, CSP, cross-site writes refused, real sign-in instead of the demo |
| Client telemetry | Age of the oldest unsent op, reconnects per hour, rejected ops by code, delivery latency |
| Alerts | On the user's journey: "edits saved within 5 s", measured in the client |

The most telling number is the **age of the oldest unsent op**. When it grows, users are losing trust, even if every server
dashboard is green.

## Present it in ten minutes

| Minutes | Say | Show |
| --- | --- | --- |
| 0–1 | The problem and the two requirements that shape it | Nothing |
| 1–3 | Numbers: 1,160 ops/s, 100,000 streams, and cursors at 86 times the ops | One small table |
| 3–5 | The path of one edit | The sequence diagram |
| 5–8 | One deep dive: what happens when an answer is lost | A live demo: kill the server |
| 8–9 | What breaks first, with your measurement | Your version of the load table |
| 9–10 | One decision you would revisit, and the signal for it | ADR 3 |

Prepare for these questions: *Why not WebSocket? Why not a CRDT? What if Redis goes down? What if one board has 1,000 people?*
For the last one: 50 editors at one edit per second and 1,050 people make about 52,000 deliveries per second for a single
board, so batch ops for 100 ms and spread the viewers over many gateways.

## Extension ideas

* **Undo**: send the inverse op as a new op. Decide what undo means if someone else changed the note since.
* **Offline start**: a service worker for the shell and the last snapshot in IndexedDB.
* **History**: a slider that replays the log. The reducer already does the work.
* **Large boards**: load and draw only the visible area at 5,000 notes.
* **An assistant** that groups notes into themes, as a normal member with a role, so the same checks and undo apply.

## Choosing

| Next investment | Choose it when | Avoid it when |
| --- | --- | --- |
| Group commits | Writes wait for the disk | Reads or CPU are the limit |
| Bigger primary | You are within a factor of two to four of the limit | You already run the largest reasonable machine |
| Read replicas | Snapshot reads dominate, and slightly old data is acceptable | You need the seq you have just written |
| Sharding | Write volume exceeds one primary after archiving | It would only solve a storage problem |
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
    { from: 'gw', to: 'c', label: 'streams break', kind: 'error', say: 'One gateway instance crashes. Twenty thousand streams end at the same moment.' },
    { label: 'editing continues', over: ['c'], kind: 'note', say: 'Nobody is blocked. Edits go to the API, which is a different tier, and the outbox covers any that fail.' },
    { from: 'c', to: 'c', label: 'random wait', say: 'Every client waits a random time. Without randomness, all of them would return in the same instant.' },
    { from: 'c', to: 'lb', label: 'GET events, 41', say: 'Each client asks for the stream after the last op it has.' },
    { from: 'lb', to: 'gw', label: 'spread out', say: 'The balancer sends them to the remaining instances, which need spare capacity for exactly this moment.' },
    { from: 'gw', to: 'pg', label: 'ops after 41', say: 'Each reconnect costs one short index range read, not a full snapshot.' },
    { from: 'pg', to: 'gw', label: '42, 43', kind: 'res', say: 'Most clients missed only a few ops.' },
    { from: 'gw', to: 'c', label: 'replay, ready', kind: 'event', say: 'The ready event confirms that the client is up to date. The status changes back to live.' },
    { label: 'no edits lost, none doubled', over: ['c', 'pg'], kind: 'note', say: 'The incident was a few seconds of delay. That is what the sequence number and the outbox bought.' },
  ]"
/>

## Common pitfalls

::: warning Trusting averages from a closed-loop test
If the script waits for each answer, a slow server receives less load and looks healthy. Use a fixed schedule and count from the
time a request was due.
:::

::: warning Weakening durability to win a benchmark
`SQLITE_SYNC=NORMAL` is an excellent diagnosis and a poor fix. It changes what `applied` means, and nobody will remember that
until a power cut.
:::

::: warning Sharding as a first step
It is hard to reverse and complicates every query. Archiving, grouped commits and a larger machine come first, and are often
enough.
:::

::: warning Testing failure only once
A recovery path that is not exercised will break unnoticed. Put the kill-and-restart test into CI; the lab has one.
:::

## Quiz

<Quiz :questions="[
  { q: 'A load test shows p95 at 8 s, no errors and all messages delivered. What is the most likely explanation?', options: ['Work arrives faster than it completes, so it queues', 'The network between client and server is slow', 'Clients reconnect too often and replay the log', 'The percentile is computed wrongly'], answer: 0, explain: 'A growing queue delays everything and loses nothing. Compare the arrival rate with the completion rate, and the wait can be calculated.' },
  { q: 'Skipping the disk sync nearly doubles throughput. What should you do in production?', options: ['Ship it, since crashes are rare', 'Ship it, and add a replica to compensate', 'Keep the sync and let concurrent writes share one', 'Keep the sync and shard the database'], answer: 2, explain: 'The experiment proves that syncs are the limit. Grouping commits removes most of them and keeps the promise behind the answer.' },
  { q: 'The hot log grows by 40 GB a day and storage is filling up, but write throughput is fine. What comes first?', options: ['Shard by <code>board_id</code>', 'Archive old ops to object storage', 'Move the log to Redis', 'Take snapshots more often'], answer: 1, explain: 'This is a retention problem, not a write problem. Archiving solves it without changing how every query finds its data. More snapshots add data.' },
  { q: 'Which part of the client must change when the backend moves from one process to shards with home regions?', options: ['The op format gets a shard id', 'The outbox needs one queue per region', 'The reducer has to merge several logs', 'None: the contract is per board'], answer: 3, explain: 'Every endpoint and every seq belongs to one board, and a board lives in one place. Routing is the business of the server.' },
  { q: 'An executive wants a second region for better availability. What is the best first response?', options: ['Agree, and start with active-active', 'Refuse, since the SLO is only 99.9%', 'Offer a CRDT so that both regions accept writes', 'Ask what failure it should cover, and check zones first'], answer: 3, explain: 'Several zones in one region cover most infrastructure failures at a fraction of the complexity. A second region needs its own reason, such as latency, residency or a stated recovery target.' },
]" />

## Key takeaways

* Check that a load test is valid, then that the system is correct, and only then whether it is fast.
* The first bottleneck was a disk sync per edit, not real-time fan-out. Measure before you add machines.
* Grouping commits gave the throughput of the unsafe setting while keeping the safe one.
* Each step to 10× has a trigger. Without the trigger, the right answer is "not yet".
* The client did not change in any stage, because the contract is per board and resumes by `seq`.
* You are done when you can explain what breaks first, what the user would see, and what you would do about it.
