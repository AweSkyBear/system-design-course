# Lab: a resumable real-time gateway

> Run two SSE gateways behind one op log, break them on purpose, and prove that every client ends up in the same state.

<LabLink lab="05-realtime-gateway" />

## Goal

You will watch four behaviours that decide whether a real-time feature can be trusted:

1. An op written through gateway B reaches a client on gateway A.
2. A client that was away gets exactly what it missed, on *another* gateway.
3. A client that was away too long gets a snapshot.
4. A thousand clients reconnect, with and without jitter.

## What is inside

| File | Stands for | Look at |
| --- | --- | --- |
| `src/store.ts` | PostgreSQL op log and snapshots | `append` stores first, publishes second. `since` returns `null` when the gap is too old |
| `src/bus.ts` | Redis pub/sub | At-most-once delivery, and `dropNext` to lose messages on purpose |
| `src/gateway.ts` | The connection tier | `#catchUp`, `#onMessage`, `heartbeat`: about 100 lines that matter |
| `src/client.ts` | Browser logic, also used by tests | `applyOp` returns `applied`, `duplicate` or `gap` |
| `src/load.ts` | A load test with real sockets | Reconnect storms |

There is no Docker and no Redis. Both gateways run in one process and share the store and the bus, but each has its own port, its own connections and its own registry.

## Step 1: two clients, two gateways

```
cd labs/05-realtime-gateway
npm run dev
```

```
gateway A  http://127.0.0.1:3000
gateway B  http://127.0.0.1:3001

Open http://127.0.0.1:3000
```

The page shows one board twice. Client 1 is connected to A and client 2 to B. Drag a note on one side, or focus it and use the arrow keys, and it moves on the other. The event list shows `op 3 update applied`: each side received the op with its sequence number. The sender gets it too, and this is how it learns the official `seq`.

Move the pointer over a board. The other side shows a cursor, but nothing appears in the event list and `seq` does not change. Cursors have no id, so they can never move the resume point.

## Step 2: a short gap is replayed

1. On client 1, press **Go offline**.
2. Press **Add 10 ops**. Client 2 counts up while client 1 stays where it was.
3. Press **Go online**.

Client 1 reports `connected to A, resuming after …` and then ten `op … applied` lines. The board catches up without a reload.

Now press **Drop connection** a few times. The server cuts the socket, the client waits a random time, switches to the *other* gateway (the checkbox) and resumes there. It works because history lives in the shared store, not in the memory of the gateway it left.

The same with `curl`, against a freshly started server where op 3 was written after the client had seen 2:

```
curl -N -H "Last-Event-ID: 2" "http://127.0.0.1:3001/boards/demo/events?client=me"
```

```
id: 3
event: op
data: {"opId":"op-3","noteId":"n1","type":"update","text":"Edited via B","seq":3}

event: ping
data: {"head":3}
```

## Step 3: a long gap needs a snapshot

Go offline again, press **Add 100 ops**, and go online. This time there is one line: `snapshot  seq …`. The store keeps 50 ops, so the gap cannot be replayed. This is the response to `Last-Event-ID: 3` after 60 more ops:

```
id: 63
event: snapshot
data: {"seq":63,"notes":[{"id":"n1","x":8,"y":12,"text":"Edited via B"},{"id":"n2","x":60,"y":45,"text":"Test the gap"}]}
```

One message instead of 60, because only the final state matters. The client code has a single path for "I am new" and "I was away too long", so the rare case is tested at each page load.

## Step 4: lose messages on purpose

```
npm test
```

```
✔ a new client gets a snapshot, then live ops
✔ fan-out crosses instances but not boards
✔ resume replays exactly the missed ops, even on another instance
✔ a gap older than the history falls back to a snapshot
✔ ops that land while history is being read are neither lost nor duplicated
✔ a message lost by the bus is healed by the next op
✔ if the LAST message is lost, the heartbeat heals it
✔ slow consumer: buffer stays bounded, cursors are dropped, ops are replayed after drain
✔ slow consumer: lagging too long means disconnect
✔ HTTP: a client that stops reading is evicted, and memory stays bounded
…
ℹ tests 18
ℹ pass 18
```

(Shortened, timings removed.) Read the fifth test. It inserts an op at the worst moment, after the history was read and before the gateway saw the result. Then break the code: in `#onMessage`, change `if (c.catchingUp) c.again = true` to `if (c.catchingUp) continue` and run the tests again. That test fails, and in production you would have a board that is wrong for one user until the next op.

## Step 5: the reconnect storm

```
npm run load
```

```
1000 clients, 200 boards, 5 per board, 2 gateway instances

connected        500 + 500
memory           ~40 KB per connection (server AND client side, one process)
ops sent         1000 at 200/s, 5000 deliveries (fan-out 5)
delivery latency p50 1.3 ms   p95 2.5 ms   p99 3.6 ms

Drop every connection, then reconnect to the other instance:
fixed 1 s        peak  234 connects per 100 ms, 481 refused, all back after 4.0 s, 0 clients behind
jitter 0-5 s     peak   29 connects per 100 ms, 0 refused, all back after 5.3 s, 0 clients behind

gaps 0, duplicates 0, snapshots 1000 (one per client, at first connect)
ops replayed on resume 4000
```

This was measured on a Windows 11 laptop. Your numbers will differ, and other operating systems may queue connections instead of refusing them.

## Read the results

**The refusals are real.** With a fixed delay, 1,000 clients knock at the same moment. The operating system's queue of not-yet-accepted connections overflows and 481 attempts are refused, although the server is healthy and nearly idle. Nothing in the application code reports an error. Those clients wait another second and knock again, still together.

**With jitter the average load is 1,000 ÷ 5 s = 20 per 100 ms**, and the measured peak is 29. No attempt is refused.

**Jitter looks slower and is not, at scale.** Here the fixed version finishes first (4.0 s against 5.3 s) because the jitter window alone is 5 s. Now run it with 4,000 clients (`$env:CLIENTS=4000; npm run load` in PowerShell, `CLIENTS=4000 npm run load` elsewhere):

```
fixed 1 s        peak  336 connects per 100 ms, 11689 refused, all back after 15.5 s, 0 clients behind
jitter 0-5 s     peak  122 connects per 100 ms, 308 refused, all back after 7.0 s, 0 clients behind
```

Four times the clients caused about 24 times the refusals, and now the fixed version needs more than twice as long. The 308 refusals with jitter say that a 5-second window is getting tight as well: the window should grow with the number of clients.

**"0 clients behind" is the result that matters.** During each storm, 400 ops were written while everybody was away. `400 × 5 members × 2 storms = 4,000` replayed ops, no gaps, no duplicates, no extra snapshots.

**What the latency does not tell you.** About 1 ms is loopback, without TLS, pub/sub or distance. Use it to see that fan-out itself is cheap, not as a forecast.

## Exercises

### 1. Coalesce cursor updates

Every pointer move becomes one frame per receiver. Change the gateway so that each board sends at most one `cursors` frame per 50 ms, containing the latest position of each client. What is the reduction with 50 people moving at 20 updates/s?

::: details Solution
```ts
// one per board entry in the registry
const latest = new Map<string, Cursor>()

#fanOutCursor(boardId: string, cursor: Cursor) {
  this.#boards.get(boardId)?.latest.set(cursor.clientId, cursor)   // overwrite: only the newest matters
}

flushCursors() {                                             // called by a 50 ms interval
  for (const { connections, latest } of this.#boards.values()) {
    if (latest.size === 0) continue
    const encoded = frame('cursors', [...latest.values()])
    latest.clear()
    for (const c of connections)
      if (c.laggingSince === null && c.sink.buffered() <= this.options.cursorBufferedBytes) this.#write(c, encoded)
  }
}
```

To wire it up, add `latest` to each entry of `#boards`, pass `boardId` through `#onMessage`, and call `flushCursors()` from an
interval in `server.ts`. The page needs a listener for `cursors`. Two tests expect the old protocol and must change with it:
"slow consumer: buffer stays bounded" (it counts dropped cursors) and "HTTP: cursors have no id" (it waits for a `cursor` event).

Before: `50 × 20 × 49 = 49,000` frames/s. After: `50 × 20 = 1,000` frames/s, each up to 50 positions long, so 49 times fewer writes. Clients now receive their own cursor and must ignore it. That is the price of encoding the frame only once.
:::

### 2. Presence

Show who is on the board, across both gateways. A crashed gateway must not leave ghosts.

::: details Solution
Each gateway publishes `{ kind: 'presence', gateway: 'A', members: [...] }` to the board's channel when its local members change, and every 10 s as a renewal. Each gateway keeps `Map<gatewayName, { members, expiresAt }>` per board with a 30 s TTL, and sends the union of unexpired entries to its clients when that union changes. An expired entry sends no message, so compare the union in `heartbeat()` too.

This writes one message per *gateway* and board instead of one per *user*, and a crash removes all its members after at most 30 s. A gateway that starts watching a board knows nobody else yet, so let it publish a "who is there?" message that the others answer.

Test: connect to A and B, close A without a goodbye, move the injected clock 31 s, and expect one member.
:::

### 3. Drain on shutdown

On `SIGTERM`, stop accepting streams and move clients away over 5 seconds instead of cutting all of them.

::: details Solution
Add `draining = false` to `Gateway`, and refuse new streams at the top of `openStream`:

```ts
if (gateway.draining) return void res.writeHead(503, { 'retry-after': '1' }).end()
```

Then, with `import { setTimeout as sleep } from 'node:timers/promises'`:

```ts
async function drain(instance: Instance, windowMs = 5000, slices = 20) {
  instance.gateway.draining = true                       // openStream answers 503 + Retry-After from now on
  const all = [...instance.gateway.connections()]
  const size = Math.ceil(all.length / slices)
  for (let i = 0; i < all.length; i += size) {
    for (const c of all.slice(i, i + size)) instance.gateway.disconnect(c)
    await sleep(windowMs / slices)
  }
  await instance.close()
}
process.once('SIGTERM', () => void drain(instance))
```

Windows does not deliver `SIGTERM` to Node processes the way Unix does, so trigger the drain from a test or an admin route there. In real deployments also report "not ready" to the load balancer first, and set its drain timeout above `windowMs`.
:::

### 4. A client watchdog

Heartbeats arrive as `ping` events, but the page ignores them. Reconnect when nothing at all has arrived for 12 s, and also when a `ping` shows a `head` that is ahead of your `seq` for two pings in a row. Why two?

::: details Solution
Reset a timer in every event listener, including `ping`, and call `reconnect('silent')` when it fires. The dev server pings every 5 s, so 12 s means two missed beats.

One ping that is ahead can be normal: the gateway may notice the same gap at that heartbeat, and the healing op is already on its way behind the ping. Twice in a row means that healing does not work.
:::

## Stretch goals

- Replace the in-process bus with real Redis pub/sub and start the two gateways as separate processes. Which tests still pass without change?
- Share one stream between tabs with a `SharedWorker`, then open ten tabs over HTTP/1.1.
- Swap SSE for WebSocket behind the `Sink` interface. Note how much of `gateway.ts` stays the same.

## What you practiced

- Resume by sequence number across stateless instances, with replay for short gaps and snapshots for long ones.
- Closing the race between "read history" and "go live" without a queue per connection.
- Bounding memory for clients that do not read.
- Measuring, rather than believing, that jitter matters.
