# Back-of-the-envelope estimation

> After this lesson you can go from daily users to requests, bytes, connections and client budgets in a few
> minutes, and tell which of those numbers should change your design.

## Why it matters

In a planning meeting somebody asks whether the new activity feed needs Kafka. Opinions fly. You write one line:
400,000 daily users × 5 events = 2 million a day, which is about 23 per second, perhaps 120 at peak. The debate
is over. A table in the database you already have will do.

That is what estimation is for. It does not predict the future. It tells you **which class of problem you have**,
so you can stop discussing solutions to a different one. Being wrong by 30% is fine. Being wrong by 100 times is
what you are protecting against.

## Rates: from users to requests per second

One formula covers most cases:

```
average rate = daily users × actions per user per day ÷ 86,400
peak rate    = average rate × peak factor
```

Two shortcuts make it mental arithmetic. A day has roughly 100,000 seconds (the true rate is about 16% higher).
And it is worth memorising that **1 million a day is about 12 per second**.

The **peak factor** exists because people sleep, work and meet on the hour. A product for one time zone might see
3 to 5 times its average in the busiest hour; a ticket sale can see hundreds of times. If you have an existing
product, read the real factor from its metrics.

Corkboard, with 1 M daily users, 20 writes and 10 board opens each, and a peak factor of 5:

| | Average | Peak |
| --- | --- | --- |
| Ops | 20 M ÷ 86,400 = **231/s** | × 5 = **1,157/s** |
| Board opens | 10 M ÷ 86,400 = **116/s** | × 5 = **579/s** |
| Deliveries to 4 others | 231 × 4 = **926/s** | × 5 = **4,630/s** |

The third row does not appear in any feature list, yet it is the largest. Always ask whether one action causes
more than one unit of work.

## Bytes: storage and bandwidth

Use decimal units: 1 KB is 1,000 bytes. Networks are quoted in **bits** per second, so multiply bytes by 8.

- **Storage per day:** 20 M ops × 200 bytes = 4 GB.
- **Per year:** 4 GB × 365 = 1.46 TB, and × 3 copies = 4.4 TB.
- **Peak egress:** 579 opens/s × 50 KB = 29 MB/s, plus 4,630 deliveries × 200 bytes = 0.9 MB/s. Together about
  30 MB/s, or 240 Mbit/s.

So the live traffic, the part that sounds demanding, is 3% of the bytes. If egress ever becomes a problem, make
snapshots smaller or cacheable, and leave the event format alone.

Try it. Double one input at a time and watch which results move.

<Estimator
  title="Corkboard capacity"
  :dau="1000000"
  :writes="20"
  :reads="10"
  :write-kb="0.2"
  :read-kb="50"
  :peak="5"
  :years="1"
  :copies="3"
/>

The calculator counts board opens as egress and leaves the fan-out to you, so it shows slightly less than 30 MB/s.

## Concurrency: connections and Little's law

Rates tell you how often something starts. Resources such as sockets, memory and database connections depend on
how many are in progress **at the same time**. Little's law connects the two:

```
concurrent = rate × time each one takes
```

It holds for any stable system, whatever the distribution. Three uses:

- **Database connections.** 1,736 requests/s at peak, each holding a connection for 5 ms, keeps 1,736 × 0.005 ≈
  9 connections busy. If a missing index turns 5 ms into 100 ms, the same traffic needs 174. A pool of 50 is then
  exhausted, and the symptom is a timeout in an endpoint nobody touched.
- **Open streams.** 100,000 connected clients that stay for 30 minutes on average means 100,000 ÷ 1,800 ≈ 56 new
  connections per second. That is calm. If a gateway holding 12,000 of them restarts and all clients return
  within 5 seconds, it is 2,400 per second. The reconnect is the real peak.
- **Browser requests.** If a page starts 40 API requests of 100 ms each and only 6 may run at once (the usual
  per-host limit under HTTP/1.1), the last one ends after ⌈40 ÷ 6⌉ × 100 = 700 ms.

::: tip 🌉 Frontend bridge
A long task is the same law with one server. If scroll events arrive 60 times per second and your handler takes
20 ms, the main thread is asked for 60 × 0.02 = 1.2 seconds of work per second. No queue can absorb that.
Debouncing lowers the rate; optimizing lowers the time. Those are the only two levers, in a browser and in a
data center.
:::

## Latency numbers worth knowing

Treat these as orders of magnitude. Hardware and distance change them, but rarely by ten times.

| Operation | Roughly |
| --- | --- |
| Read from main memory | 100 ns |
| Random read from an SSD | 100 µs |
| Round trip inside a data center | 0.5 ms |
| Simple indexed query, including the network | 1 to 5 ms |
| One frame at 60 fps | 16.7 ms |
| Round trip within a continent | 20 to 50 ms |
| Round trip between continents | 100 to 250 ms |
| Round trip on a poor mobile network | 150 to 400 ms |

What to do with them: **count round trips**. A page that needs user, then boards, then notes in sequence across
an ocean at 150 ms each has spent 450 ms before any server has done any work. No server optimization can win that
back. A [BFF](/modules/05-apis-realtime/02-bff-gateway) next to the data turns three long trips into one long and
three short ones.

## Client budgets are capacity estimates too

The browser is a machine with fixed capacity. You just did not choose it.

**Bundle budget.** Take a target of LCP under 2.5 s on a slow connection of 1.6 Mbit/s (200 KB/s) with a 150 ms
round trip:

| Item | Cost |
| --- | --- |
| DNS, TCP, TLS and the first request: 4 round trips | 600 ms |
| Server time | 200 ms |
| Parse, execute, render (assumed) | 500 ms |
| **Left for transfer** | **1,200 ms → 240 KB compressed** |

If the 50 KB board snapshot is part of that, 190 KB remains for all critical HTML, CSS, JavaScript and fonts. If
the snapshot is requested only after the script has run, one more round trip costs another 150 ms, or 30 KB.
Dependency chains are paid in kilobytes.

**Memory and DOM.** A board at its cap of 5,000 notes, at about 1 KB of JSON each, is a 5 MB response. Parsed
objects often take a few times more, so expect somewhere in the tens of megabytes: acceptable. But 10 DOM
elements per note would be 50,000 elements, which is not. The estimate says: keep the data, render only the
[visible part](/modules/04-performance/03-runtime).

## When a number changes the decision

An estimate is useful only next to a **threshold**. Before calculating, ask: "above which value would I do
something else?"

| Estimate | Rough threshold | Verdict for Corkboard |
| --- | --- | --- |
| Peak writes 1,157/s | One well-tuned SQL primary handles thousands of small writes/s | No sharding |
| Storage 1.5 TB/year | A few TB on one primary is workable | Plan archiving, not a new database |
| 100,000 connections | A tuned server process can hold tens of thousands | Several gateways, scaled on connections |
| Egress 30 MB/s | A single 1 Gbit/s link carries 125 MB/s | Not a constraint |

Now test how solid the verdict is. If traffic were double, would you still say no to sharding? Yes: about 2,300
writes per second. If an op took 1 KB and not 200 bytes? Storage becomes 22 TB a year with copies. That **does**
change the plan for retention, so op size is the number to measure in a prototype. The
[lab](/modules/01-method/lab) automates this question.

Stop calculating when the remaining uncertainty cannot move you across a threshold.

::: info 📌 Corkboard
These are the canonical numbers of the course: 1 M daily users, 100,000 connected at peak, 1,160 ops/s and 580
opens/s at peak, 4.4 TB a year with copies. Together they say that Corkboard is a **connection problem**, not a
request problem or a storage problem.
:::

## Choosing

| Method | Choose it when | Avoid it when |
| --- | --- | --- |
| Mental arithmetic with powers of ten | You need the class of problem, now | The result is within 2 or 3 times of a threshold |
| A small model with ranges | Several inputs are uncertain, or it feeds a budget | One multiplication answers the question |
| Load test | A per-server limit decides cost or architecture | You have not agreed on the workload yet |
| Production metrics | The system exists | The new feature changes user behavior |

## ▶ Walkthrough

<SequencePlayer
  title="Little's law when a query gets slow"
  :actors="[
    { id: 'web', label: 'Browsers', icon: '🌐' },
    { id: 'api', label: 'API', icon: '🖥️' },
    { id: 'pool', label: 'Pool (50)', icon: '🎟️' },
    { id: 'db', label: 'Database', icon: '🐘' },
  ]"
  :steps="[
    { from: 'web', to: 'api', label: '1,736 requests/s', say: 'This is the Corkboard peak: ops plus board opens.' },
    { from: 'api', to: 'pool', label: 'borrow', say: 'Each request borrows a database connection from a pool of fifty.' },
    { from: 'pool', to: 'db', label: '5 ms query', say: 'A healthy query takes five milliseconds.' },
    { label: '1,736 × 0.005 ≈ 9 busy', over: ['pool', 'db'], say: 'Rate times duration gives about nine busy connections. The pool looks generously oversized.' },
    { from: 'db', to: 'pool', label: 'now 100 ms', kind: 'error', say: 'A release adds a filter without an index. The query now takes one hundred milliseconds. Traffic has not changed.' },
    { label: '1,736 × 0.1 ≈ 174 needed', over: ['pool', 'db'], say: 'The same rate now needs one hundred and seventy four connections. There are fifty.' },
    { from: 'pool', to: 'api', label: 'wait…', kind: 'error', say: 'Fifty connections at a tenth of a second each can serve only five hundred requests per second. Everyone else waits in line.' },
    { from: 'api', to: 'web', label: '503 everywhere', kind: 'error', say: 'Endpoints that never touch the slow query fail too, because they share the pool.' },
    { label: 'fix the time or the rate', over: ['web', 'db'], say: 'A larger pool moves the queue into the database. The real levers are a faster query or fewer requests.' },
  ]"
/>

## 🎬 Watch

<VideoEmbed id="dvRFHG2-uYs" title="Vertical Vs Horizontal Scaling: Key Differences You Should Know" author="ByteByteGo" />

## Common pitfalls

::: warning Precision that nobody has
"1,157.41 requests per second" from a guess of 20 actions per user is false confidence. Say "about 1,200". Two
significant digits are plenty.
:::

::: warning Bits and bytes
A 1 Gbit/s link carries 125 MB/s. Mixing the two is an error of 8 times, which is enough to cross most
thresholds. Write the unit on every line.
:::

::: warning Planning for the average
Capacity is needed at the peak, and storage and transfer costs follow the average. Use the right one for each
question, and leave headroom: a server at 95% utilization has long queues.
:::

::: warning Numbers without a decision
Six lines of arithmetic followed by the design you had in mind anyway is theatre. End each estimate with a
sentence that starts with "so".
:::

## Quiz

<Quiz :questions="[
  { q: 'A feature will create 5 million events per day, with a peak factor of 4. What is a sensible first design?', options: ['A partitioned log, since millions of events need one', 'A sharded database, to leave room for later growth', 'A table in the existing database, at about 230/s peak', 'An in-memory buffer that is flushed once per hour'], answer: 2, explain: '5 M a day is about 58 per second, or 230 at peak. An ordinary relational database takes that comfortably.' },
  { q: 'Your API serves 200 requests/s and each holds a connection for 50 ms. How many connections are busy on average?', options: ['10', '4', '50', '200'], answer: 0, explain: 'By the law of Little: 200 × 0.05 = 10. Size the pool above that for bursts, not at 200.' },
  { q: 'Corkboard egress is mostly snapshots (29 MB/s) and a little live traffic (0.9 MB/s). The bill must halve. Where do you start?', options: ['Switch the live events to a binary encoding', 'Lower the number of live events per second', 'Move from server-sent events to WebSockets', 'Compress snapshots or skip unchanged ones'], answer: 3, explain: 'Removing all live traffic would save 3%. Snapshots are the only line large enough to matter.' },
  { q: 'Which uncertainty is worth measuring before you decide?', options: ['Whether peak is 1,100 or 1,300 writes/s', 'Whether an op is 200 bytes or 1 KB', 'Whether there are 9 M or 10 M accounts', 'Whether opens are 550 or 600 per second'], answer: 1, explain: 'It moves storage from 4 to 22 TB a year, which changes the retention plan. The others leave every decision as it was.' },
  { q: 'A page loads user, then team, then boards in sequence at 150 ms per round trip. Which change helps most?', options: ['Make every database query twice as fast', 'Add a second instance of the API server', 'Fetch the three in one trip through a BFF', 'Shrink the three responses by a half'], answer: 2, explain: 'Three dependent trips cost 450 ms before any work is done. Removing two saves 300 ms; queries of a few milliseconds cannot.' },
]" />

## Key takeaways

- Rate = users × actions ÷ 86,400. **One million a day is about 12 per second.** Multiply by the peak factor.
- Look for hidden multipliers: fan-out, copies, retries, dependent round trips.
- **Little's law** (rate × duration) sizes pools, connections and in-flight work, and explains why slow becomes
  down.
- Browser budgets are capacity plans: kilobytes, DOM elements, memory and main-thread time.
- Decide the threshold first. An estimate that cannot cross it is finished.
