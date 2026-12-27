# Optimistic UI & reconciliation

> After this lesson you can design writes that feel instant and stay correct when responses are slow, lost, reordered or
> refused, and you can say which writes should not be optimistic at all.

## Why it matters

A user toggles "Done" on a task, changes their mind, and toggles it back. Two requests are in flight. The first one fails, its error
handler restores the value it had saved, and the checkbox now shows something that neither the user nor the server believes. It stays
that way until a refetch.

The usual recipe (save the old value, write the new one, restore on error) is correct for exactly one write at a time. This lesson
replaces it with a model that holds for any number of them.

## The life of a write

| Phase | The client knows | Design question |
| --- | --- | --- |
| 1. Intent | The user clicked | Is the input valid? Check locally first |
| 2. Pending | It was shown, and maybe sent | How is "not saved yet" visible, if at all? |
| 3a. Acknowledged | The server applied it, possibly with changes | Take the server's version |
| 3b. Refused | It will never be applied (4xx) | Remove the effect, keep the user's input |
| 3c. **Unknown** | No answer | Retry. The same write must be safe to repeat |

Phase 3c is what separates a demo from a product. A timeout says nothing about the result: the request may have been lost on the way there,
or the answer on the way back. The client cannot find out which, so it must be able to ask again without causing the effect twice.

## Snapshot and rollback, and where it breaks

```ts
// The common recipe
const previous = cache.get(key)
cache.set(key, apply(previous, change))
try { await send(change) } catch { cache.set(key, previous) }
```

Take a title that is "A" on the server. The user changes it to "B", then to "C".

| Event | Cache shows | Snapshot held by the write | Correct? |
| --- | --- | --- | --- |
| Edit 1: A → B | B | A | yes |
| Edit 2: B → C | C | B | yes |
| Edit 1 fails | **A** | restored A | **no**, edit 2 is still valid |
| Edit 2 succeeds | A | | **no**, the server has C |

The rollback removed more than its own change. A colleague's update that arrives between the edit and the failure is lost in the
same way. A snapshot is a copy of the past, and restoring it reverts everything that has happened since.

TanStack Query's documented pattern repairs this by refetching in `onSettled`, and by `cancelQueries` before the write so that a running
`GET` cannot overwrite it. That is a sound choice for forms and toggles: brief wrong states are corrected within one round trip. With
several mutations in flight, refetch only after the last one settles, or an early refetch erases the later edits.

## The overlay: confirmed base plus pending ops

The robust model is to **never write a guess into the cache**. Keep two things, and derive the third:

```ts
interface Replica {
  confirmed: Board            // only the server changes this
  pending: readonly Op[]      // only the user changes this
}
const render = (r: Replica): Board => r.pending.reduce(applyOp, r.confirmed)

const edit = (r: Replica, op: Op): Replica => ({ ...r, pending: [...r.pending, op] })
const refuse = (r: Replica, id: string): Replica => ({ ...r, pending: r.pending.filter((o) => o.id !== id) })
const receive = (r: Replica, op: Op): Replica => ({     // our own ack or a colleague's op
  confirmed: applyOp(r.confirmed, op),
  pending: r.pending.filter((o) => o.id !== op.id),
})
```

Repeat the story. Confirmed is "A", pending is `[B, C]`, and the screen shows "C". Edit 1 fails, pending becomes `[C]`, and the screen
still shows "C". Edit 2 succeeds, confirmed becomes "C", pending is empty, and nothing on the screen moves. No rollback code exists, because
a refused op simply stops being replayed.

This is `git rebase`: the server's history is upstream, your pending ops are local commits, and each incoming change replays them on
the new tip. `receive` does both steps **in one update**. If the op leaves `pending` a render before the base contains it, the old value flashes.

Its requirements are the reasons not to use it everywhere:

- Writes must be **ops** (`{ kind: 'update', noteId, fields }`) and not "the whole object as I see it".
- `applyOp` must run on both sides with the same result, and tolerate a missing target: the note may have been deleted.
- Replaying costs *pending ops × cost per op* for each change. Tens are free. After a week offline, measure.

## Safe to repeat: idempotency keys

The client creates an id **when the user acts**, not when the request is sent, and every retry carries the same one. The server stores
the id together with the result, in the same transaction as the write, and answers repeats from that record.

```ts
const op = { id: crypto.randomUUID(), kind: 'update', noteId, fields: { text } }   // once per intent
await retry(() => post(`/boards/${boardId}/ops`, op))                              // same id on every attempt
```

Generating the id inside the retried function is the common mistake: each attempt then looks new. The server side, including how long to
remember ids, is in [idempotency, outbox and sagas](/modules/08-distributed/04-idempotency-sagas). For the client, two rules are enough: the
server's memory must outlive your longest retry, and an op that *may* have been sent must never change its content.

Setting a value (`color = blue`) looks idempotent without a key. It is not once others write too: blue, then a colleague's green, then your
retried blue, and the colleague's change is gone.

## Order and races

**Responses arrive in any order.** Two rapid `PATCH`es travel on different streams, and the server may process them in reverse. Either
send one at a time per entity (a queue), or let the server's sequence number decide instead of arrival time.

The queue costs latency. At 200 ms per round trip, 10 queued edits take 2 seconds to drain. The user does not wait, but closing the tab in
that window loses work unless the queue is persisted. Sending ops in batches turns 10 round trips into one.

**Your write races with other people's.** Then you need a rule, and it depends on what a lost update costs:

| Technique | How | On conflict |
| --- | --- | --- |
| Last writer wins | Just write | The other change is lost silently |
| LWW per field | Send only the changed fields | Lost only if both changed the same field |
| Precondition | `If-Match: "v7"` | **412**: reload, merge or ask, send again |
| State conflict | The server checks a business rule | **409**: "already shipped". Explain, do not retry |

412 and 409 mean different things to your code. 412 says that *your information was old*, so a rebase and an automatic retry may be right.
409 says that *the request makes no sense in the current state*, and repeating it will not help.

**Read your own writes.** After a successful `PATCH`, a refetch may hit a replica that lags behind and return the old value
([replication](/modules/07-data/03-replication)). The user sees the change jump back. Take the value from the mutation's response, compare
versions, and ignore anything older than what you have confirmed.

::: tip 🌉 Frontend bridge
An overlay on a confirmed base is what a database calls a **write-ahead log over a snapshot**: durable intent first, derived state second. The pending
queue is an outbox, the id is a deduplication key, and the rebase is how followers catch up with a leader. You will meet all three again in
module 08 with the browser taken out.
:::

## When things fail, in the interface

The design work is not in the happy path.

- **Keep the input.** A refused comment goes back into the editor with the reason next to it. Removing 200 typed words because of a 422 is
  data loss.
- **Say it where it happened.** A toast in the corner about a card that has scrolled away explains nothing. Mark the card, and announce it
  through a live region, since a screen reader user has already been told "added".
- **Show pending only when it lasts.** Marking every write for 100 ms is flicker. After about a second, or when offline, "3 changes not saved
  yet" is information.
- **Separate "later" from "never".** Network errors, 429 and 5xx are retried with backoff and jitter. 400, 403, 404, 409 and 422 are not.
- **Stacked edits.** If creating a card is refused, the edits made to it fall away too. Report the cause once, not five times.
- **Undo beats confirmation** for destructive actions: hide the item at once, send the delete after a few seconds, and offer "Undo" until then.
  Flush on `visibilitychange`, or closing the tab cancels the delete.

## When not to be optimistic

Optimism is a bet: *probability of refusal × cost of taking it back*. A like fails rarely and costs nothing. Now consider a
"seat reserved" message that is withdrawn two seconds later.

Do not predict the result when it depends on contention or on information the client does not have (payments, bookings, stock), when others
will act on what they see on this screen, when it cannot be undone, or when the server computes the result (a price, an approval). There,
show honest progress: a disabled button, a named step, and the `unknown` state from [lesson 1](/modules/03-client-data/01-state-taxonomy).

"Not optimistic" does not have to mean slow. You can still navigate at once, show a skeleton of the confirmation, and keep the idempotency key.

::: info 📌 Corkboard
Writes are optimistic, with a goal of local echo under 50 ms. That leaves no room for a network round trip, so the overlay is not an
enhancement but a requirement. Ops go through an IndexedDB outbox to `POST /boards/:id/ops`, carry a client-generated id, and get a
gap-free `seq` from the server. Conflicts are resolved last-writer-wins **per field** in `seq` order, so two people who move and recolour the same
note both succeed.

Not optimistic: inviting people, changing roles, and deleting a board. Others act on those, and permissions decide the result.
:::

## Choosing

| Approach | Choose it when | Avoid it when |
| --- | --- | --- |
| Pessimistic: wait, then update | Payments, bookings, permissions, irreversible steps | Frequent small edits |
| Show the variables of the running mutation | One screen shows the item (a pending row in a list) | Several views must agree |
| Snapshot, rollback, refetch | Toggles and forms, one write at a time, little collaboration | Rapid edits to one entity, live updates |
| Overlay with a pending queue | Editors, boards, chat, offline, real-time | CRUD: the ops and the shared reducer cost more than they return |

## ▶ Walkthrough

<SequencePlayer
  title="Rebase, a lost answer, and a retry"
  :actors="[
    { id: 'ui', label: 'Screen', icon: '🖼️' },
    { id: 'st', label: 'Client store', icon: '🧠' },
    { id: 'api', label: 'Server', icon: '🖥️' },
    { id: 'gr', label: 'Grace', icon: '👩‍💻' },
  ]"
  :steps="[
    { from: 'ui', to: 'st', label: 'text = Ship it', say: 'Ada edits a note. The op gets an id and goes into the pending queue.' },
    { from: 'st', to: 'ui', label: 'base + pending', kind: 'res', say: 'The screen shows the confirmed base with the pending op applied, within a frame.' },
    { from: 'st', to: 'api', label: 'POST op a1', say: 'The outbox sends the op.' },
    { from: 'gr', to: 'api', label: 'op g9: color = blue', say: 'At the same moment Grace changes the colour of the same note. Her op reaches the server first.' },
    { from: 'api', to: 'st', label: 'seq 4: g9', kind: 'event', say: 'The server broadcasts her op as number four.' },
    { from: 'st', to: 'ui', label: 'rebase', kind: 'res', say: 'The store applies her op to the base and replays the pending edit on top. The note is blue, and it still has the text Ada typed.' },
    { from: 'api', to: 'api', label: 'seq 5: a1', say: 'The server applies the edit as number five and stores the op id with the result.' },
    { from: 'api', to: 'st', label: '200, but lost', kind: 'error', say: 'The answer never arrives. The client cannot know whether the write happened.' },
    { from: 'st', to: 'api', label: 'POST op a1 again', say: 'So it sends the same op with the same id, after a short random wait.' },
    { from: 'api', to: 'st', label: 'duplicate of seq 5', kind: 'res', say: 'The server recognizes the id. It changes nothing and returns the original answer.' },
    { label: 'pending is empty, screen unchanged', over: ['ui', 'st'], say: 'In one update the base takes number five and the op leaves the queue. Nothing moves on the screen, and that is the point.' },
  ]"
/>

## Common pitfalls

::: warning A new idempotency key for each attempt
The retry helper calls a function that calls `randomUUID()`. All tests pass, because no test loses a *response*. Add one: commit on the server,
then drop the connection.
:::

::: warning Optimistic ids that change
You render with `temp-1`, the server returns `8412`, and the key change remounts the row: focus, animation and open menus are lost, and
references to `temp-1` break. Generate the final id on the client (a UUID), and let the server accept it.
:::

::: warning Sending the whole object
A form that submits every field also submits the stale ones. Per-field merging on the server cannot help, because the client claims to have
changed everything. Send the difference to what the user *opened*.
:::

::: warning Optimism that hides an outage
If each write appears to work, nobody notices that none has been saved for ten minutes. Surface the age of the oldest pending op to the user,
and report it as a metric. It is a better health signal than your error rate.
:::

## Quiz

<Quiz :questions="[
  { q: 'Two edits to the same field are in flight. The first is refused. With snapshot rollback, what does the user see?', options: ['The second edit, since it is newer', 'The value from before the first edit, although the second may succeed', 'An empty field until the refetch', 'The first edit, marked as failed'], answer: 1, explain: 'The rollback of the first write restores a copy made before either edit. With an overlay, removing one op leaves the other in place.' },
  { q: 'A <code>POST /ops</code> times out. What should the outbox do?', options: ['Remove the op and tell the user', 'Ask the server whether it exists, then create a new op', 'Retry with a fresh id so that it is not rejected as a duplicate', 'Retry with the same id and the same content'], answer: 3, explain: 'The result is unknown. The same id makes the repeat harmless if the first attempt succeeded, and effective if it did not.' },
  { q: 'Which write is the best candidate for a pessimistic flow?', options: ['Booking the last seat on a flight', 'Reordering a personal to-do list', 'Muting a conversation', 'Editing the title of a document'], answer: 0, explain: 'The result depends on contention the client cannot see, and the user will act on the confirmation. Taking it back is worse than waiting.' },
  { q: 'Your <code>PATCH</code> with <code>If-Match</code> returns 412, and the newer version changed a different field. What is reasonable?', options: ['Show an error and ask the user to reload', 'Send it again without the header', 'Rebase the change on the new version and send it again', 'Treat it like 409 and give up'], answer: 2, explain: '412 means the premise was old. If the changes do not overlap, the client can merge and retry without asking. Dropping the header would overwrite blindly.' },
  { q: 'After an acknowledged edit, a background refetch shows the old text for a second. What is the cleanest fix?', options: ['Delay refetches by two seconds after each write', 'Compare versions and ignore data older than what is already confirmed', 'Turn off background refetching', 'Repeat the mutation if the refetch differs'], answer: 1, explain: 'The read came from a lagging replica or a cache. A version makes this visible. A delay only guesses the length of the lag.' },
]" />

## Key takeaways

- A write has three outcomes: applied, refused and **unknown**. Design the third one first.
- Do not write guesses into the cache. Keep a **confirmed base** and **pending ops**, and render the replay.
- Rollback then means that an op is no longer replayed. No snapshots, no restored past.
- One id per intent, the same on every retry, and content that never changes after the first attempt.
- 412 means rebase, 409 means explain, 429 and 5xx mean later, other 4xx mean never.
- Be optimistic when refusal is rare and cheap to take back. Be honest when it is not.
