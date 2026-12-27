# SPEC — Module 05: APIs & Real-time

Parent: [../../../SPEC.md](../../../SPEC.md) · Authoring rules: [../../SPEC.md](../../SPEC.md) · Labs: [../../../labs/SPEC.md](../../../labs/SPEC.md)

## Objectives
Design contracts that evolve and push updates to 100,000 connected clients.

## Lessons
| File | Must cover |
| --- | --- |
| `01-api-contracts.md` | REST, GraphQL, gRPC(-web), typed RPC by constraint; resource vs screen-shaped; pagination (cursor vs offset at scale); error model (problem+json), partial failure; idempotency keys; evolution rules (additive change, tolerant reader, deprecation), clients you cannot upgrade; batching, N+1 over the network. |
| `02-bff-gateway.md` | Gateway vs BFF vs aggregation layer; what belongs in each; ownership by the frontend team; fan-out latency (tail amplification: 1-(1-p)^n arithmetic), partial responses, timeouts; token handling; caching; when a BFF becomes a monolith; edge functions as BFF. |
| `03-realtime-channels.md` | Polling, long polling, SSE, WebSocket, WebTransport, WebRTC, web push: direction, latency, infra cost, proxies, reconnect, auth, backpressure; polling arithmetic for 100k clients; HTTP/1.1 six-connection limit for SSE; decision table. |
| `04-realtime-fanout.md` | Connection tier separate from app tier; memory per connection, connections per node; pub/sub routing and subscription registry; presence with heartbeats/TTL; ordering, gaps, resume from sequence, snapshot + delta; slow consumers and backpressure (coalesce, drop, disconnect); thundering herd on reconnect (jitter), deploy draining; hot rooms. |

## Lab `labs/05-realtime-gateway`
SSE gateway (`node:http`): two gateway instances sharing an in-process bus (stands for Redis pub/sub), rooms with per-room
`seq`, ring buffer history, `Last-Event-ID` resume, snapshot fallback when the gap is too old, heartbeats, slow-consumer
policy, connection stats. Page with two clients on different instances and a "drop connection" button. `npm run load` opens
many clients and prints delivery latency percentiles and reconnect behaviour with and without jitter. Tests for resume,
gap → snapshot, slow consumer, fan-out across instances. Exercises: coalesce cursor updates; presence; drain on shutdown.
