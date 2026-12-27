# SLOs & error budgets

> After this lesson you can set reliability targets for user journeys, calculate what they allow, and use the error budget to decide between
> shipping and fixing.

## Why it matters

The backend team reports 99.98% availability. Support reports that saving is broken. Both are true: a proxy rule rejects large notes with a 413.
The dashboard counts only 5xx as errors, and the client shows a small toast that nobody measures.

"Is the system reliable?" has no answer until you agree **what** you count, **where** you count it and **how much** failure is acceptable.

## Three letters

| | Meaning | Example |
| --- | --- | --- |
| **SLI** | A measured ratio: good events ÷ valid events | Saves confirmed within 2 s ÷ all saves attempted |
| **SLO** | An internal target for it, over a window | 99.9% over 30 days |
| **SLA** | A contract, with a penalty | 99.5%, or a 10% credit |

The SLA should be looser than the SLO, so that you react before you owe money. If there is no contract, there is no SLA.

Expressing the SLI as a ratio of good events is useful because latency fits too. "p95 is under 300 ms" becomes "95% of requests finish within 300 ms".
Slow and failed then share one budget.

### What the nines allow

The budget is `(1 − SLO) × window`. For a 30-day month, 43,200 minutes:

| SLO | Downtime per month | What it implies |
| --- | --- | --- |
| 99% | 7.2 hours | Someone may fix it in the morning |
| 99.9% | 43 minutes | On-call, quick rollback |
| 99.95% | 22 minutes | Automatic failover inside a region |
| 99.99% | 4.3 minutes | No human in the loop: a page alone takes longer |
| 99.999% | 26 seconds | Multi-region, automated everything, few changes |

Each extra nine allows a tenth of the failure and costs far more than the previous one. The user's own connection is rarely better than 99.9%, so past some point they
cannot notice your effort.

## Measure journeys, where the user is

List the three to five things users come to do. Give each one an SLI.

| Journey | Good event | Measured at |
| --- | --- | --- |
| Open a board | Notes visible within 2.5 s, no error screen | Client |
| Save an edit | Acknowledged within 2 s of reaching the network | Client |
| See others' edits | Op displayed within 300 ms of the server accepting it | Client and server |
| Sign in | Session created on a valid attempt | Server |

Each vantage point is blind to something:

- **Server metrics** miss requests that never arrived: DNS, TLS, a CDN outage, an offline user, a crashed script.
- **Client metrics** miss users whose page never loaded enough to report. They also include noise you do not own, such as browser extensions and trains in tunnels.

So use server or load-balancer data for alerts, client data for the truth about journeys, and a synthetic check from outside for "nothing loads at all".

**A failed interaction is wider than a 5xx.** Count as bad: an unhandled exception during the journey, a chunk that failed to load, a 4xx caused by *your* bug, a spinner older than
the threshold, a rollback of an optimistic update. Do not count a declined card or a wrong password: those are correct answers.

::: tip 🌉 Frontend bridge
You already use this shape. Core Web Vitals are SLIs: a threshold (LCP under 2.5 s) and a proportion of visits (75%). An SLO adds two things: a window, and an agreement about what
happens when you miss it.
:::

```ts
// One event per attempt at a journey. The server computes good / valid.
export async function trackJourney<T>(name: string, limitMs: number, run: () => Promise<T>): Promise<T> {
  const start = performance.now()
  let outcome: 'good' | 'slow' | 'failed' = 'failed'
  try {
    const result = await run()
    outcome = performance.now() - start <= limitMs ? 'good' : 'slow'
    return result
  } finally {
    navigator.sendBeacon('/telemetry', JSON.stringify({ name, outcome, release: APP_VERSION }))
  }
}
```

A real version batches events. It also reports journeys still unfinished when the page is hidden, because users who leave a hanging page are the failures you most want to see.

## The error budget is a decision tool

An SLO of 99.9% says that 0.1% of failure is **acceptable**. That is a budget to spend on releases, migrations and experiments. Agree on the policy while things are calm:

| Budget left | What we do |
| --- | --- |
| More than 50% | Ship normally; riskier changes are fine |
| 10–50% | Smaller rollouts; the largest cause of failure gets fixed next |
| Under 10% | Only reliability work and low-risk changes |
| Spent | Feature releases stop until the window recovers |

It works in both directions. A team that never uses its budget is either too careful or has an SLO that is too loose. If breaching the SLO changes nothing, it is a wish.

### Alert on burn rate

Alerting on "error rate above 1%" pages people for blips and misses slow leaks. Alert on how fast the budget is being used:

`burn rate = observed error rate ÷ allowed error rate`

At a rate of 1 you use exactly the whole budget in the window. For 99.9%, an error rate of 1.44% is a burn rate of 14.4. One hour at that rate uses 14.4 ÷ 720 hours = **2%** of a 30-day
budget. A widely used starting point:

| Burn rate | Over | Budget used | Response |
| --- | --- | --- | --- |
| 14.4 | 1 hour | 2% | Page someone |
| 6 | 6 hours | 5% | Page someone |
| 1 | 3 days | 10% | Ticket |

Pair each long window with a short one, such as five minutes, and fire only if both exceed the rate. The alert then stops soon after the problem does. With little traffic, ratios are noisy: one failure in 20
requests at night is 5%. Use longer windows or synthetic traffic.

## Dependency math

If a request needs **every** one of n dependencies, their availabilities multiply:

| Dependencies at 99.9% | Combined |
| --- | --- |
| 1 | 99.9% |
| 5 | 0.999⁵ ≈ 99.5% |
| 10 | 0.999¹⁰ ≈ 99.0% |
| 30 | 0.999³⁰ ≈ 97.0% |

Ten "three nines" services in a chain give you two. You cannot promise more than your hard dependencies deliver.

**Redundancy** works the other way. Two independent copies at 99%, where either is enough: 1 − 0.01² = 99.99%. The word that matters is *independent*. Two copies sharing a region, a deployment or a bad configuration fail
together, and the formula then says nothing. The switch between them must work as well.

The most effective tool is a third one: **make the dependency soft**. If the page works without it, it leaves the multiplication.

## Graceful degradation, planned per feature

Decide now what each feature does when its dependency is gone. Otherwise the default is an error page.

| Feature | If its dependency fails | Hard or soft |
| --- | --- | --- |
| Board content | Show the cached copy, marked with its age | Hard, softened by the cache |
| Editing | Queue in the outbox, show "saving when online" | Soft for up to 7 days |
| Live updates | Poll slowly, show "updates delayed" | Soft |
| Cursors, avatars | Hide them | Soft |
| Search | Say it is unavailable; browsing still works | Soft |
| Permission check | **Refuse** | Hard. Never "allow when unsure" |

In code, that means an error boundary per region of the page, a timeout on every soft dependency, and a test that switches each one off. A fallback nobody has exercised is a hope.

<ArchDiagram
  title="Hard and soft dependencies of opening a board"
  :nodes="[
    { id: 'ui', label: 'Board page', icon: '🌐', col: 2.5, row: 1, kind: 'client', note: 'The journey that has the SLO: notes visible within 2.5 seconds.' },
    { id: 'api', label: 'Board API', icon: '🖥️', col: 2.5, row: 2.5, kind: 'service', note: 'Hard dependency. Without it, only cached boards open.' },
    { id: 'auth', label: 'Sessions', icon: '🔑', col: 1, row: 3.8, kind: 'service', note: 'Hard, and it must fail closed. Keep it simple and close.' },
    { id: 'db', label: 'PostgreSQL', icon: '🐘', col: 2.5, row: 4, kind: 'data', note: 'Hard. Failover inside the region protects it.' },
    { id: 'live', label: 'Live updates', icon: '📡', col: 4, row: 2.5, kind: 'async', note: 'Soft from stage 2. Without it the board still opens and refreshes by polling.' },
    { id: 'pres', label: 'Avatars', icon: '🙂', col: 1, row: 2, kind: 'service', note: 'Soft from stage 2: a short timeout, then initials instead of pictures.' },
  ]"
  :edges="[
    { from: 'ui', to: 'api', label: 'load' },
    { from: 'api', to: 'auth', label: 'who?' },
    { from: 'api', to: 'db', label: 'snapshot' },
    { from: 'ui', to: 'live', label: 'must connect', until: 1 },
    { from: 'ui', to: 'pres', label: 'must load', until: 1 },
    { from: 'ui', to: 'live', label: 'if possible', kind: 'async', at: 2 },
    { from: 'ui', to: 'pres', label: 'if possible', kind: 'async', at: 2 },
  ]"
  :stages="[
    { title: 'Everything is required', say: 'The page waits for all five. At 99.9% each, the journey reaches about 99.5% and misses its target before anyone writes a bug.' },
    { title: 'Only what the journey needs', say: 'Live updates and avatars became optional. Three hard dependencies give about 99.7%. Reaching 99.9% means each of those must do better than 99.9%, or have a cached fallback.' },
  ]"
/>

::: info 📌 Corkboard
Corkboard's SLO is **99.9% monthly**, about 43 minutes. Expressed in events: 1 M users × 20 ops × 30 days = 600 M ops, so 600,000 may fail. The offline outbox changes what "fail" means. An op that waits two minutes in
IndexedDB and is then accepted is *late*, not lost. So there are two SLIs: ops acknowledged within 2 s (99.9%) and ops eventually accepted (much stricter, because losing someone's work is not a matter of minutes).
:::

## Choosing

| Target | Choose it when | Avoid it when |
| --- | --- | --- |
| 99% | Internal tools, batch reports, beta features | Users are blocked without it |
| 99.9% | Default for a product people work in | A failure costs lives or large sums |
| 99.99% | Sign-in, payments, a platform many services depend on | You have no automatic failover or cannot staff it |
| No SLO | Nobody would act on a breach | It is one of your main journeys |

## ▶ Walkthrough

<SequencePlayer
  title="A release burns the budget, and the budget decides"
  :actors="[
    { id: 'ui', label: 'Browsers', icon: '🌐' },
    { id: 'slo', label: 'SLO monitor', icon: '📊' },
    { id: 'dev', label: 'On-call', icon: '🧑‍💻' },
    { id: 'rel', label: 'Release tool', icon: '🚀' },
  ]"
  :steps="[
    { from: 'rel', to: 'ui', label: 'release 812', kind: 'event', say: 'A new client release goes out. The save journey has an SLO of 99.9 percent.' },
    { from: 'ui', to: 'slo', label: 'save: 2% failed', kind: 'event', say: 'Two percent of saves now fail in the browser. The server sees nothing unusual, because the requests are never sent.' },
    { over: 'slo', label: 'burn rate 20', say: 'Two percent observed, divided by 0.1 percent allowed, is a burn rate of twenty.' },
    { from: 'slo', to: 'dev', label: 'page', kind: 'event', say: 'The one-hour and five-minute windows both exceed 14.4, so somebody is paged.' },
    { from: 'dev', to: 'slo', label: 'by release?', say: 'The first question is what changed. The events carry a release number.' },
    { from: 'slo', to: 'dev', label: 'only 812', kind: 'res', say: 'Every failure comes from the new release.' },
    { from: 'dev', to: 'rel', label: 'roll back', say: 'Roll back first and investigate later.' },
    { from: 'slo', to: 'dev', label: '60% used', kind: 'res', say: 'The incident and earlier ones have used sixty percent of the month.' },
    { over: ['dev', 'rel'], label: 'policy: smaller rollouts', say: 'The policy agreed in advance says that releases continue in smaller steps, and that this gap in testing is fixed first. Nobody has to argue about it.' },
  ]"
/>

## 🎬 Watch

<VideoEmbed id="tEylFyxbDLE" title="SLIs, SLOs, SLAs, oh my! (class SRE implements DevOps)" author="Google Cloud Tech" />

## Common pitfalls

::: warning Averages
Average latency hides the slow tail, and average availability hides the one large customer who is fully down. Use proportions of good events, and look at them per segment.
:::

::: warning Targets copied from the current numbers
"We had 99.97% last month, so that is the SLO" commits you to an accident. Start from what users need and what you would do about a breach.
:::

::: warning Thirty SLOs
If everything has one, no single breach matters. Three to five journeys are enough.
:::

::: warning Making a cache a hidden hard dependency
If the page cannot open when the cache is down, the cache is in the multiplication too. Turn it off in a test and see.
:::

## Quiz

<Quiz :questions="[
  { q: 'Backend availability is 99.98%, yet users say saving often fails. What do you do first?', options: ['Raise the backend target to 99.99%', 'Alert on every 5xx response', 'Measure confirmed saves in the client, as a share of attempts', 'Ask support for more detailed tickets'], answer: 2, explain: 'The current SLI does not see the failure. Define success where the user experiences it, then look for the cause.' },
  { q: 'A page needs eight services at 99.9% each, and the target is 99.9%. What is the most effective step?', options: ['Make the ones the page can live without optional', 'Ask all eight teams for 99.99%', 'Add retries to each of the calls', 'Lower the timeout for all calls'], answer: 0, explain: '0.999 to the power of 8 is about 99.2%. Every dependency you make soft leaves the product entirely.' },
  { q: 'The SLO is 99.9% over 30 days. The error rate has been 0.6% for the past 6 hours. How serious is it?', options: ['Harmless, since it is under 1%', 'The whole budget is already spent', 'It cannot be judged without the traffic', 'A burn rate of 6, about 5% of the budget: page someone'], answer: 3, explain: '0.6 divided by 0.1 is 6. Six hours is 1/120 of 30 days, times 6 is 5% of the budget.' },
  { q: 'The budget has been untouched for six months. What does that suggest?', options: ['The SLO should be raised to match', 'You could take more risk, or check that the SLI sees real failures', 'Monitoring can be reduced', 'The team should stop releasing'], answer: 1, explain: 'Unused budget is unused speed, or a blind measurement. Tightening the target only makes sense if users need it.' },
  { q: 'The permission service times out while a user opens a board. What should happen?', options: ['Refuse, and explain that access could not be checked', 'Open the board read-only until it recovers', 'Allow it, since most requests are legitimate', 'Retry until the service answers'], answer: 0, explain: 'Security checks fail closed. Degradation is for features whose absence is an inconvenience, not a leak.' },
]" />

## Key takeaways

- An SLI is good events ÷ valid events. An SLO is a target with a window, and it needs a consequence.
- 99.9% is 43 minutes per month. At 99.99%, humans are too slow to help.
- Measure **journeys at the client**. A failed interaction is much more than a 5xx.
- The error budget decides between shipping and fixing. Alert on **burn rate**.
- Hard dependencies multiply: ten at 99.9% give 99%. Making one soft beats making it better.
- Plan degradation per feature, test it, and fail closed on permissions.
