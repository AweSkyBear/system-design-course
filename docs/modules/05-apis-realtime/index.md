# Module 05 · APIs & Real-time

> Design contracts that survive years of old clients, and push updates to 100,000 connected ones.

## What you'll learn

- Pick REST, GraphQL, gRPC or typed RPC from the constraints (who calls, who deploys, who caches) instead of taste.
- Design pagination, errors, idempotency and evolution rules for clients you cannot upgrade.
- Decide what belongs in a gateway, in a BFF and in neither, and compute what fan-out does to your tail latency.
- Choose between polling, SSE, WebSocket, WebTransport, WebRTC and web push with arithmetic.
- Build real-time that survives disconnects, slow clients, hot rooms and your own deploys.

## Why it matters for frontend developers

You are the largest consumer of these contracts, and the one who pays when they are wrong: request waterfalls,
spinners caused by one slow dependency, lists that skip rows, "please refresh" banners after every deploy. In a
design review the client's view is often missing. After this module you can bring it, with numbers.

Real-time is also where frontend and backend design stop being separable. A gap-free sequence number is useless
if the client does not check it, and a careful reconnect loop is useless if the server has no history to resume from.

## Lessons

| Lesson | The question it answers |
| --- | --- |
| [API styles & contracts that evolve](/modules/05-apis-realtime/01-api-contracts) | What do we promise, and how do we change it later? |
| [BFFs, gateways & aggregation](/modules/05-apis-realtime/02-bff-gateway) | Who combines ten services into one screen, and who owns that code? |
| [Choosing a real-time channel](/modules/05-apis-realtime/03-realtime-channels) | How does the server reach the client, and what does each option cost? |
| [Real-time at scale: connections & fan-out](/modules/05-apis-realtime/04-realtime-fanout) | What happens at 100,000 connections, and when they all drop at once? |
| [Lab: a resumable real-time gateway](/modules/05-apis-realtime/lab) | Does it still work when I break it? |

## Prerequisites

[Estimation](/modules/01-method/03-estimation) for the arithmetic, and
[Optimistic UI & reconciliation](/modules/03-client-data/03-optimistic-ui) for the client half of sequence numbers.
Caching, queues and replication come later; where this module touches them it links forward.

## The lab

You run two gateway instances that share one op log, connect a client to each, and break things: drop
connections, miss ten updates, miss a hundred, stop reading. Then a load script drops 1,000 real
connections twice, with and without jitter, and you compare the damage.
