# Module 14 · Interviews & Design Reviews

> Explain a design under time pressure, defend it without becoming defensive, and change a system that people are
> using right now.

## What you'll learn

- How to run a **45-minute interview** on the seven steps, for frontend and full-stack roles, and what is judged at
  each level.
- How to go deep: pick the right part, climb the "what if" ladder, and answer with **claim, mechanism, cost and
  alternative**.
- How to write **design docs** that get decisions, and how to review other people's designs in a way that finds
  problems.
- How to **evolve a live system**: strangler migrations, expand and contract, shadow traffic, flags, and switching
  the old thing off.

## Why it matters for frontend developers

Until senior level, a good implementation speaks for itself. After that, much of your effect passes through other
people: you explain, persuade, review and migrate. Those are skills, and they can be practiced like any other.

There is a specific trap as well. In a mixed design discussion, frontend developers often wait until the backend is
settled and then comment on the API. By that time the expensive decisions have been made: ids, ordering, pagination,
what happens after a timeout. All of them appear in the UI. This module is about being in the conversation earlier,
with arguments that hold.

## Lessons

| # | Lesson | In one line |
| --- | --- | --- |
| 1 | [The 45-minute interview](/modules/14-interviews-reviews/01-the-interview) | A minute-by-minute plan, what each level is judged on, and how to recover |
| 2 | [Deep dives & defending trade-offs](/modules/14-interviews-reviews/02-deep-dives) | The "what if" ladder and twelve common follow-ups with outlines |
| 3 | [Design docs & reviews at work](/modules/14-interviews-reviews/03-design-reviews) | Documents that get decisions, reviews that find problems |
| 4 | [Evolving a live system](/modules/14-interviews-reviews/04-evolving-systems) | Replacing parts of a running system in reversible steps |
| Lab | [Timed design drills](/modules/14-interviews-reviews/lab) | 14 prompts with hidden rubrics, a timer and a scoring tool |

## Prerequisites

- [The seven-step method](/modules/01-method/01-framework). Everything here builds on it.
- At least two case studies from [module 11](/modules/11-frontend-cases/) or
  [module 12](/modules/12-fullstack-cases/), so that you have something to talk about.
- For lesson 4, [idempotency and the outbox](/modules/08-distributed/04-idempotency-sagas) helps.

## The lab

A command-line tool gives you a deliberately vague prompt and a time plan. You design on paper, out loud, against
the clock. Only then do you open the rubric, score yourself, and learn which of the seven steps costs you the most
points. The lab page adds three fully worked rubrics and a protocol for practicing with a colleague.
