# Module 08 · Distributed Systems Essentials

> Say precisely what "consistent" means, and make effects safe when messages are lost, repeated or late.

## What you'll learn

- Name the consistency guarantee an operation needs, and choose the weakest one users will not notice.
- State CAP and PACELC correctly, and explain why `R + W > N` is not the same as strong consistency.
- Order events without trusting clocks, and choose an ID format on purpose.
- Know when a problem needs consensus, how to rent it, and how to avoid needing it.
- Build effects that happen once although their messages arrive zero, one or many times.

## Why it matters for frontend developers

Your browser tab is already a node in a distributed system. It holds a replica (the client cache), accepts
writes while cut off (optimistic UI), sees messages out of order (racing responses) and cannot tell a slow
server from a dead one (a spinner). The problems in this module are ones you have debugged. What is new is
the vocabulary, which lets you say *which* guarantee was missing instead of "it's a race condition", and the
small set of patterns that fix each one.

It also changes what you can negotiate. "Does the list need to be up to date?" gets the answer yes from
everyone. "May a teammate see this rename two seconds late, if the person who renamed it sees it at once?" is
a design decision, and it can remove a region of infrastructure.

## Lessons

| # | Lesson | You will be able to |
| --- | --- | --- |
| 1 | [Consistency models, CAP & PACELC](/modules/08-distributed/01-consistency) | Pick a guarantee per operation and defend it |
| 2 | [Time, ordering & IDs](/modules/08-distributed/02-time-order-ids) | Order events without trusting clocks; choose an ID format |
| 3 | [Consensus, leaders & locks](/modules/08-distributed/03-coordination) | Use leases and fencing correctly, or avoid coordinating |
| 4 | [Idempotency, outbox & sagas](/modules/08-distributed/04-idempotency-sagas) | Make multi-step effects survive retries and crashes |
| | [Lab: a quorum simulator](/modules/08-distributed/lab) | See each of these fail, and fix it |

## Prerequisites

- [Replication & what lag does to your UI](/modules/07-data/03-replication): primaries, replicas and lag.
- [Optimistic UI & reconciliation](/modules/03-client-data/03-optimistic-ui): the same problems in one tab.
- [Queues, logs & streams](/modules/06-building-blocks/03-queues-streams) helps with lesson 4.

## The lab

You run a small replicated store in virtual time. You choose how many replicas must answer, cut the network,
crash a machine and skew a clock, then count what users would have seen. It needs only Node 24: no Docker and
no databases.
