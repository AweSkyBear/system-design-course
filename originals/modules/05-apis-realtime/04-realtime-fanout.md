# Real-time at scale: connections & fan-out

> After this lesson you can design a connection tier for 100,000 clients that survives slow consumers, hot rooms, lost messages and your own deploys.

## Why it matters

Your real-time feature worked in the demo with one server. In production there are three, and Ann does not see Ben's changes because they are connected to different ones. You add Redis pub/sub and it works. Then a deploy restarts a server, 12,000
browsers reconnect in the same second, the login service falls over, and a feature nobody considered critical has taken down the site.

Real-time systems rarely fail while sending messages. They fail in the parts around it: connecting, disconnecting, catching up, and clients that stop reading.

## Give connections their own tier

An API server handles a request and forgets it. A gateway *holds* things: sockets, buffers, and the knowledge of who listens to what. The two differ in every operational property:

| | App servers | Connection gateways |
| --- | --- | --- |
| Limited by | CPU, database | Memory, sockets, reconnect rate |
| Scale on | Request rate | **Open connections** |
| Deploys | Many per day, instant | Rarely, slowly, with draining |
| A crash costs | A few failed requests | Thousands of simultaneous reconnects |

So split them, and keep the gateway *dumb*: it authenticates, subscribes, forwards and catches up. Business rules change daily, and the tier you do not want to deploy daily should not contain them.

<ArchDiagram
  title="A connection tier that can grow and restart"
  :nodes="[
    { id: 'c1', label: 'Clients 1..50k', icon: '🌐', col: 1.4, row: 1, kind: 'client', note: 'Each holds one stream and remembers the last sequence number it applied.' },
    { id: 'c2', label: 'Clients 50k..100k', icon: '🌐', col: 3, row: 1, kind: 'client', at: 2, note: 'Members of one board are spread over all gateways, because the load balancer does not know about boards.' },
    { id: 'g1', label: 'Gateway A', icon: '📡', col: 1.4, row: 2.5, kind: 'edge', note: 'Holds sockets and a registry from board to connections. Stores nothing that matters.' },
    { id: 'g2', label: 'Gateway B', icon: '📡', col: 3, row: 2.5, kind: 'edge', at: 2, note: 'Identical to A. Any client can resume on any gateway, because history is shared.' },
    { id: 'bus', label: 'Redis pub/sub', icon: '📣', col: 3.8, row: 3.8, kind: 'async', at: 2, note: 'Tells gateways that something happened. Delivery is at most once, so it is never the source of truth.' },
    { id: 'api', label: 'Write API', icon: '🖥️', col: 2.2, row: 3.8, kind: 'service', note: 'Validates the op, stores it with the next sequence number, then publishes it.' },
    { id: 'log', label: 'Op log', icon: '🐘', col: 1, row: 5, kind: 'data', note: 'The truth: ordered, gap-free ops per board, plus snapshots.' },
    { id: 'hist', label: 'Recent ops', icon: '🧠', col: 3, row: 5, kind: 'data', at: 3, note: 'The last few hundred ops of active boards in memory, so that a reconnect storm does not reach PostgreSQL.' },
  ]"
  :edges="[
    { from: 'c1', to: 'g1', label: 'SSE' },
    { from: 'c2', to: 'g2', label: 'SSE', at: 2 },
    { from: 'api', to: 'g1', label: 'notify', kind: 'async', until: 1 },
    { from: 'api', to: 'bus', label: 'publish', kind: 'async', at: 2 },
    { from: 'bus', to: 'g1', kind: 'async', at: 2 },
    { from: 'bus', to: 'g2', kind: 'async', at: 2 },
    { from: 'api', to: 'log', label: 'append' },
    { from: 'g1', to: 'log', label: 'catch up' },
    { from: 'api', to: 'hist', label: 'append', at: 3 },
    { from: 'g2', to: 'hist', label: 'catch up', at: 3 },
  ]"
  :stages="[
    { title: 'One gateway', say: 'All connections are in one process, so fan-out is a loop. It ends when memory, sockets or your nerves during a deploy run out.' },
    { title: 'Many gateways and a bus', say: 'Members of a board are now on different machines. Each write is published once, and every gateway forwards it to its own connections.' },
    { title: 'Recent history in memory', say: 'Reconnects are served from recent ops in memory. Losing this store is harmless, because the log can answer more slowly.' },
  ]"
/>

## Sizing the tier

An idle connection costs memory: kernel socket buffers, TLS state, and objects in your runtime. Plan with 20 to 50 KB each as an order of magnitude, then measure. For Corkboard at the high end: `100,000 × 50 KB = 5 GB`. That fits on one machine, which leads to the wrong question ("can one node hold it?"). Ask instead: **what happens when I lose a node?**

| Nodes | Connections each | Reconnects when one dies | Load on the others afterwards |
| --- | --- | --- | --- |
| 2 | 50,000 | 50,000 | × 2 |
| 5 | 20,000 | 20,000 | + 25% |
| **8** | **12,500** | **12,500** | **+ 14%** (≈ 14,300 each) |

Eight nodes is a comfortable choice. Memory is not the reason, the size of the blast is.

Limits that appear before memory does: the file descriptor limit (one per socket), the load balancer's own connection quota, and ephemeral ports. A proxy with a single IP can open only about 28,000 connections to one backend address with Linux defaults. And **heartbeats are load**: 100,000 clients every 15 s is ≈ 6,700 writes/s, *more than the ≈ 4,600 op deliveries*. At 25 s it is 4,000/s. Pick the longest interval below the shortest idle timeout on the path.

## Routing: who gets this message?

Each gateway keeps a **registry**, `Map<boardId, Set<connection>>`. It subscribes to a board's channel when the first local viewer arrives, and unsubscribes when the last one leaves. Encode each message once per gateway, not once per connection.

| Strategy | How | Trade-off |
| --- | --- | --- |
| **Broadcast** | Every gateway gets every message and filters | Simplest. Cost is `messages × gateways` |
| **Channel per board** | Gateways subscribe to what they need | Less traffic, many short-lived subscriptions |
| **Route by board** | A hash sends all members of a board to one gateway | No bus for ops, but hot boards overload one node, and scaling moves rooms |

Do the arithmetic before you optimize. Broadcasting 1,160 ops/s to 8 gateways is 9,280 small messages per second, which is easy. Channels per board look much better, but five members spread randomly over eight gateways sit on `8 × (1 − (7/8)⁵) ≈ 3.9` of them, so you save a bit more than half. For Corkboard either works. I would start with channels per board because the registry exists anyway.

Pub/sub is **at most once**. A gateway that reconnects to Redis has missed messages and gets no error. This is why the next section matters.

## Ordering, gaps, resume

Every board has a gap-free sequence number, assigned when the op is stored. That one integer solves four problems:

- **Duplicate**: `op.seq <= last`, so ignore it.
- **Gap**: `op.seq > last + 1`, so something was lost. Do not apply. Read the missing range.
- **Resume**: the client says `last`, and the server sends everything after it.
- **Convergence**: clients that applied the same prefix show the same board.

There is a race hidden in "send the history, then go live". Load history up to 41, op 42 arrives, then subscribe: 42 is lost forever. The order must be **subscribe first, then read history, then drop duplicates by `seq`**. The lab's gateway solves it in a loop without any queue per connection:

```ts
do {
  c.again = false                                 // ops arriving from now on set this to true
  const missed = await store.since(c.boardId, c.lastSeq)
  if (missed) for (const op of missed) send(c, op)
  else sendSnapshot(c, await store.snapshot(c.boardId))
} while (c.again)
```

One gap stays invisible: if the **last** message is lost, no later one reveals it. Put the current head `seq` in the heartbeat, and compare.

**How much history should you keep?** Until replaying costs more than starting over. A snapshot is ≈ 50 KB and an op ≈ 200 bytes, so beyond `50,000 ÷ 200 = 250` missed ops the snapshot is cheaper. With 20,000 active boards (100,000 users ÷ 5) that is `20,000 × 250 × 200 B = 1 GB` of memory. A board at the average peak rate (1,160 ÷ 20,000 = 0.058 ops/s) needs over an hour to produce 250 ops, so almost every disconnect is served by replay.

::: tip 🌉 Frontend bridge
Snapshot plus deltas is a reducer: `state = ops.reduce(apply, snapshot)`. If the reducer is pure and every client gets the same actions in the same order, all clients agree. `seq` is what guarantees "the same actions in the same order" over an unreliable network.
:::

## Slow consumers and backpressure

A phone on a bad network reads 5 KB/s while its board produces 20 KB/s. The difference collects in *your* memory: 15 KB/s is 54 MB per hour for one client. A thousand of those will kill the node, and with it 11,500 healthy users. In Node, `res.write()` returning `false` is the warning that most code ignores.

Choose a policy per message type:

| Policy | Use for | Reason |
| --- | --- | --- |
| **Coalesce**: keep only the latest | Cursors, presence, prices, progress | Only the newest value has meaning |
| **Drop** | Typing indicators, reactions | Losing one is not noticeable |
| **Stop and catch up** | Ops | They are in the log. Buffer nothing, and replay from `lastSeq` after the buffer has drained |
| **Disconnect** | Anyone too far behind for too long | The client resumes later, probably with a snapshot |

"Stop and catch up" is the payoff for having a log: server memory per client is bounded by a constant (256 KB in the lab), however slow the client is.

## Reconnect storms and deploys

If 100,000 clients reconnect within one second, you need 100,000 TLS handshakes, session lookups and history reads in that second. Spread over a 30-second random window the same work is ≈ 3,300/s. **Jitter costs one line on the client, and no server-side capacity plan can replace it.** Use *full* jitter, a random delay between 0 and the backoff ceiling. "1 second ± 10%" is still a spike.

Deploys are reconnect storms on a schedule, so spread them:

1. Mark the node as not ready, so that the load balancer sends no new streams.
2. Close connections in slices. 12,500 over 60 s is ≈ 210/s.
3. Clients resume on other nodes from their `seq`. Users notice nothing.
4. Exit and continue with the next node. Eight nodes take about 8 minutes.

The load balancer's drain timeout must be longer than your slices, or it will cut the rest at once. After scaling out, new nodes stay empty because old connections do not move. A maximum connection age (say 1 to 2 hours, with jitter) rebalances over time.

## Presence and hot rooms

**Presence** ("who is here?") looks trivial until a gateway dies without saying goodbye and its users stay online forever. So presence is a **lease**: an entry with a TTL that must be renewed. If every client renewed its own entry every 10 s, that would be 10,000 Redis writes per second. Instead, let each *gateway* publish the members of its boards and renew one lease of its own. If the gateway dies, one key expires and all its users go with it. Hide flapping: wait 10 to 30 seconds before showing somebody as gone.

**Hot rooms** break averages. Take a company all-hands board at Corkboard's cap: 50 editors and 1,000 viewers. With 50 cursors at 10 updates/s, each sent to 1,049 others, that is ≈ **525,000 frames/s for one board**. Combine all cursors into one frame every 100 ms and it becomes `1,050 × 10 = 10,500` frames/s, 50 times fewer. Give viewers 2 frames/s instead and it falls to `50 × 10 + 1,000 × 2 = 2,500`. Nobody follows 50 cursors anyway. Above some room size, showing *less* is the better product.

::: info 📌 Corkboard
The design in numbers: 8 stateless gateways with ≈ 12,500 streams each, Redis pub/sub with a channel per board, 250 recent ops per active board in memory, and PostgreSQL as the truth. Heartbeats every 25 s carry the head `seq`. Cursors are coalesced and never stored. The caps (50 editors, 1,000 viewers) are part of the architecture: they turn an unbounded fan-out into a number you can test.
:::

## Choosing

| Option | Choose it when | Avoid it when |
| --- | --- | --- |
| Streams in the app servers | A few thousand connections, few deploys | Each deploy would reconnect everybody |
| Own gateway tier with pub/sub | Many rooms of modest size, resume matters | You have no log to recover from: build that first |
| Route rooms to one owner node | The server must simulate or merge state (games, CRDT rooms) | Plain forwarding, where it only adds hot spots |
| Managed real-time service | Real-time is not your core, and time to market matters | Per-message pricing meets cursor traffic. Calculate first |
| CDN-cached polling | One event with a huge audience and seconds of delay allowed | Personal or permissioned data |

## ▶ Walkthrough

<SequencePlayer
  title="Draining a gateway while a board is live"
  :actors="[
    { id: 'ann', label: 'Ann', icon: '👩' },
    { id: 'a', label: 'Gateway A', icon: '📡' },
    { id: 'b', label: 'Gateway B', icon: '📡' },
    { id: 'bus', label: 'Pub/sub', icon: '📣' },
    { id: 'log', label: 'Op log', icon: '🐘' },
  ]"
  :steps="[
    { from: 'bus', to: 'a', label: 'op 87', kind: 'event', say: 'Ann is connected to gateway A, and her board is busy.' },
    { from: 'a', to: 'ann', label: 'id 87', kind: 'event', say: 'She has applied everything up to 87.' },
    { label: 'deploy: A stops accepting streams', over: ['a', 'b'], say: 'A deploy starts. The load balancer sends no new streams to A. Existing ones continue.' },
    { from: 'a', to: 'ann', label: 'close (slice 14)', kind: 'error', say: 'A closes its connections in slices over a minute. Now it is Ann\'s turn.' },
    { from: 'log', to: 'bus', label: 'op 88', kind: 'event', say: 'Ben edits the board while Ann is disconnected. A no longer has her and B does not have her yet.' },
    { from: 'ann', to: 'ann', label: 'wait 0 to 1 s', say: 'Her client waits a random time, so that the slice does not arrive as one spike.' },
    { from: 'ann', to: 'b', label: 'GET, last 87', say: 'She lands on gateway B, which has never seen her.' },
    { from: 'b', to: 'bus', label: 'subscribe board', say: 'First B subscribes. From now on it cannot miss anything.' },
    { from: 'b', to: 'log', label: 'ops after 87', say: 'Only then does it read history.' },
    { from: 'bus', to: 'b', label: 'op 89', kind: 'event', say: 'Op 89 arrives during that read. It is remembered as a reason to read again.' },
    { from: 'log', to: 'b', label: '88, then 89', kind: 'res', say: 'The log returns 88, and the second read returns 89. Any overlap would be removed by sequence number.' },
    { from: 'b', to: 'ann', label: 'id 88, id 89', kind: 'event', say: 'Ann is up to date in order, without duplicates. She did not notice the deploy.' },
  ]"
/>

## 🎬 Watch

<VideoEmbed id="1BfCnjr_Vjg" title="WebSockets in 100 Seconds & Beyond with Socket.io" author="Fireship" />

## Common pitfalls

::: warning Treating pub/sub as a queue
Redis pub/sub keeps nothing. If the only copy of an event was the published message, every blip loses data without an error. Store first, publish second, and recover from the store.
:::

::: warning Sticky sessions as the resume strategy
Stickiness sends the client back to "its" node, whose memory holds its history. It works until that node is the one that died, which is exactly when you need it.
:::

::: warning Autoscaling on CPU
Gateways with 12,000 idle connections use little CPU. The autoscaler removes half of them, and 50,000 clients reconnect. Scale on connections, and scale in slowly.
:::

::: warning Load tests that never disconnect
Opening 100,000 connections and sending messages tests the easy part. Kill a node, block some readers and restart Redis *during* the test.
:::

## Quiz

<Quiz :questions="[
  { q: 'Connection memory for 100,000 clients fits on one machine. Why run eight nodes anyway?', options: ['Pub/sub needs several subscribers to work', 'Fan-out is faster with fewer users per room', 'Losing one node then reconnects 12,500 clients, not all of them', 'Browsers limit connections per server'], answer: 2, explain: 'The tier is sized by blast radius and reconnect load, not by memory. Smaller nodes also make rolling deploys gentle.' },
  { q: 'In which order should a gateway bring a new connection up to date?', options: ['Subscribe, read history, then drop duplicates by seq', 'Read history, send it, then subscribe', 'Subscribe and send live events, then history', 'Read history twice, then subscribe'], answer: 0, explain: 'Anything that lands between reading and subscribing is lost for good. Subscribing first can only create duplicates, and seq removes those.' },
  { q: 'A client on a bad network cannot keep up with ops on a busy board. What is the best policy, given a replayable log?', options: ['Buffer its ops until it catches up', 'Drop some ops, as the board will converge', 'Slow the board down to its speed', 'Stop writing, then replay from its last seq'], answer: 3, explain: 'The log already holds the data, so buffering it again per client only risks memory. Dropping ops breaks convergence, and slowing the board punishes everyone.' },
  { q: 'Your heartbeat carries the current head sequence number. Which failure does this reveal?', options: ['Two ops that were stored in the wrong order', 'The loss of the most recent message, with none after it', 'A client that applied the same op twice', 'A gateway that has too many connections'], answer: 1, explain: 'A lost message in the middle shows up as a gap at the next op. If nothing follows, only a comparison with the head reveals it.' },
  { q: 'After a brief load balancer fault, all clients retry after exactly one second and login goes down. What fixes the cause?', options: ['A larger connection pool for the login database', 'Doubling the number of gateway nodes', 'A random delay across a wide window on the client', 'A shorter fixed retry delay, to recover faster'], answer: 2, explain: 'Synchronized clients create the spike. Full jitter spreads the same work over time. More capacity only moves the threshold.' },
]" />

## Key takeaways

- Put connections in their own dumb tier, sized by how many reconnects losing one node causes.
- The log is the truth and pub/sub is a hint. A gap-free `seq` gives you dedupe, gap detection and resume.
- Subscribe before reading history, and put the head `seq` in heartbeats.
- Keep history until a snapshot is cheaper than a replay: about 250 ops for Corkboard.
- Bound memory per client: coalesce, drop, stop and catch up, or disconnect.
- Full jitter, slow draining and room caps prevent most real-time outages.
