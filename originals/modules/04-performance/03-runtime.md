# Runtime: main thread, workers & virtualization

> After this lesson you can predict when an interface will start to lag, choose between doing less, doing it later and doing it
> elsewhere, and keep a session responsive for eight hours.

## Why it matters

The board opens fast. Then 50 people join the workshop, and dragging a note feels like pulling it through mud. The profiler shows
no slow function. It shows 900 small ones per second: each cursor message updates a store, each update notifies subscribers, each
render takes 3 ms. Every piece is acceptable and the sum is not.

Loading is about the network. Runtime is about **one thread** that has to run your code, handle input, compute style and layout, and
produce a frame. That is a capacity problem, and you can calculate with it.

## The main thread is a queue with one server

Tasks arrive, wait and are executed one at a time. For any such system the wait depends on how busy it is. With random arrivals and
varying task lengths, a classic approximation (the M/M/1 queue) says:

> average wait = service time × utilization ÷ (1 − utilization)

With tasks of 10 ms on average:

| Main thread busy | Average wait before your click handler starts |
| --- | --- |
| 50% | 10 ms |
| 80% | 40 ms |
| 90% | 90 ms |
| 95% | 190 ms |

Your browser is not exactly this model, but the shape is right, and it is the same curve that you will meet in
[servers](/modules/09-reliability/02-failure-overload). Two lessons follow. **An 80% busy main thread is not "20% free"**; it is close
to the cliff. And **long tasks hurt twice**: they use capacity, and nothing can overtake them. A click that lands at the start of a
200 ms task waits 200 ms, whatever the average says. That is why tasks above 50 ms are called long.

You have three ways to relieve a queue: **less work**, **smaller pieces in a better order**, or **another worker**. Try them in that
order.

## Less work: batch to the frame

A screen shows 60 frames per second, so 16.7 ms each, of which roughly 10 ms are yours after the browser's own share. State can
change more often than the screen can show it. Any render between two frames is wasted.

At Corkboard's cap of 50 editors, if each sends its cursor position 20 times a second, you receive 49 × 20 = 980 messages per second,
or about 16 per frame. At 3 ms per render that is 49 ms of work for each 16.7 ms frame: impossible. One render per frame costs
3 ms, whatever the message rate:

```ts
/** Collects updates by key and applies the latest value of each, once per frame. */
export function frameBatcher<K, V>(apply: (batch: Map<K, V>) => void) {
  let pending = new Map<K, V>()
  let scheduled = 0
  return {
    push(key: K, value: V) {
      pending.set(key, value) // a newer value replaces an older one that was never shown
      scheduled ||= requestAnimationFrame(() => {
        scheduled = 0
        const batch = pending
        pending = new Map()
        apply(batch)
      })
    },
    cancel() {
      cancelAnimationFrame(scheduled)
      scheduled = 0
      pending.clear()
    },
  }
}
```

This works because a cursor position is **state**: only the last value counts. For **events**, where each one counts (chat messages,
ops), collect them in an array instead of overwriting. Animation frames also pause in background tabs, so an events queue needs a limit
or a timer as a second trigger.

## Smaller pieces: yield

Work that must run on the main thread and takes longer than a few milliseconds should give others a turn:

```ts
const pause: () => Promise<void> =
  'scheduler' in globalThis && 'yield' in (globalThis as any).scheduler
    ? () => (globalThis as any).scheduler.yield()
    : () => new Promise((resolve) => setTimeout(resolve, 0))

export async function processAll<T>(items: T[], work: (item: T) => void, signal?: AbortSignal, budgetMs = 8) {
  let deadline = performance.now() + budgetMs
  for (const item of items) {
    work(item)
    if (performance.now() >= deadline) {
      await pause()
      signal?.throwIfAborted() // the user typed another letter: this work is obsolete
      deadline = performance.now() + budgetMs
    }
  }
}
```

`scheduler.yield()` puts the continuation at the *front* of its priority level, so your work resumes before other queued tasks of the
same priority. `setTimeout` puts it at the back, and browsers raise nested timers to at least 4 ms. Not every browser has the former, so
keep the fallback.

Yielding costs total time and, more important, **atomicity**. Between two pieces the user can change the data that you are half-way
through. Work on a snapshot, or check a version before each piece. And in event handlers, change the UI first, yield, then do the rest.

`await fetch()` or `await Promise.resolve()` is not a yield in this sense. A resolved promise continues in a microtask, before the
browser gets a chance to handle input or paint.

## Another worker: what crossing the border costs

A Web Worker is a second server with its own queue. It has no DOM, and everything you send is copied by structured clone unless you
transfer it:

| Payload | Main thread cost | Notes |
| --- | --- | --- |
| Small messages | Negligible | The usual case |
| Large object graphs | Serialized on the sender, deserialized on the receiver | Can cost as much as the work you moved. Measure it |
| `ArrayBuffer`, `OffscreenCanvas` (transferred) | Close to zero, whatever the size | The sender loses access |
| `SharedArrayBuffer` | None | Needs cross-origin isolation headers, plus locks |

So a worker pays when the **computation is large compared with the data that crosses**: parsing, search indexing, diffing, image work,
syncing with IndexedDB. Do not send 50,000 objects back for the main thread to render. Keep the data in the worker and send the 30 rows
that are visible. That is a client-server architecture inside a tab, with its loading states and request ids.

<ArchDiagram
  title="A tab as a small distributed system"
  :nodes="[
    { id: 'net', label: 'Server events', icon: '📡', col: 1, row: 1, kind: 'external', note: 'Up to about a thousand messages per second on a full board.' },
    { id: 'input', label: 'User input', icon: '🖱️', col: 4, row: 1, kind: 'client', note: 'Must always win. Its wait is the input delay part of INP.' },
    { id: 'worker', label: 'Worker', icon: '⚙️', col: 1, row: 3, kind: 'service', note: 'Owns the full data set, the search index and persistence. Has no DOM access.' },
    { id: 'batch', label: 'Frame batcher', icon: '📬', col: 2.5, row: 3, kind: 'async', note: 'Keeps the latest value per key, and hands over one batch per frame.' },
    { id: 'main', label: 'Main thread', icon: '🧵', col: 4, row: 3, kind: 'service', note: 'One server, one queue. Handlers, rendering, style and layout all share it.' },
    { id: 'gpu', label: 'Compositor', icon: '🖼️', col: 4, row: 5, kind: 'edge', note: 'Moves finished layers on its own thread. That is why scrolling and transform animations can stay smooth while the main thread is busy.' },
  ]"
  :edges="[
    { from: 'net', to: 'worker', label: 'parse, index' },
    { from: 'worker', to: 'batch', label: 'changes', kind: 'async' },
    { from: 'batch', to: 'main', label: '1/frame' },
    { from: 'input', to: 'main', label: 'events' },
    { from: 'main', to: 'gpu', label: 'layers' },
  ]"
/>

## Rendering: make the cost depend on the viewport

A frame may need style, layout, paint and compositing. Changing `transform` or `opacity` on a promoted layer needs only the last one.
Changing `width` can need all four, for everything that depends on it. Two habits prevent most problems: do not read layout after
writing it in a loop (each read forces a new layout), and limit how far a change can spread with CSS `contain`.

For long content there are two levels:

**`content-visibility: auto`** lets the browser skip layout and paint for sections that are off screen. The elements still exist, so
find-in-page, anchors and accessibility continue to work. You have to give an estimated size (`contain-intrinsic-size`), or the scrollbar
jumps. It is two lines of CSS, so try it first for up to some thousands of elements.

**Virtualization** creates only the visible rows. In this module's [lab](/modules/04-performance/lab), on a desktop machine:

| | 5,000 rows, all rendered | 100,000 rows, all rendered | 100,000 rows, virtual |
| --- | --- | --- | --- |
| Elements | 15,040 | 300,042 | about 100 |
| First render | 160 to 330 ms | 5.9 s | 17 ms |
| Relayout on a width change | 62 to 106 ms | 1.4 to 1.9 s | under 1 ms |

Fixed heights need one division. Variable heights need an estimate, measurement, a data structure and scroll correction, and the lab
builds all of it. What you **lose** is easy to forget: find-in-page, select all, printing, position information for screen readers
(restore it with `aria-setsize` and `aria-posinset`), and focus when the focused row is removed. If users need Ctrl+F, provide your own
search. If the list has 200 rows, do nothing.

**When to leave the DOM.** Consider Canvas or WebGL when thousands of items are visible *at the same time* and most of them change in each
frame: maps, large charts, whiteboards zoomed out. You then rebuild hit testing, text editing, selection and accessibility yourself. A
common compromise draws the many on a canvas and puts DOM elements on top for the one being edited.

## Eight hours in one tab

Load tests end after 30 seconds. Real sessions last a working day, and slow leaks win. The usual sources: listeners and intervals
without cleanup, caches without a limit, detached DOM nodes held by a closure, subscriptions per *visited* board instead of per open
board.

Arithmetic again: a client that keeps 200 bytes for each of 5 ops per second collects 200 × 5 × 28,800 s = 28.8 MB in eight hours, and in
practice JavaScript objects take several times their serialized size. Give each cache a maximum, tie each subscription to an
`AbortSignal`, and run a soak test: open and close a board 100 times, force garbage collection, and compare heap snapshots. The expected
growth is about zero.

::: tip 🌉 Frontend bridge
`requestAnimationFrame` batching, yielding and virtualization have direct relatives on a server: **batching writes**, **cooperative
scheduling**, and **pagination**. Dropping cursor positions that nobody will see is **load shedding**. You know the techniques already.
The server versions only have different names.
:::

::: info 📌 Corkboard
Incoming ops are applied to the client store in `seq` order and rendered once per frame. Cursors use the latest-value batcher and
bypass the store altogether: they are ephemeral, and are moved with `transform` on their own layer. A typical board of ≈ 50 notes needs
no virtualization. At the cap of 5,000 notes, the client renders only the notes that intersect the viewport, and below a certain zoom
level it shows plain rectangles without text. The search index lives in a worker. The team stays with the DOM because notes contain
editable text and must be accessible.
:::

## Choosing

| Technique | Choose it when | Avoid it when |
| --- | --- | --- |
| Do less: finer subscriptions, memoization | Always first | – |
| Frame batching | Updates arrive faster than frames | Each update needs its own acknowledgement |
| Yielding | 50 to 500 ms of work tied to the DOM | It must be atomic |
| Worker | Heavy computation, little data crossing | The time goes into rendering |
| `content-visibility` | Long pages, up to thousands of elements | You need a precise scrollbar, or memory is the limit |
| Virtualization | Tens of thousands of rows, or heavy rows | Short lists, or pages that must be searched and printed |
| Canvas / WebGL | Thousands of moving visible objects | Forms, documents, anything with rich text |

## ▶ Walkthrough

<SequencePlayer
  title="A click during a burst of updates"
  :actors="[
    { id: 'net', label: 'Network', icon: '📡' },
    { id: 'work', label: 'Worker', icon: '⚙️' },
    { id: 'main', label: 'Main thread', icon: '🧵' },
    { id: 'user', label: 'User', icon: '🖱️' },
  ]"
  :steps="[
    { from: 'net', to: 'main', label: '300 ops at once', kind: 'event', say: 'First without any protection. A reconnect delivers 300 missed ops, and all of them are applied in one task.' },
    { from: 'user', to: 'main', label: 'click', say: 'Ten milliseconds later the user clicks. The task is running, and nothing can overtake it.' },
    { from: 'main', to: 'user', label: 'paint after 420 ms', kind: 'error', say: 'The click waits until all 300 ops are applied and rendered. The interaction takes 420 milliseconds, and INP for this visit is ruined.' },
    { label: 'now with a worker and yielding', over: ['net', 'user'], kind: 'note', say: 'The same burst again, in the improved design.' },
    { from: 'net', to: 'work', label: '300 ops at once', kind: 'event', say: 'The worker receives and parses the ops, and combines them: 300 ops touch only 40 different notes.' },
    { from: 'work', to: 'main', label: '40 changed notes', say: 'It sends the final state of those 40 notes. Little data crosses the border.' },
    { from: 'main', to: 'main', label: 'apply for 8 ms, yield', say: 'The main thread applies changes for eight milliseconds, then yields.' },
    { from: 'user', to: 'main', label: 'click', say: 'The user clicks at the same moment as before.' },
    { from: 'main', to: 'user', label: 'paint after 30 ms', kind: 'res', say: 'At the next yield the browser runs the click handler and paints. The user gets an answer after about 30 milliseconds.' },
    { from: 'main', to: 'main', label: 'resume the rest', say: 'Then the remaining changes are applied. The total work is slightly higher than before, and nobody notices.' },
  ]"
/>

## 🎬 Watch

<VideoEmbed id="cCOL7MC4Pl0" title="Jake Archibald on the web browser event loop, setTimeout, micro tasks, requestAnimationFrame, ..." author="JSConf" />

## Common pitfalls

::: warning Moving the wrong thing into a worker
If the profile shows style, layout and paint, a worker does not help: rendering stays on the main thread. Find out first which kind of
work is slow.
:::

::: warning Virtualizing a short list
200 rows with a virtualizer have worse accessibility, no find-in-page and more bugs, and save a few milliseconds. Set a threshold and
write it down.
:::

::: warning Debouncing what should be throttled
A debounce waits for silence. Under a steady stream of updates there is no silence, so the screen freezes while the data flows. Frame
batching shows the latest state at a constant rate.
:::

::: warning Testing with yesterday's data
Demo accounts have 12 notes. Generate the cap (5,000 notes, 50 editors) as a fixture, and profile with that and a throttled CPU.
:::

## Quiz

<Quiz :questions="[
  { q: 'A dashboard receives 600 price updates per second for 50 symbols. Rendering takes 4 ms. What do you do first?', options: ['Render in a worker for each symbol', 'Debounce the updates by 300 ms', 'Render the latest values once per frame', 'Ask the server to send fewer symbols'], answer: 2, explain: 'Only the latest price counts, so one render per frame is enough: 4 ms instead of 40 ms. A debounce would never fire under a constant stream.' },
  { q: 'The main thread is 90% busy with 10 ms tasks. A new feature raises that to 95%. What happens to the average wait?', options: ['It roughly doubles', 'It grows by about 5%', 'It stays the same', 'It becomes unlimited'], answer: 0, explain: '10 × 0.9/0.1 = 90 ms, and 10 × 0.95/0.05 = 190 ms. Near saturation, small additions have large effects.' },
  { q: 'Filtering 80,000 objects takes 300 ms. You move it to a worker and send all matching objects back. It is hardly better. Why?', options: ['Workers run at a lower priority level', 'Copying the results back costs main thread time', 'Workers cannot filter arrays efficiently', 'The browser limits workers to one CPU core'], answer: 1, explain: 'Structured clone deserializes the result on the main thread. Keep the data in the worker and send only the visible rows.' },
  { q: 'Users complain that Ctrl+F finds nothing in a list of 3,000 simple rows, which was recently virtualized. What fits best?', options: ['Increase overscan until most rows exist', 'Explain that browsers do not support it', 'Move the whole list to a canvas element', 'Render all rows with content-visibility: auto'], answer: 3, explain: 'With 3,000 simple rows, the browser can skip off-screen work itself, and find-in-page works. Virtualization was the wrong trade here.' },
  { q: 'You split a 400 ms import into pieces with yields. Now totals are sometimes wrong. What is the likely cause?', options: ['The scheduler runs the pieces out of order', 'Other tasks changed the data between pieces', 'Yielding loses precision in long calculations', 'The pieces run in parallel with each other'], answer: 1, explain: 'A yield lets other code run, so the operation is no longer atomic. Work on a snapshot, or compare a version before you commit the result.' },
]" />

## Key takeaways

- The main thread is **one server with a queue**. Waiting time explodes above roughly 80% utilization.
- Relieve it in this order: do less, do it in smaller pieces, do it elsewhere.
- Render state **once per frame**. Overwrite old values for state, keep every item for events.
- Workers pay when computation is large and the data that crosses is small.
- Virtualization ties cost to the viewport and gives up find-in-page, printing and simple accessibility. Try
  `content-visibility` first.
- Test at the documented cap and over a full working day.
