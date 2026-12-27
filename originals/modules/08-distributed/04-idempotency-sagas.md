# Idempotency, outbox & sagas

> After this lesson you can make an effect happen once although its messages arrive zero, one or many times, and design
> multi-step processes that end in a sensible state after any failure.

## Why it matters

A user taps "Pay" in a train tunnel. The spinner runs for ten seconds, then: "Something went wrong. Try again?" They try again. Were
they charged once, twice or not at all?

Your client cannot know. The request may have been lost on the way out, or processed with only the *response* lost. The two look
identical in the browser. So the answer has to be designed into the request before it is sent.

## Exactly-once delivery, and what you can have instead

A sender that hears nothing has two options:

- **Do not resend.** Each message arrives zero or one times: *at most once*. Some are lost.
- **Resend until acknowledged.** Each message arrives one or more times: *at least once*. Some are duplicated.

There is no third option on an unreliable network, because the acknowledgement can be lost too. **Exactly-once delivery** to an arbitrary
receiver does not exist. What you can build is an exactly-once **effect**:

> at-least-once delivery + a receiver that recognizes duplicates = one effect

When a product advertises exactly-once, look for the boundary. Kafka's transactions, for example, cover reading from Kafka, processing and
writing to Kafka. An email sent in the middle is outside.

## Idempotency

An operation is idempotent if doing it twice has the same effect as doing it once. Some operations are so by nature:

| Naturally idempotent | Not idempotent | Made idempotent |
| --- | --- | --- |
| `SET color = 'red'` | `SET likes = likes + 1` | Insert `(user_id, post_id)`, unique |
| `DELETE` by ID | `INSERT` with a server-made ID | Insert with a **client-made** ID |
| `PUT` of the full resource | "Move 10 px right" | "Move to x = 120" |

Prefer rewriting an operation into the first column. When you cannot, use an **idempotency key**.

### Designing an idempotency key

The client generates one random key **per user intention** and sends it on every attempt. A new tap on "Pay" for a new order is a new
intention. An automatic retry, or the user pressing "Try again", is not.

```ts
async function handlePayment(userId: string, key: string, body: PaymentRequest) {
  const hash = sha256(canonicalJson(body))
  return db.transaction(async (tx) => {
    // A concurrent duplicate waits here until the first transaction finishes.
    const claimed = await tx.query(
      `INSERT INTO idempotency_keys (user_id, key, body_hash) VALUES ($1, $2, $3)
       ON CONFLICT DO NOTHING RETURNING key`, [userId, key, hash])
    if (claimed.rowCount === 0) {
      const { rows: [prev] } = await tx.query(
        'SELECT body_hash, status, response FROM idempotency_keys WHERE user_id = $1 AND key = $2',
        [userId, key])
      if (prev.body_hash !== hash) return { status: 422, body: { error: 'key reused with a different body' } }
      return { status: prev.status, body: prev.response }        // replay the first answer
    }
    const result = await createPayment(tx, userId, body)          // database work only
    await tx.query(
      'UPDATE idempotency_keys SET status = $3, response = $4 WHERE user_id = $1 AND key = $2',
      [userId, key, result.status, result.body])
    return result
  })
}
```

The decisions hidden in it:

- **Storage.** The key is written in the **same transaction** as the effect. If they can commit separately, a crash in between brings the
  problem back.
- **Scope.** Keys are unique per user and operation. Otherwise one user could read another's stored response by sending the same key.
- **Same key, different body.** That is a client bug. Reject it. Replaying the old answer would hide it.
- **Concurrent duplicates.** The unique index makes the second wait. Returning 409 with "still in progress" is also fine.
- **Which results to store.** Store successes and final rejections. Do not store "database unavailable", or every retry will fail forever. Here
  the rollback takes care of that.
- **Lifetime.** Longer than the longest possible retry. For an interactive client a day is common. For an offline client it must exceed the offline
  window.

::: tip 🌉 Frontend bridge
Generate the key when the user **commits to the intention**, not inside the fetch wrapper. A key created in `mutationFn` is new for every retry
and protects nothing. In TanStack Query terms, put it in the mutation *variables*. If the page may reload in the middle, store it next to the
draft.
:::

## The dual-write problem

An order service saves an order, then publishes `order.created` so that others can react.

```ts
await db.insert(order)
await broker.publish('order.created', order)   // a crash before this line: the order exists, nobody knows
```

Swapping the lines gives the opposite bug: an event for an order that does not exist. `try/catch` cannot help, because a crashed process
runs no `catch`. Any code that updates **two systems without a shared transaction** has this problem: database and cache, database and search
index, database and email.

### Transactional outbox

Write the event into a table **in the same transaction** as the data. A separate relay publishes it.

```sql
BEGIN;
INSERT INTO orders (id, user_id, total) VALUES (...);
INSERT INTO outbox (id, topic, payload) VALUES (...);
COMMIT;

-- relay, in a loop
SELECT * FROM outbox WHERE published_at IS NULL ORDER BY created_at
LIMIT 100 FOR UPDATE SKIP LOCKED;     -- publish each, then set published_at, then commit
```

Now either both rows exist or neither does. The relay can crash after publishing and before marking the row, so events are delivered **at least
once**, and consumers must deduplicate. With several relays, or after a retry, events can also arrive out of order, so include a per-entity
sequence number if order matters.

**Change data capture (CDC)** is the same idea without polling: a tool reads the database's replication log and publishes committed changes. It
has lower latency and puts less load on the tables, but it is another system to run. Publishing raw table changes also makes your schema a public
contract. Pointing CDC at the outbox table avoids that.

### The inbox: deduplicating on the receiving side

```ts
await db.transaction(async (tx) => {
  const fresh = await tx.query(
    'INSERT INTO inbox (consumer, message_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', ['email', msg.id])
  if (fresh.rowCount === 0) return            // seen before: just acknowledge it
  await applyEffect(tx, msg)
})
await broker.ack(msg)                          // a crash before this means redelivery, which is harmless
```

This works when the effect is in the same database. For an external effect, pass the message ID as the provider's idempotency key. If there is
none, choose which failure you prefer: record first and risk a missing email, or send first and risk two.

<ArchDiagram
  title="From a dual write to an effect that happens once"
  :nodes="[
    { id: 'ui', label: 'Browser', icon: '🌐', col: 1, row: 1, kind: 'client', note: 'Creates one idempotency key per intention and sends it on every retry.' },
    { id: 'api', label: 'Order API', icon: '🖥️', col: 1, row: 2.5, kind: 'service', note: 'Stage 1: writes to two systems. Stage 2: writes to one database in one transaction.' },
    { id: 'db', label: 'Orders + outbox', icon: '🐘', col: 1, row: 4, kind: 'data', note: 'The order, the idempotency key and the outgoing event commit together or not at all.' },
    { id: 'relay', label: 'Relay or CDC', icon: '📤', col: 2.5, row: 4, kind: 'async', at: 2, note: 'Publishes outbox rows until the broker confirms them. It may publish one twice.' },
    { id: 'mq', label: 'Broker', icon: '📬', col: 3, row: 2.5, kind: 'async', note: 'Delivers at least once.' },
    { id: 'mail', label: 'Email worker', icon: '✉️', col: 4, row: 4, kind: 'service', note: 'Checks its inbox table first, so a repeated message has no second effect.' },
  ]"
  :edges="[
    { from: 'ui', to: 'api', label: 'POST + key' },
    { from: 'api', to: 'db', label: 'transaction' },
    { from: 'api', to: 'mq', label: 'publish', until: 1 },
    { from: 'db', to: 'relay', label: 'read', at: 2 },
    { from: 'relay', to: 'mq', label: 'publish', kind: 'async', at: 2 },
    { from: 'mq', to: 'mail', label: 'at least once', kind: 'async' },
  ]"
  :stages="[
    { title: 'Dual write', say: 'The API commits the order and then publishes. A crash between the two loses the event, and nothing records that it happened.' },
    { title: 'Transactional outbox', say: 'The event is a row in the same transaction. The relay publishes it later, possibly twice, and the consumer discards repeats.' },
  ]"
/>

## Sagas: transactions that span services

Booking a trip needs a seat, a payment and a hotel, owned by three services. There is no shared transaction. A **saga** is a sequence of local
transactions, each with a **compensation** that undoes its business effect.

| Step | Compensation |
| --- | --- |
| Hold seat (expires in 15 minutes) | Release seat |
| Reserve hotel | Cancel reservation |
| Charge card (**pivot**) | Refund |
| Send confirmation | None: only retried until it succeeds |

Design rules:

- **Compensation is not rollback.** Others may have seen the intermediate state. A refund appears on the statement next to the charge. An email cannot be unsent.
- **Order steps by how hard they are to undo.** Reversible holds first, then the pivot, then steps that can always be retried to success.
- **Every step and compensation must be idempotent**, because each will be retried.
- **Sagas have no isolation.** Other requests see half-finished work, so make it explicit: `status = 'pending'`, not a normal-looking order.

| | Orchestration | Choreography |
| --- | --- | --- |
| How | One coordinator stores progress and calls each service | Each service reacts to events from the others |
| Good for | More than about three steps, timeouts, "where is my order?" | Two or three loosely related reactions |
| Risk | The coordinator collects too much logic | Nobody can see the whole process; event cycles |

The orchestrator's state must be durable, so that a restart continues where it stopped. Durable workflow engines provide this. A table with a `step` column and
a worker is a fine start.

**What about two-phase commit?** 2PC asks every participant to *prepare*, then tells all of them to *commit*. It is atomic, but a participant that has prepared must
hold its locks until the coordinator answers. If the coordinator dies at that moment, they wait. It also needs every participant to support it, which most HTTP APIs
do not. It is reasonable inside one database product or between two systems you control. It is not an option with a payment provider.

## Designing the in-between states

A saga that takes twenty seconds is a **product state**, not a loading state. The UI needs an answer to each of these:

| State | Show | Avoid |
| --- | --- | --- |
| Accepted, not finished | "Confirming your seat", with a page the user may leave and reopen | A spinner tied to one request |
| Outcome unknown (timeout) | "We're checking whether this went through", then ask by key | "Failed. Try again?" |
| Compensated | What was undone and when money returns | A generic error |
| Needs the user | One specific action, and a deadline | Silently cancelling |

The API equivalent: return `202 Accepted` with a status URL, and let the client poll it or subscribe.

## Choosing

| Option | Choose it when | Avoid it when |
| --- | --- | --- |
| Naturally idempotent operation | You can say the target state, not the change | The change itself is the meaning, as in a transfer |
| Idempotency key | A retry must not repeat money, messages or creation | The operation is already idempotent |
| Outbox | A database change must reliably trigger something | Losing an occasional event is harmless |
| Saga | Steps belong to different services or providers | All the data fits in one database: use a transaction |
| Two-phase commit | A few participants that all support it, short transactions | Third-party APIs, high contention |

The cheapest saga is the one you avoid. If two services always change together, consider whether they should be one.

::: info 📌 Corkboard
`POST /boards/:id/ops` is Corkboard's idempotent write. The client creates the **op ID** when the user acts, stores the op in the IndexedDB outbox, and sends it until it
is acknowledged. The server has a unique index on `(board_id, op_id)`. A duplicate returns the original `seq`. Because clients may be offline for 7 days, a 24-hour key table
would be wrong. The permanent `ops` log is the deduplication record. The browser outbox is the same pattern as the server one: save the change and the intention to send
it together, then deliver at least once.
:::

## ▶ Walkthrough

<SequencePlayer
  title="A lost response, a retry and a repeated event"
  :actors="[
    { id: 'ui', label: 'Browser', icon: '🌐' },
    { id: 'api', label: 'Order API', icon: '🖥️' },
    { id: 'db', label: 'Database', icon: '🐘' },
    { id: 'mail', label: 'Email worker', icon: '✉️' },
  ]"
  :steps="[
    { from: 'ui', to: 'api', label: 'POST, key k1', say: 'The user taps pay. The client creates the key once, for this intention.' },
    { from: 'api', to: 'db', label: 'key+order+event', say: 'One transaction stores the key, the order and an outbox row.' },
    { from: 'api', to: 'ui', label: '201, lost', kind: 'error', say: 'The response never reaches the browser. The order exists, but the client sees only a timeout.' },
    { from: 'ui', to: 'api', label: 'POST, key k1', say: 'The client retries with the same key.' },
    { from: 'api', to: 'db', label: 'insert key k1', say: 'The insert conflicts with the existing key, so no new order is created.' },
    { from: 'db', to: 'api', label: 'stored answer', kind: 'res', say: 'The API reads the answer saved the first time.' },
    { from: 'api', to: 'ui', label: '201, same order', kind: 'res', say: 'The client receives what it would have received before. One order, two requests.' },
    { from: 'db', to: 'mail', label: 'event e9, via the relay', kind: 'event', say: 'Meanwhile the relay publishes the outbox row, and the email worker receives it.' },
    { from: 'mail', to: 'db', label: 'inbox e9: new', say: 'The worker records the message ID. It is new, so the worker queues the email.' },
    { from: 'db', to: 'mail', label: 'event e9, again', kind: 'event', say: 'The relay crashed before marking the row as published, so it sends the event again.' },
    { from: 'mail', to: 'db', label: 'inbox e9: seen', say: 'The ID is already there. The worker acknowledges it and does nothing. Two deliveries, one effect.' },
  ]"
/>

## Common pitfalls

::: warning Checking first, then inserting
"Select the key; if it is missing, do the work" has a gap. Two concurrent retries both find nothing. Let a unique constraint decide, and handle the conflict.
:::

::: warning Using a hash of the body as the key
Two genuine, identical orders become one. A user who buys the same coffee twice means it twice. Intention cannot be derived from content.
:::

::: warning Calling a provider inside the transaction
The database can roll back; the charge cannot. Store a pending record, commit, call the provider with a key derived from that record, then store the result. A background job settles
records stuck in pending.
:::

::: warning Compensations nobody has run
The refund path runs rarely, usually during an incident. Test it like a feature, and raise an alert when a compensation itself keeps failing: a person has to step in.
:::

## Quiz

<Quiz :questions="[
  { q: 'Where should the client create an idempotency key for a checkout button?', options: ['In the HTTP client, once per request sent', 'When the user commits to this purchase, reused by every retry', 'On the server, returned with the first response', 'From a hash of the cart contents'], answer: 1, explain: 'The key identifies an intention. Created per request it changes on each retry, and a hash would merge two genuine identical purchases.' },
  { q: 'A service saves to its database, then publishes an event. Rarely, events are missing. What fixes it?', options: ['Publish before saving to the database', 'Wrap both calls in try/catch and log failures', 'Write the event to an outbox table in the same transaction', 'Retry the publish call three times'], answer: 2, explain: 'The gap is a crash between two systems. Only putting both facts in one transaction closes it, and a relay then publishes at least once.' },
  { q: 'Your consumer writes to an inbox table and still sends duplicate emails now and then. The email call comes before the commit. Why?', options: ['The transaction can roll back after the email was sent', 'The broker delivers messages out of order', 'The inbox table needs a longer retention', 'Two consumers have different names'], answer: 0, explain: 'The email is outside the transaction. If the commit fails, the message is redelivered and looks new. Pass the message ID to the provider as an idempotency key.' },
  { q: 'In a booking saga, where do you put the card charge?', options: ['First, to be sure the customer can pay', 'Last, after the confirmation email', 'In parallel with everything, for speed', 'After the reversible holds, before steps that can only be retried'], answer: 3, explain: 'Holds are easy to release. After the charge, which is costly to undo, only steps that will eventually succeed should remain.' },
  { q: 'A payment request times out in the browser. What should the UI do?', options: ['Say that it failed and offer a new attempt', 'Assume success, since most requests succeed', 'Say it is being checked, and ask the server using the same key', 'Reload the page to clear the state'], answer: 2, explain: 'A timeout means the outcome is unknown. The key makes it safe to ask again and learn the real result.' },
]" />

## Key takeaways

- A timeout means **unknown**, not failed. Design requests so that asking again is safe.
- Exactly-once **delivery** does not exist. At-least-once plus deduplication gives an exactly-once **effect**.
- Create idempotency keys per **intention**, store them in the same transaction as the effect, and keep them longer than the longest retry.
- Two systems without a shared transaction are a dual write. Use an **outbox**, and an **inbox** on the other side.
- Sagas compensate; they do not roll back. Do reversible steps first, and store the progress.
- In-between states are product states. Name them and give them a screen.
