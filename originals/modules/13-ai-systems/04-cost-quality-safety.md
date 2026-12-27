# Cost, quality & safety

> After this lesson you can calculate what an AI feature costs, reduce it without fooling yourself about quality, and design for the days when the model is down or wrong.

## Why it matters

The feature launched on Tuesday, and people love it. On Friday finance asks about an invoice. On Monday somebody shortens the prompt to save money, and the numbers look better. Three weeks later support notices that the summaries have been leaving out deadlines. Nobody can say since when.

Cost, quality and safety pull at each other. You can only trade them deliberately if all three are measured. Otherwise you optimize the one that has a dashboard, which is always cost.

## A cost model in five minutes

Providers bill input and output tokens separately, and output is normally the more expensive kind. The prices here are **invented examples**: a large model at 4 credits per million input tokens and 20 per million output tokens, and a small one at 0.5 and 2.

Take "Summarize board" for Corkboard's 1 M daily users, and *assume* that 10% use it three times a day: 300,000 runs/day. A run has 2,500 input tokens (500 of instructions, 1,500 of notes, 500 of examples) and 300 output tokens.

```
large:  2,500 × 4 / 1M  +  300 × 20 / 1M  =  0.0100 + 0.0060   =  0.016   credits per run
small:  2,500 × 0.5 / 1M + 300 × 2 / 1M   =  0.00125 + 0.0006  =  0.00185 credits per run

large:  300,000 × 0.016    =  4,800 credits/day  ≈ 144,000 per month
small:  300,000 × 0.00185  =    555 credits/day  ≈  16,650 per month
```

Three lessons sit in these lines. **Input is the larger part** (62% in the large case) although output is five times as expensive, because there is so much more of it. **The assumption about usage dominates**: at 30% adoption everything triples, so give the result as a range. And **chat is worse than one-shot**: a conversation sends its history every turn. With 500 new tokens per turn, turn 20 sends 10,000 tokens, and the total over 20 turns is `500 × (1 + 2 + … + 20) = 105,000` input tokens. Trim or summarize old turns.

Capacity comes from the same numbers. 300,000 runs/day ≈ 3.5/s, and with Corkboard's peak factor of 5 ≈ 17/s. At about 8 s per run, Little's law gives `17 × 8 ≈ 140` runs at the same time, and `17 × 2,800 × 60 ≈ 2.9 M` tokens per minute. **Compare that with your provider's rate limit before launch day.** Such quotas often bite before the budget does.

## Three kinds of caching

| Cache | What it reuses | Saving | Danger |
| --- | --- | --- | --- |
| **Prompt (prefix) cache** at the provider | The processing of an identical *beginning* of the prompt | Cheaper input, lower TTFT | None for correctness. One changed character early in the prompt removes the benefit |
| **Exact response cache** | The complete answer to an identical request | Everything | Stale or shared answers if the key is incomplete |
| **Semantic cache** | The answer to a *similar* question | Everything, more often | **Wrong answers** |

**Prefix caching** is mostly a matter of order: put stable parts first (instructions, examples, then the document) and changing parts last (question, date). A timestamp in the first line destroys it. Example: 2,000 of the 2,500 tokens are a shared prefix, 70% of calls hit the cache, and cached tokens cost a tenth (an assumption, check yours). Effective input is `500 + 2,000 × (0.3 + 0.7 × 0.1) = 1,240` tokens, about half.

**Exact caching** is safe if the key contains *everything* that can change the answer: tenant or user, the permissions used for retrieval, model and prompt version, parameters, all messages. Cache only complete answers. Hit rates in free-form chat are low. They are high for buttons ("Summarize") on unchanged data, where board id plus `seq` makes a perfect key.

**Semantic caching** embeds the question and returns a stored answer if a similar one exists. "Can viewers delete notes?" and "Can editors delete notes?" differ by one word and have opposite answers. "Similar" is not "equivalent", and no threshold separates the two reliably. Use it, if at all, for public FAQ content with reviewed answers, never across users or for anything about permissions, amounts or dates.

## Routing and fallbacks

**Routing** sends easy requests to a small model. If 80% go to the small one: `0.8 × 555 + 0.2 × 4,800 = 1,404` credits/day, 71% less. Now include the errors. If a check rejects 10% of the small answers and the large model repeats them, add `0.8 × 0.1 × 4,800 = 384`. The total is 1,788, still 63% less. The rejected ones also take twice as long. Route by *feature* first ("titles use the small model"), which needs no classifier. Add a learned router only when evals show that it pays.

**Fallback** is about availability, and has its own trap: a stalled model is worse than a dead one. The lab's numbers in virtual time, up to the first token:

| Primary model | Time to first token | Why |
| --- | --- | --- |
| Healthy | 600 ms | |
| Returns errors | 750 ms | Two quick failures, then the fallback |
| Accepts and stays silent | **4,650 ms** | Two timeouts of 2 s each, then the fallback |

So do not retry timeouts on the same model, and add a **circuit breaker**: after some failures in a row, skip the primary for 30 seconds and test it with single requests. Then only a few users pay for the discovery. And run your evals on the fallback model with *your* prompts. An untested fallback is a second incident.

## Rate limits and queues per tenant

One customer's import script can use up the quota that all customers share. Three layers help:

1. **Budget** per user or tenant and day, in tokens. Reserve the worst case (input + maximum output) before the call and settle afterwards, or parallel requests will all pass the same check.
2. **Concurrency** per tenant: at most, for example, 3 runs at a time. This is fairer than requests per minute, since runs differ a hundredfold in size.
3. **Priority classes** for your provider quota: interactive before background. Batch jobs wait in a queue and use what is left.

If the limit is reached, say so in useful words: what is used up, when it resets, and what still works.

## Evals are the test suite

A prompt is code without a compiler. A changed word, a new model version or a different chunk size can improve ten cases and break three, and you will not see it by trying two examples.

| Layer | What it checks | When |
| --- | --- | --- |
| **Assertions** | Valid JSON, cited ids exist, length, no forbidden content | Every change, and at runtime |
| **Golden set** | 100 to 300 real, anonymized cases with an expected result or rubric | Every change to prompt, model or retrieval, in CI |
| **Graders** | A model scores against a rubric | With the golden set. Check the grader itself against human ratings |
| **Online metrics** | Accepted without edits, regenerated, thumbs down, undone | Always, per prompt version |

Know the noise. With 200 cases and 85% passing, the standard error is `√(0.85 × 0.15 ÷ 200) ≈ 2.5` points, so a run is roughly 85 ± 5. A drop from 85% to 83% proves nothing by itself. Compare **the same cases** before and after and look at those that changed: 12 newly broken and 2 newly fixed is a clear signal, even though the average moved by only 5 points.

Release prompts like code: versioned, reviewed, behind a flag, with a quick way back. Write the prompt version into every usage record. That is the difference between "since when?" and a query. Turn every bad answer from production into a new golden case.

## Guardrails, privacy, logging

**Guardrails** are checks around the model. Before: size, topic, obvious abuse. After: schema, cited sources, personal data, unsafe content. They cost latency and produce false alarms, so apply them according to the risk. With streaming there is a conflict: you cannot check a complete answer that is already visible. Either check sentence by sentence with a small delay, or do not stream where the content is risky.

**Privacy.** Prompts contain what users typed plus whatever retrieval added. Decide for each: does it leave your region? May the provider store it or train on it (contract)? How long do *you* keep it? Log metadata always (user, model, tokens, latency, outcome, prompt version), and content only with a purpose, redacted, access-controlled, and with a short expiry. Deleting an account has to reach these logs as well. See [Privacy, deletion & abuse](/modules/10-security/04-privacy-abuse).

## When the model is down

Treat it as the least reliable dependency you have, and make sure the product still works without it. A useful order: **fallback model → cached result, marked with its age → the feature without AI → an honest message**. AI search falls back to keyword search. "Summarize" becomes disabled with a reason. The editor must never notice.

Watch for coupling: if saving a note waits for automatic tagging, the model's availability has become the availability of your save button. Do it afterwards, through a queue.

## UX for wrong answers

Some answers will be wrong, at any budget. The design question is what a wrong answer *costs* the user, and how soon they notice.

- **Make checking cheap.** Sources next to claims, diffs instead of rewritten documents, "based on 48 of 50 notes".
- **Make undoing cheap.** Results arrive as a draft or a suggestion, and the user commits them.
- **Match the promise to the certainty.** "Suggested tags" can be wrong. "Your contract ends on" cannot, so read that from the database.
- **Collect useful signals.** "Accepted, then heavily edited" tells you more than thumbs.

::: tip 🌉 Frontend bridge
A model answer is an optimistic update that nobody will ever confirm. You already know the pattern: show it immediately, mark it as provisional, keep the previous state and make rolling back trivial. The difference is that here the *user* is the server that says yes or no.
:::

::: info 📌 Corkboard
Board summaries are cached by `board_id + seq + prompt version`. As long as nobody edits, all members share one summary. This is safe because everyone who can open the board may see all of its notes. Summaries run on the small model, since evals showed no loss that users notice (**an assumption you would have to verify**). The result is a draft next to the board, not an op. If models are down, the button explains itself and the board works as always: AI is not part of the 99.9% availability promise.
:::

## Choosing

| Situation | First lever | Think twice about |
| --- | --- | --- |
| Input dominates the bill | Trim context, stable prefix first | A semantic cache |
| Output dominates | Ask for shorter answers, set a maximum | Truncating without telling the user |
| Many identical requests | Exact cache with a complete key | Sharing between users without checking permissions |
| Easy and hard cases are mixed | Route by feature, escalate on failed checks | A router model without evals |
| Provider is unstable | Timeout to first token, circuit breaker, tested fallback | More retries |
| Quality complaints | Golden set from the complaints | Changing the prompt on a hunch |

## ▶ Walkthrough

<SequencePlayer
  title="One request through every control"
  :actors="[
    { id: 'ui', label: 'Browser', icon: '🌐' },
    { id: 'gw', label: 'Gateway', icon: '🚪' },
    { id: 'c', label: 'Cache', icon: '🧠' },
    { id: 'big', label: 'Primary', icon: '🤖' },
    { id: 'sm', label: 'Fallback', icon: '🤖' },
  ]"
  :steps="[
    { from: 'ui', to: 'gw', label: 'summarize board', say: 'A user asks for a summary of a board at sequence number 412.' },
    { from: 'gw', to: 'c', label: 'board+seq+version', say: 'The key holds everything that can change the answer: board, sequence number and prompt version.' },
    { from: 'c', to: 'gw', label: 'miss', kind: 'res', say: 'Somebody has edited the board since the last summary.' },
    { from: 'gw', to: 'gw', label: 'reserve 2,800 tokens', say: 'The worst case is reserved from the budget, so parallel requests cannot spend the same tokens.' },
    { from: 'gw', to: 'big', label: 'prompt', say: 'The primary model gets the call, with a timeout for the first token.' },
    { from: 'big', to: 'gw', label: 'silence, 2 s', kind: 'error', say: 'It accepts the request and says nothing. The timeout fires. The user has seen no text yet, so switching is still honest.' },
    { from: 'gw', to: 'sm', label: 'same prompt', say: 'The fallback model takes over. It passed the same evals with the same prompt.' },
    { from: 'sm', to: 'ui', label: 'streamed answer', kind: 'event', say: 'The user sees text a little later than usual, and nothing else.' },
    { from: 'gw', to: 'gw', label: 'check, settle', say: 'The output is validated, and unused tokens go back to the budget.' },
    { from: 'gw', to: 'c', label: 'store', say: 'The complete answer is cached for all members of the board.' },
    { label: 'circuit opens for the primary', over: ['gw', 'big'], say: 'After several timeouts in a row the gateway stops asking the primary for 30 seconds. The next users do not wait for it at all.' },
  ]"
/>

## Common pitfalls

::: warning Averages hide the whales
The average user costs almost nothing, and a few automated ones cost a fortune. Look at the cost per user at the 99th percentile, and set the budget there.
:::

::: warning Optimizing cost per call
A cheaper model whose answers are regenerated twice is not cheaper. Measure **cost per accepted result**.
:::

::: warning The grader likes its own style
Model graders tend to prefer long, fluent answers. Compare the grader with human judgement on a sample before you let it block releases, and repeat that when either model changes.
:::

::: warning Prompts in the logs forever
Debug logging of full prompts is switched on for one incident and never off again. Now your log system holds private data of all customers, with weaker access control than the database.
:::

## Quiz

<Quiz :questions="[
  { q: 'A feature uses 3,000 input and 200 output tokens per call, at example prices of 4 and 20 per million. Where do you look for savings first?', options: ['Output, since each token costs five times more', 'Both equally, since they cost the same', 'Input, since it is about three quarters of the cost', 'Neither, a cheaper model is always first'], answer: 2, explain: 'Input costs 0.012 and output 0.004 per call. Trimming context and a stable prefix attack the 75%.' },
  { q: 'Which feature is the best fit for an exact response cache?', options: ['A Summarize button, keyed by document version', 'Free-form chat with long histories', 'A support bot that reads account data', 'Brainstorming, where variety is welcome'], answer: 0, explain: 'The same button on the same version produces an identical request. Free-form chat almost never repeats, personal data needs a personal key, and brainstorming should vary.' },
  { q: 'After a prompt change the golden set of 200 cases goes from 85% to 83%. What do you do?', options: ['Roll back at once, since quality fell', 'Ship it, since 2 points are only noise', 'Run it again until the result is stable', 'Look at which individual cases flipped, and why'], answer: 3, explain: 'Two points are within the noise of the average, but the paired comparison can still show a clear pattern, for example that all broken cases involve dates.' },
  { q: 'The primary model accepts requests but does not answer. Users wait several seconds before the fallback starts. What fixes it for most users?', options: ['More retries on the primary model', 'A circuit breaker that skips the primary for a while', 'A longer timeout for the first token', 'A larger token budget per user'], answer: 1, explain: 'Without shared memory of failures, every request discovers the outage again and pays the full timeout. A breaker lets a few probes pay instead.' },
  { q: 'Why reserve tokens before a call instead of just adding up usage afterwards?', options: ['Providers require a reservation', 'It makes the usage records more accurate', 'Parallel requests could all pass the check on the same remaining tokens', 'Cancelled runs would otherwise be free'], answer: 2, explain: 'It is a check-then-act race. Ten requests that start together all see the same balance. Reserving the worst case makes check and deduction a single step.' },
]" />

## Key takeaways

- Build the cost model first: tokens × price × volume, as a range, plus peak tokens per minute against your quota.
- Put stable text first for prefix caching, cache exact answers with complete keys, and distrust semantic caches.
- Route by feature, test the fallback with the same evals, and use a circuit breaker against silent models.
- Reserve, then settle. Limit concurrency per tenant.
- Evals are CI for prompts. Compare cases, not only averages, and record the prompt version with each run.
- Assume wrong answers and outages: cheap checking, cheap undo, and a product that works without the model.
