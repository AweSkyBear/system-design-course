# Lab 04 · 100,000 rows

**Goal.** Build intuition for list virtualization: an engine in pure TypeScript, a page that compares it with
the naive approach, and a benchmark of the data structures behind it. Full guide:
`docs/modules/04-performance/lab.md`.

## Run it

```bash
npm test
npm run dev        # http://127.0.0.1:3000 (override with PORT)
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

Timings vary by machine. The order of magnitude and the ranking should not.

## Code tour

| File | Role |
| --- | --- |
| `src/offsets.ts` | Row ↔ pixel lookups: fixed height, linear scan, prefix sums, Fenwick tree |
| `src/virtual.ts` | Visible range, scroll-to-row, and anchoring when measured heights differ from estimates |
| `src/data.ts` | Deterministic notes of varying length |
| `src/app.ts` | DOM: row recycling window, `ResizeObserver`, meters |
| `src/bench.ts` | The table above |

## Exercises

1. Arrow-key navigation with `aria-setsize` and `aria-posinset`.
2. Sticky group headers.
3. Appending rows at the end without scroll jumps.

<details><summary>Solutions</summary>

Worked through, with code, in `docs/modules/04-performance/lab.md`. In short: (1) render and measure the target
row synchronously, then focus it; (2) one overlay element computed from `indexAt(scrollTop)`, because a sticky
row that is not rendered cannot stick; (3) `FenwickOffsets.append()` in O(log n), and follow the end only if the
user was already there.

</details>

## Troubleshooting

* **`EADDRINUSE`**: another lab is using port 3000. Set `PORT`.
* **"Worst gap" is about 80 ms right after loading.** That is page start-up. It leaves the 120-frame window
  after two seconds.
* **Frame gaps near 8 ms or 7 ms** mean a 120 Hz or 144 Hz screen. Browsers also slow frames in background tabs.
