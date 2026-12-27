# Failure, retries & overload

> After this lesson you can add timeouts and retries that help instead of harm, and design a service that stays useful when it gets more
> work than it can do.

## Why it matters

The database is slow for ten seconds. Requests time out, so clients retry. The database recovers, but the service does not. An hour later it still answers
nothing, at 100% CPU. Traffic is normal, there was no deployment, and the original cause is long gone.

What keeps it down is the retries. The frontend probably sends some of them: many data libraries retry failed queries three times by default.

## Partial failure

In one process, things work or crash together. In a distributed system, one part fails while the rest continue, and the caller often cannot tell what
happened. **Slow is worse than down.** A refused connection fails in a millisecond. A slow dependency holds a connection, a worker and memory for the
whole wait, until the caller runs out of them and becomes the next slow dependency.

## Timeouts and deadlines

Every remote call needs a timeout. `fetch` has none of its own.

```ts
const res = await fetch(url, { signal: AbortSignal.timeout(2_000) })
```

Choose it from data: a little above the p99 of the healthy call, such that about 1% or fewer of normal requests are cut off. Then check it against what the user will wait for.

Timeouts at each layer do not know about each other. The browser gives up after 2 s, while the API still waits 5 s for a service that waits 10 s for a query. All of that is work for nobody. **Deadline
propagation** fixes it: pass on how much time is left, and let each layer refuse work it cannot finish.

```ts
function remaining(req: Request): number {            // gRPC does this for you; with HTTP, choose a header
  const deadline = Number(req.headers.get('x-deadline-ms-left') ?? 2_000)
  return Math.min(deadline, 2_000) - 50               // keep a margin for our own work
}
```

Send the time *remaining*, not a clock time: clocks differ. And stop working when the caller disconnects.

## Retries

A retry helps when the failure is **transient** and **independent**, such as one bad server or one lost packet. It hurts when the cause is overload, because it adds load.

Retry only if all of these hold:

1. **It is safe to repeat.** `GET`, or a write with an [idempotency key](/modules/08-distributed/04-idempotency-sagas). A timeout does not tell you whether the write happened.
2. **It could succeed next time.** Network errors, 502, 503, 504, 429 with `Retry-After`. Not other 4xx.
3. **There is time left** before the deadline.
4. **There is budget left** (below).

### Backoff with full jitter

```ts
const wait = Math.random() * Math.min(capMs, baseMs * 2 ** attempt)    // attempt = 0, 1, 2…
```

Exponential growth gives the server room. **Jitter** breaks up the crowd: without it, clients that failed together retry together, in waves. "Full" jitter picks uniformly from zero to the
ceiling, which spreads them best.

Know its limit. Backoff changes **when** retries arrive, not **how many**. With a steady stream of new users and four attempts each, the service still receives four times the load, only later.

### Amplification

If each layer makes up to 3 attempts, the numbers multiply:

| Layers that retry | Calls at the bottom per user action |
| --- | --- |
| 1 | 3 |
| 2 (client, API) | 9 |
| 3 (client, API, service) | 27 |
| 4 | 81 |

The database, already in trouble, gets 27 times the load. So **retry at one layer**, usually the one closest to the failure or the one at the edge that knows the user's intention. The other layers report failure at once.

### Retry budgets

Limit retries as a **share of traffic**: for instance, at most 10% on top of first attempts. When 1% of calls fail, everything is retried. When all fail, load rises by 10%, instead of 300% with four attempts each. The usual
implementation is a token bucket: each first attempt adds 0.1 token and each retry spends one.

A browser sees too few requests for a percentage to mean much. There, use few attempts (one or two), full jitter, and respect for `Retry-After`. Enforce budgets in your API servers and gateways.

## Metastable failure

The opening story has a name. A **metastable failure** is a bad state that sustains itself after its trigger has gone.

- **Trigger:** a short slowdown. Queues grow until the wait exceeds the client timeout.
- **Sustaining loop:** every request times out, so every client retries. Offered load is now several times normal, so queues stay long. The server works at full speed on requests whose callers have gone.

Two numbers matter. **Throughput** is requests completed. **Goodput** is requests completed while somebody still wanted the answer. In this state, throughput is at its maximum and goodput is zero.

You are exposed when `demand × attempts` can reach capacity. A service with a capacity of 400/s and clients that make up to 4 attempts is exposed from 100/s: at only 25% utilization. In the
[lab](/modules/09-reliability/lab), a ten-second slowdown at 70% utilization takes such a service down for good.

To get out, you must break the loop: cut the traffic, drop the queue, or turn off retries. Restarting servers often fails, because they meet the same load with cold caches.

<ArchDiagram
  title="Where each defense breaks the loop"
  :nodes="[
    { id: 'ui', label: 'Browsers', icon: '🌐', col: 1, row: 1, kind: 'client', note: 'One or two attempts with full jitter. They spread reconnects, and respect Retry-After.' },
    { id: 'gw', label: 'Gateway', icon: '🚪', col: 2.5, row: 1, kind: 'edge', note: 'Rate limits per client and holds the retry budget. It is the cheapest place to refuse work.' },
    { id: 'q', label: 'Short queue', icon: '📥', col: 2.5, row: 2.6, kind: 'async', at: 2, note: 'Bounded by time: only as much as can be served within the deadline. Everything else is refused at once.' },
    { id: 'q1', label: 'Endless queue', icon: '📥', col: 2.5, row: 2.6, kind: 'async', until: 1, note: 'It absorbs everything and serves requests whose callers left long ago.' },
    { id: 'api', label: 'Service', icon: '🖥️', col: 2.5, row: 4.2, kind: 'service', note: 'Checks the remaining deadline before starting. Separate pools keep one slow dependency from taking all workers.' },
    { id: 'db', label: 'Database', icon: '🐘', col: 1, row: 4.2, kind: 'data', note: 'The scarce resource everything else protects.' },
    { id: 'rec', label: 'Recommendations', icon: '✨', col: 4, row: 4.2, kind: 'external', note: 'A soft dependency behind a circuit breaker. When it is down, the page shows none.' },
  ]"
  :edges="[
    { from: 'ui', to: 'gw', label: 'x4', until: 1 },
    { from: 'ui', to: 'gw', label: 'x1.1', at: 2 },
    { from: 'gw', to: 'q1', label: 'everything', until: 1 },
    { from: 'gw', to: 'q', label: 'or 503', at: 2 },
    { from: 'q1', to: 'api', label: 'stale work', until: 1 },
    { from: 'q', to: 'api', label: 'fresh work', at: 2 },
    { from: 'api', to: 'db', label: 'pool' },
    { from: 'api', to: 'rec', label: 'waits', until: 1 },
    { from: 'api', to: 'rec', label: 'breaker', kind: 'async', at: 2 },
  ]"
  :stages="[
    { title: 'Everything is accepted', say: 'Retries multiply the load, the queue grows without limit, and the service spends its capacity on abandoned requests.' },
    { title: 'Every layer can say no', say: 'A budget caps retries, the queue holds only what can still be useful, and optional calls are cut off when they fail.' },
  ]"
/>

## Staying useful under overload

**Load shedding.** Refuse work early and cheaply, before parsing, authentication and queries. A 503 in 1 ms is better than a timeout in 2 s: the caller knows, and the server is free. Accept only what you can serve in time.

**Short queues.** A queue smooths bursts. It cannot fix a lasting shortage; it only adds waiting. `wait ≈ queue length ÷ completion rate`, so at 400/s a queue of 1,000 is 2.5 s, longer than most timeouts. Bound the *time*. Some systems switch from
first-in-first-out to newest-first under overload, because the oldest caller is the one most likely gone.

**Admission control.** Limit concurrency rather than requests per second, since capacity in requests changes when requests get slower. Adaptive limiters lower the limit when latency rises.

**Priorities.** Label requests at the source: user is waiting, background refresh, prefetch, analytics. Shed from the bottom. The client is the only one that knows which is which, so send it in a header, but let the server cap how much may claim to be critical.

**Bulkheads.** Give each dependency its own small connection pool or concurrency limit. If recommendations hang, they occupy their 10 slots, not all 200.

**Circuit breakers.** After many failures, stop calling for a while and use the fallback at once. Then let a single probe through; if it succeeds, close the breaker. It saves the caller's resources and gives the dependency a rest. The risk is that a breaker spanning several
shards turns the failure of one into the failure of all, so scope it narrowly.

## The browser as a DDoS source

You have many more clients than servers, they act in step, and you cannot restart them.

- **Reconnect storms.** A gateway restarts and every tab reconnects at once.
- **Refetch on focus or reconnect.** An office network returns, and each of a thousand laptops refetches ten queries.
- **Polling on the minute.** `setInterval` aligned by a deployment or a push notification.
- **Users.** After 5 seconds of nothing, a person presses reload: an unbudgeted retry of *everything*.

Give the server control: honor `Retry-After`, read the polling interval from a response so that it can be raised remotely, and have a flag that turns off prefetching and background refetching. Ship these before you need them.

```ts
function reconnectDelay(attempt: number, serverHintMs?: number): number {
  const ceiling = Math.min(60_000, 1_000 * 2 ** attempt)
  return (serverHintMs ?? 0) + Math.random() * ceiling
}
```

::: tip 🌉 Frontend bridge
A main thread is a server with one worker and an unbounded FIFO queue. When typing produces work faster than it completes, you debounce, cancel stale requests and skip outdated renders. That is admission control, deadline drops and newest-first. You already know the instincts.
:::

::: info 📌 Corkboard
A gateway deployment disconnects all 100,000 concurrent clients. If they reconnect within a second, that is 100,000/s, about 170 times the normal peak of 580 board opens per second. Spread over 60 seconds it is still 1,667/s, nearly three times peak. So Corkboard does three things: it
restarts gateways one by one, it jitters reconnects over a window the server can widen, and it **resumes from `seq`** instead of loading a 50 KB snapshot. Edits are safe meanwhile in the outbox, and priorities are clear: ops first, board opens second, cursors dropped.
:::

## Choosing

| Defense | Choose it when | Avoid it when |
| --- | --- | --- |
| Backoff with jitter | Always, for every retry | You believe it is sufficient alone |
| Retry budget | Servers and gateways with steady traffic | A single browser with few requests |
| Load shedding | Every service: it is the last line of defense | Never skip it; just test the threshold |
| Deadline drops | Work queues up, and callers have timeouts | Work must finish even if nobody waits |
| Circuit breaker | A soft dependency with a fallback | There is no fallback and one shard's failure would block all |
| More capacity | Growth is real and lasting | Load is amplified: it will absorb that as well |

## ▶ Walkthrough

<SequencePlayer
  title="A retry storm, then the same event with defenses"
  :actors="[
    { id: 'ui', label: 'Clients', icon: '🌐' },
    { id: 'q', label: 'Queue', icon: '📥' },
    { id: 'svc', label: 'Service', icon: '🖥️' },
  ]"
  :steps="[
    { from: 'ui', to: 'q', label: '280/s, capacity 400/s', say: 'Normal operation. The service runs at seventy percent and answers in fifty milliseconds.' },
    { over: 'svc', label: '5x slower for 10 s', say: 'Something slows the service for ten seconds. Capacity drops to eighty per second and the queue grows.' },
    { from: 'ui', to: 'ui', label: 'timeout after 1 s', kind: 'self', say: 'Requests now wait longer than a second. Clients give up on them, but the queue still holds them.' },
    { from: 'ui', to: 'q', label: 'retries: 1,120/s', kind: 'error', say: 'Each client tries up to four times. Offered load is almost three times capacity.' },
    { from: 'q', to: 'svc', label: 'abandoned requests', say: 'The slowdown is over. The service is healthy and fully busy, with requests nobody is waiting for.' },
    { over: ['ui', 'svc'], label: 'goodput: 0, for good', say: 'The answers are always too late, so the retries never stop. The trigger is gone and the outage remains.' },
    { over: ['ui', 'svc'], label: 'again, with defenses', say: 'Now with a short queue, a retry budget and deadline checks.' },
    { from: 'q', to: 'ui', label: '503 at once', kind: 'error', say: 'When the short queue is full, new requests are refused immediately. Some users see an error during the slowdown. That cannot be avoided.' },
    { from: 'ui', to: 'q', label: 'at most +10% retries', say: 'The budget keeps offered load near 308 per second, below capacity.' },
    { from: 'q', to: 'svc', label: 'only fresh work', say: 'Everything the service processes can still arrive in time.' },
    { from: 'svc', to: 'ui', label: 'healthy at once', kind: 'res', say: 'When the slowdown ends, the outage ends with it.' },
  ]"
/>

## 🎬 Watch

<VideoEmbed id="EW2Cc0r2mbc" title="Retries & Exponential Backoff - Deep Dive" author="glich.stream" />

<VideoEmbed id="5aC1k8JrYU8" title="Circuit Breaker Design Pattern | Explained in Easiest Way" author="Tech Learnings" />

## Common pitfalls

::: warning Autoscaling as overload protection
New instances take minutes, and overload takes seconds. If the bottleneck is the database, more API servers add connections and make it worse. Shed first, scale second.
:::

::: warning A deep health check
If `/health` queries the database, a slow database makes the load balancer remove **every** server. Check only what restarting or removing this instance would fix.
:::

::: warning A fallback that costs more
"If the cache is down, read the database" sends all traffic to the component least able to take it. Limit the fallback's concurrency.
:::

::: warning Load tests that stop at the expected peak
You learn that the system works, not how it fails. Test past capacity, then lower the load and check that goodput returns.
:::

## Quiz

<Quiz :questions="[
  { q: 'A service is at 100% CPU with zero successful responses, an hour after a brief database problem. What gets it back fastest?', options: ['Wait for the backlog to be processed', 'Raise the client timeout', 'Cut most incoming traffic, then let it back in gradually', 'Add database replicas'], answer: 2, explain: 'The retries sustain the overload. Removing load lets the queue drain and answers arrive in time again, and then demand can return in steps.' },
  { q: 'Browser, API and service each make up to 3 attempts. What do you change?', options: ['Keep retries at one layer; the others fail at once', 'Add jitter in all three layers', 'Lower every layer to 2 attempts', 'Lengthen timeouts so that fewer retries happen'], answer: 0, explain: 'Three layers of 3 attempts are 27 calls; three layers of 2 are still 8. Retrying in one place removes the multiplication.' },
  { q: 'New users arrive steadily, and each retries up to 4 times. You add exponential backoff with full jitter. What happens to total load in a long outage?', options: ['It falls to normal, since retries are spread out', 'It stays near four times normal, only later and smoother', 'It falls to a quarter', 'It grows without limit'], answer: 1, explain: 'Every action still makes four attempts. Backoff removes the waves, not the volume. A budget or fewer attempts reduces the volume.' },
  { q: 'Your service handles 200 requests per second, and clients time out after 1 s. What is a sensible queue limit?', options: ['10,000, so that no request is lost', '1,000, to absorb five seconds of burst', '200, exactly one timeout of work', '50, about a quarter of a second'], answer: 3, explain: 'Anything that waits longer than the timeout is wasted. At 200 places the last request is already too late, and it gets worse if the service slows down.' },
  { q: 'The recommendations service hangs, and soon the whole product page does too. Which design would have contained it?', options: ['Retries on the recommendations call', 'Its own small pool, a short timeout and an empty fallback', 'A longer queue in front of the page service', 'A second instance of the page service'], answer: 1, explain: 'A bulkhead limits what one dependency can occupy. A timeout and a fallback make it soft, so the page renders without it.' },
]" />

## Key takeaways

- Every remote call needs a **timeout**, and layers should share one **deadline**. Slow is worse than down.
- Retry only safe, transient failures, at **one layer**, with full jitter and a **budget**.
- Backoff changes when retries arrive, not how many. Attempts multiply across layers: 3 layers of 3 are 27.
- **Metastable failure:** the trigger ends and the retries keep the system down. You are exposed once demand × attempts can reach capacity.
- Shed load early, keep queues short in *time*, drop expired work, and decide priorities in advance.
- Browsers are your largest and least controllable fleet. Give the server a way to slow them down.
