# Lab 13: a streaming model gateway

Full guide: `docs/modules/13-ai-systems/lab.md`.

**Goal.** Put a server between the browser and a language model that streams, resumes, stops paying when nobody
listens, limits spending, and hides model failures only when it honestly can. The model is a deterministic mock: no
key, no network, no cost.

## Run it

Node 24+. From this folder:

```
npm run dev        # http://127.0.0.1:3000 (override with PORT)
npm run demo       # all scenarios in virtual time, same output everywhere
npm test
npm run typecheck
```

`npm run demo`:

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

Prices are invented "credits". Tokens are counted as 4 characters each.

## Code tour

| File | Role |
| --- | --- |
| `src/model.ts` | The `Model` interface, and a mock with switchable faults |
| `src/gateway.ts` | Runs: event buffer, retry and fallback, cancel, grace period, usage |
| `src/budget.ts` | Tokens per user and day: reserve, then settle |
| `src/cache.ts` | Exact-match cache with TTL and LRU |
| `src/clock.ts` | Real clock for the server, virtual clock for tests and demo |
| `src/server.ts` | HTTP, SSE, demo session cookie, CSP |
| `src/markdown.ts` | Safe Markdown subset, shared with the browser |
| `public/app.js` | Chat page: per-frame rendering, reload and resume, one announcement per answer |

## Exercises

1. **Tool call with approval.** The model proposes `delete_note`; the run pauses until the user approves exactly that call.
2. **Semantic cache danger.** Return a cached answer for a "similar enough" question, then find two similar questions with opposite answers.
3. **Stall in mid-answer.** Add a timeout between tokens. What may the gateway do when it fires?
4. **A real provider (optional).** Write an adapter behind the `Model` interface.

<details><summary>Solution sketches</summary>

1. Emit an `approval` event with the call id and arguments, store the pending call in the run, and await a promise that
   `POST /runs/:id/approvals/:callId` resolves. Execute the stored arguments, never arguments sent by the browser. Use the
   call id as idempotency key. Let Stop end a run that is waiting, and neither cache nor retry a run that used a tool.
2. With word overlap as similarity, "Can viewers delete notes?" and "Can editors delete notes?" share 3 of 5 distinct words. No threshold
   separates them safely from real paraphrases.
3. Restart the timer at every delta. When it fires, treat it as `cut`: keep the text, emit `interrupted`, do not retry.
4. Map its stream to `delta` and `end`, map status codes to `ModelError.retryable`, pass `signal` to `fetch`, read the key from the environment.

</details>

## Troubleshooting

* `EADDRINUSE`: another lab uses port 3000. Set `PORT`.
* The `stripTypeScriptTypes` warning is expected.
* Budget and faults live in memory. Restart the server to reset them.
