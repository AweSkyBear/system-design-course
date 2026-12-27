# Budgets & Core Web Vitals

> After this lesson you can turn a user-facing goal into a budget in kilobytes and milliseconds, enforce it in CI, and
> defend it when a feature wants to exceed it.

## Why it matters

"The app feels slow" arrives as a ticket. Six weeks later the bundle is 20% smaller and nobody can say whether that was
enough, because nobody had said what enough means. Three months after that, the savings are gone: twelve reasonable pull
requests added 30 KB each.

Performance decays by default. No single change is guilty, so no single review stops it. A **budget** solves both problems:
it says when you are done, and it makes each addition compete with the others for the same scarce space.

## The three metrics, as design signals

Core Web Vitals are judged at the **75th percentile of visits**, separately for mobile and desktop. A page passes when all
three are good.

| Metric | Good | Poor | What drives it | Decided by |
| --- | --- | --- | --- | --- |
| **LCP**, largest contentful paint | ≤ 2.5 s | > 4 s | Round trips before the main content | Rendering strategy, delivery |
| **INP**, interaction to next paint | ≤ 200 ms | > 500 ms | Main thread work around an interaction | State design, amount of JavaScript |
| **CLS**, cumulative layout shift | ≤ 0.1 | > 0.25 | Content that arrives without reserved space | Component contracts, ads, fonts |

Details that change what you do:

- **INP** is close to the *worst* interaction of a visit (one outlier is ignored per 50 interactions). An editor open for an
  hour has a thousand chances to be slow. It has three parts: input delay (the thread was busy), processing (your
  handlers), and presentation delay (style, layout, paint).
- **CLS** multiplies how much of the viewport moved by how far. A 100 px banner that pushes down a full 800 px viewport
  scores 1.0 × 100/800 = **0.125**. One late banner fails the page.
- **p75 is not the median.** One visit in four is slower than your number. If mobile visits are 60% of traffic, the slow
  quarter is mostly made up of phones you do not own.

LCP splits into four parts, and the split tells you which team has work to do:

| Part | Rough target share | If it dominates |
| --- | --- | --- |
| Time to first byte | 40% | Distance, redirects, slow server render |
| Resource load delay | under 10% | The browser discovered the image late |
| Resource load duration | 40% | Too many bytes, or competition for bandwidth |
| Element render delay | under 10% | Blocking CSS or JavaScript, client-side rendering |

A team that compresses images while the *load delay* is 900 ms is working on the wrong part.

## Deriving a budget

Do not copy "170 KB of JavaScript" from an article. Derive your own from a user. Assume a mid-range phone on an ordinary
mobile connection: 150 ms round trip, 8 Mbit/s = 1 MB/s. (Replace these with the p75 values from your own field data.)

| Step | Cost | Left of 2,500 ms |
| --- | --- | --- |
| DNS + TCP + TLS 1.3, about 3 round trips | 450 ms | 2,050 |
| HTML: 1 round trip + 150 ms of server time | 300 ms | 1,750 |
| Requesting the critical resources, 1 round trip | 150 ms | 1,600 |
| TCP ramp-up before the full bandwidth is reached, ~2 round trips | 300 ms | 1,300 |
| Style, layout and paint | 150 ms | 1,150 |
| Reserve of 20% for variance and future features | 500 ms | **650** |

You have **650 ms** in which bytes can move and code can run. More than half of the time was spent before anyone wrote a
component. What the 650 ms buy depends on the architecture:

- **Server-rendered page.** The content needs HTML, CSS, a font and one image, and at 1 MB/s that is about **650 KB** of
  critical bytes. Deferred scripts do not block it, but they share the bandwidth unless they have a lower priority.
- **Client-rendered page.** Data needs another round trip (150 + 100 ms server time), leaving 400 ms. Each compressed KB of
  JavaScript costs 1 ms to download and, if we measure 1 ms of parsing and execution on this phone, 2 ms in total. That is
  **200 KB** of JavaScript, for everything: framework, router, state, components.

So the same goal gives a threefold difference in allowance, and that is an architectural fact, not an optimization. If your
framework and vendor code already take 140 KB, the features of this route have 60 KB. Say that number out loud in planning.

```ts
interface Target { rttMs: number; kbPerMs: number; cpuMsPerKb: number; serverMs: number }

/** Compressed JavaScript that a client-rendered route can afford before its LCP. */
export function jsBudgetKb(lcpMs: number, t: Target, reserve = 0.2, paintMs = 150, apiMs = 100): number {
  const roundTrips = 3 + 1 + 1 + 2 + 1 // connect, HTML, script, TCP ramp-up, API
  const fixed = roundTrips * t.rttMs + t.serverMs + apiMs + paintMs
  const left = lcpMs * (1 - reserve) - fixed
  return Math.max(0, Math.floor(left / (1 / t.kbPerMs + t.cpuMsPerKb)))
}

jsBudgetKb(2500, { rttMs: 150, kbPerMs: 1, cpuMsPerKb: 1, serverMs: 150 }) // 200
jsBudgetKb(2500, { rttMs: 200, kbPerMs: 1, cpuMsPerKb: 1, serverMs: 150 }) // 0
```

Look at the second line. Fifty more milliseconds of latency and the budget is **zero**: this architecture cannot meet the
goal for that user at any bundle size. That is a useful thing to learn before building it. You then change the structure:
remove a round trip, preload the data, render on the server.

**Interaction budgets** work the same way. From 200 ms, take off 50 ms for input delay and 50 ms for presentation on a slow
phone, and 100 ms are left for your handlers. If that phone is five times slower than your laptop, the handler must take
under **20 ms on your machine**.

## Enforcing it

Enforce what is **deterministic** strictly and what is **noisy** loosely:

| Check | Noise | Where | Action |
| --- | --- | --- | --- |
| Compressed bytes per route | None | Every pull request | Fail |
| New dependency above, say, 10 KB | None | Every pull request | Require a written reason |
| Number of requests before LCP | Low | Every pull request, lab run | Fail |
| Lab timings (median of 5 runs) | 5 to 10% or more | Main branch | Warn on a trend, not on one run |
| Field p75 by route | Needs volume | Daily | Alert, assign to an owner |

The size check compares with the main branch and prints the difference where the reviewer sees it: "`/boards`: 187 KB, +12 KB,
13 KB left". That comment changes behaviour more than any dashboard, because it arrives when the decision is still cheap.

**Lab and field answer different questions.** A lab run is reproducible and tells you *why*; it catches regressions before
release. Field data tells you *whether* it matters, over real devices, caches, extensions and content. INP barely exists in
the lab, because nobody is interacting. When they disagree, the field is right about the user and the lab is right about the
cause. [Real-user monitoring](/modules/04-performance/04-rum) covers the field half.

<ArchDiagram
  title="The budget as a control loop"
  :nodes="[
    { id: 'goal', label: 'Goal: p75 LCP', icon: '🎯', col: 1, row: 1, kind: 'external', note: 'A statement about users, agreed with the product owner. Everything else is derived from it.' },
    { id: 'budget', label: 'Budget per route', icon: '📏', col: 2.5, row: 1, kind: 'data', note: 'A file in the repository: kilobytes, requests, milliseconds and an owner for each route.' },
    { id: 'pr', label: 'Pull request', icon: '🧑‍💻', col: 1, row: 3, kind: 'client', note: 'The cheapest moment to notice a cost, because the alternative is still open.' },
    { id: 'ci', label: 'CI checks', icon: '🤖', col: 2.5, row: 3, kind: 'service', note: 'Strict on bytes, tolerant on timings. Shows the difference and what is left.' },
    { id: 'prod', label: 'Production', icon: '🌐', col: 2.5, row: 5, kind: 'client', note: 'Real devices, networks, caches and extensions.' },
    { id: 'rum', label: 'Field data', icon: '📊', col: 4, row: 3, kind: 'async', note: 'Shows whether the assumptions behind the budget, such as latency and CPU speed, still hold.' },
  ]"
  :edges="[
    { from: 'goal', to: 'budget', label: 'derive' },
    { from: 'budget', to: 'ci', label: 'limits' },
    { from: 'pr', to: 'ci', label: 'build' },
    { from: 'ci', to: 'prod', label: 'deploy' },
    { from: 'prod', to: 'rum', label: 'beacons', kind: 'async' },
    { from: 'rum', to: 'budget', label: 'recalibrate', kind: 'async' },
  ]"
/>

## Negotiating

You will be asked to exceed the budget, often for a good reason. Do not argue about "performance". Offer a trade in one
currency:

1. **Price it.** "The chat widget is 180 KB. On our reference phone that is about 360 ms, and it moves p75 LCP from 2.3 to
   about 2.7 seconds."
2. **Offer cheaper versions.** Load it on the first click behind a static button. Show it only on support pages.
3. **Trade.** "We can afford it if we drop the second analytics tool."
4. **Record exceptions** with an owner and an end date. An exception without an end date is a new budget.

The connection with revenue is real in many businesses and varies widely, so do not quote someone else's conversion figure.
Run your own experiment: delay the page by 200 ms for a small share of users for a week. It is the most convincing number
you will ever bring to that meeting.

::: tip 🌉 Frontend bridge
A performance budget and a service's error budget are the same tool. Both turn an argument between "faster" and "more
features" into a shared account: while there is something left you spend it, and when it is empty you repair first.
[SLOs & error budgets](/modules/09-reliability/01-slos) applies this to availability.
:::

::: info 📌 Corkboard
The goal is a board open with p75 LCP under 2.5 s, for a client-rendered board. The table above allows 200 KB of JavaScript
when the snapshot needs its own round trip. Preloading the 50 KB snapshot in parallel with the bundle removes the wait of
250 ms and adds about 50 ms of transfer. That frees 200 ms, or roughly 100 KB. The team keeps the limit at **200 KB** and
holds the rest as extra reserve. Export, history and the image editor load on demand and do not count. The local echo goal of
50 ms is stricter than INP, so moving a note must never wait for the network or for a re-render of the whole board.
:::

## Choosing

| Option | Choose it when | Avoid it when |
| --- | --- | --- |
| Byte budget per route | Always: cheap, exact, immediate | It is your only measure. Bytes do not see waterfalls |
| Lab timing budget | You have a stable test environment | You would fail builds on a 3% change |
| Field objective (p75) | You have enough traffic per route | Under some hundreds of visits a day: too noisy |
| "Faster than last quarter" | Starting from a very bad place | Permanently: it has no finish line |

## ▶ Walkthrough

<SequencePlayer
  title="A feature that does not fit"
  :actors="[
    { id: 'dev', label: 'Developer', icon: '🧑‍💻' },
    { id: 'ci', label: 'CI', icon: '🤖' },
    { id: 'pm', label: 'Product', icon: '🧭' },
    { id: 'rum', label: 'Field data', icon: '📊' },
  ]"
  :steps="[
    { from: 'dev', to: 'ci', label: 'PR: emoji picker', say: 'A developer adds an emoji picker to the board route.' },
    { from: 'ci', to: 'dev', label: '241 KB, limit 200', kind: 'error', say: 'The size check fails. The route went from 183 to 241 kilobytes, and the report names the new library as the cause.' },
    { from: 'dev', to: 'pm', label: 'price: about 116 ms', say: 'Fifty-eight kilobytes at two milliseconds each is about 116 milliseconds for each board open, for a feature that few visits use.' },
    { from: 'pm', to: 'dev', label: 'needed, but not at start', kind: 'res', say: 'The product owner still wants the feature. It does not have to be there in the first second.' },
    { from: 'dev', to: 'ci', label: 'load on first click', say: 'The picker moves behind a dynamic import, and it is prefetched when the pointer reaches the toolbar.' },
    { from: 'ci', to: 'dev', label: '184 KB, passes', kind: 'res', say: 'The initial route grows by one kilobyte. The check passes.' },
    { from: 'ci', to: 'rum', label: 'release 412', kind: 'event', say: 'The release goes out, and its number is attached to every field measurement.' },
    { over: ['pm', 'rum'], label: 'compare 412 with 411', kind: 'note', say: 'Field data compares release 412 with 411, by route and device type.' },
    { from: 'rum', to: 'dev', label: 'LCP flat, INP +40 ms', kind: 'error', say: 'Loading is unchanged, but the first click on the picker is slow. Rendering 1,800 emoji at once is a long task.' },
    { from: 'dev', to: 'ci', label: 'virtualize the grid', say: 'The byte check could not see that. The fix is to render only the visible part of the grid. Bytes, lab and field each catch a different kind of mistake.' },
  ]"
/>

## 🎬 Watch

<VideoEmbed id="AQqFZ5t8uNc" title="Optimize for Core Web Vitals" author="Chrome for Developers" />

## Common pitfalls

::: warning One budget for the whole app
A single limit on total JavaScript punishes a large admin area that nobody loads at start-up, and hides a heavy landing page.
Budget per route, counting what loads before the main content.
:::

::: warning Optimizing the score
A Lighthouse score is a weighted summary of one simulated visit. Teams have improved it by delaying everything until after
the measurement. Set goals on field p75, and use the lab for diagnosis.
:::

::: warning Testing on developer hardware
A current laptop can be several times faster than a median phone, so a 30 ms handler looks free. Keep one real mid-range
phone in the team, or throttle the CPU by default.
:::

::: warning A budget equal to today's size
Freezing the current state is a fine first step against decay. It is not a goal, because it says nothing about users. Derive
the target, then plan how to reach it.
:::

## Quiz

<Quiz :questions="[
  { q: 'LCP is 3.4 s: TTFB 0.7 s, load delay 1.5 s, load duration 0.9 s, render delay 0.3 s. What do you do first?', options: ['Compress the hero image and serve AVIF', 'Move the origin server closer to users', 'Make the image discoverable in the HTML', 'Inline the critical CSS of the page'], answer: 2, explain: 'The load delay dominates: the browser learns about the image 1.5 s late, probably from JavaScript or CSS. Compression would only shorten the 0.9 s part.' },
  { q: 'Your derived JavaScript budget for a client-rendered route is zero for the target user. What does that mean?', options: ['The target user should be left out', 'The structure must lose round trips', 'The bundle needs better compression', 'The LCP goal has to be postponed'], answer: 1, explain: 'Fixed costs already use up the goal. No bundle size helps, so change the design: render on the server, preload the data, or serve from closer by.' },
  { q: 'Which check should be allowed to block a merge?', options: ['A 4% slower LCP in a single lab run', 'A lower Lighthouse score than last week', 'The field p75 of the previous day', 'A route bundle above its size limit'], answer: 3, explain: 'Bytes are deterministic and are caused by this change. The other values are noisy or belong to earlier releases, so they should warn or open a task.' },
  { q: 'Lab INP looks fine, yet field INP is 420 ms on the editor route. What is the best explanation?', options: ['Real sessions are long and on slower devices', 'Field data collection is usually inaccurate', 'INP only measures the page load phase', 'The lab uses a slower network by default'], answer: 0, explain: 'INP is close to the worst interaction of a visit. Long sessions on slow phones with real content find the slow ones, and a short scripted run does not.' },
  { q: 'A 100 px cookie bar is inserted above the content after load, on an 800 px high viewport. What is its CLS?', options: ['About 0.01, which is still good', 'About 0.05, which is still good', 'About 0.125, which is not good', 'About 0.80, which is very poor'], answer: 2, explain: 'The whole viewport is affected (1.0), and it moves by 100/800 = 0.125. Overlay the bar or reserve its space.' },
]" />

## Key takeaways

- Judge LCP, INP and CLS at **p75 of real visits**, and use the LCP parts to find the owner of a problem.
- **Derive** the budget: subtract round trips, server time, painting and a reserve, then convert the rest into bytes.
- The architecture sets the allowance. In our example, server rendering allows 650 KB of critical bytes, and client
  rendering 200 KB of JavaScript.
- Enforce bytes strictly, treat lab timings as trends, and let field data have the last word.
- Negotiate with prices and trades, and give each exception an owner and an end date.
