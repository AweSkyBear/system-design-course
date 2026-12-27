# Design a live analytics dashboard

> After this lesson you can design a dashboard that shares its queries, draws only what the screen can show, survives partial failure and
> always tells the reader how old a number is.

## Why it matters

A dashboard with one chart is a component. One with 14 widgets, three teams' queries, a time picker and "live" switched on is a load generator aimed at your most expensive database, kept open on wall screens for weeks. It is also what
people look at **during an incident**, when the data sources are slow and a wrong or silently outdated number leads to a wrong decision.

::: tip Try it first
**Prompt:** "Design a dashboard for operations teams: configurable widgets, time ranges, live updates, shareable links."
Take **20 minutes**. Calculate how many queries per second your design sends, and how many points it transfers for one 24-hour chart. Then decide what a widget shows when its query fails.
:::

## 1. Clarify scope

| Question | Assumed answer | What it changes |
| --- | --- | --- |
| How fresh? | 10 s for most, 1 s for a few | Polling for most widgets, a stream for the few |
| Who builds dashboards? | Users, from a catalog of widgets | A declarative widget contract |
| How many series and points? | Up to 50 series, 1-second resolution, 24 hours and more | Downsampling on the server |
| May everyone see everything? | No, data is restricted by team and region | Cache keys and shared links |
| Where is it used? | Desktops and wall screens | Long sessions, so memory leaks count |
| Interaction? | Zoom, a shared time range, synced crosshair | Common state between widgets |

Out of scope: the query editor, alerting, and ingestion. "How fresh?" is worth insisting on. People say "real time" and mean "without pressing reload".

## 2. Set the numbers

Assume 5,000 open dashboards at peak, 12 widgets each, refreshed every 10 s.

- **Queries, naive**: 5,000 × 12 / 10 s = **6,000 queries/s** against an analytics store.
- **Queries, shared**: those tabs show perhaps 300 different dashboards. 300 × 12 / 10 s = **360/s**, if equal queries are recognized as equal.
- **Points, naive**: 24 h at one point per second = 86,400 a series. With 5 series that is 432,000 points, or 6.9 MB at 16 bytes a point.
- **Points, useful**: the chart is 800 px wide. A minimum and a maximum per pixel column are 1,600 points a series, 8,000 in total, **128 KB**. That is 54 times less, and it looks the same.
- **Stream**: 50 series × 10 updates/s = 500 messages/s. Rendering each of them would need 500 renders per second on a 60 Hz screen.

All three problems are solved by the same idea: do not process what nobody can see.

## 3. Define the contract

```ts
interface WidgetSpec {
  id: string
  type: 'line' | 'bar' | 'stat' | 'table'
  title: string
  query: { source: string; metric: string; groupBy?: string[]; filter?: Record<string, string> }
  refreshMs: number | 'live'
  options: Record<string, unknown>            // validated against the schema of the type
}

interface DataRequest { query: WidgetSpec['query']; from: number; to: number; maxPoints: number }

type WidgetData =
  | { status: 'loading' }
  | { status: 'ok'; frames: Frame[]; asOf: number }
  | { status: 'stale'; frames: Frame[]; asOf: number; reason: string }      // old data and an error
  | { status: 'partial'; frames: Frame[]; asOf: number; missing: string[] } // some sources did not answer
  | { status: 'denied' } | { status: 'error'; reason: string }

/** Columnar: compact to send, and ready for a worker or a canvas. */
interface Frame { name: string; unit: string; t: Float64Array; v: Float64Array }
```

Three decisions are visible here. Widgets **describe** their data and never fetch it, so the platform can share and schedule. `maxPoints` lets the client say how much it can show. And `stale` and `partial` are statuses of their own, because in an
incident they are the normal case.

The time range, variables and the zoomed widget belong in the **URL**: `?from=now-6h&to=now&region=eu`. A relative range means "always the last six hours". When somebody shares a moment ("look at this spike"), the share dialog must convert it to absolute times, or the recipient sees a different
picture tomorrow.

## 4. The simplest system that works

<ArchDiagram
  title="Dashboard client, growing"
  :nodes="[
    { id: 'url', label: 'URL state', icon: '🔗', col: 1, row: 1, kind: 'client', note: 'Time range and variables. One owner for all widgets, and every link reproduces the view.' },
    { id: 'w', label: 'Widgets', icon: '📊', col: 2.5, row: 1, kind: 'client', note: 'Declare a query and draw frames. Each has its own error boundary.' },
    { id: 'layer', label: 'Data layer', icon: '🧠', col: 2.5, row: 2.2, kind: 'client', note: 'Removes duplicate queries, batches, schedules by visibility, and keeps the last good result.' },
    { id: 'wk', label: 'Worker', icon: '⚙️', col: 4, row: 2.2, kind: 'client', at: 3, note: 'Decodes and merges stream data off the main thread. Hands typed arrays to the charts.' },
    { id: 'api', label: 'Query API', icon: '🖥️', col: 2.5, row: 3.4, kind: 'service', note: 'Checks permissions, aligns time ranges, downsamples to maxPoints.' },
    { id: 'st', label: 'Stream gateway', icon: '📡', col: 4, row: 3.4, kind: 'async', at: 3, note: 'Pushes the few series that are really live. Drops intermediate values for slow clients.' },
    { id: 'cache', label: 'Result cache', icon: '⚡', col: 1, row: 3.4, kind: 'data', at: 2, note: 'Keyed by query, aligned range and permission scope. Shared by all viewers.' },
    { id: 'db', label: 'Metrics store', icon: '🗄️', col: 2.5, row: 4.6, kind: 'data', note: 'Keeps raw data for a short time and rollups per minute and hour for longer.' },
  ]"
  :edges="[
    { from: 'url', to: 'w', label: 'range' },
    { from: 'w', to: 'layer', label: 'specs, frames', both: true },
    { from: 'layer', to: 'api', label: 'batched query' },
    { from: 'api', to: 'cache', label: 'lookup', at: 2 },
    { from: 'api', to: 'db', label: 'on miss' },
    { from: 'st', to: 'wk', label: 'updates', kind: 'async', at: 3 },
    { from: 'wk', to: 'layer', label: 'frames', at: 3 },
  ]"
  :stages="[
    { title: 'Poll through one layer', say: 'Widgets declare queries, one layer fetches them every 10 seconds. Good for hundreds of viewers.' },
    { title: 'Share results', say: 'Aligned time ranges make queries equal, so a cache can answer most viewers. 6,000 queries per second become a few hundred.' },
    { title: 'Stream the few', say: 'Only widgets that need second resolution get a live channel. Updates are merged in a worker and drawn at a fixed rate.' },
  ]"
/>

## 5. What breaks first

1. **The database**, at 6,000 queries/s, most of them the same.
2. **The main thread**, when 12 charts parse, lay out and draw in the same moment every 10 seconds.
3. **Trust**, the first time a chart shows data that is 20 minutes old and does not say so.

## 6. Deep dives

### Sharing queries

Two widgets that ask for the same metric should cause one request. Within a tab this is deduplication by a normalized key. **Across users** it needs a cache on the server, and there "the last hour" is a trap: with `to = 10:42:17.381`, no two viewers ever ask the same question. Align the range to the refresh interval:

```ts
function align(range: { from: number; to: number }, stepMs: number) {
  return { from: Math.floor(range.from / stepMs) * stepMs, to: Math.floor(range.to / stepMs) * stepMs }
}
```

Now all viewers within the same 10 seconds share an entry. The price is up to 10 s of extra age, within the requirement.

**Batching** puts the 12 queries into one request, which saves overhead and repeated auth checks. But one slow query must not hold back eleven fast ones, so stream the results as they finish (one JSON line per widget).

Two more savings cost little. Do not refresh what is not visible: pause widgets outside the viewport, and everything when the tab is hidden. And spread the refreshes with a random offset per tab, so that 5,000 tabs do not all ask on the full ten seconds.

### Downsampling

An 800 px chart cannot show 86,400 points. The question is which ones to keep.

| Method | Keeps | Loses |
| --- | --- | --- |
| Every nth point | Nothing in particular | **Spikes**: a single bad second disappears |
| Average per bucket | The trend | Peaks. A 10 s outage in a 5 min bucket becomes a small dent |
| **Min and max per bucket** | Every extreme | Looks denser than the data on noisy series |
| **LTTB** | The visual shape, with real points | Has no guarantee for each extreme |

LTTB (largest triangle three buckets) walks through the buckets and keeps the point that forms the largest triangle with the previously chosen point and the average of the next bucket. It gives good-looking lines with few points. For operations I choose **min/max**, because "was there a spike?" must never depend on the zoom level:

```ts
function minMax(ys: Float64Array, buckets: number): number[] {
  const keep: number[] = []                               // indexes into ys
  const size = ys.length / buckets
  for (let b = 0; b < buckets; b++) {
    const start = Math.floor(b * size)
    const end = Math.floor((b + 1) * size)
    let lo = start
    let hi = start
    for (let i = start; i < end; i++) {
      if (ys[i]! < ys[lo]!) lo = i
      if (ys[i]! > ys[hi]!) hi = i
    }
    keep.push(Math.min(lo, hi))
    if (lo !== hi) keep.push(Math.max(lo, hi))            // in time order, or the line zigzags
  }
  return keep
}
```

With one spike at second 50,000 of a day, this keeps it. Taking every 54th point does not, because 50,000 is not a multiple of 54.

Do it on the server, next to the data, since the transfer is half of the cost. When the user zooms in, request the narrower range at full `maxPoints`: resolution returns with zoom. For long ranges, read from precomputed rollups that store min, max, sum and count. Never average averages, and never average percentiles: a p99 cannot be computed from twelve p99s. Store histograms if
you need percentiles over any range.

### SVG, Canvas or WebGL

The limit for SVG is the number of **elements**, not of points: one `path` with 1,600 points is a single element. Orders of magnitude, to be checked on your hardware:

| Technology | Comfortable up to | Strengths | Costs |
| --- | --- | --- | --- |
| SVG | About 1,000 elements per view | CSS, events and accessibility on each shape | Style and layout for each element |
| Canvas 2D | Tens of thousands of shapes | Constant DOM, works in a worker through `OffscreenCanvas` | Own hit testing, resolution and text |
| WebGL / WebGPU | Hundreds of thousands and more | Panning and zooming large clouds | Context limits (often around 16 per page), shaders, text |

After downsampling, line charts are at home in SVG or Canvas. I choose Canvas for the lines, with SVG or HTML on top for axes, labels and tooltips. WebGL is for scatter plots with 200,000 points that nobody can reduce. A dashboard with 20 WebGL widgets runs into the context limit, and old charts go blank.

### Live updates

Decouple arrival from drawing. Messages write into a buffer, and one shared `requestAnimationFrame` loop draws the charts that have changed:

```ts
const dirty = new Set<Chart>()
let scheduled = false
function onMessage(chart: Chart, point: Point) {
  chart.buffer.push(point)                  // cheap, any number of times per frame
  dirty.add(chart)
  if (scheduled) return
  scheduled = true
  requestAnimationFrame(() => {
    scheduled = false
    for (const c of dirty) c.draw()         // at most once per frame
    dirty.clear()
  })
}
```

Then reduce further: a number that changes 60 times a second cannot be read. Two to four updates per second are plenty for people. Keep points in a ring buffer with a fixed size, or the wall screen runs out of memory on Thursday.

`requestAnimationFrame` stops in hidden tabs, but messages do not. Unsubscribe when hidden, and on return fetch the range again instead of replaying what was missed. If the client cannot keep up, let the gateway send only the **latest** value per series: for metrics, old intermediate values are worthless.

### Stale, partial, denied

Each widget fails alone, inside an error boundary and with its own timeout.

- **Stale**: the refresh failed and old data exists. Keep it, mark it ("10:31, 11 min old"), retry with backoff. Never replace a good chart with an error box.
- **Partial**: 3 of 4 regions answered. Draw them and name the missing one. A sum with a silent gap looks like a drop in revenue.
- **No data** is not **zero**. Show a gap in the line. Zero requests and no measurement need opposite reactions.
- **Denied**: say so, without revealing the numbers.

The most recent bucket is usually incomplete, so the line always seems to fall at the right edge. Cut it off or draw it dashed. The dashboard as a whole shows the age of its *oldest* widget.

### Access control

Permissions apply to **data**, on the server, for each query. Hiding a widget protects nothing. Two traps:

- The shared result cache needs the permission scope in its key (`scope=team:42,region:eu`) and not only the query, or the first viewer's rows are served to the second. Use the *scope* and not the user id, otherwise nothing is shared any more.
- A shared link contains the view, not the rights. The recipient sees what *they* may see. A public snapshot is a different feature: frozen data, an expiry date, an entry in the audit log.

### Accessibility and i18n

A canvas is an empty box for a screen reader. Give each chart a text summary ("Errors, last 6 h: now 12/min, peak 340 at 10:05") and a data table on request. Series differ in dash pattern or direct labels as well as in colour. Do not put live values into a live region. Announce state changes only, such as a threshold that was crossed. Provide a pause button.

Show the time zone, and let the user choose between UTC and local: half of all confusion during incidents starts with "10:05". Format numbers and units with `Intl`.

## 7. Trade-offs and next steps

| Decision | Cost | I would change my mind if |
| --- | --- | --- |
| Polling for most widgets | Up to 10 s of delay | Most widgets needed 1 s |
| Aligned ranges and a shared cache | Some extra age | Every user had different permissions: nothing left to share |
| Min/max | Twice the points of LTTB per bucket | The charts were for presentation, not for operations |
| Canvas with an SVG layer | Two coordinate systems | Charts stayed small and interactive: SVG only |

Measure queries per dashboard and minute, the cache hit rate, time until the *last* widget is drawn, long tasks per refresh, and memory after 24 hours. At 10 times the viewers, the shared cache absorbs most of the growth, since the number of *different* dashboards rises more slowly. Next: annotations for
deployments, and saved versions of dashboards.

## ▶ Walkthrough

<SequencePlayer
  title="One refresh, one failure, one spike"
  :actors="[
    { id: 'w', label: 'Widgets', icon: '📊' },
    { id: 'd', label: 'Data layer', icon: '🧠' },
    { id: 'q', label: 'Query API', icon: '🖥️' },
    { id: 'm', label: 'Metrics store', icon: '🗄️' },
  ]"
  :steps="[
    { from: 'w', to: 'd', label: '12 specs, last 6 h', say: 'Twelve widgets declare what they need for the time range in the URL. None of them fetches anything itself.' },
    { from: 'd', to: 'd', label: 'align to 10 s, 12 become 9', say: 'The data layer rounds the range to ten seconds and finds that three widgets repeat the queries of others.' },
    { from: 'd', to: 'q', label: 'batch of 9', say: 'One request goes out, with the maximum number of points each chart can show.' },
    { label: '7 answered from the shared cache', over: ['q'], say: 'Another viewer asked the same aligned questions four seconds ago, and has the same permissions. Seven answers are in the cache.' },
    { from: 'q', to: 'm', label: '2 queries', say: 'Only two queries reach the database.' },
    { from: 'm', to: 'q', label: 'errors: 21,600 rows', kind: 'res', say: 'Six hours at one point per second are 21,600 rows. The API reduces them to a minimum and a maximum per pixel column, so a spike of one second survives.' },
    { from: 'q', to: 'd', label: 'results, one by one', kind: 'res', say: 'Results are streamed as they finish. Fast widgets do not wait for slow ones.' },
    { from: 'm', to: 'q', label: 'latency: timeout', kind: 'error', say: 'The second query does not finish in time.' },
    { from: 'q', to: 'd', label: 'latency: error', kind: 'error', say: 'The API reports the failure for this one query. The other eight are not affected.' },
    { from: 'd', to: 'w', label: 'stale, as of 10:31', kind: 'res', say: 'The latency widget keeps its last good chart and shows how old it is. The layer tries again later.' },
    { from: 'w', to: 'w', label: 'draw in one frame', say: 'Changed charts are drawn together, at most once per frame. Everybody can see what is current and what is not.' },
  ]"
/>

## What interviewers look for

| Signal | Weak | Strong |
| --- | --- | --- |
| Load | "Use WebSockets for everything" | Calculates queries, shares them through aligned ranges |
| Data volume | Sends raw points to a fast chart library | `maxPoints`, on the server, and names what each method loses |
| Rendering | "Canvas is faster" | Counts elements after downsampling, knows the costs |
| Failure | A global error page | Status per widget, age visible, a gap is not a zero |
| Security | Hides widgets by role | Checks each query, permission scope in the cache key |
| Sharing | "Copy the URL" | Relative or absolute time, rights of the recipient |

## Common pitfalls

::: warning One fetch per widget component
It is the natural way to write components, and it makes sharing, batching, priorities and pausing impossible. Put a data layer between them from the beginning, even if it only calls `fetch`.
:::

::: warning Testing for five minutes
Wall screens run for weeks. Listeners, detached canvases and growing arrays become visible after days. Run a soak test with accelerated time, and compare heap snapshots.
:::

## Quiz

<Quiz :questions="[
  { q: 'A shared cache in front of the query API has a hit rate near zero, although hundreds of people watch the same dashboard. What is the likely reason?', options: ['The TTL is longer than the refresh interval', 'Each request contains the exact current time as its end', 'The responses are too large', 'The clients poll at random offsets'], answer: 1, explain: 'With a millisecond timestamp, no two questions are equal. Aligning the range to the refresh interval makes them equal. Random offsets within the interval do no harm then.' },
  { q: 'An operations team wants to be sure that a one-second error spike is visible in a 24-hour chart. Which method do you choose?', options: ['The average per pixel', 'Every nth point', 'Minimum and maximum per bucket', 'LTTB'], answer: 2, explain: 'Only min/max guarantees that every extreme is kept. LTTB usually keeps large spikes, but does not guarantee it.' },
  { q: 'A refresh fails for one widget that has data from 11 minutes ago. What should it show?', options: ['The old chart, clearly marked with its age', 'An error message with a retry button', 'An empty chart', 'The old chart, without a mark, to avoid confusion'], answer: 0, explain: 'Old data with a time stamp is useful in an incident. Without the mark it is dangerous, and an error box throws information away.' },
  { q: 'You add the user id to the key of the shared result cache, to be safe. What have you given up?', options: ['Correct permissions', 'Consistent time ranges', 'The ability to downsample', 'Sharing between users with the same rights'], answer: 3, explain: 'It is safe, but each viewer now fills a separate entry. A key with the permission scope is equally safe, and it is shared by all who have the same rights.' },
  { q: '500 messages per second arrive for 12 charts. What is the first step?', options: ['Switch the charts to WebGL', 'Buffer the points, and draw changed charts at a fixed, low rate', 'Move the socket to a worker', 'Reduce the number of charts'], answer: 1, explain: 'Drawing must not depend on arrival. A worker helps with parsing afterwards, but 500 draws per second would be wasted in any technology.' },
]" />

## Key takeaways

- Widgets **declare** data and one layer fetches it. This makes sharing, batching and pausing possible.
- Align time ranges so that equal questions are equal, and put the permission scope into the cache key.
- Send as many points as the screen has pixels. Min/max keeps every spike, averages hide them.
- Choose the renderer after downsampling, by counting elements.
- Separate arrival from drawing, and draw for human eyes, a few times per second.
- Every number has an age, and every widget can fail alone. Show both.
