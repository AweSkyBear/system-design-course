# The delivery path: from origin to first paint

> After this lesson you can draw the path from DNS to first paint as a chain of round trips, remove links from that
> chain, and ship new versions without breaking the tabs that are already open.

## Why it matters

A page takes 3.8 seconds on a phone. The bundle is a reasonable 210 KB. The flame chart shows almost nothing: the browser is
*waiting*. HTML loads a script, the script loads a route chunk, the chunk requests the user, the user's id is needed for the
boards, and the first board's image appears at the end. Five links, each waiting for the previous one, at 150 ms or more
each. No minifier will fix that.

On a mobile network, **the number of sequential round trips matters more than the number of bytes**, up to a few hundred
kilobytes. At 1 MB/s and 150 ms round-trip time, one round trip costs as much as 150 KB. So you design the *shape* of the
loading sequence first and squeeze the files second.

## The path, with prices

<ArchDiagram
  title="From one distant origin to a short path"
  :nodes="[
    { id: 'web', label: 'Browser', icon: '🌐', col: 1, row: 2, kind: 'client', note: 'Discovers resources by reading HTML, then CSS, then by running JavaScript. Each level of discovery is a round trip.' },
    { id: 'cdn', label: 'CDN edge', icon: '🌍', col: 2.5, row: 2, kind: 'edge', at: 2, note: 'Ends TCP and TLS close to the user, serves immutable files, and keeps warm connections to the origin.' },
    { id: 'origin', label: 'Origin', icon: '🖥️', col: 4, row: 2, kind: 'service', note: 'Renders HTML. In stage 1 every handshake travels all the way here.' },
    { id: 'assets', label: 'Asset storage', icon: '🪣', col: 4, row: 3.5, kind: 'data', at: 2, note: 'Hashed files from this release and from earlier ones. Old files stay for as long as old tabs may ask for them.' },
    { id: 'tp', label: 'Third parties', icon: '🧩', col: 1, row: 3.5, kind: 'external', note: 'Another domain means another DNS lookup, another handshake, and somebody else deploying to your page.' },
  ]"
  :edges="[
    { from: 'web', to: 'origin', label: '4+ round trips', until: 1 },
    { from: 'web', to: 'cdn', label: 'short RTT', at: 2 },
    { from: 'cdn', to: 'origin', label: 'warm', at: 2 },
    { from: 'cdn', to: 'assets', label: 'on a miss', at: 2 },
    { from: 'web', to: 'tp', label: 'tags', kind: 'async' },
  ]"
  :stages="[
    { title: 'Distant origin', say: 'With 150 ms per round trip, DNS, TCP, TLS and the request take 600 ms before the server has done any work.' },
    { title: 'Edge in between', say: 'Handshakes end at a nearby edge, static files never reach the origin, and dynamic requests reuse a warm connection.' },
  ]"
/>

| Phase | Round trips on a new connection | How to reduce it |
| --- | --- | --- |
| DNS | 0 to 1 | Fewer domains |
| TCP + TLS 1.3 | 2 | HTTP/3 combines them into 1; resumption can save more |
| Request → first byte | 1 + server time | CDN caching, streaming, faster queries |
| Critical CSS and JavaScript | 1 per level of discovery | A flat graph, hints in the HTML |
| Data | 1 per dependent request | Preload, aggregate in a [BFF](/modules/05-apis-realtime/02-bff-gateway), render on the server |

A CDN helps even if nothing is cacheable. Suppose the user is 20 ms from the edge and 150 ms from the origin. Directly, a new
connection needs 4 × 150 = 600 ms before the server's first byte. Through the edge it needs 3 × 20 + 20 for the client side
plus one trip on a warm connection to the origin (about 130 ms): **210 ms**, with the same uncached response.

**TTFB** collects everything on the first three rows, plus redirects. `example.com` → `www.example.com` → `/en/` spends two
additional round trips, and the first of them may need a new connection. It is the cheapest 300 ms you will ever find.

## Telling the browser earlier

A browser can only request what it has discovered. Hints move discovery forward:

| Hint | Says | Use it for | How it goes wrong |
| --- | --- | --- | --- |
| `preconnect` | Open this connection now | One or two critical other origins | Six of them compete with the real work |
| `preload` | Fetch this now, I will need it | Fonts, an LCP image that is set in CSS, critical data | Everything is "critical", so nothing is |
| `modulepreload` | Fetch and parse this module | The dependency chain of your entry | Wrong list after a build change |
| `fetchpriority="high"` | This one before its peers | The LCP image | Used on several images |
| `prefetch`, speculation rules | The next page, probably | Likely navigations | Wasted data, server load, side effects in GET |
| **103 Early Hints** | Hints before the HTML is ready | Pages with slow server work | Support varies by browser and CDN |

103 is interesting as architecture. While the origin spends 300 ms on rendering, the edge can already send the list of critical
files, so server think time and download time overlap. It only pays if think time is significant. If your HTML comes from the
edge in 20 ms, it does nothing. Browsers also differ in which hints they act on: Safari supports preconnect, but not preload.

Each hint takes bandwidth from something else. Add one, measure, and remove it if LCP does not move.

## Splitting code without building a waterfall

Splitting reduces bytes and adds links. The trick is to get the first without the second.

- **By route**: always. The router knows the route before the chunk is loaded, so it can start the chunk **and the data at the
  same time**. A framework that fetches data inside the component after loading it turns two parallel requests into a chain.
- **By interaction**: editors, pickers, export dialogs. Load on intent (hover, focus), so that the click finds it ready.
- **Vendor chunk**: framework code that changes rarely gets its own hash, so a normal release does not invalidate it.
- **Not by component.** 80 chunks of 3 KB compress worse than a few large ones and create discovery chains. A minimum of about
  20 KB per chunk is a reasonable starting point to test.

The arithmetic for a route with a 60 KB chunk and a 100 ms API, at 150 ms RTT and 1 MB/s: in sequence, 150 + 60 + 150 + 100 =
460 ms. In parallel, max(210, 250) = **250 ms**. No byte was saved.

## Caching and the deploy

Two rules cover most of it:

```
/assets/app.3f9a1c.js    Cache-Control: public, max-age=31536000, immutable
/  and other HTML        Cache-Control: no-cache          (store it, but revalidate each time)
```

The name of a hashed file changes with its content, so it can be cached forever. The HTML is the pointer to the current set, so
it must be checked. Reverse the two, and you have users stuck on an old version with no way to reach them.

**Version skew** is the consequence that people discover in production. Someone opens the app at 9:00. You deploy at 10:00, and
the pipeline replaces the assets folder. At 10:05 they open a dialog, and `import('./dialog.a81b.js')` returns 404. In some
setups it returns your *index page* with status 200, and the error is a MIME type or a syntax error. This is not a rare race. With
10 deploys a day and tabs that stay open for hours, a fixed share of your users is always on an old version.

Design for it in this order:

1. **Keep old assets.** Upload new files next to the old ones and delete by age, for example after 30 days. Storage costs
   almost nothing: 10 deploys × 30 days × 5 MB = 1.5 GB. This solves most of the problem.
2. **Return a real 404** for missing assets, never the HTML fallback.
3. **Recover** from what remains: reload once, and never in a loop.
4. **Tell long-lived tabs** that a new version exists, and update at a calm moment such as a navigation.
5. **Keep the API compatible** with yesterday's client, which matters more than the chunks. See
   [API styles & contracts that evolve](/modules/05-apis-realtime/01-api-contracts).

```ts
const KEY = 'chunk-reload-at'

/** Wrap dynamic imports: a missing chunk usually means that this tab is older than the deploy. */
export async function loadChunk<T>(load: () => Promise<T>, now = Date.now()): Promise<T> {
  try {
    return await load()
  } catch (error) {
    const last = Number(sessionStorage.getItem(KEY) ?? 0)
    if (navigator.onLine && now - last > 60_000) { // at most one reload per minute
      sessionStorage.setItem(KEY, String(now))
      location.reload()
      return new Promise<never>(() => {}) // the page is going away: show no error state
    }
    throw error // offline, or the reload did not help: let the error boundary handle it
  }
}
```

A reload throws away unsaved input. Use this at route changes, and for dialogs inside an editor save the draft first.

## Compression, images and fonts

- **Text.** Compress static files at build time with Brotli at its highest level, because the cost is paid once. Compress dynamic
  responses at a moderate level: the last few percent of size cost more CPU time than they save in transfer.
- **Images.** On most content pages they are the LCP element *and* the largest share of bytes. Three decisions matter: the right
  **dimensions** (`srcset` and `sizes`: an image twice too wide and twice too high has four times the pixels), a modern **format**,
  and **no lazy loading for the LCP image**. Explicit `width` and `height` protect CLS. Resizing belongs in an image service
  behind the CDN, described in [Object storage, uploads & CDNs](/modules/06-building-blocks/04-blobs-cdn).
- **Fonts.** Host them yourself, which saves a connection to another origin. Use WOFF2, a subset, and preload at most one or two.
  `font-display: swap` shows text at once and may shift the layout, so adjust the fallback font's metrics (`size-adjust`).

## Third-party scripts

A third-party tag is a deployment pipeline into your page that you do not control. It costs a connection, bytes, main thread time
and trust. Treat it as a dependency: an owner, a price, a review date.

Load it late, load it on interaction where possible (a static image that becomes a video player), and set a content security
policy. For analytics, consider sending events to your own endpoint and forwarding them on the server. That removes the script
from the browser, and gives you a service to operate.

One test is worth automating: **block every third-party domain and load the page.** If it does not render, you have made their
availability your own.

::: tip 🌉 Frontend bridge
`Promise.all` against `await` in a loop: you spot it in code review at once. A loading sequence contains the same bug, only spread
over HTML, CSS, a router and an API, so nobody sees it in one place. The network panel's waterfall *is* the review of that code.
Look for staircases.
:::

::: info 📌 Corkboard
The HTML shell of the board view is static and comes from the edge. It contains `modulepreload` for the entry and its direct
dependencies, plus a preload for `GET /boards/:id`, so the bundle and the ≈ 50 KB snapshot travel in parallel. Tabs stay open
all day, which makes skew the normal case. Assets are therefore kept for 30 days. Since offline edits may arrive after 7 days, the
server has to accept ops from any client released in at least the last week. A new version is applied on the next board switch,
and never during a drag.
:::

## Choosing

| Problem | First move | Later, if still needed |
| --- | --- | --- |
| High TTFB, HTML shareable | Cache HTML at the edge | Revalidate in the background |
| High TTFB, HTML private | Stream the shell, fix slow queries | 103 Early Hints, more regions |
| Late LCP image | Put it in the HTML, set its priority | Preload, image service |
| Staircase of requests | Start data with the route chunk | Aggregate on the server |
| Large bundle | Split by route, remove a dependency | Split by interaction |
| Errors after each deploy | Keep old assets | Reload once, version banner |

Do not start with a service worker for speed. It adds a second cache with its own invalidation and can pin users to a broken version.
It is worth it when you need offline support, as in [Offline-first & sync engines](/modules/03-client-data/04-offline-sync).

## ▶ Walkthrough

<SequencePlayer
  title="A deploy while a tab is open"
  :actors="[
    { id: 'user', label: 'Open tab (v1)', icon: '🌐' },
    { id: 'cdn', label: 'CDN edge', icon: '🌍' },
    { id: 'store', label: 'Asset storage', icon: '🪣' },
    { id: 'ci', label: 'Pipeline', icon: '🚚' },
  ]"
  :steps="[
    { from: 'user', to: 'cdn', label: 'GET / → v1', say: 'At nine o\'clock someone opens the app. The HTML points to version one of the bundle.' },
    { from: 'ci', to: 'store', label: 'upload v2 files', say: 'At ten, version two is deployed. The new files are uploaded first, next to the old ones.' },
    { from: 'ci', to: 'cdn', label: 'switch HTML to v2', say: 'Only then does the HTML change. In the opposite order, new visitors would ask for files that do not exist yet.' },
    { from: 'user', to: 'cdn', label: 'import dialog.a81b.js', say: 'The open tab is still version one. The user opens a dialog, which loads a chunk of version one.' },
    { from: 'cdn', to: 'store', label: 'miss, fetch', say: 'The edge does not have that chunk, so it asks the storage.' },
    { from: 'store', to: 'user', label: 'v1 chunk still exists', kind: 'res', say: 'The old file is still there. The dialog opens, and the user notices nothing.' },
    { label: '30 days later: old files deleted', over: ['cdn', 'ci'], kind: 'note', say: 'A cleanup job removes assets that belonged to releases older than thirty days.' },
    { from: 'user', to: 'cdn', label: 'import export.77c0.js', say: 'A tab that survived even longer asks for a chunk that is gone.' },
    { from: 'cdn', to: 'user', label: '404, not index.html', kind: 'error', say: 'It gets an honest 404, and not the HTML page with status 200, so the client can recognize what happened.' },
    { from: 'user', to: 'user', label: 'save draft, reload once', say: 'The loader saves the draft, remembers that it reloaded, and reloads one time.' },
    { from: 'cdn', to: 'user', label: 'HTML → v2', kind: 'res', say: 'Because HTML is always revalidated, the reload gets version two. If it failed again, the user would see an error message and not an endless loop.' },
  ]"
/>

## 🎬 Watch

<VideoEmbed id="a-sBfyiXysI" title="HTTP/1 to HTTP/2 to HTTP/3" author="ByteByteGo" />

<VideoEmbed id="RI9np1LWzqw" title="What Is A CDN? How Does It Work?" author="ByteByteGo" />

## Common pitfalls

::: warning Preloading ten things
Preloaded files compete with the CSS and the LCP image for a connection that is still ramping up. The usual result is a page that
gets slower while its audit gets greener. Two or three is plenty.
:::

::: warning Lazy-loading the hero image
A blanket `loading="lazy"` delays the LCP image until layout is known. Images in the first viewport should be eager, and one of
them should have high priority.
:::

::: warning Trusting repeat visits
"It's cached" is true for a smaller share of visits than teams assume: new users, evicted caches, private windows, and each release
that changes the hash of everything. Budget for the cold visit.
:::

::: warning Purging everything on each deploy
A full CDN purge sends the whole world to your origin at the same moment. With hashed names you need no purge at all, or only one
for the HTML.
:::

## Quiz

<Quiz :questions="[
  { q: 'At 150 ms RTT and 1 MB/s, which change helps first paint most?', options: ['Shrink the script from 250 to 170 KB', 'Remove one redirect and one chained request', 'Raise Brotli from level 9 to level 11', 'Move the 40 KB of CSS into three files'], answer: 1, explain: 'Two round trips are 300 ms. Eighty kilobytes are about 80 ms of transfer plus some CPU time. Chains cost more than bytes at this size.' },
  { q: 'After each deploy, a burst of chunk load errors comes from tabs that were already open. What is the best first fix?', options: ['Show a modal that forces a reload', 'Cache the HTML for one more hour', 'Keep the files of earlier releases', 'Merge all of the chunks into one'], answer: 2, explain: 'Old tabs ask for old files. If these still exist, nothing breaks. Caching HTML for longer makes the mismatch worse.' },
  { q: 'Your API responses cannot be cached and users are far from the origin. Is a CDN still useful?', options: ['No, a CDN helps only with static files', 'No, it adds one more hop to each request', 'Yes, but only when the HTML is public', 'Yes, handshakes end near the user'], answer: 3, explain: 'Connection setup takes several round trips. Ending them 20 ms away and reusing a warm connection to the origin saves most of that time.' },
  { q: 'When are 103 Early Hints worth the effort?', options: ['The server needs 300 ms to produce the HTML', 'The HTML is served from the edge cache in 20 ms', 'The page has no render-blocking resources', 'All the visitors have a warm browser cache'], answer: 0, explain: 'They fill server think time with useful downloads. Without think time there is nothing to fill.' },
  { q: 'A route loads its chunk (210 ms) and then its data (250 ms). What do you change?', options: ['Cache the data in the browser for one day', 'Put the data into the chunk at build time', 'Let the router start both at the same time', 'Split the chunk so that it loads faster'], answer: 2, explain: 'Neither depends on the other: the URL already says which data is needed. Parallel loading takes 250 ms instead of 460 ms.' },
]" />

## Key takeaways

- Count **sequential round trips** first and bytes second. At 150 ms and 1 MB/s, one round trip is worth 150 KB.
- A CDN shortens handshakes even for responses that cannot be cached.
- Hints move discovery forward and take bandwidth from something else, so use few and measure each.
- Split by route and by interaction, and start code and data **together**.
- Hashed assets are immutable, HTML is always revalidated, and **old assets outlive the deploy**.
- Every third-party script needs an owner, a price, and a page that works without it.
