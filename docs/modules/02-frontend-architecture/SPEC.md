# SPEC — Module 02: Frontend Architecture at Scale

Parent: [../../../SPEC.md](../../../SPEC.md) · Authoring rules: [../../SPEC.md](../../SPEC.md) · Labs: [../../../labs/SPEC.md](../../../labs/SPEC.md)

## Objectives
Choose a rendering strategy per route, keep a large codebase changeable, and know when micro-frontends pay.

## Lessons
| File | Must cover |
| --- | --- |
| `01-rendering-strategies.md` | CSR, SSR, SSG, ISR/revalidation, streaming SSR, islands, server components, resumability, as points on two axes: where HTML is produced and how much JS runs; effect on TTFB/LCP/INP, cacheability, server cost, failure modes; hydration cost; decision per route, not per app; personalization + caching (static shell + dynamic holes); SEO facts without myths. |
| `02-boundaries.md` | Feature-based modules vs layers; public API per module, dependency direction, enforcing with lint/workspace rules; monorepo vs polyrepo; shared code cost (coupling vs duplication); state ownership across modules; Conway's law; code ownership; circular dependencies; feature flags as architecture. |
| `03-micro-frontends.md` | The problem is organizational (independent deploys); composition at build time, server/edge, runtime (module federation, import maps, web components, iframes): isolation, performance, version skew; shared dependencies; routing, communication contracts, error isolation, design consistency, auth; what it costs; the modular monolith alternative; decision checklist. |
| `04-design-systems.md` | Design system as a product with an API: tokens → primitives → components → patterns; token architecture and theming; versioning, deprecation, codemods; distribution (package, runtime, copy-in); accessibility guarantees; adoption metrics; governance; headless vs styled; multi-framework support. |

## Lab `labs/02-micro-frontends`
A shell server (:3000) + two "team" remotes on other ports, started together by `npm run dev`. The shell loads
remotes at runtime by manifest with native ESM `import()`; contract `mount(el, ctx) → unmount`. Error boundary and
timeout per remote (kill a remote → fallback, the rest works), a typed event bus, version-skew check in the manifest.
Tests: manifest validation, contract version negotiation, loader timeout/fallback (injected importer), event bus.
Exercises: retry with cache-busting; shared dependency via import map; canary a remote for 10% of users.
