# Design a chat client

> After this lesson you can design a messaging client that neither loses, duplicates nor reorders messages, across reconnects, tabs and
> days offline.

## Why it matters

A chat demo takes an afternoon: a WebSocket and an array. A chat *product* is judged by the message sent in an elevator. Did it go out? Twice? Is the answer from the group visible on
the phone but not in the tab? Users forgive a slow feed. They do not forgive a lost message, because they acted on the belief that it had arrived.

::: tip Try it first
**Prompt:** "Design the web client of a team messenger: direct messages and groups, history, delivery status, attachments, several tabs."
Take **20 minutes**. Draw the states of one outgoing message. Then describe, step by step, what happens when a laptop wakes up after two hours.
:::

## 1. Clarify scope

| Question | Assumed answer | What it changes |
| --- | --- | --- |
| Group size? | Up to 500 members | Receipts per member get expensive |
| Order? | The same for everyone in a conversation | The server assigns a sequence |
| Offline? | Read recent history, queue outgoing messages | IndexedDB and an outbox |
| End-to-end encrypted? | No | The server can search and push previews |
| Several tabs and devices? | Yes, both | State is synced through the server; tabs share one connection |
| Edits and deletions? | Yes | A message has a version |

Out of scope: calls, search, and the server, which has [its own case](/modules/12-fullstack-cases/03-chat-backend). Ask about encryption early. It moves search, previews and history sync onto the
client, which is a different design.

## 2. Set the numbers

Assume an active user has 200 conversations, 20 of them busy, receives 500 messages a day, and sends 40.

- **Events**: 500 a day is nothing. Typing and presence are the traffic: in a busy group, 10 people typing with a signal every 3 s are 200 events a minute.
- **Local history**: 200 conversations × 500 messages × 300 bytes = **30 MB** in IndexedDB. Fine for the quota, far too much to load at start. Read 200 conversation rows and one screen of messages.
- **Receipts**: storing "read" per message and member costs 500 members × 500 messages = 250,000 records in one group. A **watermark** ("Ada has read up to seq 812") costs 500.
- **Goals**: own message visible in under 50 ms; delivered to online recipients within 500 ms at p95; usable from local data within 1 s after start.

## 3. Define the contract

```ts
interface Message {
  clientId: string                 // UUID made on the device, the idempotency key
  conversationId: string
  authorId: string
  body: string
  attachments: Attachment[]
  seq?: number                     // set by the server: gap-free per conversation
  sentAt: string                   // for display only, never for sorting
  version: number                  // grows with each edit; a deletion is an edit too
  local?: { state: 'queued' | 'sending' | 'failed'; reason?: string; attempts: number }
}

// Commands go over HTTP or the socket, always with clientId
// POST /conversations/:id/messages   { clientId, body }  →  { clientId, seq, sentAt }
// GET  /conversations/:id/messages?after=812&limit=200   →  gap fill
// GET  /conversations/:id/messages?before=640&limit=50   →  scroll back

type ServerEvent =
  | { type: 'message'; message: Message }
  | { type: 'watermark'; conversationId: string; userId: string; delivered: number; read: number }
  | { type: 'typing'; conversationId: string; userId: string }
```

"Sent", "delivered" and "read" are not fields of the message. They are **derived**, by comparing its `seq` with the watermarks. One small event can turn 40 messages blue.

## 4. The simplest system that works

<ArchDiagram
  title="Chat client architecture"
  :nodes="[
    { id: 'ui', label: 'Chat UI', icon: '💬', col: 2, row: 1, kind: 'client', note: 'Shows confirmed messages by seq, followed by the messages that are still in the outbox.' },
    { id: 'store', label: 'Message store', icon: '🧠', col: 2, row: 2.1, kind: 'client', note: 'Entities per conversation, watermarks, and the list of loaded seq ranges.' },
    { id: 'idb', label: 'IndexedDB', icon: '💾', col: 3.7, row: 2.1, kind: 'data', at: 2, note: 'Recent history and the outbox. Shared by all tabs.' },
    { id: 'sync', label: 'Sync engine', icon: '🔄', col: 2, row: 3.2, kind: 'client', note: 'Connection, reconnect with jitter, gap detection and gap fill. In stage 3 it runs in one tab only.' },
    { id: 'tabs', label: 'Other tabs', icon: '🗂️', col: 1, row: 3.2, kind: 'client', at: 3, note: 'They receive changes from the leader over a BroadcastChannel and read history from IndexedDB.' },
    { id: 'gw', label: 'Gateway', icon: '📡', col: 1.5, row: 4.3, kind: 'edge', note: 'Holds the socket. Pushes events, and may drop them when a client is too slow.' },
    { id: 'api', label: 'Message API', icon: '🖥️', col: 3, row: 4.3, kind: 'service', note: 'Accepts messages, assigns seq, answers range queries. The only source of truth.' },
  ]"
  :edges="[
    { from: 'ui', to: 'store', label: 'select, send' },
    { from: 'store', to: 'sync', label: 'events', both: true },
    { from: 'store', to: 'idb', label: 'persist', at: 2 },
    { from: 'sync', to: 'gw', label: 'socket', kind: 'async' },
    { from: 'sync', to: 'api', label: 'send, fill gaps' },
    { from: 'sync', to: 'tabs', label: 'changes', kind: 'async', at: 3 },
  ]"
  :stages="[
    { title: 'Online chat', say: 'Send over HTTP, receive over a socket, and fetch by sequence number after every reconnect.' },
    { title: 'Durable', say: 'History and outbox are stored. The app opens with content, and messages written offline survive a reload.' },
    { title: 'One connection', say: 'Tabs elect a leader. Ten tabs cost one socket, and they all show the same thing.' },
  ]"
/>

The central decision is already in stage 1: **the socket is an accelerator, not the source of truth**. Every event could be lost, and the client would still converge, because it knows how to ask for `after=N`.

## 5. What breaks first

1. **The reconnect.** Messages sent while the laptop slept are missing, and nothing in the UI shows it.
2. **The retry.** A send times out, the user presses again, and the group reads it twice.
3. **The start** after some months, when the client loads all history into memory.

## 6. Deep dives

### The life of a message

| State | Meaning | Leaves it by |
| --- | --- | --- |
| `queued` | Stored in the outbox | Its turn comes, and the client is online |
| `sending` | A request is under way | Ack → sent; no answer → `queued` with backoff; 4xx → `failed` |
| sent | Has a `seq` | A watermark event |
| delivered | `seq ≤` delivered watermark of all others | A watermark event |
| read | `seq ≤` read watermark | Final |
| `failed` | Refused, or too old | The user: retry with the *same* `clientId`, or delete |

The first two and `failed` are local. The others are derived. "No answer" returns to `queued` and not to `failed`, because the message may well have arrived. Mark it failed only on a definite refusal, or after a limit such as 24 hours: a message
"Leaving now!" that goes out two days late is worse than one that was not sent.

Send one at a time per conversation, so that "yes" and "wait, no" arrive in that order.

### Order and duplicates

Sort by `seq`, and append outbox messages after them in the order in which they were written. Never sort by timestamp: a phone with a clock that is five minutes slow would put its answer above the question.

This has a visible effect. You send M while the group writes X. M is shown first, then X arrives with seq 41, and M is confirmed as 42: they swap places. Accept it. The other choice is that members see different orders,
which is worse for "yes" and "no".

The same message can reach the client three times: as an ack, as a socket event and in a gap fill. **Upsert by `clientId`**, let `seq` fill in, and keep the higher `version`. The React key is the `clientId`, so confirmation does not remount the row.

### Filling gaps

The client stores, per conversation, the highest `seq` up to which it has everything: say 120. Event 124 arrives. Then 121 to 123 are missing: hold 124 back or show it below a placeholder, and fetch `after=120`.

After sleep there may be no event at all to reveal the gap. So on **every** reconnect, compare: the server sends the latest `seq` for each conversation, and the client fetches where it is behind. For 200 conversations that is one request with 200 numbers, and not 200 requests. Load messages for the
open conversation first, for the others only the last message and the unread count.

After a long absence, history has holes, so record what you have as **ranges**: `[[1, 50], [90, 124]]`. If the user is 5,000 messages behind, do not fetch them all. Load the latest 50, start a new range, and fill the hole when somebody scrolls into it.

Reconnect with exponential backoff **and jitter**. When a gateway with 50,000 connections restarts, clients without jitter all return in the same second ([connections at scale](/modules/05-apis-realtime/04-realtime-fanout)).

### Scrolling backwards

The list starts at the bottom and grows at the top. When 50 older messages are inserted above, the browser keeps `scrollTop`, and the content jumps down by their height. Correct it before paint: `scrollTop += newScrollHeight - oldScrollHeight`. Browsers with scroll anchoring do this for you,
except when the scroll position is exactly 0, which is where users wait for older messages. Start loading earlier than that.

For new messages: if the user is at the bottom (within about 100 px), follow. Otherwise do not move, and show "3 new messages". A separate rule applies to your own message: always scroll to it.

Open a conversation at the first unread message. Keep that divider in place until the user leaves, although the messages are now read.

### Several tabs

Ten tabs with a socket each cost the server ten connections and show ten notifications. Elect a leader:

```ts
navigator.locks.request('chat-sync', async () => {
  const stop = startSync()          // socket, outbox, gap fill
  await closedOrFrozen()            // hold the lock as long as this tab works
  stop()
})
```

When the leader closes or crashes, the browser releases the lock, and the next tab in the queue takes over, resuming from the `seq` in IndexedDB. Followers write to the outbox and send a nudge over `BroadcastChannel`. Since the outbox belongs to one tab at a time,
nothing is sent twice, and if it is, `clientId` catches it.

Background tabs are throttled and may be frozen, so a leader that has been hidden for long should release the lock if a visible tab is waiting. A `SharedWorker` is the cleaner alternative where your browsers support it.

### Attachments

Upload the file **directly to object storage** with a signed URL, and send the message with its id once that is done ([uploads](/modules/06-building-blocks/04-blobs-cdn)). In between, show a local preview from `URL.createObjectURL`, with progress, and revoke the URL afterwards.

An attachment has its own state machine (`preparing → uploading → uploaded | failed`), and the message waits in the outbox until all of its attachments are ready. Should later text messages wait as well? Strict order says yes. Most users would say no when a video takes three minutes, so let text overtake.

Scale images down on the client, remove EXIF location data, and store the `Blob` in IndexedDB so that a reload does not lose the upload.

### Typing and presence

Both are **ephemeral**: never stored, never retried, allowed to be lost. Send "typing" at most every 3 s, and let the receiver forget it after 6 s, so no "stopped" event is needed. In large groups, turn it off or say "several people are typing". Subscribe to presence only for people on the screen, since
broadcasting the status of 10,000 colleagues to each other is 100 million pairs.

### Accessibility and i18n

The message list is `role=log`, which announces additions politely. Prepended history is an addition too, so set `aria-busy` while loading it, or announce new messages through a separate live region that you control. That also allows "5 new messages" instead of five announcements. Never move focus out of the text field when something arrives.

Set `dir=auto` per message, because a chat mixes languages. Compute day separators in the reader's time zone. Enter to send must respect IME composition, exactly as in [the autocomplete](/modules/11-frontend-cases/01-autocomplete).

## 7. Trade-offs and next steps

| Decision | Cost | I would change my mind if |
| --- | --- | --- |
| Server sequence per conversation | Own messages can move once on confirmation | It had to work peer-to-peer |
| Watermarks instead of receipts per message | Cannot express "read 5 but not 4" | Regulation required proof per message |
| HTTP to send, socket to receive | Two paths | Sending very often made headers matter |
| Leader tab | Election code, frozen tabs | Users never opened more than one tab |

**Measure** the time from send to ack at p95, the age of the oldest queued message, gaps found per reconnect, and duplicates dropped. The last two should be small but not zero. Zero means that your detection is broken.

**Next steps**: search over local history, then encryption. With encryption, keys per device, history transfer to new devices and local search become the main topics.

## ▶ Walkthrough

<SequencePlayer
  title="Sent in an elevator, then a gap"
  :actors="[
    { id: 'u', label: 'Chat UI', icon: '💬' },
    { id: 's', label: 'Sync engine', icon: '🔄' },
    { id: 'a', label: 'Message API', icon: '🖥️' },
    { id: 'g', label: 'Gateway', icon: '📡' },
  ]"
  :steps="[
    { from: 'u', to: 's', label: 'send, clientId c7', say: 'The message gets an id on the device, is stored in the outbox and appears on the screen at once with a clock symbol.' },
    { from: 's', to: 'a', label: 'POST c7', say: 'The elevator doors close while the request is on its way.' },
    { from: 'a', to: 's', label: 'ack lost', kind: 'error', say: 'The server has stored the message as number 121, but the answer never arrives. The message goes back to queued, and not to failed.' },
    { label: '4 minutes without a network', over: ['u', 's'], say: 'Meanwhile, two colleagues write messages 122 and 123. The socket is dead, so nobody tells this client.' },
    { from: 's', to: 'g', label: 'reconnect, jitter', say: 'The network returns. The client waits a random moment and opens a new connection.' },
    { from: 'g', to: 's', label: 'event seq 124', kind: 'event', say: 'The first event is number 124, but the client has everything only up to 120. Something is missing.' },
    { from: 's', to: 'a', label: 'GET after=120', say: 'It asks for what comes after 120, instead of trusting the stream.' },
    { from: 'a', to: 's', label: '121 is c7, 122-124', kind: 'res', say: 'Number 121 carries the client id c7. That is our own message, so it was delivered after all.' },
    { from: 's', to: 'u', label: 'upsert by clientId', kind: 'res', say: 'The waiting message becomes a sent one, in place. The others follow in order. There is no duplicate.' },
    { from: 's', to: 's', label: 'remove c7 from the outbox', say: 'The outbox is empty, so there is nothing to retry. Had the retry come first, the server would have recognized c7.' },
    { from: 'g', to: 'u', label: 'watermark: read 124', kind: 'event', say: 'One small event says how far the others have read, and the status of all messages up to there changes with it.' },
  ]"
/>

## What interviewers look for

| Signal | Weak | Strong |
| --- | --- | --- |
| Reliability | "WebSockets guarantee delivery" | The socket is a hint, gaps are found by `seq` |
| Duplicates | "Disable the button" | Client id, upsert, same id for each retry |
| Order | Sorts by timestamp | Server sequence, and names the visible swap |
| Scale of state | Loads all conversations | Rows first, one screen of messages, ranges with holes |
| Receipts | A read flag per message and member | Watermarks, with the arithmetic |
| Tabs | Not mentioned | A leader, and what happens when it dies |

## Common pitfalls

::: warning Trusting the open socket
After sleep or a network change, a socket can look open for minutes without delivering anything. Send a heartbeat every 20 to 30 seconds, and treat a missing answer as a disconnect. On `visibilitychange`, check at once.
:::

::: warning A temporary id that gets replaced
Rendering with `tmp-3` and changing to the server's id remounts the row, breaks references in replies, and makes deduplication impossible if the ack is lost. The client id stays for the life of the message.
:::

::: warning Unread counts by addition
Adding one per event drifts after the first gap or duplicate. Compute `latestSeq - readSeq` from the watermark, and subtract your own messages.
:::

## Quiz

<Quiz :questions="[
  { q: 'A send request times out. What should the message show?', options: ['Failed, with a retry button', 'Sent, since it probably arrived', 'Still sending; it is retried with the same client id', 'Nothing, it is removed until the retry works'], answer: 2, explain: 'The result is unknown. Saying failed invites the user to send it again by hand under a new id, which is how duplicates are made.' },
  { q: 'Why is a read watermark better than a receipt per message?', options: ['It grows with members, and not with members times messages', 'It is more precise', 'It works without a sequence number', 'It can be sent less often than receipts'], answer: 0, explain: 'One number per member covers everything before it. It relies on the sequence, and it cannot express gaps, which reading a chat rarely needs.' },
  { q: 'The laptop wakes up and the socket reconnects without an error. No event arrives. What must the client do?', options: ['Nothing, there was no new message', 'Reload the page', 'Replay its outbox and wait', 'Compare its last sequence numbers with those of the server'], answer: 3, explain: 'Without a new event nothing reveals the gap. The client has to ask after every reconnect.' },
  { q: 'A user returns after a month and is 5,000 messages behind in one group. What do you load?', options: ['All 5,000, oldest first, so that there is no hole', 'The latest page, with the hole recorded and filled on scroll', 'Only the unread count', 'The messages from the last 24 hours'], answer: 1, explain: 'Ranges allow holes. Users want the present first, and most of the hole will never be looked at.' },
  { q: 'Older messages are loaded at the top and the view jumps. What is the fix?', options: ['Set the scroll position to 0 after loading', 'Render the list in reverse order', 'Animate the insertion', 'Add the growth in scroll height to the scroll position before paint'], answer: 3, explain: 'The content above has grown, so the same position now shows other messages. Correcting in a layout effect keeps the visible ones in place.' },
]" />

## Key takeaways

- The socket is an accelerator. Correctness comes from a **gap-free sequence and range queries**.
- One client id per message, for life: key, deduplication, idempotency.
- "No answer" is not "failed". Only a definite refusal is.
- Derive delivery status from **watermarks**, and unread counts from sequence numbers.
- Store history as ranges with holes, and load the present first.
- Let one tab do the work, and plan for the moment it disappears.
