# Module 09 · Reliability & Operations

> Decide how reliable the system must be, survive overload and the loss of a region, and know what it costs.

## What you'll learn

- Turn "it should always work" into SLIs, SLOs and an error budget that settles arguments.
- Predict how retries, timeouts and queues behave under overload, and stop a short problem from becoming a long one.
- Choose a multi-region strategy from RTO, RPO and distance, including the choice not to have one.
- Design observability and cost together with the features.

## Why it matters for frontend developers

Reliability is measured where users are, and that is in your code. A backend dashboard can show 99.99% while a failed JavaScript chunk
leaves a blank page. Only the client sees that.

The client is also the largest fleet of machines in the system, and the least controlled. When a server comes back from a restart, every open
tab reconnects. When a query library retries three times by default, it multiplies load exactly when the backend has none to spare. Small client
decisions decide whether an incident lasts one minute or one hour.

## Lessons

| # | Lesson | You will be able to |
| --- | --- | --- |
| 1 | [SLOs & error budgets](/modules/09-reliability/01-slos) | Set targets per user journey and use them to decide |
| 2 | [Failure, retries & overload](/modules/09-reliability/02-failure-overload) | Retry safely, shed load, prevent metastable failure |
| 3 | [Multi-region & disaster recovery](/modules/09-reliability/03-multi-region) | Pick the cheapest topology that meets RTO, RPO and latency |
| 4 | [Observability & cost as design inputs](/modules/09-reliability/04-observability-cost) | Trace a click to a query, and price a design |
| | [Lab: cause and cure a retry storm](/modules/09-reliability/lab) | Break a healthy service with retries, then fix it |

## Prerequisites

- [Scaling out & load balancing](/modules/06-building-blocks/01-scaling-load-balancing) for capacity and queueing.
- [Idempotency, outbox & sagas](/modules/08-distributed/04-idempotency-sagas), because a retry is only safe if repeating is.
- [Replication & what lag does to your UI](/modules/07-data/03-replication) for lesson 3.

## The lab

A simulator sends 280 requests per second to a service that can handle 400. You slow the service down for ten seconds and watch it stay down
for good. Then you test five cures, including a popular one that does not work alone. It needs only Node 24.
