# Design a chat backend

> After this lesson you can design message delivery that survives reconnects, assign one order per conversation, and size the connection layer, receipts and history.

## Why it matters

Chat looks like "open a WebSocket and broadcast". That version works in a demo and fails on a train. A socket delivers
messages only while it is open, and phones close sockets all the time. The real product is a **durable, ordered log per
conversation**, and the socket is an optimization that makes new entries arrive sooner.

Keep that sentence in mind and most of the design follows. The same shape appears in Corkboard's op stream,
comments, order tracking and any other feature where people watch the same thing change.

::: tip Try it first
**Prompt:** design the backend for a messaging app with one-to-one and group chats, delivery and read receipts, and
several devices per user. Set a timer for 20 minutes. Decide early what happens to a message when the recipient's
phone is off. The client half is in [Design a chat client](/modules/11-frontend-cases/03-chat-client).
:::

## 1. Clarify scope

| Question | Assumption here |
| --- | --- |
| Group size | Up to 500 members. Broadcast channels are a different product |
| Delivery | A message accepted by the server is never lost |
| Order | Everyone sees the same order inside a conversation. No order across conversations |
| Devices | Up to 5 per user, all with full history |
| Receipts | Delivered and read, per member |
| Latency | p95 under 300 ms from send to display when both are online |
| Encryption | In transit and at rest. End-to-end is discussed as a variation |

Out of scope: calls, reactions and moderation tools.

## 2. Set the numbers

Assume 50 million daily users who send 40 messages each, and 10 million devices connected at peak.

| Quantity | Arithmetic | Result |
| --- | --- | --- |
| Messages | 50 M × 40 = 2 B a day ÷ 86,400 | ≈ 23,000/s, peak ≈ 116,000/s |
| Storage | 2 B × 300 bytes | 600 GB a day, ≈ 219 TB a year, ≈ 660 TB with 3 copies |
| Deliveries, peak | 116,000 × 3 online devices per message | ≈ 350,000/s |
| Gateways | 10 M ÷ 50,000 connections each | 200 instances, plus headroom |
| Heartbeats | 10 M ÷ 30 s | ≈ 333,000/s |

The message rate is high and ordinary. What is unusual is the **state**: 10 million open connections, each tied to one
machine. Heartbeats are as frequent as deliveries, so the interval is a real cost decision. Doubling it halves that
traffic and doubles the time to notice a dead connection.

## 3. Define the contract

```ts
// client → server
type ClientFrame =
  | { t: 'send'; conversationId: string; clientId: string; body: string } // clientId: UUID made once
  | { t: 'read'; conversationId: string; seq: number }                    // read everything up to seq
  | { t: 'ping' }

// server → client
type ServerFrame =
  | { t: 'ack'; clientId: string; seq: number; at: string }  // stored, will not be lost
  | { t: 'message'; conversationId: string; seq: number; clientId: string; senderId: string; body: string }
  | { t: 'receipt'; conversationId: string; userId: string; delivered: number; read: number }
```

```http
GET /conversations/:id/messages?after=1041&limit=100     → fill a gap
GET /conversations/:id/messages?before=900&limit=50      → scroll back
GET /sync?cursor=…                                       → what changed in all my conversations
```

Two contracts matter more than the frames. An **ack means stored**, not delivered. And **`seq` has no gaps** inside a
conversation: a client that holds 1041 and receives 1043 knows, without asking, that it missed one message.

## 4. The simplest system that works

One server holds the sockets, writes to PostgreSQL, and loops over the connected members. With one process there is no
routing problem and the order is trivial. It may carry tens of thousands of connections, which is plenty for an
internal tool. Even here, clients catch up with `after=seq` when they reconnect.

<ArchDiagram
  title="Chat backend, stage by stage"
  :nodes="[
    { id: 'a', label: 'Sender', icon: '📱', col: 1, row: 1, kind: 'client', note: 'Shows the message at once, keeps it in an outbox, and resends with the same clientId until it gets an ack.' },
    { id: 'b', label: 'Recipient', icon: '💻', col: 3, row: 1, kind: 'client', note: 'Tracks the last seq per conversation. A gap triggers a fetch.' },
    { id: 'gw', label: 'Gateways', icon: '🔌', col: 2, row: 2.3, kind: 'edge', note: 'Hold sockets and nothing else. No business logic, so they are deployed rarely and drained slowly.' },
    { id: 'chat', label: 'Chat service', icon: '🖥️', col: 2, row: 3.6, at: 2, kind: 'service', note: 'Checks membership, assigns seq, stores the message and hands it to fan-out.' },
    { id: 'db', label: 'Message store', icon: '🗄️', col: 1, row: 5, kind: 'data', note: 'Source of truth, partitioned by conversation. From stage 3 a wide-column or sharded store.' },
    { id: 'route', label: 'Routing table', icon: '🧭', col: 3.7, row: 2.8, at: 2, kind: 'data', note: 'Maps a user to the gateways holding their devices. Entries expire unless heartbeats renew them.' },
    { id: 'fan', label: 'Fan-out', icon: '📬', col: 2.6, row: 5, at: 3, kind: 'async', note: 'A log partitioned by conversation. Workers look up members and devices, and push to gateways.' },
    { id: 'push', label: 'Push provider', icon: '🔔', col: 4, row: 5, at: 3, kind: 'external', note: 'APNs, FCM or web push, for members without a live connection. A hint to sync, not the message itself.' },
  ]"
  :edges="[
    { from: 'a', to: 'gw', label: 'send', both: true },
    { from: 'gw', to: 'b', label: 'deliver', both: true },
    { from: 'gw', to: 'db', label: 'INSERT', until: 1 },
    { from: 'gw', to: 'chat', label: 'RPC', both: true, at: 2 },
    { from: 'chat', to: 'db', label: 'append', at: 2 },
    { from: 'chat', to: 'route', label: 'who is where', at: 2 },
    { from: 'chat', to: 'fan', label: 'event', kind: 'async', at: 3 },
    { from: 'fan', to: 'push', label: 'offline', kind: 'async', at: 3 },
  ]"
  :stages="[
    { title: 'One server', say: 'Sockets, order and storage in one process. It ends when the connections no longer fit, or when you need to deploy at noon.' },
    { title: 'Split connections from logic', say: 'Gateways only hold sockets. A routing table tells the chat service where each user is connected.' },
    { title: 'Fan out asynchronously', say: 'The sender is acknowledged after storage. Large groups, offline members and push providers no longer slow the send.' },
  ]"
/>

## 5. What breaks first

1. **Two servers.** Ana is on gateway 12 and Bo on gateway 87. Someone has to know that.
2. **Deployments.** Restarting a gateway drops 50,000 connections. If all reconnect within a second, the login path
   sees a spike of 50,000 requests. Spread over 30 seconds, it is about 1,700 a second.
3. **Large groups.** One message to 500 members with 2 devices each is up to 1,000 deliveries.
4. **History.** At 600 GB a day, one database is full within weeks.

## 6. Deep dives

### Finding the connection

The **routing table** maps `userId → [{ gatewayId, connectionId }]` in Redis. The gateway writes an entry at connect,
renews it with heartbeats and lets it expire after, say, 90 seconds. For 10 million connections at about 100 bytes each,
that is 1 GB.

The table will be wrong at times: a gateway crashes, and its entries survive for up to 90 seconds. So a push to a
gateway is **at most once and best effort**. That is fine, because the message is already in the log, and the client
finds the gap by `seq`. Try to make routing perfectly reliable and you build a second database.

The alternative is pub/sub, where each gateway subscribes to the channels of its users. It is simpler, with no table to
clean up. With cluster-wide pub/sub, though, every node may see all traffic. Corkboard uses that at 4,600 deliveries a
second. At 350,000 a second, direct routing wins.

### One order per conversation

Client clocks cannot order messages, because phones disagree by minutes. Two servers' clocks disagree by milliseconds,
which is enough to swap a question and its answer. Let one place count, per conversation:

```sql
BEGIN;
UPDATE conversations SET last_seq = last_seq + 1 WHERE id = $1 RETURNING last_seq;  -- row lock
INSERT INTO messages (conversation_id, seq, client_id, sender_id, body)
VALUES ($1, $2, $3, $4, $5);          -- UNIQUE (conversation_id, client_id)
COMMIT;
```

The row lock serializes writers of *one* conversation, which is the scope we need. If a transaction takes 2 ms, one
conversation can accept about 500 messages a second, far more than 500 people type. Since the counter and the insert
commit together, a failed insert rolls the counter back and leaves no gap.

A retry with the same `client_id` violates the unique constraint. Roll back, look up the original row and return its
`seq` as a normal ack. This is how **at-least-once sending becomes one message**
([idempotency](/modules/08-distributed/04-idempotency-sagas)).

A store without such transactions needs another single writer: route each conversation to one partition owner, which
counts in memory and writes with a fencing token, so a replaced owner cannot continue.

### Receipts without drowning in rows

The naive model stores one row per message and member. In a 500-member group, 100 messages make 50,000 receipt rows
twice over, for delivered and read.

Use **cursors** instead. For each member keep `delivered_seq` and `read_seq`. "Read up to 1043" covers every earlier
message. That is 500 rows, updated in place, regardless of how many messages there are. A message shows as read by
everyone when the *minimum* `read_seq` of the other members has passed it.

Updates are monotonic, `SET read_seq = GREATEST(read_seq, $1)`, so late or repeated receipts do no harm. The client
sends one after it stops scrolling, not one for each message. For large groups, do not broadcast receipts at all. Send
a count when someone opens the message details.

### Group fan-out

Store each message **once per conversation**, not once per member. With an assumed average of 10 members, copying into
inboxes would turn 600 GB a day into 6 TB.

What *is* per member is the conversation list: last message, unread count, position. Updating 500 list entries per
message is the feed problem again. Derive it instead: unread = `last_seq − read_seq`, computed when the list loads. The
list needs one read per conversation shown, about 20 for the first screen.

Broadcast channels with 100,000 subscribers break this fan-out. Handle those like a feed: clients of a very large
channel poll or subscribe to a shared topic.

### Offline members, push and device sync

If a member has no live connection, or no delivery confirmation arrives within a few seconds, send a push notification.
Treat it as a **hint**: providers may delay, collapse or drop pushes. The app wakes, calls `/sync`, and fetches from the
log. Including text in the push is a privacy decision, because it passes through a third party and shows on a lock
screen.

**Several devices** need no special protocol. Each device keeps its own cursor, the highest `seq` it has stored per
conversation, and catches up from there. Read state belongs to the *user*: reading on the laptop advances `read_seq`,
and the phone clears its badge when it receives that receipt.

After two weeks offline, fetching every conversation is wasteful. `/sync` returns the list of changed conversations
with their latest `seq`, and the client loads messages only when one is opened.

### Partitioning history

Partition by conversation and cluster by `seq`. Both reads, "after 1041" and "before 900", become one contiguous range
scan on one partition. Partitioning by user would copy messages, and partitioning by time would send all of today's
writes to one node.

Conversations grow without limit, so add a bucket: `(conversation_id, seq / 100000)`. At 300 bytes a bucket stays near
30 MB. The client knows the `seq` it wants, so it can compute the bucket.

Most reads hit the last days. Move old buckets to cheaper storage and accept a slower scroll-back. After a year, that
is most of the 219 TB.

### What the client must do

Create the `clientId` once, store the message in IndexedDB **before** sending, and keep resending until the ack. Render
by `seq`, with unacknowledged messages at the end. Dedupe by `clientId`, since your own message comes back as a
`message` frame too. On a gap, fetch `after=` instead of guessing. Reconnect with exponential backoff **and full
jitter**, since the client is what turns a gateway restart into a stampede or a ripple.

## 7. Trade-offs and next steps

| Decision | Gained | Paid | I would change it if |
| --- | --- | --- | --- |
| Log first, socket second | No loss, simple reconnect | A write before every delivery, a few ms | Messages were ephemeral, like cursors |
| Order per conversation | Cheap, scales by partition | No global order | Never: nobody needs one |
| Cursor receipts | Constant size per member | Cannot say "read 7 but not 6" | The product needed per-message proof |
| WebSocket | One connection for both directions | Stateful gateways, draining | Clients mostly listen: then SSE plus POST |

**End-to-end encryption** changes less of this path than people expect. The server still orders and stores opaque
blobs. It removes server-side search, link previews and spam filtering, and adds key distribution per device and a
recovery story ([privacy](/modules/10-security/04-privacy-abuse)).

For several regions, give each conversation a home region that assigns `seq`, and connect users to the nearest gateway.
Someone far away pays one long round trip per send, which the optimistic UI hides.

## ▶ Walkthrough

<SequencePlayer
  title="A lost ack, a safe retry and a gap"
  :actors="[
    { id: 'ana', label: 'Ana', icon: '📱' },
    { id: 'chat', label: 'Chat service', icon: '🖥️' },
    { id: 'db', label: 'Messages', icon: '🗄️' },
    { id: 'bo', label: 'Bo', icon: '💻' },
  ]"
  :steps="[
    { from: 'ana', to: 'chat', label: 'send c-77 hello', say: 'Ana sends a message. Her phone stored it locally first and gave it the client id c 77.' },
    { from: 'chat', to: 'db', label: 'seq 1042, insert', say: 'The service increases the conversation counter and inserts the message in one transaction.' },
    { from: 'chat', to: 'ana', label: 'ack lost in tunnel', kind: 'error', say: 'The acknowledgement never arrives. Ana\'s train has entered a tunnel.' },
    { from: 'chat', to: 'bo', label: 'message 1042', kind: 'event', say: 'Bo receives the message normally.' },
    { from: 'ana', to: 'chat', label: 'send c-77 again', say: 'Back online, the phone sends the same message with the same client id.' },
    { from: 'chat', to: 'db', label: 'insert c-77', say: 'The insert hits the unique constraint, so the transaction rolls back.' },
    { from: 'db', to: 'chat', label: 'exists: seq 1042', kind: 'res', say: 'The original row already has sequence number 1042.' },
    { from: 'chat', to: 'ana', label: 'ack c-77 seq 1042', kind: 'res', say: 'Ana gets a normal acknowledgement. Nobody sees a duplicate.' },
    { label: 'Bo misses 1043 while reconnecting', over: ['chat', 'bo'], say: 'Next, Bo\'s connection drops for a moment and message 1043 is pushed to nobody.' },
    { from: 'chat', to: 'bo', label: 'message 1044', kind: 'event', say: 'Bo reconnects and receives 1044. His client holds 1042, so it can see the gap.' },
    { from: 'bo', to: 'chat', label: 'GET after=1042', say: 'It fetches what is missing instead of trusting the socket.' },
    { from: 'chat', to: 'bo', label: '1043, 1044', kind: 'res', say: 'The log fills the gap. Everyone has the same messages in the same order.' },
  ]"
/>

## 🎬 Watch

<VideoEmbed id="2Nt-ZrNP22A" title="WebSockets Crash Course - Handshake, Use-cases, Pros & Cons and more" author="Hussein Nasser" />

## What interviewers look for

| Signal | Weak | Strong |
| --- | --- | --- |
| Core model | "WebSocket broadcast" | A durable log per conversation, with the socket as an accelerator |
| Order | Timestamps | One sequencer per conversation, with its throughput checked |
| Delivery | "Exactly once" | At-least-once plus client ids, and an ack that means stored |
| Connections | "Load balancer" | Routing entries that expire, draining, reconnect jitter with numbers |
| Receipts | A row per message and member | Cursors, and no broadcast in large groups |

## Common pitfalls

::: warning Acknowledging before storing
An ack sent on arrival and followed by a crash loses a message that the sender believes is safe. Store first, then ack.
:::

::: warning Treating push notifications as delivery
Providers drop and collapse pushes. Without a sync on open, users see a notification for a message the app does not
have, or no sign of it at all.
:::

::: warning Restarting all gateways together
Drain gradually: stop accepting, ask clients to reconnect at random times, then exit. A deployment across 200 gateways
should take many minutes on purpose.
:::

::: warning Presence for everyone
Broadcasting "online" to every contact costs contacts × status changes. Send presence only for conversations on screen,
and let it expire.
:::

## Quiz

<Quiz :questions="[
  { q: 'What should the server have done when it sends an ack to the sender?', options: ['Received the frame over the socket', 'Delivered it to every online member', 'Committed the message to durable storage', 'Received a read receipt from one member'], answer: 2, explain: 'The ack lets the client delete its outbox entry, so it must mean that the message can no longer be lost.' },
  { q: 'A routing entry points to a gateway that crashed a minute ago. What happens to the message?', options: ['It waits in the log, and the client finds the gap by seq', 'It is lost unless the sender retries', 'The sender gets an error and must resend', 'The router blocks until the entry expires'], answer: 0, explain: 'Pushes are best effort. Correctness comes from the stored log plus gap-free sequence numbers.' },
  { q: 'A 500-member group receives 1,000 messages. How much read state do cursors need?', options: ['500,000 rows', '1,000 rows', '500 rows', '1 row'], answer: 2, explain: 'One cursor per member, updated in place, no matter how many messages arrive.' },
  { q: 'Which partition key suits message history?', options: ['Sender id, so that writes spread evenly', 'Conversation id plus a seq bucket', 'The day the message was sent', 'A random id per message'], answer: 1, explain: 'Reads are ranges within one conversation. The bucket bounds the partition size, and the client can compute it.' },
  { q: 'After a deployment the login service is overloaded for a minute. What is the best fix?', options: ['Double the number of gateways', 'Extend the heartbeat interval', 'Cache every login response', 'Drain gradually and reconnect with jitter'], answer: 3, explain: 'The load came from synchronized reconnects. Spreading 50,000 over 30 seconds gives about 1,700 a second.' },
]" />

## Key takeaways

- Chat is a durable, ordered log per conversation. The socket only makes new entries arrive sooner.
- An ack means stored. Client-generated ids turn at-least-once sending into one visible message.
- One sequencer per conversation is cheap, and gap-free numbers let clients detect loss themselves.
- Keep routing best effort, and let entries expire.
- Receipts and unread counts are cursors and subtraction, not rows per message.
- Gateways hold state, so draining and reconnect jitter are part of the design.
