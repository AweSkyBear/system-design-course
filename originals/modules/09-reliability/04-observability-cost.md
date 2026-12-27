# Observability & cost as design inputs

> After this lesson you can follow a click to the query it caused, choose what to record, and estimate what a design costs per user before you build it.

## Why it matters

A customer writes: "Saving was slow on Tuesday." You have a dashboard with 200 charts, all green, and 900 GB of logs. Finding *their* request takes a day. A week later, finance asks why monitoring costs more than the servers.

Both problems were created at design time. What you can ask later depends on the context you attached earlier, and what you pay depends on data volumes that were predictable. Neither is easy to add afterwards.

## Three signals, three questions

| Signal | Answers | Cost grows with | Weak at |
| --- | --- | --- | --- |
| **Metrics** | Is something wrong? How much, since when? | Number of distinct series | Why, and for whom |
| **Traces** | Where did the time go in this request? | Requests × steps, after sampling | Totals and trends |
| **Logs** | What exactly happened here? | Volume of text | Anything you must count |

The path in an incident goes from top to bottom: a metric raises the alert, a trace shows which step, a log shows the reason. It works only if they are **linked**: the same trace ID in all three.

Many teams use **wide events** as a simplification: one structured record per request with 30 or more fields (user, board, release, region, duration, cache hit, database time). You can compute metrics from it and filter by any field.

### Which metrics

- **RED**, for every service: **R**ate, **E**rrors, **D**uration as a distribution. This is what callers experience.
- **USE**, for every resource such as a CPU, pool or queue: **U**tilization, **S**aturation, **E**rrors. Saturation, meaning work that is waiting, is the early warning.

Percentiles cannot be averaged. The mean of ten servers' p99 values is not a p99. Export histograms and combine those.

### Cardinality

Every distinct combination of label values is a separate time series.

```
50 routes × 5 status classes × 3 regions × 20 instances     = 15,000 series
× 10 histogram buckets                                      = 150,000 series
× user_id (1,000,000 users)                                 = 150,000,000,000: no
```

The rule: metric labels take values from a small, fixed list. Unbounded values such as user ID, board ID, raw URL or error message belong in traces and logs. And use route templates, `/boards/:id`, never real paths.

## From the browser to the database

The W3C `traceparent` header carries the correlation:

```
traceparent: 00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01
             │  trace ID (16 bytes)              parent span ID   └ sampled flag
```

Start the trace **in the client**, at the click. Then network time and queueing before your server become visible, and those are usually the parts nobody can explain.

```ts
async function tracedFetch(name: string, url: string, init: RequestInit = {}) {
  const traceId = randomHex(16), spanId = randomHex(8), start = performance.now()
  const headers = new Headers(init.headers)
  headers.set('traceparent', `00-${traceId}-${spanId}-${Math.random() < 0.05 ? '01' : '00'}`)
  let status = 0                                                  // 0 = no response at all
  try {
    const res = await fetch(url, { ...init, headers })
    status = res.status
    return res
  } finally {
    telemetry.add({ name, traceId, status, ms: performance.now() - start, release: APP_VERSION })
  }
}
```

Practical details: across origins, a custom header triggers a CORS preflight and must be allowed; send it only to your own hosts. Treat it as untrusted: an attacker can set the sampled flag on everything, so the edge should make the final decision. In queues and outbox rows, store the trace ID with the message. And show the ID in error screens, so that a support ticket becomes a lookup.

### Client telemetry

The client sends its own signals: journey outcomes, vitals, errors, release. Batch them, send on `visibilitychange` with `sendBeacon`, and cap the number per session, because an error in a render loop can send thousands. Remove personal data **before** it leaves the browser: URLs, input values and error messages often contain some.

### Sampling

| Kind | Decision | Good | Bad |
| --- | --- | --- | --- |
| **Head** | At the start, at random | Cheap and simple | Misses rare failures |
| **Tail** | After the trace is complete | Keeps errors and slow requests | Must buffer every span first |

A good default is 100% of errors and slow requests, and 1 to 5% of the rest. Store the sampling rate with each event so that counts can be corrected. Compute SLIs from unsampled counters.

::: tip 🌉 Frontend bridge
The network waterfall in DevTools is a trace: spans with start, duration and nesting. Distributed tracing continues that waterfall past the "waiting for server response" bar, into the services and queries behind it.
:::

## Cost is a design property

You estimated load to choose components. Multiply the same numbers by prices and you can compare designs in money. The unit that matters is **cost per user or per 1,000 requests**. A growing bill is fine when users grow faster.

All prices below are **illustrative assumptions** to show the method, not quotes: $0.08 per GB of egress, $0.50 per GB of telemetry ingested, and $3,000 per month for servers and database.

::: info 📌 Corkboard
**Snapshots:** 10 M opens/day × 50 KB = 500 GB/day ≈ 15 TB/month → $1,200.
**Live updates:** 230 ops/s average × 4 receivers × ~300 bytes on the wire ≈ 276 KB/s ≈ 0.7 TB/month → about $57.
**Logs:** 30 M requests/day × 1 KB = 30 GB/day ≈ 0.9 TB/month → $450.
**Traces without sampling:** 30 M × 10 spans × 500 bytes = 150 GB/day ≈ 4.5 TB/month → $2,250.
**Servers and database:** $3,000.

The total is about $6,960 per month, or **$0.007 per daily active user**. The surprise is the ranking. The real-time fan-out everyone worries about costs almost nothing. Unsampled traces cost nearly as much as the servers, and opening boards is the largest traffic item.
:::

### Changes that cut cost

| Change | Effect in the example | What you give up |
| --- | --- | --- |
| Sample 5% of traces, keep all errors | $2,250 → about $113 plus errors | Detail on ordinary requests |
| Compress snapshots (JSON often shrinks about 5 times) | $1,200 → about $240 | A little CPU |
| Open from the local cache and fetch only ops after the last `seq` | Removes most snapshot traffic for returning users | Client complexity |
| Drop debug logs, keep one wide event per request | Often the largest saving in logs | Discipline about fields |
| Turn off test environments at night and on weekends | 50 of 168 hours instead of all: about −70% | Waiting for a start |

The first two reduce the total by $3,100, or 45%, without touching a feature.

The usual large lines: **egress** (media, uncompressed JSON, traffic between zones and regions), **observability**, **idle capacity** (sized for the peak and running all night; Corkboard's peak is 5 times its average), and **database** size kept forever. Compute for real requests is rarely first.

**When not to optimize.** An engineer-week costs thousands. Saving $50 a month with it takes years to pay back. Optimize items that are large *or* that grow faster than users.

<ArchDiagram
  title="Telemetry as a pipeline with its own design"
  :nodes="[
    { id: 'ui', label: 'Browser', icon: '🌐', col: 1, row: 1, kind: 'client', note: 'Starts the trace at the click, batches events, and removes personal data before sending.' },
    { id: 'api', label: 'API', icon: '🖥️', col: 2.5, row: 1, kind: 'service', note: 'Continues the trace and emits one wide event per request.' },
    { id: 'db', label: 'PostgreSQL', icon: '🐘', col: 4, row: 1, kind: 'data', note: 'Appears in the trace as a span with the statement name, not the parameter values.' },
    { id: 'col', label: 'Collector', icon: '🧺', col: 1.8, row: 2.7, kind: 'service', note: 'One place to sample, remove sensitive fields and route. Changing vendors means changing this box.' },
    { id: 'met', label: 'Metrics', icon: '📈', col: 1, row: 4.3, kind: 'data', note: 'Few labels, kept for a year. Drives alerts and SLOs.' },
    { id: 'tr', label: 'Traces', icon: '🧵', col: 2.5, row: 4.3, kind: 'data', note: 'Sampled, kept for days. All errors and slow requests are included.' },
    { id: 'log', label: 'Logs', icon: '📜', col: 4, row: 4.3, kind: 'data', note: 'Kept for weeks, then moved to cheap storage if an audit needs them.' },
  ]"
  :edges="[
    { from: 'ui', to: 'api', label: 'trace' },
    { from: 'api', to: 'db', label: 'trace' },
    { from: 'ui', to: 'col', label: 'batched', kind: 'async' },
    { from: 'api', to: 'col', label: 'events', kind: 'async' },
    { from: 'col', to: 'met', label: 'counts', kind: 'async' },
    { from: 'col', to: 'tr', label: '5% + errors', kind: 'async' },
    { from: 'col', to: 'log', label: 'filtered', kind: 'async' },
  ]"
/>

## Release health

Most incidents start with a change. So the most valuable field in every event is the **release**, together with the active **feature flags**.

**Progressive delivery** limits who is affected: 1% → 10% → 50% → 100%, comparing the new release with the old at each step. Compare them *at the same time*, not with yesterday. How long must a step last? Calculate it. At 1% of Corkboard's average traffic, about 2.3 ops per second, ten minutes gives 1,380 ops. At a normal
failure rate of 0.1% you expect 1.4 failures; at 0.5%, about 7. That is barely enough to tell apart. A 1% step of two minutes proves nothing about small regressions.

Decide the rollback signals before the release: journey SLI, client error rate, p95 latency, and one business metric, such as notes created. The last one catches the button that no longer appears, which causes no errors.

Clients need extra care:

- **A rollback does not reach open tabs.** They run the bad code until they reload. Use flags as remote off-switches, and have a minimum-version check for emergencies.
- **Old tabs request old chunks.** Keep previous assets for weeks, or every deployment breaks lazy loading for somebody.
- **Old clients call new APIs.** Server changes must be backward compatible, and deployed first.

## Choosing

| Option | Choose it when | Avoid it when |
| --- | --- | --- |
| Metrics only | Early product, a few services | You cannot explain individual failures |
| Wide events with trace IDs | Default: one record answers most questions | Volume is extreme and unsampled |
| Full distributed tracing | Requests cross several services | One monolith with a good query log |
| Session replay | Hard interface bugs, with consent and masking | Sensitive content on screen |
| Hosted observability | A small team, moderate volume | Data volume outgrows the price model |

## ▶ Walkthrough

<SequencePlayer
  title="From a complaint to a cause in four lookups"
  :actors="[
    { id: 'ui', label: 'Browser', icon: '🌐' },
    { id: 'api', label: 'API', icon: '🖥️' },
    { id: 'db', label: 'PostgreSQL', icon: '🐘' },
    { id: 'obs', label: 'Telemetry', icon: '🔭' },
  ]"
  :steps="[
    { from: 'ui', to: 'api', label: 'save, trace 4bf9', say: 'The user saves a note. The client creates a trace ID and sends it along.' },
    { from: 'api', to: 'db', label: 'INSERT, trace 4bf9', say: 'The API passes the same ID to the database span.' },
    { from: 'db', to: 'api', label: 'after 1,900 ms', kind: 'res', say: 'The insert takes almost two seconds.' },
    { from: 'api', to: 'obs', label: 'spans + wide event', kind: 'event', say: 'Because the request was slow, the collector keeps the entire trace, not only a sample.' },
    { from: 'ui', to: 'obs', label: 'save: slow, release 812', kind: 'event', say: 'The browser reports the journey as slow, with the same trace ID and its release number.' },
    { over: ['ui', 'obs'], label: 'lookup 1: the SLI', say: 'A burn-rate alert fires for the save journey. Something is wrong, and we know since when.' },
    { over: ['ui', 'obs'], label: 'lookup 2: group by field', say: 'Group the slow events by release, region and board. Release and region are mixed, but all come from three boards.' },
    { over: ['ui', 'obs'], label: 'lookup 3: one trace', say: 'A trace from one of them shows that the time goes into waiting for a row lock.' },
    { over: ['ui', 'obs'], label: 'lookup 4: the log', say: 'The logs of these boards show an import script that writes thousands of ops, one transaction each. It competes for the lock that assigns sequence numbers.' },
    { over: ['ui', 'obs'], label: 'fix: batch the import', say: 'The cause was found because the board ID was in the events. Nobody had predicted that question.' },
  ]"
/>

## 🎬 Watch

<VideoEmbed id="PmrSvsEJBUc" title="Distributed Tracing Explained | Traces, Spans & OpenTelemetry" author="Escoding" />

## Common pitfalls

::: warning Alerting on causes
"CPU over 80%" wakes people when users are fine and stays silent when they are not. Page on symptoms, meaning journeys and burn rate. Keep causes on the dashboard.
:::

::: warning Logging the request body
That is how passwords, tokens and personal notes end up in a system with weaker access control and longer retention than your database. List the fields you allow.
:::

::: warning Telemetry as a hard dependency
A blocking analytics script or a synchronous log call can take the product down with it. Send in the background, with a limit, and drop data when in trouble.
:::

::: warning Treating cost as an operations topic
Response size, polling interval and retention are decided in design reviews. Put a cost line in the design document, next to latency.
:::

## Quiz

<Quiz :questions="[
  { q: 'You want to find out which customers are affected by slow saves. Where do you put the customer ID?', options: ['In a metric label, so that you can chart each customer', 'In the wide event and the trace, not in metric labels', 'In a separate dashboard for each customer', 'Nowhere, since identifiers are personal data'], answer: 1, explain: 'An unbounded label creates a new series for every value. Events and traces are made for filtering by such fields, and an internal ID is appropriate there with access control.' },
  { q: 'A release goes to 1% of users for two minutes, with no errors, then to everyone. An hour later, saves fail for 0.5% of users. What was missing?', options: ['More alerts on server CPU', 'A longer code freeze', 'Enough requests in the first step to detect such a rate', 'A second approval'], answer: 2, explain: 'Two minutes at 1% is a few hundred requests. At 0.5% you expect about one failure, which looks like noise. Size each step by the regression you want to see.' },
  { q: 'Traces cost as much as the servers. What do you change first?', options: ['Keep errors and slow requests, sample the rest', 'Remove tracing from the browser', 'Shorten span names', 'Trace only the database'], answer: 0, explain: 'Ordinary fast requests are nearly identical, and a few percent describe them. The unusual ones carry the information.' },
  { q: 'A design polls a 200 KB list every 5 seconds from 50,000 open tabs. What do you say in the review?', options: ['Fine, since caching will absorb it', 'It is a frontend detail', 'Polling should never be used', 'That is 2 GB per second: send changes or validate with an ETag'], answer: 3, explain: '50,000 / 5 × 200 KB is 2 GB/s, whether or not anything changed. A 304 or a delta removes nearly all of it. Polling itself can be fine.' },
  { q: 'You roll back a faulty client release, but errors continue for hours. Why?', options: ['The error dashboard is delayed', 'Open tabs still run the old bundle until they reload', 'The rollback failed silently', 'Browsers ignore cache headers after a rollback'], answer: 1, explain: 'A deployed client keeps running where it is open. Feature flags that act as off-switches, or a minimum-version check, reach those tabs.' },
]" />

## Key takeaways

- Metrics say **that** something is wrong, traces say **where**, logs say **why**. One trace ID links them, starting at the click.
- Keep metric labels small and fixed. Put unbounded fields into wide events and traces.
- Keep all errors and slow requests, and sample the rest.
- Multiply your estimate by prices during design. Know your cost **per user**, and optimize the largest line.
- Egress, observability and idle capacity are usually larger than people expect.
- Tag everything with the release. Size rollout steps by arithmetic, and remember that a rollback does not reach open tabs.
