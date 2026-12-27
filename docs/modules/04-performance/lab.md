# Lab: virtualize 100,000 rows

> Render 100,000 rows of unknown height with about 100 DOM elements, keep the content still while heights are
> being discovered, and measure which costs disappear and which never existed.

## Goal

By the end you will have:

- Compared a naive list with a virtual one by element count, first render, relayout and frame gaps.
- Seen why **variable heights** turn a one-line formula into a data-structure problem.
- Benchmarked linear scan, prefix sums and a Fenwick tree at 100,000 rows.
- Read a scroll-anchoring function that prevents the classic "list jumps while I scroll up" bug.

<LabLink lab="04-virtual-list" />

## Architecture

```
 scrollTop, viewport ──▶ visibleRange() ──▶ { start, end } ──▶ create / remove rows
                              ▲                                      │ layout
                        OffsetIndex                                  ▼
                              ▲                                ResizeObserver
                              └── applyMeasurements() ◀── real heights ──┘
                                        │
                                        └──▶ shift scrollTop, before the browser paints
```

`src/offsets.ts` and `src/virtual.ts` know nothing about the DOM. They take numbers and return numbers, which is
why their 18 tests run in milliseconds. `src/app.ts` is the only file that touches layout.

## Step 1: run it

```bash
cd labs/04-virtual-list
npm test
npm run dev
```

Open the page and watch the meters. Then press **Auto-scroll**, and jump to row 50,000. Switch the renderer to
**Naive**, which is limited to 5,000 rows for the sake of your tab. Observed in Chrome on a desktop machine:

| | Virtual, 100,000 rows | Naive, 5,000 rows | Naive, cap raised to 100,000 |
| --- | --- | --- | --- |
| DOM elements on the page | 79 at the top, 103 while scrolling | 15,040 | 300,042 |
| First render, including layout | 17 ms | 160 to 330 ms | 5,888 ms |
| Relayout after a width change | under 1 ms | 62 to 106 ms | 1,357 to 1,892 ms |
| Frame gap p95 while auto-scrolling | 16.8 ms | 16.8 ms | not measured |

You can reproduce the relayout row in the console:

```js
const s = document.querySelector('#scroller')
s.style.width = '600px'
const t = performance.now(); s.offsetHeight; performance.now() - t
```

## Step 2: read the surprising row

**Scrolling the naive list was just as smooth.** Once 5,000 rows are laid out, scrolling moves already painted
tiles and hardly involves the main thread. If someone proposes virtualization because "scrolling is slow", profile
first: the cause is often a scroll handler, or a component that re-renders on each scroll event.

What the naive list does cost is everything that touches *all* rows: creating them, laying them out, laying them
out again when the width changes, matching styles, and memory. That cost grows with the size of the list, and a
mid-range phone multiplies it several times. The virtual list replaces it with a cost that depends on the size of
the *viewport*.

## Step 3: benchmark the lookup

With equal heights, the row at pixel `y` is `Math.floor(y / height)`. With variable heights you need the sum of all
heights above, and you learn heights only as rows are rendered. So the structure must be quick at two things that
pull in opposite directions: **looking up** and **updating**.

```bash
npm run bench
```

```
100,000 rows, mean time per operation

strategy             lookup  measure 1 row    one frame *
linear scan         52.7 µs       0.227 µs       117.8 µs
prefix sums        0.819 µs        34.3 µs       602.2 µs
Fenwick tree       0.204 µs       0.066 µs       0.777 µs

* 2 lookups + 20 newly measured rows. The whole frame budget at 60 fps is 16,667 µs.
```

## Read the results

**Prefix sums lose, although their lookup is fast.** Changing one height rewrites every total after it, 50,000 on
average, and a scroll frame measures about 20 rows. The Fenwick tree stores partial sums over blocks whose sizes are
powers of two. Both reading and writing touch at most 17 numbers, because 2^17 = 131,072 is the first power of two
above 100,000.

**And yet, does it matter?** The slowest strategy takes 0.6 ms of a 16.7 ms frame, or 3.6%, on this machine. On a
phone that is five times slower it is 18%, which is worth fixing. At 5,000 rows the prefix sums would cost about a
twentieth of that, and nobody would notice. Be able to say from which size the better structure pays.

**The interesting part is the anchor.** Every unmeasured row is assumed to be 62 px high. Scroll up after a jump to row
50,000, and rows that were never rendered enter from the top. If one turns out to be 107 px, everything below it moves
down 45 px, under the user's eyes. `applyMeasurements` notes which row is at the top edge, stores the new heights, and
returns how far that row moved, so the page can scroll by the same amount. It runs in a `ResizeObserver` callback, after
layout and **before paint**, so the correction is never visible.

This was checked with a script that scrolled up 150 times by 37 px from row 50,000 and compared where a visible row ended
up with where it should be. The largest error was 0.53 px.

The page also sets `overflow-anchor: none`. Browsers with built-in scroll anchoring would otherwise correct the same
shift a second time.

## Exercises

### 1. Keyboard navigation and position

Arrow keys should move focus from note to note. A screen reader should announce "12 of 100,000", although only about 20
rows exist.

::: details Solution
In `public/index.html`, change the scroller's `role="region"` to `role="feed"`, the ARIA pattern for a scrolling list of
articles. In `createRow`:

```ts
row.tabIndex = -1
row.setAttribute('aria-posinset', String(i + 1))
row.setAttribute('aria-setsize', String(TOTAL))
```

Then, in `virtualView`:

```ts
let active = 0
const focusRow = (i: number) => {
  active = Math.max(0, Math.min(i, index.count - 1))
  // Twice: the first pass creates the row and learns its real height, the second aligns it.
  for (let pass = 0; pass < 2; pass++) {
    scroller.scrollTop = scrollTopFor(index, active, scroller.clientHeight, scroller.scrollTop)
    render() // now, not in the next frame: the row must exist before it can take focus
    const sizes = [...rows].map(([i, el]) => ({ index: i, size: el.offsetHeight }))
    scroller.scrollTop += applyMeasurements(index, sizes, scroller.scrollTop)
    position()
  }
  rows.get(active)?.focus({ preventScroll: true })
}
const STEPS: Record<string, number> = { ArrowDown: 1, ArrowUp: -1, PageDown: 10, PageUp: -10, Home: -TOTAL, End: TOTAL }
scroller.addEventListener('keydown', (e) => {
  const step = STEPS[e.key]
  if (!step || e.ctrlKey || e.metaKey || e.altKey) return
  e.preventDefault()
  focusRow(active + step)
})
```

The second pass is not optional. With one pass, pressing End left the last row 223 px below the edge, because it was
aligned using its estimated height. Remember to remove the listener in `destroy`.

What you still do not have: find-in-page, select-all and printing see only the rendered rows. For those, offer your own
search and export, or do not virtualize.
:::

### 2. Sticky group headers

Show "Notes 4,901 to 5,000" at the top while that group is on screen, and let the next header push it away.

::: details Solution
`position: sticky` on a header *row* does not work here: the row is removed from the DOM once it is outside the window.
Use a single overlay instead. Before `#sizer`, add:

```html
<div id="sticky-slot"><div id="sticky" aria-hidden="true"></div></div>
```

```css
#sticky-slot { position: sticky; top: 0; height: 0; z-index: 1 } /* height 0: must not move the rows */
#sticky { position: absolute; inset: 0 0 auto; padding: 4px 14px; background: var(--card); border-bottom: 1px solid var(--line) }
```

With `const sticky = $('#sticky')` at the top of the file, add this at the end of `render()`:

```ts
const group = Math.floor(index.indexAt(scroller.scrollTop) / 100)
const next = Math.min((group + 1) * 100, index.count)
sticky.textContent = `Notes ${group * 100 + 1} to ${next}`
const push = index.offsetOf(next) - scroller.scrollTop - sticky.offsetHeight
sticky.style.transform = `translateY(${Math.min(0, push)}px)`
```

Reading `offsetHeight` after changing the text forces a layout in each frame. If a profile shows it, cache the height. Also,
"jump to row" now hides the start of the row behind the header, so subtract the header height from the target.
:::

### 3. Streaming appends

New notes arrive at the end, as in a log or a chat. If the user is at the bottom, follow. If not, do not move anything.

::: details Solution
The engine needs to grow. Appending to a Fenwick tree is O(log n), because the new node covers a block of rows that are all
known already. Make `count` writable in `FenwickOffsets` and add:

```ts
append(size: number) {
  const k = this.count + 1
  if (k >= this.#tree.length) {
    const grow = (old: Float64Array) => {
      const bigger = new Float64Array(k * 2)
      bigger.set(old)
      return bigger
    }
    this.#sizes = grow(this.#sizes)
    this.#tree = grow(this.#tree)
  }
  this.#sizes[k - 1] = size
  // Node k covers rows k - lowbit(k) up to k: the rows before the new one, plus the new one.
  this.#tree[k] = size + this.offsetOf(k - 1) - this.offsetOf(k - (k & -k))
  this.count = k
  if ((k & (k - 1)) === 0) this.#top = k // k is a power of two
}
```

In the view, decide **before** growing whether the user is at the end:

```ts
const append = (n: number) => {
  const pinned = scroller.scrollTop + scroller.clientHeight >= index.total - 4
  for (let k = 0; k < n; k++) index.append(ESTIMATE)
  sizer.style.height = `${index.total}px`
  if (pinned) {
    target = index.count - 1 // the ResizeObserver keeps re-aligning to it while rows are measured
    scroller.scrollTop = scrollTopFor(index, target, scroller.clientHeight, 0, 'start')
  }
  schedule()
}
```

Rows added below the viewport need no correction, so the "not at the bottom" case costs nothing. Adding rows at the *top*
(older chat messages) does move everything: insert, then scroll by the height you added, exactly like a measurement above
the anchor. When not following, show a "12 new" button rather than nothing.
:::

## Stretch goals

- **Pin the focused row.** Keep it in the DOM when it scrolls out, so that focus never has to fall back to the scroller.
- **A million rows.** At 62 px that is 62 million px, more than browsers support for one element (the limits differ, in the
  tens of millions). Map the scrollbar to a virtual height and work out what that does to small scroll steps.
- **`content-visibility: auto`** with `contain-intrinsic-size` on the naive list: measure first render and relayout again.
  How much of the gain do you get with two lines of CSS, and with find-in-page still working?

## What you practiced

- Turning a cost that grows with the data into one that grows with the viewport.
- Choosing a data structure by its *mix* of reads and writes, and checking whether the difference matters.
- Correcting layout after measuring and before painting.
- Measuring before believing: scrolling was never the problem.
