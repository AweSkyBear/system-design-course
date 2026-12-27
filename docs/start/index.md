# Welcome & how to learn

> You have shipped serious frontends. This course teaches you to design the whole system around them,
> and to explain your decisions to people who will push back.

## Who this is for

You are an experienced frontend developer. You have owned production features, argued about state
management, fixed a race condition at 6 p.m. and know what a cache header does. Now you are asked to do
something wider: lead a design, review one, sit in a system design interview, or answer "will this hold
with ten times the users?"

Most system design material assumes a backend background and treats the client as a box labelled
"client". This course does the opposite. It starts from what you already know, treats **the browser as
half of the system**, and builds outward to data, distribution and failure.

It does not explain JavaScript, HTTP basics or React. If you want to learn how to *implement* a backend
(SQL, Docker, auth, queues in code), take a backend course alongside this one. Here we work on **what to
build, why, and what happens when it breaks**.

## What you will be able to do

- **Run a design from start to finish** with a seven-step method: scope, numbers, contract, simplest
  system, bottlenecks, deep dives, trade-offs.
- **Estimate** traffic, storage, bandwidth and client budgets in your head, well enough to rule options out.
- **Design the client half**: rendering, module boundaries, micro-frontends, caches, optimistic writes,
  offline sync and performance budgets.
- **Choose building blocks** such as caches, queues, CDNs, databases and real-time channels, and say when
  *not* to add one.
- **Reason about distributed behaviour**: consistency, ordering, idempotency, overload, region loss.
- **Design AI features** as systems with latency, cost, quality and safety limits.
- **Communicate**: diagrams, decision records, design docs, reviews and interviews.

## How every lesson works

| Part | What it is |
| --- | --- |
| **Why it matters** | A situation you have probably been in. |
| **Concepts** | Short sections with numbers, tables and small TypeScript samples. |
| **🌉 Frontend bridge** | Connects a systems idea to something you already do in the browser. |
| **📌 Corkboard** | The same decision applied to the course's running example. |
| **Architecture diagram** | Clickable, and often staged: watch the design grow and see why. |
| **▶ Walkthrough** | An animated, narrated sequence diagram. |
| **Common pitfalls, quiz, key takeaways** | What goes wrong, a check of your judgement, and the sticky note version. |

You can mark each lesson complete at the bottom. Progress is stored only in your browser. Your dashboard
is at [Your progress](/progress).

### Try the architecture diagram

Step through the stages, and select a box to read why it exists.

<ArchDiagram
  title="How a diagram grows"
  :nodes="[
    { id: 'web', label: 'Browser', icon: '🌐', col: 2, row: 1, kind: 'client', note: 'Your app. It renders, caches and queues writes, so it is part of the design and not just its audience.' },
    { id: 'api', label: 'App server', icon: '🖥️', col: 2, row: 2, kind: 'service', note: 'One stateless service. Start here and add boxes only when a number forces you to.' },
    { id: 'db', label: 'Database', icon: '🐘', col: 2, row: 3, kind: 'data', note: 'The source of truth. Everything else in the picture is a copy or a helper.' },
    { id: 'cache', label: 'Cache', icon: '⚡', col: 1, row: 3, kind: 'data', at: 2, note: 'Added when the same reads repeat. It buys latency and database headroom, and costs you staleness.' },
    { id: 'queue', label: 'Queue', icon: '📬', col: 3, row: 3, kind: 'async', at: 3, note: 'Added when slow work was making users wait. It buys responsiveness, and costs you an in-between state to show in the UI.' },
  ]"
  :edges="[
    { from: 'web', to: 'api', label: 'HTTPS' },
    { from: 'api', to: 'db', label: 'read / write' },
    { from: 'api', to: 'cache', label: 'hot reads', at: 2 },
    { from: 'api', to: 'queue', label: 'later', kind: 'async', at: 3 },
  ]"
  :stages="[
    { title: 'Simplest', say: 'Three boxes serve far more traffic than most people expect. Every design in this course starts about here.' },
    { title: 'Read pressure', say: 'The same data is read over and over, so a cache takes load off the database.' },
    { title: 'Slow work', say: 'Emails, thumbnails and exports move out of the request and into a queue.' },
  ]"
/>

### Try the walkthrough player

<SequencePlayer
  title="How a walkthrough works"
  :actors="[
    { id: 'you', label: 'You', icon: '🧑‍💻' },
    { id: 'course', label: 'This course', icon: '📚' },
  ]"
  :steps="[
    { from: 'you', to: 'course', label: 'press Play', say: 'Each step draws one arrow and shows a caption like this one. Use the arrow keys to move at your own pace.' },
    { from: 'course', to: 'you', label: 'one idea per step', kind: 'res', say: 'Responses are dashed green arrows. Requests are solid.' },
    { from: 'course', to: 'you', label: 'pushed update', kind: 'event', say: 'Purple arrows are asynchronous: pushes, events and messages.' },
    { label: 'notes span actors', over: ['you', 'course'], say: 'Notes describe something that involves several actors.' },
    { from: 'you', to: 'you', label: 'turn on narration', say: 'Turn on narration and your browser reads every caption aloud.' },
  ]"
/>

### Try a quiz

<Quiz :questions="[
  { q: 'A teammate proposes adding a cache to a page that loads in 80 ms and gets 2 requests per second. What is the best first response?', options: ['Agree, because caches make reads faster', 'Ask which problem or number the cache would solve', 'Suggest a CDN, because it is closer to users'], answer: 1, explain: 'Every box has a cost. Here nothing is slow and nothing is overloaded, so the cache adds staleness and operations for no gain.' },
  { q: 'Where is your course progress stored?', options: ['In this browser, in localStorage', 'On a course server', 'In a cookie sent to GitHub'], answer: 0, explain: 'Clearing site data resets it, and nothing leaves your machine.' },
]" />

## Meet Corkboard

One product runs through the whole course: **Corkboard**, a real-time shared board of sticky notes. People
add, move and edit notes, see each other's changes and cursors live, and keep working on a train without
a connection.

It is small enough to hold in your head and hard enough to be interesting: optimistic writes, conflicts,
fan-out, offline sync, permissions, hot boards. These are its numbers, and every lesson uses them:

| | |
| --- | --- |
| Daily active users | 1 million, 100,000 online at peak |
| Writes | 20 per user per day: about 230/s on average, 1,160/s at peak |
| Live updates | about 4,600 deliveries per second at peak |
| Goals | local echo under 50 ms, colleagues see it within 300 ms (p95), 99.9% available |

In the [capstone](/modules/15-capstone/) you design it in full, build it, load it and break it.

## The course map

<CourseProgress compact />

The order is deliberate: **method → the client half → the wire → building blocks → data → distributed
truth → failure → security → case studies → AI → communication → capstone.** Every module overview lists
its prerequisites, and [Your progress](/progress) suggests shorter paths for specific goals.

## Suggested schedule

Expect roughly **50 hours**: 2 to 4 hours per module with its lab, and 8 to 12 for the capstone.

| Pace | Plan |
| --- | --- |
| **Steady** (recommended) | 4 to 5 hours a week for about 11 weeks. Lessons on weekdays, the lab at the weekend. |
| **Intensive** | Two to three full-time weeks, about one module a day. |
| **Interview in two weeks** | One of the interview paths on [Your progress](/progress), plus one timed drill a day from [module 14](/modules/14-interviews-reviews/lab). |

::: tip Design before you read
For every case study, spend 20 minutes on your own design first, on paper, against a timer. Reading a
solution feels like learning. Comparing it with your own attempt actually is.
:::

## Before you start

1. [Set up your environment](/start/setup): Node 24 and one `npm install`.
2. Read [From components to systems](/start/mindset), the map that later modules fill in.
3. Start [Module 01: The Design Method](/modules/01-method/).
