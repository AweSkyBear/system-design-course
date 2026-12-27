# Lab 09: cause and cure a retry storm

## Goal

Turn a ten-second slowdown into an outage that never ends, using nothing but well-meant retries. Then find out which
cures work, and which popular one does not work alone.

## Run it

```bash
npm test
npm run typecheck
npm run dev                          # every policy: charts, then a summary table
node src/main.ts "naive retries"     # one policy
node src/main.ts sweep               # at which demand does the outage sustain itself?
```

```
Capacity 400 req/s, demand 280 req/s, timeout 1000 ms, up to 4 attempts.
Trigger: service 5x slower from 20 s to 30 s. Each character is 2 s.

naive retries
  offered  ▂▂▂▂▂▂▂▂▂▂▃▇████████████████████████████████████████████████  max 1,204/s
  goodput  ▆▆▆▆▆▆▆▆▆▆▂·················································  max 299/s
  queue    ··········▁▄████████████████████████████████████████████████  max 73,495
                     ^trig

                     | last 30 s of the run                    | whole run
policy               | offered  goodput  success  p99          | recovered      failed  wasted work
no retries           |   279/s    279/s     100%  75 ms        | after 14 s      6,400          19%
naive retries        | 1,138/s      0/s       0%  -            | never          26,796          87%
backoff + jitter     | 1,119/s      0/s       0%  -            | never          26,291          87%
retry budget 10%     |   280/s    280/s     100%  75 ms        | after 21 s      8,190          27%
load shedding        |   279/s    279/s     100%  75 ms        | after 0 s       2,649           2%
deadline drop        |   278/s    279/s     100%  75 ms        | after 6 s       2,571           8%
all combined         |   279/s    279/s     100%  75 ms        | after 0 s       2,625           2%
```

"Failed" counts user actions that got no answer after all their attempts. "Wasted work" is the share of completed
requests whose caller had already given up.

## Code tour

| File | What it holds |
| --- | --- |
| `src/sim.ts` | Virtual clock, event heap, seeded PRNG |
| `src/server.ts` | Workers, FIFO queue, load shedding, deadline drops |
| `src/client.ts` | Timeout, retries, full jitter, retry budget |
| `src/experiment.ts` | Baseline numbers, the policies, measurements |
| `src/chart.ts`, `src/main.ts` | Sparklines, table, sweep |

Simplifications: rejecting costs the server nothing, all callers share one retry budget, users never leave or press
reload, and the slowdown is a multiplier on service time.

## Exercises

### 1. Size the queue

Only by changing `maxQueue`, get useful work done **during** the trigger. Then find the limit at which shedding stops curing anything, and explain both numbers.

<details><summary>Solution</summary>

| `maxQueue` | Goodput during the trigger | Recovered | Failed actions |
| --- | --- | --- | --- |
| 20 | 79/s | after 0 s | 1,999 |
| 40 | 80/s | after 0 s | 2,009 |
| 60 | 44/s | after 0 s | 2,375 |
| 100 | 10/s | after 0 s | 2,649 |
| 300 | 10/s | after 1 s | 2,575 |
| 400 | 10/s | **never** | 27,390 |

A queue limit is a **waiting-time** limit in disguise: `wait ≈ queue length ÷ completion rate`. Healthy, 400 places
drain in 400 ÷ 400 = 1 s, exactly the client timeout, so everything that gets in is already too late. During the
trigger the rate falls to 80/s, and even 100 places take 1.25 s, longer than the timeout. That is why goodput was
10/s (most of it from the first second). With 40 places the wait is 0.5 s, and the service delivers all it can.
Size the queue for the slow case, or limit by time instead of count.

</details>

### 2. LIFO instead of FIFO

Serve the newest request first. Predict what happens to naive retries before you run it.

<details><summary>Solution</summary>

Add `lifo?: boolean` to `ServerOptions` and one condition in `take()`:

```ts
const next = this.options.lifo ? this.queue.pop()! : this.queue[this.head++]!
```

`run({ lifo: true })`, still with naive immediate retries, delivers 79/s during the trigger, recovers at once
and fails 1,590 actions. FIFO never recovers. FIFO under overload serves the requests that have waited longest, which are the
ones most likely to be abandoned. LIFO serves callers who are still there. The price is fairness: whoever is at the bottom
waits forever, and p99 is worse (96 ms against 75 ms). 21% of the work was still wasted, on old
entries reached after the crisis. A common compromise is FIFO in normal times and LIFO when the queue is
long, together with deadline drops.

</details>

### 3. Priority shedding

Half of the traffic is critical and half is background. At a steady 125% load, keep the critical half working.

<details><summary>Solution</summary>

Give background requests a shorter queue. Add `critical?: boolean` to `Attempt`, `backgroundQueue?: number` to
`ServerOptions`, and compare against this limit in `submit()`:

```ts
private limitFor(attempt: Attempt): number {
  const { maxQueue, backgroundQueue = maxQueue } = this.options
  return attempt.critical ? maxQueue : backgroundQueue
}
```

Mark half of the requests as critical in the client and count successes for each kind. A steady 500/s demand on
400/s capacity, no trigger, no retries, 120 s:

| | Critical answered | Background answered |
| --- | --- | --- |
| One limit (100) | 23,948 | 24,046 |
| Background limit 20 | 29,926 | 18,068 |

About 30,000 of each kind arrive. With one limit, both lose a fifth. With two, critical traffic is almost
untouched and background traffic pays for the whole shortage. Total work done is the same: shedding does not create
capacity, it decides who gets it. The queue also stays short (26 at most), so p99 falls from 326 ms to 128 ms.

</details>

### 4. A circuit breaker

Let the client stop calling when most calls fail, and probe before it resumes.

<details><summary>Solution</summary>

```ts
/** Opens when half of the last 100 attempts failed; after openMs it lets one probe through at a time. */
export class Breaker {
  private results: boolean[] = []
  private openUntil = 0
  private probing = false
  private readonly openMs: number

  constructor(openMs: number) {
    this.openMs = openMs
  }

  allow(now: number): boolean {
    if (this.openUntil === 0) return true // closed
    if (now < this.openUntil || this.probing) return false // open, or a probe is already out
    return (this.probing = true) // half-open
  }

  record(ok: boolean, now: number): void {
    if (this.probing) {
      this.probing = false
      this.results = []
      this.openUntil = ok ? 0 : now + this.openMs
    } else if (this.openUntil === 0) {
      this.results.push(ok)
      if (this.results.length > 100) this.results.shift()
      const failures = this.results.filter((r) => !r).length
      if (this.results.length === 100 && failures >= 50) this.openUntil = now + this.openMs
    }
  }
}
```

In `Client.attempt`, first: `if (!this.breaker.allow(this.sim.now)) return this.hooks.onFailure(startedAt)`. Then call
`record(true, …)` in `onDone` and `record(false, …)` in `fail`.

| Open for | Recovered | Failed actions |
| --- | --- | --- |
| 2 s | after 1 s | 2,757 |
| 5 s | after 3 s | 3,476 |
| 10 s | after 2 s | 3,117 |

It cures the outage, because no traffic at all lets the queue drain. Recovery time depends on where the last open period
happens to end, which is why 10 s beat 5 s here. Two cautions. The open time must be longer than the request
timeout, or late failures from before the opening will be taken for the probe's result. And this
model has one shared breaker; with a thousand browsers, each has its own, sees few requests and opens late.

</details>

## Troubleshooting

* `Unknown file extension ".ts"`: you need Node 24 or later.
* `tsc` not found: run `npm install` once in the course root.
* Boxes instead of bars: use a terminal font with block characters, such as Cascadia Mono or Menlo.
