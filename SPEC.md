# SPEC — System Design for Experienced Frontend Developers

> Master specification for the whole course. Every part of the course has its own `SPEC.md`
> (see [Spec index](#spec-index)). When a part's SPEC conflicts with this file, **this file wins**.

## 1. Goal

Take an experienced frontend developer and make them **able to design, defend and evolve whole
systems**: turn a vague request into requirements and numbers, choose and connect the right building
blocks from the browser to the database, predict how the design fails, and communicate it in a design
doc, a review or an interview.

This is a course about **decisions**, not tools. Every lesson ends with the learner able to say
"I would choose X over Y here, because…, and I would change my mind if…".

## 2. Audience & assumptions

| They already know (never explain) | They may not know (explain, quickly) |
| --- | --- |
| Senior-level JS/TS, a component framework, bundlers, CI | Capacity estimation, percentiles, queueing intuition |
| `fetch`, HTTP basics, caching headers, DevTools | Replication, sharding, consistency models |
| State libraries, TanStack Query-style caches | Queues vs logs, idempotency, sagas, outbox |
| Shipping and owning production UI | SLOs, overload, multi-region, threat modeling |

Bridge from what they know: they have already met most distributed-systems problems in the browser
(stale caches, optimistic updates, races, retries). **Frontend system design is a first-class half of
this course**, not a footnote: modules 02, 03, 04, 11 and much of 05 and 13 are about the client.

## 3. Learning format (per lesson)

1. **Why it matters**: a concrete situation from a senior frontend developer's work.
2. **Concept**: prose, tables, numbers, short TypeScript.
3. **Architecture diagram** `<ArchDiagram>` where a system is discussed: clickable, optionally staged.
4. **▶ Animated walkthrough** `<SequencePlayer>`: narrated, step-by-step sequence diagram.
5. **🌉 Frontend bridge** and **📌 Corkboard** callouts (the running example, section 5).
6. **Decision table**: options, when each wins, when each loses.
7. **🎬 Watch**: optional, verified videos only.
8. **Common pitfalls**, **Quiz**, **Key takeaways**.

Each module ends with a **hands-on lab** in `labs/NN-*`.

## 4. Curriculum

The order is deliberate: **method → the client half → the wire → building blocks → data → distributed
truth → failure → security → case studies → AI → communication → capstone.**

| # | Module | Lab |
| --- | --- | --- |
| 00 | Start Here | — |
| 01 | The Design Method | `labs/01-estimator`: a capacity model in code |
| 02 | Frontend Architecture at Scale | `labs/02-micro-frontends`: a shell with isolated remotes |
| 03 | Client Data & State | `labs/03-client-cache`: normalized cache + optimistic outbox |
| 04 | Performance as Architecture | `labs/04-virtual-list`: 100,000 rows at 60 fps |
| 05 | APIs & Real-time | `labs/05-realtime-gateway`: resumable SSE gateway with fan-out |
| 06 | Building Blocks | `labs/06-cache-simulator`: eviction, TTL and stampede simulator |
| 07 | Data at Scale | `labs/07-consistent-hashing`: modulo vs hash ring |
| 08 | Distributed Systems Essentials | `labs/08-quorum`: a quorum replication simulator |
| 09 | Reliability & Operations | `labs/09-overload`: cause and cure a retry storm |
| 10 | Security & Privacy by Design | `labs/10-authorization`: relationship-based authorization |
| 11 | Case Studies: Frontend | `labs/11-autocomplete`: production-grade autocomplete |
| 12 | Case Studies: Full Stack | `labs/12-feed-fanout`: push, pull and hybrid fan-out |
| 13 | Designing AI Features | `labs/13-llm-gateway`: streaming gateway with a mock model |
| 14 | Interviews & Design Reviews | `labs/14-design-drills`: timed drills with rubrics |
| 15 | Capstone: Corkboard | `labs/15-corkboard`: reference implementation |

Plus **Reference**: decision guides, cheat sheets & numbers, glossary, resources.

## 5. The running example: Corkboard (canonical facts)

**Corkboard** is a real-time shared board of sticky notes for teams: create boards, add, move, edit and
delete notes, see others' changes and cursors live, keep working offline. The capstone designs and builds
it. Modules 01–10 and 13–14 apply their ideas to it in a `::: info 📌 Corkboard` callout. **Always use
these numbers and decisions; never invent conflicting ones.**

| Fact | Value |
| --- | --- |
| Registered users / DAU / peak concurrent | 10 M / 1 M / 100,000 |
| Per active user per day | 20 writes ("ops"), 10 board opens |
| Peak ÷ average | 5 |
| Ops | ≈ 230/s average, ≈ 1,160/s peak |
| Board opens | ≈ 116/s average, ≈ 580/s peak |
| Op size (stored) | ≈ 200 bytes → 4 GB/day, ≈ 1.5 TB/year, ≈ 4.4 TB/year with 3 copies |
| Board snapshot | typically ≈ 50 notes and ≈ 50 KB; hard cap 5,000 notes |
| Editors per board | typically 5 online; cap 50 concurrent editors, 1,000 viewers |
| Fan-out | 5 online → each op delivered to 4 others → ≈ 4,600 deliveries/s peak |
| Latency goals | local echo < 50 ms; remote p95 < 300 ms in region; board open p75 LCP < 2.5 s |
| Availability SLO | 99.9% monthly (≈ 43 min of error budget) |
| Offline | edits accepted for up to 7 days, then synced |

| Decision | Choice |
| --- | --- |
| Client | SPA board view behind an SSR/static marketing and board-list shell; normalized client store |
| Writes | Optimistic, queued in an IndexedDB outbox, `POST /boards/:id/ops` with client-generated op id |
| Live updates | Server-Sent Events, resumable by sequence number; cursors are ephemeral and never stored |
| Ordering | Server assigns a per-board, gap-free sequence number `seq` |
| Conflicts | Last-writer-wins **per field** in `seq` order; collaborative text (CRDT) is a later evolution |
| Storage | PostgreSQL: append-only `ops` log + periodic board snapshots; images in object storage |
| Fan-out | Redis pub/sub between stateless gateway instances |
| Partitioning (later) | By `board_id` |
| Auth | Server-side session in an `HttpOnly` cookie via a BFF; per-board roles owner / editor / viewer |

## 6. Tech choices

| Concern | Choice | Reason |
| --- | --- | --- |
| Course site | **VitePress 1.6** | Markdown + Vue components, static, free hosting |
| Labs | **TypeScript on Node 24**, native type stripping, **zero runtime dependencies** | System design labs are simulators and small working models: no Docker, no database to install |
| Lab UI | Plain HTML + ES modules, no framework | Framework-neutral; the ideas transfer |
| Tests | `node:test` + `node:assert/strict` | Built in |

## 7. Repository layout

```
SPEC.md, README.md         ← this file; quick start
package.json               ← site + lab scripts; the only node_modules lives at the root
docs/SPEC.md               ← platform spec + authoring guide
docs/.vitepress/           ← config, course manifest, theme & components
docs/start/                ← module 00
docs/modules/NN-slug/      ← SPEC.md, index.md, lessons, lab.md
docs/reference/            ← decision guides, cheat sheets, glossary, resources
labs/SPEC.md, labs/NN-slug/← runnable labs
scripts/                   ← verify-lessons, verify-videos, labs runner
```

## 8. Definition of done

- [ ] `npm run verify:lessons` passes (every page exists, all diagram/quiz data valid).
- [ ] `npm run verify:videos` passes.
- [ ] `npm run labs:typecheck` and `npm run labs:test` pass.
- [ ] `npm run docs:build` succeeds with no dead links.
- [ ] Corkboard facts are consistent everywhere.

## Spec index

[Site & authoring](docs/SPEC.md) · [Labs](labs/SPEC.md) · one `SPEC.md` in `docs/start/`, in every
`docs/modules/NN-*/`, and in `docs/reference/`.
