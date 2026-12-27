# SPEC — Module 04: Performance as Architecture

Parent: [../../../SPEC.md](../../../SPEC.md) · Authoring rules: [../../SPEC.md](../../SPEC.md) · Labs: [../../../labs/SPEC.md](../../../labs/SPEC.md)

## Objectives
Make performance a property of the design, protected by budgets and measured on real users.

## Lessons
| File | Must cover |
| --- | --- |
| `01-budgets-vitals.md` | LCP ≤ 2.5 s, INP ≤ 200 ms, CLS ≤ 0.1 at p75 and what drives each; deriving a JS/CSS/image budget from a target device and network (show arithmetic); LCP sub-parts; enforcing budgets in CI; lab vs field; performance vs features negotiation. |
| `02-delivery.md` | Path DNS → TLS → CDN → origin → HTML → critical resources; TTFB; preload/preconnect/priority hints, early hints, 103; code splitting strategy (route, interaction, vendor) and waterfalls; caching immutable assets, HTML revalidation, deploy-time version skew and chunk load errors; compression; images and fonts; third-party scripts. |
| `03-runtime.md` | Main thread as a single-server queue; long tasks, yielding (`scheduler.yield` with fallback), workers and transfer cost; rendering cost, `content-visibility`, virtualization (fixed, variable, a11y and find-in-page costs), batching high-frequency updates to frames; memory leaks in long sessions; Canvas/WebGL threshold. |
| `04-rum.md` | RUM pipeline as a system design: collect (PerformanceObserver, web-vitals attribution), batch, `sendBeacon`/keepalive, sampling, ingestion, aggregation (percentiles cannot be averaged; histograms/sketches), dashboards by segment, alerting, privacy; estimate its own load; regression detection by release. |

## Lab `labs/04-virtual-list`
Virtual list engine as pure TypeScript (`src/virtual.ts`: fixed + variable heights with prefix sums or Fenwick tree,
binary search, overscan, scroll anchoring when measured heights change) and a page rendering 100,000 rows with a
naive/virtual toggle (naive capped at a safe count), DOM node counter and frame time meter. `npm run bench` compares
offset lookup strategies. Tests on the engine. Exercises: keyboard navigation + `aria-setsize/posinset`; sticky
headers; streaming appends without scroll jumps.
