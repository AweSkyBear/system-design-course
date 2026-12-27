# SPEC — Module 15: Capstone: Corkboard

Parent: [../../../SPEC.md](../../../SPEC.md) · Authoring rules: [../../SPEC.md](../../SPEC.md) · Labs: [../../../labs/SPEC.md](../../../labs/SPEC.md)

## Product
**Corkboard**: real-time shared board of sticky notes. All facts and decisions: root SPEC section 5.

## Pages
| File | Content |
| --- | --- |
| `index.md` | What you build, skills mapped to modules (table with links), staged `<ArchDiagram>`, milestones, effort (8–12 h), definition of done, `<SequencePlayer>` of one note move from finger to a colleague's screen. |
| `01-design.md` | Full design document by the seven steps: requirements, numbers, API contract (endpoints, op format, errors), data model SQL (production PostgreSQL), sync protocol (snapshot + ops since `seq`, SSE, resume, rebase), conflict rules with example, auth and roles, failure modes table, four short ADRs. Lesson template applies. |
| `02-build.md` | Milestones mapped to the reference implementation: M1 pure op reducer · M2 op log + snapshots · M3 HTTP API with idempotency · M4 SSE with resume · M5 client store with pending overlay · M6 outbox + offline · M7 presence/cursors · M8 roles. Each: goal, key excerpt from the real code, checkpoint command, pitfalls. Lesson template applies. |
| `03-evolve.md` | Run the load script and read results; break it (kill server mid-stream, duplicate ops, offline for a while); take the design to 10×: Postgres, Redis, gateway tier, sharding by board, multi-region home region, CRDT text; production checklist; how to present it; extension ideas. Lesson template applies. |

## Reference implementation `labs/15-corkboard`
Zero runtime dependencies. `node:http` + `node:sqlite` (stands in for PostgreSQL behind a small storage interface; in-memory implementation for tests).
* `src/shared/` pure, used by server and browser: op types, `applyOp` reducer (per-field LWW in `seq` order), validation, client store with rebase.
* API: `GET /api/boards/:id` (snapshot + `seq`), `POST /api/boards/:id/ops` (batch, idempotent by op id), `GET /api/boards/:id/ops?after=`,
  `GET /api/boards/:id/events` (SSE, `Last-Event-ID`), `POST /api/boards/:id/presence`, demo sign-in choosing a named demo user → `HttpOnly` cookie, roles.
* `public/`: board UI: add, drag, edit, recolour, delete notes; keyboard movement; live cursors; offline toggle; pending indicator.
* `npm run load`: N clients on M boards, prints ops/s and p50/p95/p99 delivery latency.
* Tests: reducer, convergence property test (random ops and network orders with seeds), idempotency, resume, rebase, roles, API integration.
