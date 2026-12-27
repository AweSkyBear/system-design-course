# Design ticket booking

> After this lesson you can prevent double booking with one database guarantee, design holds and payment that survive every timeout, and admit a crowd at the rate the system can serve.

## Why it matters

Most systems are read-heavy and forgiving. Ticket sales are neither. At 10:00:00, half a million people want the same
50,000 rows. Two people must never get the same seat. Money moves through a third party that can time out after
charging the card. And the crowd reloads the page when it is nervous, which adds load exactly when there is none to
spare.

The same structure, smaller, appears whenever you sell something scarce: appointment slots, hotel rooms, limited
product drops, seats in a course.

::: tip Try it first
**Prompt:** design ticket sales for large concerts with a seat map. No seat may be sold twice. Set a timer for 20
minutes. Find the one place where correctness is decided, then deal with the crowd.
:::

## 1. Clarify scope

| Question | Assumption here |
| --- | --- |
| Assigned seats? | Yes, the user picks from a map. Up to 6 seats per order |
| Hold time | 8 minutes to pay after picking |
| Payment | External provider, cards and wallets |
| Fairness | First come, first served after opening. Random order among those waiting before |
| Correctness | A seat is sold at most once. Showing a taken seat as free for a second is acceptable |
| Browsing events | Ordinary cached pages, out of scope |

The correctness row separates two needs: **strict at the moment of holding, relaxed on the map**. Almost every good
decision below follows from that.

## 2. Set the numbers

One stadium on-sale: 50,000 seats, 500,000 people at opening, 2.5 seats per order.

| Quantity | Arithmetic | Result |
| --- | --- | --- |
| Orders to sell out | 50,000 ÷ 2.5 | 20,000 |
| Arrivals | 500,000 in the first 10 seconds | 50,000 page loads a second |
| Buying sessions needed | 20,000 orders ÷ 50% that complete | 40,000 |
| Admission rate | 5,000 people inside ÷ 4 minutes each | 1,250 a minute |
| Time to sell out | 40,000 ÷ 1,250 | 32 minutes |
| Hold attempts | 1,250 sessions × 3 attempts ÷ 60 s | ≈ 63/s |
| Seat map as JSON | 50,000 × 60 bytes | 3 MB |
| Seat map as 2 bits per seat | 50,000 × 2 ÷ 8 | 12.5 KB |

Look at the contrast. The front door sees 50,000 requests a second. The database that decides who gets a seat needs to
handle **about 63 hold attempts a second**, if someone controls the door. So the design is a tiny, strict core behind a
large, simple waiting room.

Also note that about 480,000 visitors will leave without an order. Telling them early and honestly is part of the product.

## 3. Define the contract

```http
GET  /events/:id/seatmap            → static geometry, cached for hours
GET  /events/:id/availability       → { version, bitmap }, cached for 1 s

POST /events/:id/holds              Idempotency-Key: …   Queue-Token: …
{ "seatIds": ["A-12", "A-13"] }
201 { "holdId": "h_1", "expiresAt": "…T10:12:08Z", "serverTime": "…T10:04:08Z", "total": 18000 }
409 { "error": "seats_taken", "seatIds": ["A-13"] }

POST /holds/:id/checkout            Idempotency-Key: …
202 { "orderId": "o_1", "status": "processing" }
GET  /orders/:id                    → processing | confirmed | failed
DELETE /holds/:id                   → release early
```

The hold is **all or nothing**: a couple does not want one of two seats. `409` lists the seats that were lost, so the
map can mark them. `serverTime` lets the client show a countdown that does not depend on a wrong device clock.

## 4. The simplest system that works

One PostgreSQL database with one row per seat, and one API. For a theatre with 400 seats this is the final design. The
important part, the hold, does not change at any later stage.

```sql
CREATE TABLE seats (
  event_id        bigint NOT NULL,
  seat_id         text   NOT NULL,
  status          text   NOT NULL DEFAULT 'free',   -- free | held | sold
  hold_id         uuid,
  hold_expires_at timestamptz,
  PRIMARY KEY (event_id, seat_id)
);
```

<ArchDiagram
  title="Ticket booking, stage by stage"
  :nodes="[
    { id: 'fan', label: 'Fans', icon: '🧑‍🤝‍🧑', col: 2, row: 1, kind: 'client', note: 'Show a countdown from server time, keep one idempotency key per intent, and never retry in a tight loop.' },
    { id: 'wait', label: 'Waiting room', icon: '⏳', col: 2, row: 2.2, at: 2, kind: 'edge', note: 'Static page plus a signed position, served by a CDN. It protects everything behind it.' },
    { id: 'api', label: 'Booking API', icon: '🖥️', col: 2, row: 3.5, kind: 'service', note: 'Requires a valid queue token. Places holds and starts checkouts. Stateless.' },
    { id: 'avail', label: 'Availability', icon: '🗺️', col: 3.8, row: 2.8, at: 2, kind: 'data', note: 'A 12.5 KB bitmap rebuilt every second and cached. Allowed to be slightly old.' },
    { id: 'db', label: 'Seats DB', icon: '🐘', col: 1, row: 5, kind: 'data', note: 'The only place that decides who gets a seat. One event lives on one primary.' },
    { id: 'saga', label: 'Order workflow', icon: '🔁', col: 2.8, row: 5, at: 3, kind: 'async', note: 'Durable steps: authorize, confirm seats, capture, issue tickets. Compensates when a step fails.' },
    { id: 'pay', label: 'Payment provider', icon: '💳', col: 4, row: 5, kind: 'external', note: 'Slow, sometimes silent. Called with idempotency keys and reconciled by webhook.' },
  ]"
  :edges="[
    { from: 'fan', to: 'api', label: 'hold, pay', until: 1 },
    { from: 'api', to: 'db', label: 'hold' },
    { from: 'api', to: 'pay', label: 'charge', until: 2 },
    { from: 'fan', to: 'wait', label: 'queue', at: 2 },
    { from: 'wait', to: 'api', label: 'token', at: 2 },
    { from: 'api', to: 'avail', label: 'publish', at: 2 },
    { from: 'api', to: 'saga', label: 'start', at: 3 },
    { from: 'saga', to: 'db', label: 'confirm', at: 3 },
    { from: 'saga', to: 'pay', label: 'pay', at: 3 },
  ]"
  :stages="[
    { title: 'A theatre', say: 'One database and one API. Holds are already correct, and stay the same from here on.' },
    { title: 'A crowd', say: 'The waiting room turns 50,000 arrivals a second into a steady 1,250 a minute. The map is served from a cached bitmap.' },
    { title: 'Payment that can fail anywhere', say: 'A durable workflow replaces the call inside the request, so a crash or timeout leaves no charge without a ticket.' },
  ]"
/>

## 5. What breaks first

1. **The front door.** 50,000 requests a second for a dynamic page.
2. **The seat map.** 5,000 people inside, refreshing 3 MB of JSON every 2 seconds, is 7.5 GB a second. The bitmap makes
   it 31 MB a second, and a CDN reduces origin traffic to one request a second per location.
3. **Popular rows.** Everyone clicks the front row, so most early holds conflict.
4. **Payment.** A slow provider keeps requests open, and a crash between "charged" and "sold" is the worst bug in the
   system.

## 6. Deep dives

### Preventing double booking

Three mechanisms work. Know what each is best at:

| Mechanism | How | Under contention |
| --- | --- | --- |
| Unique constraint | `UNIQUE (event_id, seat_id)` on a table of holds or tickets | The loser gets an error at once. Expiry needs extra care |
| Row lock | `SELECT … FOR UPDATE`, check, update | The loser waits, then sees that the seat is taken |
| Optimistic version | `UPDATE … WHERE version = $v` | The loser affects 0 rows and must re-read |

For seats with a status, use a transaction with ordered row locks:

```sql
BEGIN;
SELECT seat_id FROM seats
 WHERE event_id = $1 AND seat_id = ANY($2)
   AND (status = 'free' OR (status = 'held' AND hold_expires_at < now()))
 ORDER BY seat_id            -- the same lock order for everyone: no deadlocks
   FOR UPDATE;
-- fewer rows than requested? ROLLBACK and answer 409
UPDATE seats SET status = 'held', hold_id = $3, hold_expires_at = now() + interval '8 minutes'
 WHERE event_id = $1 AND seat_id = ANY($2);
COMMIT;
```

When two people want seat A-12, the second transaction waits a few milliseconds. PostgreSQL then re-checks the `WHERE`
against the updated row, finds it held, and leaves it out. The count is short, so the answer is `409`.

The `ORDER BY` matters. If one request locks A-12 then A-13, and another locks A-13 then A-12, they deadlock. Add
`NOWAIT` if you prefer an immediate error to a short wait.

As a last line of defence, `tickets` has its own `UNIQUE (event_id, seat_id)`. If every other piece of code is wrong,
the database still refuses to issue the same seat twice.

**Why not a lock in Redis?** It is fast, but at 63 holds a second speed is not the problem. A lock with a TTL can expire
while its owner still works, and the seat's truth would live in two systems
([locks](/modules/08-distributed/03-coordination)).

### Holds that expire

Expiry is a **condition in the query**, not a job. The `hold_expires_at < now()` clause makes an expired hold available
at that instant, even when every background worker is down. A sweeper still runs, but only to update the map and
statistics.

The delicate moment is a payment that starts at 7:58. When checkout begins, extend the hold **once**, for example to 5
more minutes, and mark it as paying. Allow it only once, or a bot can hold seats forever. Also cap active holds per
account.

### Payment as a saga

The seat is in your database and the money is not, so there is no shared transaction. Use authorize and capture:

1. **Authorize** the amount at the provider. This reserves money but moves none.
2. **Confirm seats** in one local transaction: `UPDATE … SET status = 'sold' WHERE hold_id = $1 AND status = 'held'`,
   check the row count, insert the tickets and an outbox event.
3. **Capture** the payment.
4. **Send tickets**, triggered by the outbox.

| Failure | Reaction |
| --- | --- |
| Authorization declined | Keep the hold, let the user try another card |
| Authorization times out | Retry with the same key, or query its status. Never assume "failed" |
| Hold lost before step 2 | **Void** the authorization. No money moved |
| Capture fails | Retry for days if needed: the authorization usually stays valid that long |
| Process crashes anywhere | The durable workflow continues from its last recorded step |

The order is chosen so that the irreversible step comes last. Charging first and discovering a lost seat means a
refund, a fee and an angry customer. Step 2 is the point of no return: before it we compensate, after it we push
forward until it succeeds ([sagas](/modules/08-distributed/04-idempotency-sagas)).

Webhooks from the provider arrive late, twice or out of order. Treat them as a hint to re-read the payment's status,
and run a daily reconciliation that compares captures with sold seats. It should find nothing. The day it does, you
want to know before the customer.

### The waiting room

Admission control works because it is far simpler than what it protects:

- Before opening, every visitor gets a random number, so arriving at 09:00 or 09:59 is equal, and refreshing does not
  help. After opening, latecomers join at the end.
- The position is a **signed token** in a cookie. The server keeps no list.
- The page polls one small CDN-cached object, `{ "nowServing": 18250 }`. With 500,000 people polling every 15 seconds,
  that is 33,000 requests a second for the CDN, and about one a second per location for you.
- When `position <= nowServing`, the browser exchanges its token for an entry pass, valid for about 15 minutes and tied
  to the account.

`nowServing` is a **control loop**, not a constant. Increase it when people leave or finish. Slow down when the error
rate or the payment latency rises. If the provider has an outage, stop it, and everyone keeps their place.

Tell the truth on the page. After 20 minutes 25,000 people have been admitted, and someone at position 300,000 has
practically no chance. "Very unlikely" is kinder than a progress bar.

### Seat-map freshness

Send the geometry once, as a cached static file. Send availability as a bitmap with a version, rebuilt each second from
the database and cached for one second. People inside poll it every 2 seconds, or receive changes over SSE.

A stale map causes only a `409`, never a wrong sale. So optimize for a *useful* conflict: mark the lost seats, keep the
rest of the selection and suggest neighbours. "Best available" helps most, because the server picks seats and spreads
the crowd over the whole stadium.

### Bots

No single control works, so stack them: a verified account created before the sale, limits per account and payment
card, one entry pass per account, and a check for risky sessions at the entrance to the queue rather than at checkout.
Named tickets and controlled resale reduce the profit, which is more effective than detection. Expect false positives,
and leave a path for a real fan who was flagged.

### What the client must do

- Generate the idempotency key when the user *decides* (opens the checkout) and reuse it for each retry. A key made
  inside `fetch` protects nothing.
- Count down from `expiresAt − serverTime`, announce the last minutes to screen readers, and explain what happens at
  zero.
- After "Pay", show the order status by polling `GET /orders/:id`. On a reload, the page must return to that status, not
  to an empty checkout.
- Make the map operable without a mouse: a list of sections, rows and prices next to it. 50,000 focusable SVG nodes
  help nobody. Draw on canvas and keep the list as the accessible path.
- Back off when requests fail. Never refresh faster.

## 7. Trade-offs and next steps

| Decision | Gained | Paid | I would change it if |
| --- | --- | --- | --- |
| One primary per event | A simple, provable guarantee | A ceiling per event | One event needed thousands of holds a second |
| Waiting room | A small, calm core | People wait and see it | Demand never exceeded capacity |
| Authorize, then capture | No refunds for lost seats | More states | The payment method cannot reserve: then hold, charge and refund on failure |
| 1-second map | 12.5 KB and cacheable | Some `409`s | Seats were few and expensive |

To run 100 on-sales at once, partition by `event_id`: events never share a seat. For general admission without seats,
replace rows with a counter, `UPDATE … SET remaining = remaining - $n WHERE remaining >= $n`, and split it into 10
sub-counters if one row becomes hot.

## ▶ Walkthrough

<SequencePlayer
  title="Two fans, one seat, and a payment timeout"
  :actors="[
    { id: 'ana', label: 'Ana', icon: '👩' },
    { id: 'api', label: 'Booking', icon: '🖥️' },
    { id: 'db', label: 'Seats DB', icon: '🐘' },
    { id: 'pay', label: 'Payments', icon: '💳' },
    { id: 'bo', label: 'Bo', icon: '👨' },
  ]"
  :steps="[
    { from: 'ana', to: 'api', label: 'hold A-12, A-13', say: 'Ana left the waiting room and asks for two seats.' },
    { from: 'bo', to: 'api', label: 'hold A-13', say: 'Bo sees the same map, one second old, and asks for one of them at the same moment.' },
    { from: 'api', to: 'db', label: 'lock rows in order', say: 'Both requests try to lock the row of seat A 13. The database lets one of them go first.' },
    { from: 'db', to: 'api', label: 'Ana 2, Bo 0 rows', kind: 'res', say: 'Ana gets two rows. Bo waited a few milliseconds and gets none.' },
    { from: 'api', to: 'ana', label: '201, 8 minutes', kind: 'res', say: 'Ana has eight minutes, measured on the server.' },
    { from: 'api', to: 'bo', label: '409 A-13 taken', kind: 'error', say: 'Bo loses quickly and sees neighbouring seats instead.' },
    { from: 'ana', to: 'api', label: 'checkout + key', say: 'Ana pays. The hold is extended once, so it cannot expire in the middle of the payment.' },
    { from: 'api', to: 'pay', label: 'authorize + key', say: 'The workflow asks the provider to reserve the money.' },
    { from: 'pay', to: 'api', label: 'timeout', kind: 'error', say: 'No answer. The money may or may not be reserved.' },
    { from: 'api', to: 'pay', label: 'same key again', say: 'The workflow repeats the call with the same key, so it can never reserve twice.' },
    { from: 'pay', to: 'api', label: 'authorized', kind: 'res', say: 'The provider returns the original result.' },
    { from: 'api', to: 'db', label: 'held to sold', say: 'The seats become sold and the tickets are inserted in one local transaction.' },
    { from: 'api', to: 'pay', label: 'capture', say: 'Only now does money move. If this fails, it is retried until it works.' },
    { from: 'api', to: 'ana', label: 'confirmed', kind: 'event', say: 'Ana\'s page, which was polling the order, shows the tickets.' },
  ]"
/>

## 🎬 Watch

<VideoEmbed id="pomxJOFVcQs" title="Relational Database ACID Transactions (Explained by Example)" author="Hussein Nasser" />

## What interviewers look for

| Signal | Weak | Strong |
| --- | --- | --- |
| Correctness | "Use a distributed lock" | One row, one transaction, plus a unique constraint as a net |
| Load | Scales the database for 50,000/s | Limits admission and shows the core needs about 63/s |
| Holds | A cron job frees seats | Expiry in the query, a single extension at checkout |
| Payment | "Call the payment API" | Order of steps, unknown outcomes, voids, reconciliation |
| Experience | Not mentioned | Honest queue, useful `409`, status that survives a reload |

## Common pitfalls

::: warning Check, then update, without a lock
Reading "free" and then writing "held" in separate steps sells the seat twice under load. The check and the change must
be one atomic operation.
:::

::: warning Holding seats when they are clicked
If each click on the map places a hold, browsing blocks inventory. Hold when the user confirms the selection.
:::

::: warning Calling the provider inside the transaction
A 10-second payment call would keep row locks and a connection for 10 seconds. Commit first, call, then commit the
result.
:::

::: warning Autoscaling as the plan for 10:00
The crowd arrives in seconds, and new instances take minutes. Scale up beforehand, and let the waiting room absorb what
you guessed wrong.
:::

## Quiz

<Quiz :questions="[
  { q: 'The sweeper that releases expired holds has been down for an hour. What happens in a good design?', options: ['Expired seats stay blocked until it restarts', 'Nothing important: the hold query checks expiry', 'Seats may be sold twice during that hour', 'All active holds are lost at once'], answer: 1, explain: 'Expiry is part of the WHERE clause, so an expired hold counts as free. The sweeper only tidies the map.' },
  { q: 'You admit 5,000 concurrent buyers who stay 5 minutes on average. How many get in per minute?', options: ['250', '500', '5,000', '1,000'], answer: 3, explain: 'Throughput is concurrency divided by duration: 5,000 / 5 = 1,000 a minute.' },
  { q: 'Why authorize first and capture after the seats are marked sold?', options: ['The irreversible step comes last', 'Providers charge less for two calls', 'Capture is faster than authorization', 'It avoids the need for idempotency keys'], answer: 0, explain: 'If the seat is lost, voiding an authorization moves no money. After a charge, you would owe a refund.' },
  { q: 'The seat map may be a second old. What is the consequence?', options: ['Two people may buy the same seat', 'The payment may fail at capture', 'Someone may get a 409 when holding', 'The countdown may be wrong'], answer: 2, explain: 'The map is a hint. The transaction decides, so staleness costs a conflict and never correctness.' },
  { q: 'Two orders, for A-1 with A-2 and for A-2 with A-1, sometimes deadlock. What fixes it?', options: ['A longer lock timeout', 'Moving the holds into Redis', 'Locking the rows in a consistent order', 'Allowing only one seat per order'], answer: 2, explain: 'Deadlock needs opposite lock orders. Sorting by seat id before locking removes the cycle.' },
]" />

## Key takeaways

- Separate the strict core (the hold) from the relaxed surroundings (map, queue, notifications).
- One transaction with ordered row locks prevents double booking, and a unique constraint on tickets backs it up.
- Expiry belongs in the query. Jobs only clean up.
- Put the irreversible step last, use idempotency keys everywhere, and treat a timeout as unknown.
- Control admission: concurrency divided by duration gives a rate your core can serve.
- The client owns the idempotency key, the honest countdown and a status page that survives a reload.
