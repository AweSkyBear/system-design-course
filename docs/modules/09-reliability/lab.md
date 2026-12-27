# Lab: cause and cure a retry storm

> Take a healthy service, slow it down for ten seconds, and watch it stay down for good. Then fix it, one policy at a time.

## Goal

By the end of this lab you will have seen, on your own machine:

- a **metastable failure**: the trigger is gone, the capacity is back, and the outage continues;
- why backoff with jitter alone does not end it;
- three independent cures, and what each costs;
- how to calculate the load above which a system is exposed.

<LabLink lab="09-overload" />

## The model

```
 280 users/s ──► client ──────► queue (FIFO) ──► 20 workers × 50 ms ──► answer
                 timeout 1 s                      = 400 req/s capacity
                 up to 4 attempts                 (5× slower from 20 s to 30 s)
```

- Demand is 280 user actions per second, 70% of capacity. Most teams would call that healthy.
- The client gives up on an attempt after 1 second and, in the naive version, tries again at once.
- **The server cannot see that a caller has left.** It processes abandoned requests like any other.
- **Goodput** counts only user actions answered in time. **Offered load** counts every attempt.

It is a discrete-event simulation: time jumps from event to event, and the random numbers are seeded, so your output should match.

## Step 1: no retries

```bash
cd labs/09-overload
npm test
node src/main.ts "no retries"
```

```
Capacity 400 req/s, demand 280 req/s, timeout 1000 ms, up to 4 attempts.
Trigger: service 5x slower from 20 s to 30 s. Each character is 2 s.

no retries
  offered  ▂▂▂▂▂▂▂▂▂▂▂▂▂▂▂▂▂▂▂▂▂▂▂▂▂▂▂▂▂▂▂▂▂▂▂▂▂▂▂▂▂▂▂▃▂▂▂▂▂▂▂▂▂▂▂▂▂▂▂▂  max 310/s
  goodput  ▆▆▆▆▆▆▆▆▆▆▂···········▇▇▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▅▆▆▆  max 401/s
  queue    ··········▁▂▃▃▄▄▄▃▃▂▂▁▁····················▁··▁··▁··········  max 1,987
                     ^trig
```

The slowdown cuts capacity to 400 ÷ 5 = 80/s. The queue grows by about 200 per second and reaches 1,987.

Then the slowdown ends, and **nothing improves for 14 seconds**. The server is completing 400 requests per second, but each has waited more
than a second, so nobody is listening. The queue shrinks by 400 − 280 = 120 per second. It has to fall to roughly 400 before the wait drops below
one second: (1,987 − 400) ÷ 120 ≈ 13 s. The simulation agrees.

So a queue remembers an incident after it has ended. But this one does end.

## Step 2: add naive retries

```bash
node src/main.ts "naive retries"
```

```
naive retries
  offered  ▂▂▂▂▂▂▂▂▂▂▃▇████████████████████████████████████████████████  max 1,204/s
  goodput  ▆▆▆▆▆▆▆▆▆▆▂·················································  max 299/s
  queue    ··········▁▄████████████████████████████████████████████████  max 73,495
                     ^trig
```

The same trigger, and the service never comes back. Nothing is broken any more: 20 healthy workers are fully busy. The tests run it for ten more simulated
minutes, and goodput stays at exactly zero.

The loop that keeps it down:

1. Requests wait longer than a second, so every attempt times out.
2. Every action therefore uses all four attempts: 280 × 4 = 1,120/s offered.
3. Capacity is 400/s, so the queue grows, and requests wait longer still. Back to 1.

The trigger started it, but the **retries sustain it**. That is what metastable means: the same system, with the same load and code, has two stable
states, and a push moved it from one to the other. Restoring the original conditions does not restore the original state.

## Step 3: compare the cures

```bash
npm run dev
```

The summary table, after the charts:

```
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

The charts for the popular cure that fails, and for two that work:

```
backoff + jitter
  offered  ▂▂▂▂▂▂▂▂▂▂▃▅▇███████████████████████████████████████████████  max 1,216/s
  goodput  ▆▆▆▆▆▆▆▆▆▆▂·················································  max 299/s
  queue    ··········▁▃▇███████████████████████████████████████████████  max 72,522
                     ^trig

load shedding
  offered  ▂▂▂▂▂▂▂▂▂▂▇███▇▃▂▂▂▂▃▂▂▂▂▂▃▂▂▂▂▂▂▂▂▂▂▂▂▂▂▂▂▂▂▂▂▂▂▃▂▂▂▂▂▂▂▂▂▂  max 1,221/s
  goodput  ▆▆▆▆▆▆▆▆▆▆▂····▇▆▆▆▆▇▆▆▆▆▆▇▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▇▆▆▆▆▆▆▆▆▆▆  max 327/s
  queue    ··········▁▁▁▁▁········▁········▁·▁···▁····▁▁▁··········▁···  max 100
                     ^trig

deadline drop
  offered  ▂▂▂▂▂▂▂▂▂▂▃▇███▆▅▅▄▄▃▃▂▂▂▂▂▂▂▂▂▂▂▂▂▂▂▂▂▂▂▂▂▂▂▂▂▂▂▂▂▂▂▂▂▂▂▂▂▂  max 1,129/s
  goodput  ▆▆▆▆▆▆▆▆▆▆▂····▅▅▅▆▆▇▇█▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆  max 409/s
  queue    ··········▁▂▃▃▃▂▂▂▂▂▁▁▁······················▁·······▁······  max 1,087
                     ^trig
```

**Read the results.**

- **Backoff with jitter does not cure this.** It spreads retries over time, but in a steady state every action still makes four attempts, only later. The offered load is
  still about 1,120/s. Backoff helps when a *fixed group* of clients retries together, and it buys time in short incidents. It does not reduce the total.
- **A retry budget of 10% does.** On average, offered load cannot exceed 280 × 1.1 = 308/s, below capacity, so the queue must drain. It takes 21 s, a little longer than no retries,
  because (400 − 308) drains more slowly than (400 − 280).
- **Load shedding recovers at once.** The queue never exceeds 100, about a quarter of a second of work, so accepted requests are answered in time. Rejected ones learn it
  immediately, and almost no work is wasted (2%).
- **Deadline drops recover in 6 s.** The server skips requests that cannot finish in time, so its work is useful again.
- **Failures remain.** During the trigger, capacity was 80/s for 280/s of demand. About 2,000 actions (200/s for 10 s) had to fail or be answered later. No policy creates capacity. The good
  ones get close to that minimum; the naive one failed 26,796.
- **Before the trigger all policies look the same.** Nothing in normal metrics tells you which one you have.

## Step 4: find the danger zone

```bash
node src/main.ts sweep
```

```
Naive retries, same 10 s trigger, 10 simulated minutes per row.

demand  utilization  demand x attempts  goodput in the last 30 s
  60/s          15%              240/s      63/s  recovered
  80/s          20%              320/s      80/s  recovered
 100/s          25%              400/s       0/s  stuck
 120/s          30%              480/s       0/s  stuck
 160/s          40%              640/s       0/s  stuck
 200/s          50%              800/s       0/s  stuck
 240/s          60%              960/s       0/s  stuck
 280/s          70%            1,120/s       0/s  stuck
```

The boundary is where `demand × attempts` reaches capacity: 400 ÷ 4 = 100/s. Below it, even a system in which every request retries to the limit has room to drain. Above it, a long
enough push is permanent. With four attempts, this service is only safe from itself up to **25% utilization**. With a 10% budget the boundary is 400 ÷ 1.1 ≈ 364/s, or 91%.

## Exercises

### 1. Size the queue

Only by changing `maxQueue`, get useful work done **during** the trigger. Then find the limit at which shedding stops curing anything, and explain both numbers.

::: details Solution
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
:::

### 2. LIFO instead of FIFO

Serve the newest request first. Predict what happens to naive retries before you run it.

::: details Solution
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
:::

### 3. Priority shedding

Half of the traffic is critical and half is background. At a steady 125% load, keep the critical half working.

::: details Solution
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
:::

### 4. A circuit breaker

Let the client stop calling when most calls fail, and probe before it resumes.

::: details Solution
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
:::

## Stretch goals

- Give rejection a cost, for example 5 ms of a worker. At what load does shedding itself exhaust the server?
- Make users impatient: a failed action is repeated by the user after 3 seconds. Which cures still hold?
- Add a second layer that also retries, and watch the attempts multiply.
- Model the manual fix: drop demand to 25% for a while. How long must it last with the naive policy's queue of tens of thousands?

## What you practiced

- Telling a trigger apart from the loop that sustains a failure.
- Measuring goodput, not only throughput: at the worst moment this server was 100% busy.
- Checking a cure against arithmetic: does it bring offered load below capacity, or make the work useful again?
- Sizing queues in time, not in items.
