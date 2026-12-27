# Module 03 · Client Data & State

> Treat the browser as what it already is: a replica of your database, with a write queue, on a network that fails.

## What you'll learn

- Give every piece of state an owner, a lifetime, a source of truth and a sync rule, and recognize the bugs that come from
  putting it in the wrong bucket.
- Choose between a query cache and a normalized entity cache, and design keys, staleness, invalidation and garbage
  collection on purpose.
- Make writes feel instant without lying: a confirmed base, an overlay of pending ops, idempotency keys, versions.
- Decide how far to go offline, from "does not lose my text" to a sync engine, and what each step costs.

## Why it matters for frontend developers

You have shipped stale lists, double submits, spinners that never end and edits that vanished after a refetch. These are
not framework problems. They are replication lag, duplicate delivery, reordering and write conflicts, the same problems
that database engineers have names and proven answers for. The client is the part of a distributed system where *you*
own the replica, so this module borrows those answers and applies them to the browser.

It is also where senior frontend interviews and design reviews are decided. "We use TanStack Query" is a library choice.
"Reads may be 30 seconds stale, writes are idempotent and rebase on the confirmed state, and conflicts resolve per
field" is a design.

## Lessons

| # | Lesson | You will be able to |
| --- | --- | --- |
| 1 | [A taxonomy of state](/modules/03-client-data/01-state-taxonomy) | Put each piece of state where it cannot go wrong |
| 2 | [Designing the client cache](/modules/03-client-data/02-normalized-cache) | Choose a cache shape and an invalidation strategy, and defend both |
| 3 | [Optimistic UI & reconciliation](/modules/03-client-data/03-optimistic-ui) | Make writes instant and still correct under races and failures |
| 4 | [Offline-first & sync engines](/modules/03-client-data/04-offline-sync) | Pick an offline level and a conflict strategy, with their costs |
| | [Lab: a normalized cache with an outbox](/modules/03-client-data/lab) | Build it, then break the network |

## Prerequisites

- Module 01, mainly [requirements](/modules/01-method/02-requirements) and [trade-offs](/modules/01-method/04-tradeoffs).
- Daily experience with one server-state library (TanStack Query, SWR, Apollo, RTK Query or similar).

You do not need module 08 yet. When you get there, [consistency models](/modules/08-distributed/01-consistency) and
[idempotency](/modules/08-distributed/04-idempotency-sagas) will look familiar.

## The lab

`labs/03-client-cache` is a normalized store with a pending-op overlay and an outbox, in plain TypeScript, plus a small notes
server that can delay, fail, reject, or commit and then lose the response. The page shows *confirmed*, *pending* and
*rendered* side by side, so you can watch a rebase happen.
