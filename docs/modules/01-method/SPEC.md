# SPEC — Module 01: The Design Method

Parent: [../../../SPEC.md](../../../SPEC.md) · Authoring rules: [../../SPEC.md](../../SPEC.md) · Labs: [../../../labs/SPEC.md](../../../labs/SPEC.md)

## Objectives
A repeatable process and vocabulary that every later module and case study uses.

## Lessons
| File | Must cover |
| --- | --- |
| `01-framework.md` | The **seven-step method**, used verbatim by all case studies: 1 Clarify scope · 2 Set the numbers · 3 Define the contract (API + data model) · 4 Draw the simplest system that works · 5 Find what breaks first · 6 Deepen one or two parts · 7 State trade-offs and next steps. What each step produces, time split, how it differs from "list technologies". One worked mini example (image gallery) through all seven steps with a staged `<ArchDiagram>`. |
| `02-requirements.md` | Functional vs non-functional; turning adjectives into numbers; the questions that change a design (read/write ratio, consistency need, freshness, fan-out, devices and networks, a11y, i18n, offline); scoping out; prioritizing (must/should/won't); frontend-specific non-functionals. |
| `03-estimation.md` | Requests/s from DAU, peak factor, storage, bandwidth, connections, client memory and bundle budgets; powers of ten; latency numbers as orders of magnitude; Little's law with concurrency; `<Estimator>` with Corkboard defaults (`:dau="1000000" :writes="20" :reads="10" :write-kb="0.2" :read-kb="50" :peak="5" :years="1" :copies="3"`); when an estimate changes a decision and when it does not. |
| `04-tradeoffs.md` | Quality attributes and how they pull against each other; quality attribute scenarios (stimulus → response → measure); one-way vs two-way doors; simplicity as an attribute; decision matrix and its abuse; "it depends" done properly: on what, and where is the threshold. |
| `05-diagrams-adrs.md` | C4 context/container level, sequence diagrams, data-flow; what makes a diagram readable; ADR format with a real example (Corkboard: SSE + POST over WebSocket); one-page design doc template; keeping docs alive. |

## Lab `labs/01-estimator`
Capacity model in TypeScript: `estimate(workload) → { qps, peakQps, storage, egress, connections, servers }` with
units, assumptions and a sensitivity analysis (which input moves the result most). CLI prints a report for
Corkboard and two other workloads (photo sharing, chat). Tests lock the Corkboard numbers from the root SPEC.
Exercises: add cache hit rate; add growth and "when do we outgrow one database"; add monthly cost bands.
