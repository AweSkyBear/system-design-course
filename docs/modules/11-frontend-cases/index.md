# Module 11 · Case Studies: Frontend

> Five classic frontend system design problems, worked through at senior depth with the same seven steps.

## What you'll learn

- Apply [the seven-step method](/modules/01-method/01-framework) to problems where most of the system runs in the browser.
- Turn "design X" into a scope, a few numbers that decide something, and a contract before drawing any boxes.
- Find the one or two hard parts of each problem and go deep there, instead of touching everything.
- Treat accessibility, failure and internationalization as design inputs, not as a closing remark.

## Why it matters for frontend developers

A frontend system design interview looks like a product question and is graded like an engineering one. Weak answers list components and
libraries. Strong answers say which part is hard, show with a number why, and choose. The same holds at work: the
review that decides whether your chat client loses messages takes place before the first component exists.

The five cases were picked because each has a different hard part:

| Case | The hard part | You will reuse it for |
| --- | --- | --- |
| Autocomplete | Races, and a latency budget of a few hundred milliseconds | Any type-ahead, filter or command palette |
| News feed | Unbounded lists that change while you scroll them | Activity logs, inboxes, catalogs |
| Chat client | Delivery, order and gaps on an unreliable connection | Notifications, comments, any live list |
| Collaborative editor | Concurrent edits to one structure | Whiteboards, forms, design tools |
| Live dashboard | Too much data, from too many queries, too often | Monitoring, trading, admin consoles |

## Lessons

| # | Lesson | Deep dives |
| --- | --- | --- |
| 1 | [Design an autocomplete](/modules/11-frontend-cases/01-autocomplete) | Debounce, races, prefix caching, combobox semantics, IME, index |
| 2 | [Design a news feed UI](/modules/11-frontend-cases/02-feed-ui) | Cursors, variable-height virtualization, restoration, impressions |
| 3 | [Design a chat client](/modules/11-frontend-cases/03-chat-client) | Message states, gap fill, anchoring, tabs, receipts |
| 4 | [Design a collaborative editor](/modules/11-frontend-cases/04-collaborative-editor) | OT and CRDT traced by hand, undo, compaction, buy or build |
| 5 | [Design a live analytics dashboard](/modules/11-frontend-cases/05-live-dashboard) | Query sharing, downsampling, rendering limits, partial failure |
| | [Lab: production-grade autocomplete](/modules/11-frontend-cases/lab) | The first case as a tested state machine |

## How to use a case

1. Read only *Try it first*. Set a timer for 20 minutes and design on paper.
2. Compare your scope and numbers first. If those differ, the rest should differ too, and that is fine.
3. Read *What interviewers look for* and grade yourself on each row.
4. Say your trade-offs out loud. A decision you cannot explain in two sentences is not finished.

The numbers in the cases are **assumptions**, chosen to be plausible and easy to compute with. They do not describe any real company. In an
interview you would state them and ask whether they fit.

## Prerequisites

- [The design method](/modules/01-method/) and [estimation](/modules/01-method/03-estimation).
- [Client data & state](/modules/03-client-data/): cases 2 to 4 use the overlay, the outbox and sequence numbers without explaining them again.
- Helpful: [virtualization](/modules/04-performance/03-runtime) and [real-time channels](/modules/05-apis-realtime/03-realtime-channels).

The server halves of the feed and the chat are in [module 12](/modules/12-fullstack-cases/).

## The lab

`labs/11-autocomplete` is a framework-free autocomplete core written as a pure reducer with effects, a suggestion server with injected latency, jitter
and failures, and an accessible page where you can turn each protection off and watch the bug it prevents.
