# Lab: a streaming model gateway

> Put a real gateway in front of a fake model, break everything that can break, and read in the ledger what it cost.

<LabLink lab="13-llm-gateway" />

## Goal

You will run a chat whose answers stream from a deterministic **mock model**: no key, no network, no bill. The gateway in front of it is the part you would keep in production. You will check that it

1. streams, and continues after a reload,
2. stops paying when the user stops or leaves,
3. hides a model failure when it can, and admits it when it cannot,
4. never lets a user exceed the daily budget, even with parallel requests.

## What is inside

| File | Look at |
| --- | --- |
| `src/model.ts` | The `Model` interface: one method. The mock behind it has switchable faults |
| `src/gateway.ts` | `start`, `subscribe`, `#execute`: the complete life of a run |
| `src/budget.ts` | `reserve` and `settle` |
| `src/cache.ts` | What belongs in the key |
| `src/clock.ts` | A virtual clock, so that tests about 24 hours take a millisecond |
| `src/markdown.ts` | Model output becomes data, then DOM nodes, never HTML |

## Step 1: chat, stop, reload

```
cd labs/13-llm-gateway
npm run dev
```

```
Open http://127.0.0.1:3000
```

Send the suggested question and watch the event stream on the right. Then:

- **Press Stop** in the middle of an answer. The text stays, and the ledger shows `cancelled` with fewer output tokens than a full answer.
- **Reload the page** in mid-answer. The answer comes back and continues. The event ids start at 1 again because the new page has nothing yet, but there is only *one* row in the ledger: the model was called once.
- **Ask the same thing again** in a new chat. It appears at once, marked `cached`, for 0 credits. **Regenerate** skips the cache.
- **Return HTML**: the mock answers with an `<img onerror>` tag, a `javascript:` link and an image that would leak data. All three show up as harmless text.

On the wire, a run is two requests. Creating it returns an id, and this is what the start of the event stream looks like:

```
id: 1
event: start
data: {"runId":"aacb21f4-ba6b-4acf-b7fc-367b1d73a82f"}

id: 2
event: status
data: {"model":"mock-large","attempt":1}

id: 3
event: delta
data: {"text":"You "}
```

A connection that breaks here and returns with `Last-Event-ID: 5` receives this first and this last:

```
id: 6
event: delta
data: {"text":"Hell"}
...
id: 107
event: usage
data: {"model":"mock-large","inputTokens":13,"outputTokens":104,"credits":0.002132,"cached":false}

id: 108
event: done
data: {"reason":"stop"}
```

## Step 2: break the models

Choose a fault for `mock-large` in the side panel, then ask a *new* question (the cache would hide the fault).

| Fault | What you see |
| --- | --- |
| fails once | A normal answer, slightly late, 2 tries |
| is down | The answer comes from `mock-small`, 3 tries |
| never answers | The same, but after more than four seconds of "Still working" |
| cuts off once | 20 tokens, then "The answer was cut off." The text stays |

Set **both** models to "is down" to see the honest error. The budget does not change.

## Step 3: the same scenarios as a table

```
npm run demo
```

```
scenario                           result        model        tries ttft ms   total    in   out   credits
normal                             stop          mock-large       1     600    3300    17   109  0.002248
same question again: cache         stop          cache            0       0       0     0     0  0.000000
fails once before first token      stop          mock-large       2     850    3425    12   104  0.002128
primary is down                    stop          mock-small       3     750    1986    12   104  0.000214
primary accepts, never answers     stop          mock-small       3    4650    5886    12   104  0.000214
cut after 20 tokens                error         mock-large       1     600    1075    12    20  0.000448
user presses Stop after 1 s        cancelled     mock-large       1     600    1000    12    17  0.000388
reload: away for 1 s               stop          mock-large       1     600    3175    12   104  0.002128
tab closed: never comes back       disconnected  mock-large       1     600    1800    12    48  0.001008
everything is down                 error         mock-small       3       -     550     0     0  0.000000

budget left: 4289 of 5000 tokens
after 34 more runs: 429 budget-exhausted, 277 tokens left, less than one worst case
the cached question still works: true
```

Time is virtual, so this is the same on every machine. Credits are invented prices: 4 and 20 per million tokens for the large model, 0.5 and 2 for the small one.

## Read the results

**Check one line by hand.** Normal: the first token at 600 ms, then 108 more at 25 ms each: `600 + 108 × 25 = 3,300`. Cost: `(17 × 4 + 109 × 20) ÷ 1,000,000 = 0.002248`.

**A dead model is better than a silent one.** "Is down" delays the first token by 150 ms (750 instead of 600), helped by the fast fallback model. "Never answers" takes 4,650 ms: `2,000 + 200 + 2,000 + 200 + 250`. The second attempt on a silent model nearly doubled the wait for nothing. A better policy would retry *errors*, but go straight to the fallback after a *timeout*.

**The cut is not repaired.** After 20 tokens the user has read something, and a second attempt would produce a different text. The gateway keeps what is there and says so.

**Leaving costs a grace period.** The tab closed at 800 ms and the run ended at 1,800 ms, because the demo sets the grace period to 1 s for this line. 48 tokens were produced instead of 104. With the default of 5 s this short answer would simply have finished. Grace periods save money only on answers that are longer than the grace period.

**The budget stops early on purpose.** 277 tokens are left, but a run could need up to 300 output tokens plus its input. The gateway refuses rather than overspends. If this feels wasteful, lower `maxOutputTokens`: the reservation shrinks with it.

## Step 4: the tests

```
npm test
```

```
✔ never retries after the first token: the partial answer stays, with an error
✔ resume by event id: the two halves make the whole, nothing twice
✔ disconnect: the run stops after the grace period
✔ budget: parallel requests cannot spend the same tokens
✔ budget: resets at midnight UTC, and a run across midnight does not credit the new day
✔ cache: separate per user, skipped by regenerate, never filled by partial answers
✔ HTTP: closing the connection stops the model
✔ HTML stays text, unsafe links stay text, images are never loaded
…
ℹ tests 26
ℹ pass 26
```

(Shortened, timings removed.) Try to break them: in `#execute`, remove `outcome.outputTokens > 0 ||` from the retry condition. The "never retries" test fails, because the user would now see 20 tokens of one answer followed by a complete second one.

## Exercises

### 1. A tool call with approval

Let the mock propose `delete_note({ id: 'n1' })` when the question contains "delete". The run must pause until the user approves, and execute exactly what was shown.

::: details Solution
Add a model event `{ type: 'tool', callId, name, args }` and two run events, `approval` (with `callId`, `name`, `args`) and `tool-result`. Give `Run` a `pending` map and a `usedTool` flag. `Promise.withResolvers` exists in Node 24, but the types need `"lib": ["ESNext", "DOM", "DOM.Iterable"]` in `tsconfig.json`. In the gateway:

```ts
async #approve(run: Run, call: ToolCall): Promise<boolean> {
  const { promise, resolve, reject } = Promise.withResolvers<boolean>()
  run.pending.set(call.callId, { call, resolve })          // the server remembers the exact call
  this.#emit(run, { type: 'approval', callId: call.callId, name: call.name, args: call.args })
  const cancel = this.config.clock.after(10 * 60_000, () => resolve(false))   // approvals expire
  const stop = () => reject(run.abort.signal.reason)       // Stop must also end a run that is waiting
  run.abort.signal.addEventListener('abort', stop, { once: true })
  run.cancelGrace()                                        // the user may be thinking in another tab
  try {
    return await promise
  } finally {
    cancel()
    run.abort.signal.removeEventListener('abort', stop)
    run.pending.delete(call.callId)
    if (run.listeners.size === 0) this.#startGrace(run)
  }
}
```

Call it from the loop in `#attempt`, after `cancelTimeout()`: a thinking user is not a silent model. Set `run.usedTool = true` there, and let `#startGrace` return early while `run.pending.size > 0`.

`POST /runs/:id/approvals/:callId` accepts only `{ "approve": true | false }`. If the body contained arguments, ignore them. Before executing, check the permission of `run.userId` again, and use `callId` as idempotency key.

`usedTool` guards two places in `#execute` that were correct only while a run had no side effects:

- **The cache.** Store the answer only if no tool was used. Otherwise the second "delete n1" gets the old "done" from the cache, and nothing is deleted.
- **Retries.** Do not retry after a tool call, even if no text was shown yet. A second attempt proposes the call again under a new `callId`, so the idempotency key does not help.

One weakness remains. The promise lives in memory: a restart loses it. A production version stores `waiting_for_approval` in a database, as described in [Tools, agents & long-running work](/modules/13-ai-systems/03-agents-tools).
:::

### 2. Show why semantic caching is dangerous

Add a second cache that returns a stored answer if the word overlap with an earlier question is at least 0.6. Find a pair of questions that makes it answer wrongly, and a paraphrase that it misses.

::: details Solution
```ts
const words = (s: string) => new Set(s.toLowerCase().match(/[a-z]+/g))
function similarity(a: string, b: string): number {
  const [x, y] = [words(a), words(b)]
  return x.intersection(y).size / x.union(y).size          // Jaccard
}
```

"Can viewers delete notes?" and "Can editors delete notes?" share 3 of 5 distinct words: 0.6, a hit, and the answer is wrong. "Are read-only people allowed to remove cards?" means the same as the first question and shares no word with it: 0, a miss.

Real embeddings find the paraphrase, but the first pair stays close, since the sentences are about the same subject. Raising the threshold loses good hits before it becomes safe. The set methods need the same `lib` setting as exercise 1.
:::

### 3. A stall in mid-answer

The gateway limits the time to the *first* token only. Add a fault `freeze` that stops after 20 tokens without an error, and handle it.

::: details Solution
Add `'freeze'` to `FAULTS` in `model.ts` and to the list in `public/app.js`. In `#attempt`, start the timer again at every delta, with a shorter limit such as 1.5 s, and abort with `new ModelError('stalled', true)`. Tokens have been shown, so `#execute` neither retries nor falls back. It takes the existing path and emits `interrupted`. No other change is needed, which is a sign that the rule "before or after the first token" sits in the right place.
:::

### 4. A real provider (optional)

Put a real model behind the same interface. This needs an account and costs money, so set a spending limit first.

::: details Solution outline
Write a class with `name` and `stream(request, signal)`:

- Read the key from an environment variable. Never commit it, and never send it to the page.
- Pass `signal` to `fetch`, or Stop will not stop the bill.
- Parse the provider's stream and translate it to `delta` and `end`. Nothing else in the lab may learn its format.
- Map errors: 429 and 5xx to `retryable: true`, other 4xx to `false`, and respect `Retry-After`.
- Prefer token counts reported by the provider to our estimate. Add them to the `end` event.

The faults in the side panel do not work on a real model, so keep the mock for tests. The tests should still pass unchanged.
:::

## Stretch goals

- Add a circuit breaker: after 3 failures of the primary in a row, skip it for 30 s. Add a demo line with ten consecutive requests against a silent model.
- Limit each user to two parallel runs, and return a useful 429.
- Keep conversations on the server as a tree, and let users edit an earlier question.

## What you practiced

- Separating a run from the connection that watches it.
- Drawing the line for retries at the first visible token.
- Budgets that hold under concurrency, and caches with complete keys.
- Testing timeouts, midnight and failures without waiting for any of them.
