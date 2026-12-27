# SPEC — Module 14: Interviews & Design Reviews

Parent: [../../../SPEC.md](../../../SPEC.md) · Authoring rules: [../../SPEC.md](../../SPEC.md) · Labs: [../../../labs/SPEC.md](../../../labs/SPEC.md)

## Objectives
Communicate designs under time pressure and at work, and change live systems safely.

## Lessons
| File | Must cover |
| --- | --- |
| `01-the-interview.md` | Frontend vs full-stack vs backend system design interviews; minute-by-minute plan on the seven steps; what is assessed by level; opening questions; driving; whiteboarding; an annotated transcript excerpt (weak vs strong); recovering when stuck; how a frontend developer handles backend-heavy prompts honestly. |
| `02-deep-dives.md` | Choosing what to deepen; the "what if" ladder (10× traffic, region down, slow dependency, new requirement); structure of an answer (claim, mechanism, cost, alternative); numbers in conversation; handling disagreement; 12 common follow-ups with strong outlines. |
| `03-design-reviews.md` | Design doc structure and size; when to write one; running a review (roles, pre-read, decisions log); reviewing others (questions that find problems); checklist per area; disagree and commit; influencing without authority; reviewing from a frontend perspective. |
| `04-evolving-systems.md` | Strangler fig, expand/contract migrations, dual write/read with verification, feature flags, shadow traffic, incremental frontend migration, API sunset; rollback planning; measuring; when a rewrite is justified; killing old systems. |

## Lab `labs/14-design-drills`
CLI (`npm run dev`) that lists 12+ design prompts (frontend + full stack) with hidden rubrics as typed data; `npm run dev -- start <id>` prints
the prompt and timed phases (optional `--timer` live), `-- rubric <id>`, `-- score <id> 3,2,...` gives weighted score and advice, `-- random --seed`.
Tests validate the data and scoring. `lab.md` includes three full worked rubrics and a self/peer review protocol.
