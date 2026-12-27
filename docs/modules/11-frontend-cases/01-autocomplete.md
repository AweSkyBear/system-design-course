# Design an autocomplete

> After this lesson you can design a type-ahead that stays correct when answers overtake each other, fits a latency budget, works with a
> keyboard, a screen reader and an IME, and you can sketch the index behind it.

## Why it matters

It is the most frequent frontend design question because it looks finished after five minutes: input, debounce, fetch, list. Then
follow-ups start. What if the answer for "ma" arrives after the answer for "marble"? What does Enter do while the list is loading? What happens for
a user who types Japanese? Each of them has broken a real search box.

::: tip Try it first
**Prompt:** "Design the search autocomplete for a marketplace. Suggestions appear as the user types. It will be used on many pages by several teams."
Set a timer for **20 minutes**. Write down the scope, three numbers, the component API and the list of states. Then read on.
:::

## 1. Clarify scope

| Question | Assumed answer | What it changes |
| --- | --- | --- |
| What is suggested? | Product names and categories, up to 8 | One endpoint, small responses |
| Personalized? | No, the same for all users in a locale | **Responses can be cached at the edge** |
| Match prefixes or anywhere? | Start of any word, accents ignored | Prefix index, no full-text engine |
| May free text be submitted? | Yes, suggestions are optional | Failure never blocks a search |
| Who uses it? | Four teams, web only | Headless core with a stable API |
| Languages? | Latin scripts, Japanese | IME, normalization |

Out of scope: the results page, typo tolerance (later), voice. The "personalized?" question deserves your time. A yes removes the CDN from the
design and changes privacy, caching and cost.

## 2. Set the numbers

Assume 5 million searches a day, 8 keystrokes per search, and a peak factor of 5.

- One request per keystroke: 5 M × 8 = 40 M/day ≈ 463/s, about **2,300/s at peak**.
- With a debounce, roughly 3 requests per search: 15 M/day ≈ 174/s, about **870/s at peak**.
- All prefixes of up to 3 letters: 26 + 26² + 26³ = **18,278**. At 0.5 KB per answer that is 9 MB: the most frequent queries fit into any cache.

The latency budget, from the last keystroke to visible results. The goal is 300 ms at p75.

| Step | Broadband | Slow mobile |
| --- | --- | --- |
| Debounce | 150 ms | 150 ms |
| Network round trip | 40 ms | 150 ms |
| Server | 20 ms | 20 ms |
| Render | 16 ms | 30 ms |
| **Total** | **226 ms** | **350 ms: over budget** |

The largest item is one we add ourselves. So the levers are a shorter debounce and answers that need no round trip, not a faster server.

## 3. Define the contract

```ts
// GET /suggest?q=oak+t&locale=en&limit=8      Cache-Control: public, max-age=300
interface SuggestResponse { query: string; items: Suggestion[] }        // echoes the normalized query
interface Suggestion { id: string; label: string; kind: 'product' | 'category' }

// Headless core: no DOM, no fetch, no framework
interface AutocompleteOptions<T> {
  fetch: (query: string, signal: AbortSignal) => Promise<readonly T[]>
  getLabel: (item: T) => string
  onCommit: (item: T) => void
  debounceMs?: number
  minChars?: number
}

interface State<T> {
  value: string             // what is in the input
  query: string             // normalized: cache key and question
  status: 'idle' | 'waiting' | 'loading' | 'ready' | 'empty' | 'error'
  items: readonly T[]
  itemsFor: string          // the query these items answer
  active: number            // -1 = none
  open: boolean
  composing: boolean        // an IME composition is running
  requestId: number         // the only answer we accept
}
```

`value` and `query` differ on purpose: "Oak " and "oak" are the same question and the same cache entry. `itemsFor` makes it explicit that the visible list may
answer an older question. Teams pass `fetch` and render the state themselves, so nobody has to fork the component to change a row.

## 4. The simplest system that works

<ArchDiagram
  title="Autocomplete: from a fetch to a budgeted pipeline"
  :nodes="[
    { id: 'input', label: 'Combobox UI', icon: '⌨️', col: 1.5, row: 1, kind: 'client', note: 'Renders state and forwards events. Focus always stays in the input.' },
    { id: 'core', label: 'State machine', icon: '⚙️', col: 1.5, row: 2.1, kind: 'client', note: 'Decides what to show and what to request. Pure, so it can be tested without a browser.' },
    { id: 'lru', label: 'LRU + TTL', icon: '🧠', col: 3.3, row: 2.1, kind: 'data', at: 2, note: 'Answers by normalized query, about 200 entries. Makes Backspace free.' },
    { id: 'cdn', label: 'CDN', icon: '🌍', col: 1.5, row: 3.2, kind: 'edge', at: 3, note: 'Answers are the same for all users of a locale, so popular prefixes never reach the origin.' },
    { id: 'api', label: 'Suggest API', icon: '🖥️', col: 1.5, row: 4.3, kind: 'service', note: 'Normalizes the query and reads the index. Stateless.' },
    { id: 'idx', label: 'Prefix index', icon: '🔎', col: 3.3, row: 4.3, kind: 'data', note: 'In memory, rebuilt from the catalog. Short prefixes are computed in advance.' },
  ]"
  :edges="[
    { from: 'input', to: 'core', label: 'events', both: true },
    { from: 'core', to: 'api', label: 'GET /suggest', until: 2 },
    { from: 'core', to: 'lru', label: 'peek', at: 2 },
    { from: 'core', to: 'cdn', label: 'GET /suggest', at: 3 },
    { from: 'cdn', to: 'api', label: 'on miss', at: 3 },
    { from: 'api', to: 'idx', label: 'lookup' },
  ]"
  :stages="[
    { title: 'Correct', say: 'Debounce, one request at a time, late answers ignored. Slow on bad networks but never wrong.' },
    { title: 'Cached on the client', say: 'An answer that was seen before appears without waiting, not even for the debounce.' },
    { title: 'Cached at the edge', say: 'Short prefixes are the slowest and the most frequent. Now they are answered close to the user.' },
  ]"
/>

Stage 1 is a debounced fetch with an `AbortController`, plus a request id that is checked when the answer arrives. It is small, and it is already correct.

## 5. What breaks first

1. **Correctness, long before load.** Two answers on the way are enough.
2. **The budget on mobile**: 350 ms in the table above. The list always trails behind the fingers.
3. **The first letter.** "s" matches the most data and is requested most often. It is a cache miss for every new session.

## 6. Deep dives

### Races

Requests for "m", "mu" and "mug" may finish in any order. In the lab's simulation, "m" is asked first and answered last, and the user ends up with
finished text "mug" above a list for "m". The tools have different jobs:

| Tool | Guarantees | Does not |
| --- | --- | --- |
| Debounce | Fewer requests | Prevent the race. It makes it rarer, and harder to reproduce |
| `abort()` | Frees the connection; the promise rejects | Cover an answer already being parsed, or a `fetch` wrapper that ignores the signal |
| **Request id check** | Only the newest question may write | Save any traffic |

You need the third for correctness. The other two save money. Comparing the echoed `query` with the current one works as well.

### Debounce or throttle

A **throttle** fires at a steady rate *during* typing, a **debounce** after a pause. Throttling suits previews that should move along, and debouncing suits
questions where only the last one matters. Search is the second kind.

The value must be longer than the user's interval between keys, or it saves nothing. In the simulation with a key every 120 ms, a 100 ms debounce sent all 12 requests *and*
added 100 ms to each. At 150 ms one request was left. Start between 100 and 200 ms, then look at your own data. Three refinements beat any constant: no debounce for cached answers, none for a paste, and
a shorter one when recent responses were fast.

### Caching by prefix

The key is the normalized query plus locale. An LRU of 200 entries × 0.5 KB is 100 KB. A TTL of a minute or more is fine for product names.

There is also a shortcut. If the answer for "oak t" was **complete** (fewer items than the limit), all answers for "oak ta" are in it, and you can filter
locally. If it was cut off at 8, you cannot: the ninth match may start with "oak ta" as well. The API must say which case it is.

Abort works against the cache, since an aborted answer is never stored. For a cheap endpoint with small responses, consider letting requests finish and dropping late answers by id.

### Keyboard, focus and ARIA

Follow the ARIA *combobox with listbox popup* pattern. DOM focus never leaves the input. Assistive technology follows `aria-activedescendant`.

| Element | Attributes |
| --- | --- |
| `input` | `role=combobox`, `aria-expanded`, `aria-controls`, `aria-autocomplete=list`, `aria-activedescendant` |
| `ul` | `role=listbox`, a label |
| `li` | `role=option`, a stable `id`, `aria-selected` |
| Status text | `role=status`: "8 suggestions", announced after a pause, not for each key |

Decisions to state: **Enter** without an active option submits the text and never silently picks the first suggestion. **Escape** closes, and a second one clears. **Tab** moves on. A press on the
list calls `preventDefault` on `mousedown`, or the blur closes the list before the click arrives.

### IME composition

For Japanese, Chinese or Korean, text is composed in steps. `input` events fire for unfinished text, and **Enter confirms the composition**, not your form. Between
`compositionstart` and `compositionend`, show the value but do not search, and ignore all keys (`event.isComposing`, or `keyCode === 229` for Safari, which ends the composition before the
keydown). Korean and some Android keyboards compose continuously, so waiting for the end can feel slow. If those are main markets, search during composition as well, but still leave the keys alone.

### Ranking and safe highlighting

Rank by popularity among matches, with a boost for matches at the start. Keep it stable: if the order changes at each key, users click the wrong row.

A label is untrusted: a seller chose it. Never build markup from it. Compute the match range and create `text`, `<mark>`, `text` nodes. Do not send HTML
snippets from the server. Compute the range on the *original* string, because normalization changes the length of some characters.

### The index

A **trie** with the best results stored in each node answers in O(length), at the price of memory. A **sorted array** with binary search does the same with less code: all matches for a prefix are neighbours. The
problem in both is a short prefix with a huge range.

The fix is to store the top results only where the range is large. Take 1 M index entries (one for each word start) of up to 20 characters. At each length, the prefixes divide the entries among them, so at
most 1 M / 1,000 = 1,000 prefixes can have 1,000 matches or more. That is at most 20 × 1,000 = 20,000 precomputed lists × 10 ids × 4 bytes = **0.8 MB**. Every other prefix scans fewer than 1,000 neighbours. It fits in memory
on each instance, gets rebuilt from the catalog, and needs no search cluster. You need [a search engine](/modules/06-building-blocks/05-search) when typo tolerance, synonyms or per-user filters arrive.

### Failure

Suggestions are an enhancement. After two quiet retries with backoff, say so in one line and keep the search button working. Never clear the text. When the endpoint is overloaded, it may return
an empty list with `Cache-Control: no-store`: shedding suggestions protects search.

## 7. Trade-offs and next steps

- **Old items stay visible while loading**, slightly dimmed. The alternative, clearing them, flickers on every key. The risk is a click on a row that is being replaced: pick by item id, not by index.
- **Edge caching excludes personalization.** To have both, blend on the client: public suggestions from the CDN, recent searches from the device.
- **Headless core.** More work for the first team, less for the other three.
- **Measure**: time from key to paint at p75, share of searches started from a suggestion, position of the chosen item, error rate. The second number tells you whether the feature deserves its cost.

At 10 times the load the client does not change. The CDN hit rate and the precomputed lists take it. Next steps: prefetch the one-letter answers on focus, typo tolerance, and grouped results.

## ▶ Walkthrough

<SequencePlayer
  title="Typing mug on a slow connection"
  :actors="[
    { id: 'u', label: 'User', icon: '🧑' },
    { id: 'm', label: 'Machine', icon: '⚙️' },
    { id: 'c', label: 'Cache', icon: '🧠' },
    { id: 's', label: 'Suggest API', icon: '🖥️' },
  ]"
  :steps="[
    { from: 'u', to: 'm', label: 'types m', say: 'The first letter arrives. The state becomes waiting and the debounce timer starts.' },
    { from: 'm', to: 's', label: 'GET q=m (id 1)', say: 'The user hesitates longer than the debounce, so request number one goes out. One letter matches a lot of data and will be slow.' },
    { from: 'u', to: 'm', label: 'types ug', say: 'The user continues. The question has changed, so request one is aborted.' },
    { from: 'm', to: 'c', label: 'peek mug', say: 'The cache is asked first, before any timer. Nothing there yet.' },
    { from: 'm', to: 's', label: 'GET q=mug (id 2)', say: 'After the pause, request two goes out. From now on only an answer with id two is accepted.' },
    { from: 's', to: 'm', label: '8 items (id 2)', kind: 'res', say: 'Request two is answered first. The list opens and the number of suggestions is announced.' },
    { from: 's', to: 'm', label: 'late answer (id 1)', kind: 'error', say: 'If the abort came too late, the old answer still turns up. Its id does not match, so it is dropped. Without this check the list for m would replace the list for mug.' },
    { from: 'u', to: 'm', label: 'Down, Enter', say: 'The arrow key moves the active option, while the focus stays in the input. Enter picks it.' },
    { from: 'm', to: 'u', label: 'commit item', kind: 'res', say: 'The chosen item goes to the page, the list closes and all timers and requests are stopped.' },
    { from: 'u', to: 'm', label: 'edits back to mug', say: 'Later the user returns to the same text.' },
    { from: 'c', to: 'm', label: 'hit, no debounce', kind: 'res', say: 'The answer is in the cache. It appears in the same frame, without a timer and without a request.' },
  ]"
/>

## What interviewers look for

| Signal | Weak | Strong |
| --- | --- | --- |
| Scope | Starts with the component | Asks whether results are personalized, and says why it matters |
| Races | "I would debounce" | Separates correctness (id check) from cost (debounce, abort) |
| Performance | "Make it fast" | A budget by step that shows the debounce is the largest part |
| Accessibility | "Add ARIA labels" | Focus stays in the input, active descendant, what Enter does |
| Internationalization | Not mentioned | IME, accent folding, locale in the cache key |
| API | Props for every visual detail | Headless core, injected `fetch`, state given to the renderer |

## Common pitfalls

::: warning Spinner on every keystroke
Showing a loading row at once makes a fast endpoint look slow. Keep the old items, and show an indicator only after 300 ms or more.
:::

::: warning Caching under the raw text
"Oak", "oak" and "oak " become three entries and three requests. Normalize in one function, shared by the cache key and the server.
:::

::: warning Logging every query
Partial queries contain names, addresses and pasted passwords. Log committed searches, with a retention limit, and keep raw query strings out of analytics.
:::

## Quiz

<Quiz :questions="[
  { q: 'After adding a 300 ms debounce, the wrong-results bug is reported once a week instead of daily. What do you do?', options: ['Raise the debounce to 500 ms', 'Accept only the answer that belongs to the current query', 'Send the requests one after the other', 'Turn off caching for the endpoint'], answer: 1, explain: 'The debounce only lowers the probability. Checking a request id or the echoed query removes the race. Serial requests are correct too, but the user waits for answers nobody needs.' },
  { q: 'The server returned 8 items for <code>oak t</code>, with a limit of 8. The user types <code>a</code>. May you filter the old answer locally?', options: ['No, the list was cut off, so matches may be missing', 'Yes, every match for the longer prefix is in it', 'Yes, if the cache entry is still fresh', 'No, filtering on the client is too slow'], answer: 0, explain: 'Only a complete answer contains all matches of a longer prefix. Showing the filtered list as a temporary placeholder is fine, if the request still goes out.' },
  { q: 'Product asks for suggestions based on purchase history. What is the biggest architectural effect?', options: ['The component needs a new state', 'The debounce must become longer', 'Shared caching at the CDN no longer works for those answers', 'The index must be sorted by user'], answer: 2, explain: 'Per-user answers cannot be shared. Blending public suggestions with a small private list keeps the CDN useful.' },
  { q: 'Japanese users report that Enter submits half-written words. Why?', options: ['The debounce is too short for them', 'The normalization removes their characters', 'The listbox has the wrong role', 'Enter confirms an IME composition, and the handler treats it as submit'], answer: 3, explain: 'During composition the keys belong to the IME. Check <code>isComposing</code>, plus key code 229 for Safari.' },
  { q: 'Suggestions time out under load. What should the user see?', options: ['A dialog with a retry button', 'The typed text and a working search button, with a quiet note', 'An empty popup with a spinner', 'The input disabled until the service recovers'], answer: 1, explain: 'Suggestions are optional, the search is not. A failure of the enhancement must not block the main task.' },
]" />

## Key takeaways

- Correctness comes from accepting **only the answer to the current question**. Debounce and abort save cost.
- Write down the latency budget. The debounce is usually its largest part, and caching is what removes it.
- "Is it personalized?" decides whether the edge can do most of the work.
- Combobox semantics, IME handling and safe highlighting are part of the design, not polish.
- Precompute the few prefixes with huge ranges, and scan the rest.
- Suggestions may fail. Search may not.
