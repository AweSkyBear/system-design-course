# Rendering: CSR, SSR, SSG, streaming & islands

> After this lesson you can choose a rendering strategy for each route from its data, its audience and its
> cacheability, and say what the choice costs in server capacity, JavaScript and failure modes.

## Why it matters

A team moves its whole product to server rendering "for performance". Marketing pages get faster. The logged-in
dashboard gets *worse*: every page view now runs on a server, time to first byte (TTFB) grows from 80 ms to 600
ms because the HTML waits for the slowest query, buttons are visible for a second before they respond, and the
hosting bill is a multiple of what it was. Nobody made a mistake in the code. The mistake was choosing one
strategy for the application instead of one per route.

The acronyms make this look like a menu of eight products. It is easier as two questions: **where and when is the
HTML produced**, and **how much JavaScript has to run before the page works**?

## Two axes, not eight products

| Strategy | HTML produced | JavaScript the browser must run | Shared cache can hold the HTML |
| --- | --- | --- | --- |
| **CSR** (client-side rendering) | In the browser | All of it, before anything appears | The empty shell, forever |
| **SSG** (static generation) | At build time | All of it, to hydrate | Yes |
| **ISR / revalidation** | At build or first request, then refreshed | All of it, to hydrate | Yes, with a staleness bound |
| **SSR** | Per request, sent when complete | All of it, to hydrate | Only if identical for many users |
| **Streaming SSR** | Per request, sent in pieces | All of it, hydrated in pieces | Same as SSR |
| **Islands** | Any of the above | Only the interactive parts | Depends on the HTML source |
| **Server components** | On the server, build or request time | Client components plus the framework runtime | Depends on the route |
| **Resumability** | On the server | A tiny loader, then code per interaction | Depends on the HTML source |

The first five rows differ on axis one. The last three are about axis two and **combine** with the first five:
an islands page can be static or per-request. Two terms are often confused. Server components are not SSR: SSR
turns components into HTML *and* ships them again to hydrate, while a server component's code never reaches the
browser, only its output does. And resumability is not faster hydration: the server serializes listeners and state
into the HTML, so the browser continues where the server stopped instead of re-running components.

## What the position does to the metrics

Work through one page on one connection: 150 ms round trip, 1 MB/s, a new connection (DNS, TCP and TLS 1.3, about
3 round trips = 450 ms), 300 KB of compressed JavaScript that takes 300 ms of CPU to evaluate and run, 50 KB of
HTML, and a query that takes 100 ms. Painting takes 50 ms.

| Step | CSR | SSR | Static from a CDN |
| --- | --- | --- | --- |
| Connect | 450 | 450 | 450 |
| HTML round trip | 150 | 150 | 150 |
| Server work before first byte | 0 | 100 query + 30 render | 0 |
| HTML transfer | ~0 | 50 | 50 |
| Load JavaScript, then run it | 450 + 300 | (after first paint) | (after first paint) |
| API round trip | 150 + 100 | – | – |
| Paint | 50 | 50 | 50 |
| **Content visible** | **1,650 ms** | **830 ms** | **700 ms** |
| **Interactive** | 1,650 ms | ≈ 1,480 ms | ≈ 1,350 ms |

The interactive row assumes the browser discovers the script with the first HTML bytes: 730 ms for SSR, plus 450
to load it, plus 300 to hydrate. Three conclusions hold well beyond this example:

1. **CSR's problem is the chain, not the browser.** HTML, then code, then data, each a round trip behind the last.
   Preloading the data from the HTML removes 250 ms without any server rendering.
2. **SSR moves the paint, not the work.** The JavaScript is the same. Between 830 and 1,480 ms the page looks ready
   and is not, and hydration is a long task that hurts INP (Interaction to Next Paint) if someone taps during it.
3. **SSR puts your backend inside TTFB.** A 100 ms query was invisible there. A 900 ms query delays every pixel.
   Streaming fixes exactly this: send the shell at once, then each section when its data is ready.

## The server cost nobody estimated

Per-request rendering is CPU work, and Node runs it on one thread per process. The estimate is one multiplication:

> cores needed = page views per second at peak × CPU seconds per render ÷ target utilization

At 580 page views/s and 40 ms of CPU per render: 580 × 0.04 = 23.2 cores fully busy. Aim for 60% utilization so
that queues stay short, and you need **39 cores**. The CSR version of the same route needs a CDN and no cores.

If the HTML is shareable and a cache absorbs 95% of requests, the render tier sees 29/s, which is 1.2 busy cores.
So the question that decides the bill is not "SSR or not" but **"can two users receive the same bytes?"**

SSG has its own arithmetic. 100,000 pages at 50 ms each is 5,000 seconds, or 83 minutes on one worker, for
*every* build. That is the case for revalidation: build the popular 1,000 pages, generate the rest on first request,
and refresh each when its data changes. The price is a window in which some visitors see the old version, plus the
need for something to trigger the refresh. It is the same invalidation problem as in
[Caching across the whole stack](/modules/06-building-blocks/02-caching).

## Personalization without losing the cache

Most "dynamic" pages are 95% the same for everyone. The avatar in the header makes the whole response private and
drops the hit rate to zero. Split the page into a shared **shell** and personal **holes**:

<ArchDiagram
  title="Static shell, dynamic holes"
  :nodes="[
    { id: 'web', label: 'Browser', icon: '🌐', col: 2, row: 1, kind: 'client', note: 'Paints the cached shell first, then fills the reserved spaces for the personal parts.' },
    { id: 'cdn', label: 'CDN / edge', icon: '🌍', col: 2, row: 2, kind: 'edge', note: 'In stage 1 it can only pass requests through. In stage 2 it answers most HTML requests itself.' },
    { id: 'ssr', label: 'Renderer', icon: '🖥️', col: 2, row: 3, kind: 'service', note: 'Runs components on a server. Its load is the cache miss rate multiplied by the traffic.' },
    { id: 'hole', label: 'Personal API', icon: '👤', col: 4, row: 2.5, kind: 'service', at: 2, note: 'Returns the small part that depends on the session. Marked private and never stored in a shared cache.' },
    { id: 'db', label: 'Content store', icon: '🐘', col: 2, row: 4, kind: 'data', note: 'The source of truth. A change here must purge or revalidate the shell.' },
  ]"
  :edges="[
    { from: 'web', to: 'cdn', label: 'GET /pricing' },
    { from: 'cdn', to: 'ssr', label: 'every request', until: 1 },
    { from: 'cdn', to: 'ssr', label: 'misses only', at: 2 },
    { from: 'ssr', to: 'db', label: 'query' },
    { from: 'web', to: 'hole', label: 'with cookie', at: 2 },
  ]"
  :stages="[
    { title: 'Personalized HTML', say: 'The HTML contains the user name, so no shared cache may store it. Every view reaches the renderer, and TTFB includes its queries.' },
    { title: 'Shell plus holes', say: 'The shell is identical for everyone and is served from the edge. The personal part arrives separately, into space reserved for it. If it fails, the page still works.' },
  ]"
/>

The holes can be filled by a client fetch (simple, one extra round trip) or streamed by a server that sends the
cached shell and appends the rest to the same response (partial prerendering is one framework's name for it).

Some variation does not need holes. Language, country or an A/B bucket has a handful of values: put them in the
cache key. **Watch the multiplication**: 10 languages × 5 countries × 4 experiment arms is 200 copies of each page,
and a page viewed 200 times per TTL now gets about one view per copy, so almost every view is a miss.

::: tip 🌉 Frontend bridge
This is the same reasoning as memoization. A memoized component re-renders when any prop changes, so you keep the
fast-changing prop out of the expensive component. A cached page is "memoized" by its cache key. Keep the user id
out of the expensive part.
:::

::: info 📌 Corkboard
Three routes, three answers. **Marketing pages** are static and served from the CDN. The **board list** is
rendered on the server as a shell, with the user's boards as a hole. The **board view** is a client-rendered SPA:
it is private, not indexed, open for an hour at a time and useless without JavaScript. At 580 board opens/s peak,
server rendering it would need about 39 cores to produce HTML that a live, optimistic client store replaces within
seconds. We spend the effort on the chain instead: the HTML preloads the 50 KB snapshot next to the bundle, to stay
within the 2.5 s LCP goal. We would reconsider if public, shareable boards became a source of traffic.
:::

## Failure modes

| Strategy | How it fails | What to design in advance |
| --- | --- | --- |
| CSR | A bundle fails to load or throws: blank page | Error boundary, a static fallback in the HTML, chunk retry |
| SSG / ISR | Data is wrong or old, and looks perfectly healthy | An age shown or monitored per page, a purge path |
| SSR | Renderer overload: *no* page at all | Timeouts per query, a cached stale copy, falling back to CSR |
| Streaming SSR | An error after the first byte: status 200 is already sent | Per-section error UI, decide redirects and 404s before flushing |
| Any hydration | Server and client output differ: a flash or a full re-render | No clock, locale or random values during render |

SSR also changes your security model. Module-level state that was private to one tab in the browser is shared by all
users of a server process. A store created at module scope can show one customer's data to another. Create state per
request.

**SEO, without the myths.** Google renders JavaScript, but as a later step than reading the HTML, so discovery can
lag. Many other crawlers, and most bots that build link previews, do not run it. Status codes, canonical URLs and
meta tags belong in the first response. There is no ranking bonus for SSR as a technique. For a page behind a login,
SEO is no argument at all.

## Choosing

Ask, in order: Is the page public? Can many users share the bytes? How stale may it be? How much of it is
interactive?

| Option | Choose it when | Avoid it when |
| --- | --- | --- |
| CSR | Private, long-lived, highly interactive: editors, consoles | First visits matter, or previews and crawlers do |
| SSG | Content changes by deploy: docs, marketing | Many thousands of pages, or minutes-fresh data |
| ISR / revalidation | Large catalogs that tolerate bounded staleness | Wrong data is costly: stock at checkout, prices in a cart |
| Streaming SSR | Per-request data with one slow part | Everything depends on the slow part anyway |
| Islands | Mostly content with a few widgets | The widgets share a lot of state: you rebuild an SPA in pieces |
| Server components | Heavy render-only code (markdown, charts to SVG), data close to the server | The team does not want to run servers, or the app is mostly client state |
| Resumability | Very interactive public pages on slow devices | You need a mature ecosystem more than startup time |

The cost of mixing is real: two strategies mean two mental models, two sets of failure alerts and navigation between
them. Two or three per product is normal. Six is a museum.

## ▶ Walkthrough

<SequencePlayer
  title="Streaming SSR with a cached shell"
  :actors="[
    { id: 'web', label: 'Browser', icon: '🌐' },
    { id: 'edge', label: 'Edge', icon: '🌍' },
    { id: 'ssr', label: 'Renderer', icon: '🖥️' },
    { id: 'api', label: 'Data APIs', icon: '📦' },
  ]"
  :steps="[
    { from: 'web', to: 'edge', label: 'GET /boards', say: 'A returning user opens their board list. The request carries a session cookie.' },
    { from: 'edge', to: 'web', label: 'cached shell', kind: 'res', say: 'The edge flushes the shared shell at once: header, layout, styles and skeletons. It is the same for every user, so it needed no rendering.' },
    { from: 'web', to: 'web', label: 'first paint', say: 'The browser paints and starts downloading the script, while the response is still open.' },
    { from: 'edge', to: 'ssr', label: 'render the holes', say: 'At the same time the edge asks the renderer for the personal parts only.' },
    { from: 'ssr', to: 'api', label: 'boards, activity', say: 'The renderer starts both queries in parallel. Running them one after the other would add their latencies.' },
    { from: 'api', to: 'ssr', label: 'boards: 60 ms', kind: 'res', say: 'The board list is ready first.' },
    { from: 'ssr', to: 'web', label: 'HTML for the list', kind: 'res', say: 'It is streamed immediately and replaces its skeleton. It does not wait for the slower query.' },
    { from: 'web', to: 'web', label: 'hydrate the list', say: 'The list becomes interactive on its own. Hydrating in pieces keeps each task short.' },
    { from: 'api', to: 'ssr', label: 'activity: timeout', kind: 'error', say: 'The activity service is slow today and exceeds its budget of 800 milliseconds.' },
    { from: 'ssr', to: 'web', label: 'fallback for activity', kind: 'res', say: 'The status line was sent long ago, so a 500 is impossible. The renderer sends a fallback for that section and closes the stream.' },
    { label: 'one slow part, not a slow page', over: ['web', 'api'], kind: 'note', say: 'With classic SSR, the whole page would have waited 800 milliseconds. Here, one section is degraded.' },
  ]"
/>

## Common pitfalls

::: warning Judging SSR by first paint
A synthetic test rewards early pixels. Users notice taps that do nothing. Measure INP and the gap between LCP and
hydration on real, mid-range devices.
:::

::: warning Sequential awaits in the server render
A waterfall on the server is a waterfall. Parent fetches, then child fetches, then grandchild: it is quicker than
over a phone network, but it all sits inside TTFB. Start independent queries together.
:::

::: warning Shipping the data twice
SSR usually embeds the serialized data next to the HTML it produced, so that hydration can reuse it. A 300 KB API
response becomes 300 KB of extra document. Select only the fields the page renders.
:::

::: warning Setting a cookie on a cacheable page
Middleware that refreshes a session on every response adds `Set-Cookie`, and many CDNs then refuse to cache the
page. The hit rate falls to zero with no error anywhere. Alert on hit rate per route.
:::

## Quiz

<Quiz :questions="[
  { q: 'A public product page has 200,000 items, prices change hourly, and 95% of the HTML is the same for everyone. What do you pick?', options: ['CSR, because prices are dynamic data', 'Full SSG on every price change', 'Revalidated pages, with the personal parts as holes', 'SSR per request, with no shared caching'], answer: 2, explain: 'The bytes are shareable and bounded staleness is acceptable, so cache them. 200,000 pages per build would take hours, and uncached SSR pays CPU for identical output.' },
  { q: 'After a move from CSR to SSR, LCP improves by 800 ms but users complain that buttons do nothing. What is the likely cause?', options: ['The CDN is caching stale HTML pages', 'Content now paints before hydration completes', 'The API got slower under the new load', 'The browser blocks events during paint'], answer: 1, explain: 'The same JavaScript still has to load and run. SSR widened the gap between visible and interactive. Ship less JavaScript or hydrate in pieces.' },
  { q: 'Peak traffic is 1,000 page views/s, a render takes 30 ms of CPU, and you want 60% utilization. How many cores with a 90% shared-cache hit rate?', options: ['About 5', 'About 18', 'About 30', 'About 50'], answer: 0, explain: 'Misses: 100/s × 0.03 s = 3 busy cores, divided by 0.6 = 5. Without the cache it would be 50.' },
  { q: 'You stream a page and the main query then reports that the item does not exist. What went wrong in the design?', options: ['Streaming cannot be used with databases', 'The skeleton should have been larger', 'The query needed a longer timeout', 'The status was sent before the 404 was known'], answer: 3, explain: 'Once the first byte is out, the status is fixed at 200. Resolve existence, permission and redirects before the first flush, then stream the rest.' },
  { q: 'When is client-side rendering the stronger choice?', options: ['A news article shared on social media', 'A private editor kept open for an hour', 'A documentation site with a search box', 'A landing page for a paid campaign'], answer: 1, explain: 'It is private, long-lived and useless without JavaScript, so server HTML adds cost for a paint that matters once per session.' },
]" />

## Key takeaways

- Place each strategy on two axes: **where the HTML is produced** and **how much JavaScript must run**.
- Decide **per route**: public or private, shareable or not, tolerated staleness, share of interactive content.
- SSR moves the first paint earlier; it does not remove JavaScript, and it puts your backend inside TTFB.
- Render cost is traffic × CPU per render ÷ utilization. A shared-cache hit rate changes it by an order of magnitude.
- Keep personal data out of the shell: a **static shell with dynamic holes** keeps the page cacheable.
- After the first streamed byte the status code is final, so decide 404s, redirects and permissions first.
