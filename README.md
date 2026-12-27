# System Design for Experienced Frontend Developers

A free, hands-on course that takes experienced frontend developers from designing components to designing
whole systems, and defending every decision.

**16 modules · 60+ lessons · 11 case studies · 15 runnable labs · a capstone.**
Every lesson combines **text**, clickable **architecture diagrams**, an **animated narrated walkthrough**,
optional **curated videos**, a **quiz** and progress tracking.

| # | Module | Lab |
| --- | --- | --- |
| 00 | Start Here: from components to systems | — |
| 01 | The Design Method: seven steps, requirements, estimation, trade-offs, ADRs | capacity model |
| 02 | Frontend Architecture at Scale: rendering, boundaries, micro-frontends, design systems | micro-frontend shell |
| 03 | Client Data & State: caches, optimistic UI, offline sync | normalized cache + outbox |
| 04 | Performance as Architecture: budgets, delivery, runtime, RUM | 100,000-row virtual list |
| 05 | APIs & Real-time: contracts, BFFs, channels, fan-out | resumable real-time gateway |
| 06 | Building Blocks: load balancing, caching, queues, CDNs, search | cache simulator |
| 07 | Data at Scale: databases, access patterns, replication, sharding | consistent hash ring |
| 08 | Distributed Systems Essentials: consistency, ordering, consensus, sagas | quorum simulator |
| 09 | Reliability & Operations: SLOs, overload, multi-region, cost | retry storm simulator |
| 10 | Security & Privacy by Design: threat modeling, auth, tenancy, privacy | authorization engine |
| 11 | Case Studies, Frontend: autocomplete, feed, chat, collaborative editor, dashboard | autocomplete |
| 12 | Case Studies, Full Stack: URL shortener, feed, chat, notifications, ticketing, video | feed fan-out simulator |
| 13 | Designing AI Features: streaming, RAG, agents, cost and safety | streaming model gateway |
| 14 | Interviews & Design Reviews | timed design drills |
| 15 | Capstone: **Corkboard**, a real-time collaborative board | reference implementation |

## Quick start

You need Node 24 or newer. No Docker, no database.

```bash
npm install
npm run docs:dev        # the course site
```

Run a lab (no install needed inside labs):

```bash
cd labs/06-cache-simulator
npm test
npm run dev
```

## Scripts

| Command | What it does |
| --- | --- |
| `npm run docs:dev` / `docs:build` / `docs:preview` | Develop, build and preview the site |
| `npm run labs:test` / `labs:typecheck` | Test or type-check every lab |
| `npm run verify:lessons [NN …]` | Check that lessons are complete and their diagram and quiz data is valid |
| `npm run verify:videos` | Check that every embedded YouTube video still exists |

## Deploy for free

**GitHub Pages** (already wired up): push to a public repository (branch `main`), then choose **Settings → Pages →
Source: GitHub Actions**. [`deploy-docs.yml`](.github/workflows/deploy-docs.yml) builds with the right base path and
points lab links at your repository.

**Netlify, Cloudflare Pages or Vercel**: build command `npm run docs:build`, output `docs/.vitepress/dist`, environment
`NODE_VERSION=24` and `COURSE_REPO=https://github.com/<user>/<repo>`.

[`ci.yml`](.github/workflows/ci.yml) verifies lessons, tests every lab and builds the site on each push and pull request.

## Editing the course

The course is spec-driven. Start with [SPEC.md](SPEC.md), which holds the curriculum and the facts of the running
example, then read the [authoring guide](docs/SPEC.md), the [lab conventions](labs/SPEC.md) and the `SPEC.md` in each module.
The curriculum's single source of truth is [`docs/.vitepress/course.ts`](docs/.vitepress/course.ts).
