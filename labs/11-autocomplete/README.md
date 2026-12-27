# Lab 11 — Production-grade autocomplete

**Goal.** An autocomplete whose behaviour lives in a pure state machine: `(state, event) -> [state, effects]`.
Race conditions, IME input, retries and caching become table entries you can test without a browser or a clock.

Full instructions: `docs/modules/11-frontend-cases/lab.md`.

## Run it

Node 24+, no dependencies to install in this folder (`npm install` once in the course root).

```bash
npm test             # 28 tests
npm run typecheck
npm run simulate     # one typist against seven designs, in virtual time
npm run dev          # http://localhost:3000 (PORT=4000 npm run dev for another port)
```

First table of the simulation:

```
typing "mug" (< is Backspace), one key every 120 ms
                         requests  aborted   cached    wrong    final     wait
naive                           3        0        0        1    WRONG   220 ms
+ ignore stale answers          3        0        0        0    right   193 ms
+ abort                         3        2        0        0    right   193 ms
+ cache                         3        2        0        0    right   193 ms
+ debounce 100 ms               3        2        0        0    right   293 ms
  debounce 150 ms               1        0        0        0    right   343 ms
  debounce 300 ms               1        0        0        0    right   493 ms
```

To see the bug in the browser: debounce 0, jitter 3000 ms, untick **Abort** and **Ignore answers**, type "mug".

## Code tour

| File | What to read it for |
| --- | --- |
| `src/combobox.ts` | The machine: states, events, effects, `reduce`. Start here. |
| `src/runner.ts` | Executes effects: one timer, one `AbortController`, one cache |
| `src/lru.ts` | LRU + TTL in 40 lines, on top of `Map` insertion order |
| `src/fake-clock.ts` | Virtual time for tests and the simulation |
| `src/prefix-index.ts` | Sorted array + binary search, short prefixes answered in advance |
| `src/server.ts` | `/api/suggest` with latency, jitter and failures injected by header |
| `public/app.js` | The DOM adapter: ARIA combobox, focus, live region |

## Exercises

1. **Recent searches.** Show the last five picks when the empty input gets focus.
2. **Prefetch.** Make the first keystroke instant.
3. **Highlight** the matching part of each label without `innerHTML`, accents included.

<details><summary>Solutions</summary>

1. Add `recent` to the `focus` event (the caller reads storage, the reducer stays pure) and open the list with
   those items when `query` is empty.
2. Load the answers for all one-letter prefixes in one request on focus and put them in the cache: 21 prefixes,
   about 1.7 KB gzipped.
3. Compute the range on the original string with a map from normalized to original positions, then build three
   nodes: text, `<mark>`, text.

Complete code for all three is in `lab.md`.

</details>

## Troubleshooting

* **`EADDRINUSE`**: port 3000 is taken, set `PORT`. In PowerShell: `$env:PORT=4000; npm run dev`.
* **`ExperimentalWarning: stripTypeScriptTypes`**: expected. The server strips types so the browser can load `src/*.ts`.
* **Nothing is fetched while I type**: you typed an accent or a trailing space, which normalizes to the same query, or
  the answer came from the cache. Watch the counters.
