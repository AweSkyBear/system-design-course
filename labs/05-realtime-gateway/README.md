# Lab 05: a resumable real-time gateway

Full guide: `docs/modules/05-apis-realtime/lab.md`.

**Goal.** Run an SSE gateway with two instances behind one op log, break connections, and see why sequence
numbers, a bounded history and jitter make real-time boring.

## Run it

Node 24+, no dependencies to install for running. From this folder:

```
npm run dev        # gateway A on http://127.0.0.1:3000, gateway B on port 3001 (PORT and PORT + 1)
npm run load       # 1,000 real SSE clients: latency, then two reconnect storms
npm test
npm run typecheck
```

Observed `npm run load` (your numbers will differ, the shape should not):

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

## Code tour

| File | Role |
| --- | --- |
| `src/store.ts` | Stands for PostgreSQL: assigns `seq`, idempotent by `opId`, ring buffer history, snapshots |
| `src/bus.ts` | Stands for Redis pub/sub: at-most-once messages between instances |
| `src/gateway.ts` | Subscription registry, fan-out, catch-up, slow-consumer policy, heartbeat |
| `src/server.ts` | HTTP and SSE around the gateway; starts two instances |
| `src/client.ts` | Shared with the browser: apply in order, detect gaps, jittered reconnect delay |
| `src/load.ts` | Load generator with real sockets |

## Exercises

1. **Coalesce cursors.** Send at most one frame per connection every 50 ms, holding the latest cursor of each client.
2. **Presence.** Broadcast who is on a board, across both instances, surviving a crashed instance.
3. **Drain on shutdown.** On `SIGTERM`, stop accepting streams and move clients away over a few seconds.

<details><summary>Solution sketches</summary>

1. Keep a `Map<clientId, Cursor>` per board and a dirty flag; a 50 ms timer encodes one `cursors` event with all
   changed cursors, sends it to every connection that is not lagging, then clears the map. Cost falls from
   `movers × rate × receivers` frames to `receivers × 20` per second.
2. Each instance publishes its member list for a board on change and every 10 s; peers keep it as a lease with a
   30 s TTL keyed by instance. The visible list is the union of unexpired leases.
3. Set `draining`, answer new streams with 503, then disconnect connections in slices on a timer. The clients'
   resume logic does the rest. Full code is in the course page.

</details>

## Troubleshooting

* `EADDRINUSE`: ports 3000 and 3001 must both be free. Use another pair with the `PORT` environment variable.
* The warning about `stripTypeScriptTypes` is expected: the server strips types from `src/client.ts` for the browser.
* `npm run load` with more clients: set `CLIENTS=4000`. Beyond that, OS socket limits get in the way.
