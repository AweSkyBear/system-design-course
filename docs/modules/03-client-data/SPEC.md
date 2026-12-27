# SPEC — Module 03: Client Data & State

Parent: [../../../SPEC.md](../../../SPEC.md) · Authoring rules: [../../SPEC.md](../../SPEC.md) · Labs: [../../../labs/SPEC.md](../../../labs/SPEC.md)

## Objectives
Treat the browser as a replica in a distributed system: caches, writes, conflicts, sync.

## Lessons
| File | Must cover |
| --- | --- |
| `01-state-taxonomy.md` | Server cache, URL, local UI, form/draft, session, shared client, device-persisted state: owner, lifetime, source of truth, sync rule for each; derived state; the wrong-bucket bugs; state machines for complex flows; multi-tab. |
| `02-normalized-cache.md` | Document/query cache vs normalized entity cache; identity and keys; staleness, dedupe, GC, memory limits; invalidation (key, tag, entity, event-driven); pagination merging; SSR hydration of caches; subscriptions/selectors; decision table; ~40-line normalized store sketch. |
| `03-optimistic-ui.md` | Write lifecycle; optimistic apply/rollback vs **pending-ops overlay on a confirmed base** (rebase); idempotency keys; ordering and races (out-of-order responses); concurrency control with versions/ETags (409/412); UX of failure; when not to be optimistic (payments); read-your-writes. |
| `04-offline-sync.md` | Offline tolerant vs offline-first vs local-first; service worker caching strategies; IndexedDB, quotas, eviction; outbox and replay; sync protocols (pull by cursor, push ops, rebase); conflict resolution: LWW, per-field merge, OT, CRDT with costs; schema migrations on devices you do not control; Background Sync limits across browsers; auth expiry offline. |

## Lab `labs/03-client-cache`
Normalized entity store + pending-op overlay + outbox in TypeScript, with a tiny notes server that can delay,
fail, or reject writes, and a page showing "confirmed", "pending" and "rendered" state side by side with
offline/latency/failure toggles. Tests: normalization, rebase, rollback, idempotent replay, out-of-order responses.
Exercises: per-field merge; persist the outbox; coalesce consecutive edits.
