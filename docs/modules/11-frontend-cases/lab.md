# Lab: production-grade autocomplete

> Build the autocomplete from [the case study](/modules/11-frontend-cases/01-autocomplete) as a pure state
> machine, measure what each protection buys, and switch them off to see the bugs they prevent.

## Goal

By the end you will have seen, on your own machine:

- a list that shows results for text the user has already replaced, and the one-line guard that prevents it;
- what debounce, abort and caching each save, and what each costs in waiting time;
- retry, IME and keyboard behaviour tested in milliseconds without a browser;
- a prefix index over 50,000 products answering in a fraction of a millisecond.

<LabLink lab="11-autocomplete" />

## The shape of the code

```
 DOM events ──▶ public/app.js ──▶ runner.dispatch(event)
                                     │
                                     ▼
                        reduce(state, event) ──▶ [state, effects]      pure, src/combobox.ts
                                     │                  │
                 render(state) ◀─────┘                  ▼
                                      timer · fetch · abort · commit   src/runner.ts
                                                        │
                                                        └──▶ resolved / failed / debounced
```

The reducer never starts a timer or a request. It *returns* `{ type: 'fetch', query: 'oak', requestId: 2 }`.
That is what lets a test say "this event in this state causes exactly these effects".

## Step 1: tests, then the simulation

```bash
cd labs/11-autocomplete
npm test
# ℹ tests 28
# ℹ pass 28
# ℹ fail 0
npm run simulate
```

The simulation types the same keys into seven designs. Latency is higher for short prefixes, as it often is when a
prefix matches more data: `400 / length + 60` ms, so 460 ms for "m" and 193 ms for "mug".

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

*wrong* counts renders where the list did not match the text; *final* is what stays on screen; *wait* is the time from
the last key to the last render. Follow the naive row by hand: "m" is sent at 120 ms and answered at 580. "mug" is
sent at 360 and answered at 553. The older question gets the last word, 27 ms later.

```
typing "oak tabel<<le" (< is Backspace), one key every 120 ms
                         requests  aborted   cached    wrong    final     wait
naive                          12        0        0        1    right   104 ms
+ ignore stale answers         12        0        0        0    right   104 ms
+ abort                        12        4        0        0    right   104 ms
+ cache                        10        4        2        0    right   104 ms
+ debounce 100 ms              12       11        0        0    right   204 ms
  debounce 150 ms               1        0        0        0    right   254 ms
  debounce 300 ms               1        0        0        0    right   404 ms
```

Thirteen keystrokes make twelve requests, because "oak" and "oak " are the same question.

## Step 2: read the results

- **Correctness costs one line.** Ignoring stale answers fixes every wrong render and saves no traffic. It is not an
  optimization, and no debounce value replaces it: it only makes the race rarer.
- **A debounce shorter than the typing interval is the worst of both.** At 100 ms with a key every 120 ms, every
  keystroke still sends a request, each one is aborted 20 ms later, and the user waits 100 ms longer.
- **Abort and cache work against each other.** With a 100 ms debounce, 11 of 12 requests are aborted, so nothing
  reaches the cache and the backspaces miss. Without debounce, answers that finish in under 120 ms are cached,
  and both backspaces are free.
- **Debounce is a price, not a feature.** 150 ms saves 11 of 12 requests and adds 150 ms to every pause. Whether that
  is a good trade depends on what a request costs you and on how fast the server is.

This typist is a metronome. Real ones are not, so tune the number with field data, on the slowest devices you support.

## Step 3: the server side

The last block of the output shows how many index rows a request scans:

```
prefix     rows in range   (what one request scans without the precomputed short prefixes)
s              12250
so              2250
soft            1250
soft oak          50
soft oak t         3
index: 150000 keys for 50000 products
```

The shorter the prefix, the more it matches and the more often it is asked. `PrefixIndex` therefore computes the
answers for one- and two-letter prefixes once, at start. Everything longer is a binary search plus a short walk.

Start the server with `npm run dev` and ask it directly:

```bash
curl -s "localhost:3000/api/suggest?q=etag"
# {"query":"etag","items":[{"id":"p1349","label":"Bold Bamboo Étagère"},{"id":"p10799","label":"Curved Linen Étagère"},…]}
curl -s -m 0.2 -H 'x-lab-latency: 2000' "localhost:3000/api/suggest?q=steel"    # give up after 200 ms
```

and look at its log:

```
"etag" 8 results, waited 0 ms, searched 0.25 ms
"steel" aborted by the client, no search done
```

Aborting on the client saves server work only because `src/server.ts` listens for the closed connection. Many
backends do not, and then abort saves bandwidth and nothing else.

## Step 4: break it in the browser

Open `http://localhost:3000`.

1. Debounce 0, jitter 3000 ms, untick **Abort** and **Ignore answers to old questions**. Type "mug" and wait. The list
   changes under a finished query, and may end up on something that is not a mug. Tick **Ignore answers** and repeat.
2. Failures 100 %. Type, and watch the machine state: `attempt` goes 0, 1, 2, then `status: "error"`. The search
   button still works, because suggestions are an enhancement.
3. Use only the keyboard: arrows, Enter, Escape twice. The DOM focus never leaves the input.
4. With an IME (for example Japanese), compose a word. `composing` is true and no request goes out until you confirm.
5. Turn on a screen reader. You should hear the option as you arrow to it, and one result count after you pause.

## Exercises

### 1. Recent searches

When the empty input gets focus, show the last five picks.

::: details Solution
Storage is a side effect, so the caller reads it and passes it in. In `src/combobox.ts`:

```ts
  | { type: 'focus'; recent?: readonly Suggestion[] }

    case 'focus':
      if (s.query === '' && e.recent)
        return [e.recent.length ? { ...s, ...results('', e.recent), open: true } : { ...initial, requestId: s.requestId }, none]
      return [s.status === 'idle' ? s : { ...s, open: true }, none]
```

In `public/app.js`:

```js
const recent = () => JSON.parse(localStorage.getItem('recent') ?? '[]')
// in onCommit:
localStorage.setItem('recent', JSON.stringify([item, ...recent().filter((r) => r.id !== item.id)].slice(0, 5)))
// on focus:
ac.dispatch({ type: 'focus', recent: recent() })
```

An empty list resets the state on purpose. Otherwise the old picks stay in `items` and come back on the next focus, after the
user has cleared them.

Then the product questions: a heading that says "Recent", a way to clear it, and clearing it on logout. On a shared
computer the last five searches are personal data.
:::

### 2. Make the first keystroke instant

The first letter is the slowest query and a cache miss for everybody. Fix that without 26 requests.

::: details Solution
Add an endpoint that returns the answers for every one-letter prefix, and fill the cache with it on first focus:

```ts
// src/server.ts, before the line that serves files
if (url.pathname === '/api/suggest/seed') {
  const letters = [...'abcdefghijklmnopqrstuvwxyz']
  const seed = letters.map((c) => [c, index.search(c).map(({ id, label }) => ({ id, label }))] as const)
  return json(res, 200, seed.filter(([, items]) => items.length))
}

// src/runner.ts
seed(entries: readonly (readonly [string, readonly Suggestion[]])[]): void {
  for (const [query, items] of entries) this.#cache.set(query, items)
}
```

On the first focus, the page fetches the endpoint and passes the parsed array to `ac.seed`. For this data set the answer holds 21 prefixes: 7.7 KB of JSON, 1.7 KB gzipped. It is the same for all users, so a CDN can
serve it. Skip it when `navigator.connection?.saveData` is true, and mind the TTL: an entry seeded at
focus expires after 60 seconds.

Prefetching per user, or on page load instead of on focus, is where this stops paying: most visitors never open the search.
:::

### 3. Highlight without `innerHTML`

Mark the matching part of each label. "etage" must highlight "Étagè".

::: details Solution
The match happens on normalized text, and the highlight must land on the original, so keep a map between the two:

```ts
export function matchRange(label: string, query: string): [number, number] | undefined {
  let plain = ''
  const origin: number[] = [] // origin[i] = position in `label` of the character that produced plain[i]
  let at = 0
  for (const char of label) {
    const bare = char.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
    for (let i = 0; i < bare.length; i++) origin.push(at)
    plain += bare
    at += char.length
  }
  origin.push(label.length)
  const start = ` ${plain}`.indexOf(` ${query}`) // word starts only, like the index
  return query && start >= 0 ? [origin[start]!, origin[start + query.length]!] : undefined
}
```

Render three nodes, with no markup string anywhere:

```js
const range = matchRange(item.label, s.itemsFor)
if (!range) li.textContent = item.label
else {
  const mark = document.createElement('mark')
  mark.textContent = item.label.slice(...range)
  li.append(item.label.slice(0, range[0]), mark, item.label.slice(range[1]))
}
```

Use `itemsFor`, not `query`: old items are still on screen while a new query loads. A product called
`<img onerror=…>` renders as those characters.
:::

### 4. Predict, then check

In `reduce`, the `resolved` case checks `requestId` **and** `status !== 'loading'`. When is the id alone not enough?

::: details Solution
Between a keystroke and the end of the debounce. The new request has no id yet, so the old request still holds the
current one. If its answer were accepted, the state would become `ready`, the pending `debounced` event would be
ignored, and the new query would never be sent. Remove the status check and "an answer that arrives while the next
debounce is running is ignored too" fails.
:::

## Stretch goals

- Rank by popularity *and* by where the match starts, and measure what that does to the precomputed prefixes.
- Add grouped options ("Products", "Categories") with `role="group"`, and keep the arrow keys working across groups.
- Port the DOM adapter to your framework. The reducer and the runner should not change.

## What you practiced

Modelling a component as events, states and effects; separating correctness (stale answers) from cost (debounce, abort,
cache); testing time-dependent code with a fake clock; and matching data preparation to the shape of the queries.
