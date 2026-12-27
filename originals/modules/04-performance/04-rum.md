# Real-user monitoring at scale

> After this lesson you can design a pipeline that measures real users: what to collect, how to sample and aggregate it correctly,
> how to detect a regression by release, and how large the pipeline itself will be.

## Why it matters

The dashboard says that average LCP is 2.1 seconds and has been flat for a month. Support says that customers in Brazil have been
complaining for two weeks. Both are right. The average contains a million fast desktop visits, and the slow ones are a segment that
nobody plotted.

Real-user monitoring (RUM) is a small data system that you, the frontend developer, usually own from end to end: clients, ingestion,
storage, queries, alerts. It makes a good first design exercise beyond the browser, because all the classic questions appear: volume,
loss, sampling, cardinality, statistics and privacy.

## The pipeline

<ArchDiagram
  title="From one script to a pipeline"
  :nodes="[
    { id: 'web', label: 'Browsers', icon: '🌐', col: 1, row: 1, kind: 'client', note: 'Observe metrics, batch them, and send one beacon when the page is hidden.' },
    { id: 'col', label: 'Collector', icon: '📥', col: 2.5, row: 1, kind: 'edge', note: 'Validates, adds country and device class, removes the IP address, and answers 204 at once.' },
    { id: 'db', label: 'Raw events', icon: '🗄️', col: 4, row: 1, kind: 'data', note: 'Kept for a short time, for debugging and for questions nobody thought of before.' },
    { id: 'q', label: 'Queue', icon: '📬', col: 2.5, row: 2.7, kind: 'async', at: 2, note: 'Absorbs peaks and storage outages, so that a slow database never slows down the collector.' },
    { id: 'agg', label: 'Aggregator', icon: '🧮', col: 2.5, row: 4.4, kind: 'service', at: 2, note: 'Builds one histogram per hour, route, country, device, release and metric.' },
    { id: 'roll', label: 'Histograms', icon: '📊', col: 4, row: 4.4, kind: 'data', at: 2, note: 'Small, mergeable and free of personal data. Can be kept for years.' },
    { id: 'alert', label: 'Release check', icon: '🚨', col: 1, row: 4.4, kind: 'service', at: 2, note: 'Compares the new release with the previous one within the same segments.' },
  ]"
  :edges="[
    { from: 'web', to: 'col', label: 'beacon' },
    { from: 'col', to: 'db', label: 'insert' },
    { from: 'col', to: 'q', label: 'enqueue', kind: 'async', at: 2 },
    { from: 'q', to: 'agg', label: 'consume', kind: 'async', at: 2 },
    { from: 'agg', to: 'roll', label: 'merge', at: 2 },
    { from: 'agg', to: 'alert', label: 'compare', at: 2 },
  ]"
  :stages="[
    { title: 'Start: collect and query', say: 'Beacons go into one table, and percentiles are computed by query. This is enough for some millions of events a day.' },
    { title: 'Aggregate as you go', say: 'At higher volume, or when you want years of history, histograms are built from a queue, and raw events expire early.' },
  ]"
/>

### Collect

`PerformanceObserver` delivers the raw entries. Use the `web-vitals` library for the metrics themselves, since the definitions have many
special cases (background tabs, back/forward cache, prerendering). Its attribution build adds the *cause*, which turns a number into a
ticket:

```ts
import { onCLS, onINP, onLCP } from 'web-vitals/attribution'

const sampled = Math.random() < SAMPLE_RATE // decide once per page view, not per metric
const metrics = new Map<string, object>()

const record = (name: string, value: number, cause?: string) =>
  metrics.set(name, { name, value: Math.round(value * 1000) / 1000, cause }) // later reports replace earlier ones

function flush() {
  if (!metrics.size) return
  const body = JSON.stringify({
    v: 1, release: RELEASE, route: currentRoutePattern(), rate: SAMPLE_RATE, metrics: [...metrics.values()],
  })
  metrics.clear()
  if (!navigator.sendBeacon('/rum', body)) void fetch('/rum', { method: 'POST', body, keepalive: true })
}

if (sampled) {
  onLCP((m) => record(m.name, m.value, m.attribution.target))
  onINP((m) => record(m.name, m.value, m.attribution.interactionTarget))
  onCLS((m) => record(m.name, m.value, m.attribution.largestShiftTarget))
  addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && flush())
}
```

Decisions hidden in this code:

- **Send on `hidden`, not on `unload`.** Mobile browsers often kill a page without any unload event. `hidden` is the last moment you can
  rely on. INP and CLS are only final then, too.
- **A tab can become hidden many times.** Each beacon may contain an updated INP for the same page view. Send a random page view id and keep
  the last value per id, or accept a small bias and document it.
- **`route` is a pattern** (`/boards/:id`), never the URL. Real URLs create millions of groups and leak ids.
- **Payload under 64 KB**, because `sendBeacon` and `keepalive` requests share about that limit. Yours should be about 1 KB.
- **Browser coverage differs.** LCP and INP became available in all major engines in December 2025 with Safari 26.2. When this was written,
  layout-shift entries existed only in Chromium. A change in browser mix can therefore move your overall number, so segment by browser.

### Estimate the load

Take Corkboard, measured on board opens only: 1 M daily users × 10 opens = 10 M page views a day, with one beacon of 1 KB each.

| | 100% | 10% sample |
| --- | --- | --- |
| Beacons per second, average / peak (×5) | 116 / 580 | 12 / 58 |
| Raw data per day | 10 GB | 1 GB |
| Raw data for 30 days | 300 GB | 30 GB |

At 580 requests a second, a single small collector would cope. The number to notice is the ratio: at full sampling, monitoring receives as
many requests as board opens themselves. **It must never compete with the product.** Give it its own endpoint and limits, let it fail
silently, and never retry in the page.

## How much to sample

The precision of a percentile depends on the number of samples *in the segment*, not on the share of traffic. The standard error of a
percentile's rank is √(p(1−p)/n). For p75, with 95% confidence (±1.96 standard errors):

| Samples in the segment | The "p75" you measured lies between |
| --- | --- |
| 100 | p66.5 and p83.5 |
| 1,000 | p72.3 and p77.7 |
| 10,000 | p74.2 and p75.8 |

So **1,000 samples per segment and period** is a useful minimum for a dashboard. Work backwards. A 10% sample gives 1 M events a day. A
route with 2% of the traffic, in a country with 5%, on mobile with 60%, gets 1,000,000 × 0.02 × 0.05 × 0.6 = **600** a day. That is too few
for a daily value and fine for a weekly one. The remedy is a higher rate for small routes, not for everything.

With different rates, store the rate in each event and weight each event by 1/rate when you combine them.

## You cannot average percentiles

The most common mistake in performance dashboards. Two countries report:

- A: 90,000 visits, p75 = 1.8 s
- B: 10,000 visits, p75 = 5.0 s

The average, 3.4 s, describes nobody. The weighted average, 2.12 s, looks reasonable and is also wrong: percentiles of groups do not
contain the information needed for the percentile of the whole. The same holds for the average of 24 hourly p75 values.

What *can* be combined is **counts**. Store a histogram per group, add the buckets, then read the percentile:

```ts
const GAMMA = 1.1 // each bucket is 10% wider than the last: at most about 5% relative error

export class Histogram {
  counts = new Map<number, number>()
  total = 0
  add(ms: number, weight = 1) {
    const bucket = Math.ceil(Math.log(Math.max(ms, 1)) / Math.log(GAMMA))
    this.counts.set(bucket, (this.counts.get(bucket) ?? 0) + weight)
    this.total += weight
  }
  merge(other: Histogram) {
    for (const [b, n] of other.counts) this.counts.set(b, (this.counts.get(b) ?? 0) + n)
    this.total += other.total
  }
  percentile(p: number): number {
    let seen = 0
    for (const [b, n] of [...this.counts].sort((x, y) => x[0] - y[0])) {
      seen += n
      if (seen >= p * this.total) return (2 * GAMMA ** b) / (GAMMA + 1) // the value with equal error both ways
    }
    return NaN
  }
}
```

This is the idea behind DDSketch and similar structures. Exponential buckets suit latency, because you care about 5% of a value and not about 5 ms.
Between 10 ms and 60 s you need ln(6000) ÷ ln(1.1) ≈ **92 buckets**.

Now you can estimate storage. 20 routes × 30 countries × 3 device classes × 3 releases × 5 metrics = 27,000 series. With 92 buckets of 4 bytes, one hour takes
at most about 10 MB, a day 240 MB and a year 87 GB, *whatever the traffic is*. Add `browser version` with 40 values, and all of these figures are multiplied
by 40. **Cardinality, not traffic, is what makes metrics expensive.**

[Observability & cost as design inputs](/modules/09-reliability/04-observability-cost) returns to this for servers.

## Finding the release that did it

Attach the release to each event. Then compare *new against previous release, in the same hours and the same segments*. Three effects will try to fool you:

- **Mix shift.** Monday's visits are not Sunday's. If a campaign brings many phone users, the overall p75 rises although each segment is unchanged. Compare
  within segments first.
- **Early adopters.** In the first hour, the new release is seen by people who just loaded or reloaded the page. They have cold caches and are not typical. Roll
  out to a random 10%, and compare with a control group of the same age.
- **Survivors.** If the page becomes so slow that people leave before LCP, they send nothing, and p75 can *improve*. Track the share of page views without an
  LCP value, and the ratio of beacons to server-side page views.

An alert needs a size, a duration and a volume: *p75 INP on `/boards/:id`, mobile, is more than 15% above the previous release for 2 hours, with at least 1,000
samples each*. Without the volume condition, a small segment wakes someone up every night. Attribution then says which element, and the ticket almost writes itself.

## Privacy

Performance data becomes personal data more easily than you expect. URLs contain ids and search terms, selectors can contain names, and a precise time with an IP
address identifies a person. Reduce it **at the source**: route patterns, no query strings, no text content, a country instead of an address, and a random id per page view
rather than per user. Keep raw events for a short time (30 days, for example) and histograms for years, because these no longer describe individuals. Whether you need
consent depends on the jurisdiction and on what you store, so ask your legal team before the launch.
[Privacy, deletion & abuse](/modules/10-security/04-privacy-abuse) goes deeper.

The endpoint is public, so anyone can post to it. Validate types and ranges, limit the rate, drop unknown routes and releases, and never display a value from it as HTML.

::: tip 🌉 Frontend bridge
A beacon queue in the page is a producer that must not block, with at-most-once delivery. Losing 2% is fine here. Compare that with the Corkboard outbox, where losing one
op is a bug. Same browser, same APIs, opposite guarantees, because the **value of one message** is different.
:::

::: info 📌 Corkboard
Three measurements matter more than general web vitals, and each corresponds to a goal: board open (p75 LCP under 2.5 s), local echo (time from input to paint, under 50 ms)
and remote delivery (p95 under 300 ms in region). The last one compares clocks on two devices, so the client measures only what it can: the *sender* records the time from
sending an op until its own op returns on the live stream. Board opens are sampled at 10%. Boards with more than 1,000 notes are sampled at 100%, because they are rare and
they are the ones that get slow.
:::

## Choosing

| Option | Choose it when | Avoid it when |
| --- | --- | --- |
| Public field data (Chrome UX Report) | A first look, comparing with competitors | Private pages, small sites, causes, daily detail |
| A vendor | You want answers this week | Volume pricing hurts, or data may not leave your systems |
| Your own collector and an analytics table | Moderate volume, special questions, SQL skills | Nobody will maintain it |
| Your own pipeline with histograms | Large volume, long history, many dashboards | Below some millions of events a day |

## ▶ Walkthrough

<SequencePlayer
  title="A regression that the average hides"
  :actors="[
    { id: 'web', label: 'Browsers', icon: '🌐' },
    { id: 'col', label: 'Collector', icon: '📥' },
    { id: 'agg', label: 'Aggregator', icon: '🧮' },
    { id: 'dev', label: 'On-call dev', icon: '🧑‍💻' },
  ]"
  :steps="[
    { from: 'web', to: 'web', label: 'LCP, INP, CLS + cause', say: 'During a visit, the page records its metrics together with the element that caused each value.' },
    { from: 'web', to: 'col', label: 'sendBeacon on hidden', say: 'When the tab is hidden, one small beacon is sent. The page does not wait for an answer and never retries.' },
    { from: 'col', to: 'col', label: 'validate, strip IP', say: 'The collector checks the values, adds country and device class, and drops the IP address.' },
    { from: 'col', to: 'agg', label: 'enqueue', kind: 'event', say: 'It answers at once and puts the event into a queue. A slow database cannot reach back into the product.' },
    { from: 'agg', to: 'agg', label: 'add to histogram', say: 'The aggregator increments one bucket for this hour, route, country, device and release.' },
    { label: 'release 413 goes to 10%', over: ['web', 'dev'], kind: 'note', say: 'A new release starts with ten percent of users, chosen at random.' },
    { from: 'agg', to: 'agg', label: 'merge, compare', say: 'After two hours, the aggregator merges the buckets per segment and compares the two releases.' },
    { label: 'overall p75 INP: +2%, looks fine', over: ['agg', 'dev'], kind: 'note', say: 'Over all visits the difference is two percent. A dashboard with a single line would show nothing.' },
    { from: 'agg', to: 'dev', label: 'mobile: +38%', kind: 'error', say: 'For mobile visits on the board route, p75 INP went from 180 to 248 milliseconds, with four thousand samples in each group. That fires the alert.' },
    { from: 'agg', to: 'dev', label: 'cause: .note-toolbar', kind: 'res', say: 'Attribution shows that most of the slow interactions hit the new toolbar.' },
    { from: 'dev', to: 'web', label: 'turn off flag', say: 'The developer turns off the feature flag for the toolbar. Ninety percent of users never saw the problem.' },
  ]"
/>

## Common pitfalls

::: warning Mixing single-page navigations with page loads
LCP is measured for the document load. In an SPA, the navigations that users make most often are not included. Mark your own start and end for route changes, and report
them as a separate metric.
:::

::: warning Monitoring that slows the page
A 60 KB monitoring script in the head, loaded before your own code, is a performance bug. Install a tiny error buffer early if you need one, and load the rest after the
main content.
:::

::: warning Only looking at p75
p75 is good for goals. The pain is at p95 and p99: large customers, long sessions, old devices. With histograms the additional percentiles cost nothing.
:::

::: warning Dashboards without an owner
Forty charts that nobody opens protect nobody. Start with one table: routes × metrics, p75 against the budget, and a team name in each row.
:::

## Quiz

<Quiz :questions="[
  { q: 'You have the p75 LCP for each of 24 hours and need the p75 for the day. What do you do?', options: ['Take the average of the 24 values', 'Weight the 24 values by their traffic', 'Merge the histograms of the 24 hours', 'Take the highest of the 24 values'], answer: 2, explain: 'Percentiles cannot be combined, counts can. Add up the buckets and read the percentile from the total.' },
  { q: 'After a release, p75 LCP improves from 2.6 to 2.2 s, and page views with an LCP value fall by 9%. What do you suspect?', options: ['A clear improvement that needs no analysis', 'Slow visitors leave before anything is recorded', 'The sampling rate was reduced by the browser', 'The collector is rejecting the fastest values'], answer: 1, explain: 'Survivorship bias. When the slowest visits disappear from the data, the percentile improves. Compare beacons with server-side page views.' },
  { q: 'Which change will increase the storage cost of your histograms the most?', options: ['Adding the browser version as a dimension', 'Doubling the number of daily visitors', 'Raising the sample rate from 10% to 50%', 'Reporting p95 and p99 as well as p75'], answer: 0, explain: 'The size of a histogram does not depend on the number of events. A new dimension with 40 values multiplies the number of series by up to 40.' },
  { q: 'A small route gets 60 samples a day at a 5% sample rate. You want a dependable daily p75. What is the best step?', options: ['Alert on the p75 with a wider threshold', 'Raise the sample rate to 100% for all routes', 'Average this route with a similar larger one', 'Raise the rate for this route, weight by 1/rate'], answer: 3, explain: 'Precision depends on samples in the segment. At 100% this route gives about 1,200 a day, which is enough. There is no need to pay for the large routes too.' },
  { q: 'When should the page send its final INP value?', options: ['When the visibility state becomes hidden', 'In a handler for the unload event', 'Five seconds after the load event', 'Right after each slow interaction'], answer: 0, explain: 'Hidden is the last reliable moment, especially on mobile, where unload often never fires. INP can still change until then.' },
]" />

## Key takeaways

- RUM is a data pipeline: collect, batch, sample, ingest, aggregate, alert. **It must never harm the product.**
- Precision comes from samples **per segment**: aim for about 1,000 before you trust a p75.
- **Never average percentiles.** Store mergeable histograms and add up the counts.
- Cost is driven by cardinality. Choose dimensions as carefully as columns in a primary key.
- Compare releases within segments, during the same hours, and watch for visits that disappear.
- Remove personal data at the source, keep raw events briefly, and keep aggregates for long.
