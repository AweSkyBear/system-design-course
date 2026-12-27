# Scaling out & load balancing

> After this lesson you can predict when a service will slow down, decide between a bigger machine and more machines, and pick a
> load-balancing strategy for the traffic you have.

## Why it matters

The dashboard is green. CPU is at 85%, which someone calls "well used". Support says the app is slow every Monday at nine, and
you have already ruled out the bundle, the images and the waterfall. The slow part is `GET /boards/:id`: 40 ms on
Tuesday night, 400 ms on Monday morning, same code, same query.

Nothing is broken. The service is standing in line behind itself. This lesson explains that line.

## Load, latency and the line between them

Start with **percentiles**. An average hides the people who suffer: if 95 requests take 40 ms and 5 take 2 s, the mean is
138 ms, a number nobody experienced. Use p50 for the typical request and p95 or p99 for the bad ones. A page that makes 20
parallel calls hits at least one call slower than p99 in 1 − 0.99²⁰ ≈ 18% of loads, so a backend's tail is a frontend's normal.

**Little's law** connects three numbers you can measure:

> requests in the system = arrival rate × time each one spends there

At 580 board opens per second and 40 ms each, 580 × 0.04 ≈ 23 requests are in progress at any moment. If latency rises to
400 ms, it is 232 for the same traffic. Every one of them holds memory and perhaps a database connection.

**Utilization** is how busy the server is. With random arrivals and one worker (the M/M/1 model), the average response time is

> response time = service time ÷ (1 − utilization)

| Utilization | Response time for 20 ms of work |
| --- | --- |
| 50% | 40 ms |
| 80% | 100 ms |
| 90% | 200 ms |
| 95% | 400 ms |
| 99% | 2,000 ms |

Real servers have many workers, and that helps: ten workers sharing one line at 80% average about 24 ms, not 100 ms, because an
arrival rarely finds all ten busy. The curve keeps its shape, though: flat, then a bend, then a wall. So capacity planning aims for a
**utilization target**, typically 50–70%. The unused part is not waste. It is what you pay for latency.

::: tip 🌉 Frontend bridge
The browser's main thread is the purest single-worker queue you will ever meet. At 50% busy, input feels instant. At 95%, each
click waits behind a pile of tasks, and INP explodes although no single task got slower. Breaking up long tasks and moving
work to a worker are the client versions of the two moves in this lesson: shorter jobs, more servers.
:::

## Up first, then out

**Scaling up** means a bigger machine. It needs no code change, adds no network hops and keeps your transactions. Cloud machines go
to well over 100 cores and terabytes of memory, so the ceiling is higher than most products reach. Its limits: a restart
is an outage, price per unit rises at the top end, and one failure takes everything.

**Scaling out** means more machines behind a load balancer. You get redundancy, rolling deploys and headroom. You pay with
coordination. The usual sequence: remove waste, run two or three app instances for
*availability*, and scale the database *up* for as long as you can.

Scaling out works when a service is **stateless**: any instance can handle any request. What to look for:

| State hiding in an instance | Move it to |
| --- | --- |
| Login sessions in memory | A shared store, or a signed cookie |
| Uploaded files on local disk | [Object storage](/modules/06-building-blocks/04-blobs-cdn) |
| In-process cache | Keep it, if losing it only costs time |
| Scheduled jobs (`setInterval`) | A queue or a scheduler with a lock, or it runs N times |
| WebSocket or SSE connections | They stay. Hold nothing that a reconnect cannot rebuild |

## How a load balancer decides

An **L4** balancer forwards connections without reading them. It is fast, protocol-agnostic and blind: all requests on one HTTP/2 connection go to
the same instance. An **L7** balancer terminates TLS and reads HTTP, so it can route by path, retry, and spread
individual requests. For web traffic you want L7 by default. Use L4 in front of it, or for non-HTTP protocols.

| Algorithm | Good for | Goes wrong when |
| --- | --- | --- |
| Round robin | Uniform, short requests | Some requests cost 100× others |
| Least connections | Long-lived or uneven requests | A new or failing-fast instance has the fewest connections and gets flooded |
| Power of two choices | Many balancers, each with a partial view | Very small pools, where it adds little |
| Hash on a key | Cache locality, sticky boards | One key is hot, or the pool changes size |

**Power of two choices** picks two instances at random and sends the request to the less loaded one. The second look removes most of the
imbalance of random choice, and it avoids herding: balancers that all pick "the least loaded" from slightly old data all pick
the same victim.

**Hashing** gives up balance for affinity. It is worth it when locality has real value, for example a cache of
rendered boards per instance. [Partitioning & sharding](/modules/07-data/04-partitioning) covers what happens to a hash when the pool changes.

### Health checks

A balancer must know who can work. The trap is making the check too honest. If `/health` queries the database and the database has a
two-second hiccup, **every** instance fails at once and the balancer has nobody left. Split the question:

- **Liveness**: is this process stuck? If so, restart it. Check nothing outside the process.
- **Readiness**: should this instance get traffic now? Fail it during startup, warm-up and shutdown.

## Autoscaling is slower than your spike

Autoscaling follows a metric, and there are delays: collect the metric (about a minute), decide, boot (tens of seconds to minutes),
warm caches and connection pools. Assume three minutes in total. If traffic grows 10% per minute, it is 1.1³ ≈ 1.33 times higher when help arrives. To stay below
70% utilization you must therefore trigger at about 70 ÷ 1.33 ≈ 53%.

So autoscaling handles the daily curve, not the push notification that brings everyone back in ten
seconds. For known spikes, scale on a schedule. For unknown ones, keep headroom and
[shed load](/modules/09-reliability/02-failure-overload).

Scale on the resource that runs out. CPU is right for rendering. For SSE gateways it is connections. For queue workers it is the age of the oldest message.

## What does not scale out

Ten times more app servers open ten times more database connections and send ten times more queries to the one machine that did not
grow. Some work is serial by nature:

- **Writes to one row**: a global counter, the last ticket, a per-board sequence number.
- **The primary database**, until you partition it.
- **Third-party quotas**, shared by all your instances.
- **Coordination itself**: if 5% of the work must be serial, 20 machines give at most 1 ÷ (0.05 + 0.95 ÷ 20) ≈ 10 times the throughput (Amdahl's law).

<ArchDiagram
  title="Scaling a board service out"
  :nodes="[
    { id: 'web', label: 'Browsers', icon: '🌐', col: 2, row: 1, kind: 'client', note: 'At peak, 580 board opens and 1,160 ops per second, plus 100,000 open streams.' },
    { id: 'lb', label: 'L7 balancer', icon: '⚖️', col: 2, row: 2, kind: 'edge', at: 2, note: 'Terminates TLS, checks readiness and spreads individual requests. Run it as a managed or redundant pair, or it becomes the new single point of failure.' },
    { id: 'api1', label: 'API 1', icon: '🖥️', col: 1.5, row: 3.2, kind: 'service', note: 'Validates and stores ops, serves snapshots. Holds no state that a restart would lose.' },
    { id: 'api2', label: 'API 2', icon: '🖥️', col: 2.5, row: 3.2, kind: 'service', at: 2, note: 'Identical to API 1. Any request can go to either, which is what stateless means.' },
    { id: 'gw', label: 'SSE gateways', icon: '📡', col: 3.6, row: 3.2, kind: 'service', at: 3, note: 'Sized by open connections, not CPU. Scaled separately because it runs out of something else.' },
    { id: 'db', label: 'PostgreSQL', icon: '🐘', col: 2, row: 4.5, kind: 'data', note: 'Scaled up, not out. Every tier above it pushes its load down here.' },
  ]"
  :edges="[
    { from: 'web', to: 'api1', label: 'HTTPS', until: 1 },
    { from: 'web', to: 'lb', label: 'HTTPS', at: 2 },
    { from: 'lb', to: 'api1', at: 2 },
    { from: 'lb', to: 'api2', at: 2 },
    { from: 'lb', to: 'gw', label: '/events', at: 3 },
    { from: 'api1', to: 'db', label: 'SQL' },
    { from: 'api2', to: 'db', at: 2 },
  ]"
  :stages="[
    { title: 'One bigger machine', say: 'Simple, fast and often enough. A deploy or a crash is an outage.' },
    { title: 'Stateless instances', say: 'Two or more identical API instances behind a balancer. The first reason is availability, the second is capacity.' },
    { title: 'Split by what runs out', say: 'Streams need connections and memory, requests need CPU. Separate tiers scale on separate metrics and deploy on separate schedules.' },
  ]"
/>

::: info 📌 Corkboard
**API tier.** 1,160 ops/s plus 580 opens/s is 1,740 requests/s at peak. If a measured instance handles 500/s at 60% CPU, that is 3.5, so 4 instances, and 5 to
survive losing one.

**Gateway tier.** 100,000 streams with a budget of 20,000 per gateway need 5, and 6 so that losing one still leaves room for everybody. The lost gateway's roughly 16,700 clients
reconnect at once, so clients back off with jitter and resume by `seq`. The 500 and 20,000 are assumptions: replace them with a load test.
:::

## Choosing

| Option | Choose it when | Avoid it when |
| --- | --- | --- |
| Scale up | Databases, early stages, licence or team limits | You need zero-downtime deploys or fault tolerance |
| Scale out | Stateless tiers, availability, rolling deploys | The bottleneck is a shared database or a serial write |
| Even balancing (least connections, two choices) | Any instance can serve any request | Locality saves far more work than balance |
| Hash by key | Locality saves real work | Keys are skewed and nothing bounds the load |
| Autoscaling | Daily and weekly curves | Spikes faster than your boot time |

## ▶ Walkthrough

<SequencePlayer
  title="A deploy without dropped requests"
  :actors="[
    { id: 'web', label: 'Browser', icon: '🌐' },
    { id: 'lb', label: 'Balancer', icon: '⚖️' },
    { id: 'old', label: 'Old instance', icon: '🖥️' },
    { id: 'new', label: 'New instance', icon: '🆕' },
  ]"
  :steps="[
    { from: 'lb', to: 'new', label: 'GET /ready', say: 'A new instance has started. The balancer asks whether it may receive traffic.' },
    { from: 'new', to: 'lb', label: '503 not yet', kind: 'error', say: 'It is alive, but its connection pool is still opening. Readiness says no. Liveness would say yes, so nobody restarts it.' },
    { from: 'new', to: 'lb', label: '200 ready', kind: 'res', say: 'A few seconds later it is warm and joins the pool.' },
    { from: 'web', to: 'lb', label: 'POST /ops', say: 'A user moves a note while the deploy is running.' },
    { from: 'lb', to: 'old', label: 'forward', say: 'The old instance is still in the pool and receives the request.' },
    { from: 'old', to: 'old', label: 'SIGTERM', kind: 'self', say: 'Now the platform asks the old instance to stop. It fails its readiness check but keeps working on what it has.' },
    { from: 'old', to: 'lb', label: '201 seq 812', kind: 'res', say: 'The request that was in progress finishes normally. This is connection draining.' },
    { from: 'lb', to: 'new', label: 'forward', say: 'The next op goes to the new instance. No session was lost, because none was stored in the old one.' },
  ]"
/>

## 🎬 Watch

<VideoEmbed id="dBmxNsS3BGE" title="Top 6 Load Balancing Algorithms Every Developer Should Know" author="ByteByteGo" />

## Common pitfalls

::: warning Treating high utilization as efficiency
A service at 90% average CPU has no room for a retry, a deploy or a lost instance. With three instances at 70%, losing one puts
the other two at 105%. Size for the pool you have *after* a failure.
:::

::: warning Load testing with one user in a loop
A closed loop sends the next request only after the last one returns, so it slows down when the server does and never shows a queue. Test with a fixed *arrival rate*.
Real users do not wait for each other.
:::

## Quiz

<Quiz :questions="[
  { q: 'A single-worker service runs at 80% utilization with 100 ms average response time. Marketing expects 12.5% more traffic. What do you predict?', options: ['About 112 ms, in proportion to the traffic', 'About 200 ms, because utilization reaches 90%', 'No change, since 90% is still below 100%', 'Errors, because the worker is now saturated'], answer: 1, explain: '80% × 1.125 = 90%. Response time is service time ÷ (1 − utilization): 20 ÷ 0.2 = 100 ms becomes 20 ÷ 0.1 = 200 ms.' },
  { q: 'Your readiness check runs <code>SELECT 1</code>. The database stalls for five seconds. What is the main risk?', options: ['The check adds too much database load', 'Instances restart and lose their sessions', 'Every instance leaves the pool at the same time', 'The balancer switches from L7 to L4'], answer: 2, explain: 'A shared dependency makes all instances fail together. Pages that need no database, or could show cached data, go down as well.' },
  { q: 'An SSE gateway tier runs at 15% CPU and drops new connections. Which autoscaling metric fits?', options: ['Open connections per instance', 'CPU with a much lower threshold', 'Requests per second at the balancer', 'Average response time of the API'], answer: 0, explain: 'Scale on the resource that runs out. Here it is connections and the memory they use, and CPU says nothing about either.' },
  { q: 'Requests take between 5 ms and 3 s. Some instances build long queues while others idle. The balancer uses round robin. What do you change first?', options: ['Hash requests by user id', 'Move from an L7 to an L4 balancer', 'Double the number of instances', 'Use least connections or two random choices'], answer: 3, explain: 'Round robin counts requests, not work. An algorithm that looks at outstanding work avoids instances stuck on slow requests, without buying hardware.' },
]" />

## Key takeaways

- Latency follows **utilization**, and the curve bends: from 80% to 90% the wait doubles. Plan for 50–70% at peak, *after* losing an instance.
- **Little's law** (concurrency = rate × time) sizes pools, threads and connections, and explains why a slow dependency exhausts them.
- Scale the database **up** and the stateless tier **out**. The first reason to have two instances is availability.
- Round robin fits uniform requests; uneven ones need least connections or **two random choices**; hash only when locality pays.
- Readiness and liveness are different questions. Never let a shared dependency take the whole pool out.
- Autoscaling reacts in minutes. Cover the gap with headroom, schedules or load shedding.
