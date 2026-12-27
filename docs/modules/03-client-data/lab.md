# Lab: a normalized cache with an outbox

> Build the data layer behind an optimistic UI, then lose responses, reorder them and reject writes, and
> check that what the user sees stays right.

## Goal

By the end you will have seen, on your own machine:

- the same board in three states: **confirmed**, **pending** and **rendered**;
- a colleague's change arriving under your unsent edit without a flicker or a lost keystroke;
- a rollback that is not a restore of old data;
- a write that happened although the client was told it failed, and the retry that does not repeat it.

<LabLink lab="03-client-cache" />

## The design in one picture

```
            edit                     ack / pull (OpEvent with seq)
  UI ─────────────▶ pending ops ◀──────────────┐
   ▲                    │                      │
   │                    ▼                      │
rendered = replay(pending, on: confirmed) ◀── confirmed tables
                        │                      ▲
                        ▼                      │ snapshot, ops after seq
                     outbox ───── POST op ───▶ server (assigns seq, remembers op ids)
```

Two rules carry the whole design. Only the server changes `confirmed`. Nothing ever writes to `rendered`:
it is a function of the other two.

## Step 1: run the tests and the scenarios

```bash
cd labs/03-client-cache
npm test
npm run scenarios
```

The tests finish with:

```
ℹ tests 20
ℹ pass 20
ℹ fail 0
```

The scenarios run without real delays, so your output matches this page. The first one:

```
1. Rebase: a colleague writes while our edit is still pending
  Grace's op arrived first:
    confirmed (seq 4)  n1:yellow:Write the release notes | n2:blue:Check the budget | n3:pink:Book the demo room
    pending             update n1 {"text":"Release notes v2"}
    rendered            n1:yellow:Release notes v2 | n2:blue:Check the budget | n3:pink:Book the demo room
  after our ack:
    confirmed (seq 5)  n1:yellow:Release notes v2 | n2:blue:Check the budget | n3:pink:Book the demo room
    pending             -
    rendered            n1:yellow:Release notes v2 | n2:blue:Check the budget | n3:pink:Book the demo room
```

Compare the two `rendered` lines: they are identical. The ack moved the edit from one side of the sum to the
other, and the user saw nothing. That is the property to protect. In `src/client-store.ts` the op leaves
`pending` in the same commit in which the base starts to contain it; do it in two commits and there is one
frame with the old text.

## Step 2: a rollback is not an undo

```
2. Rollback: the server refuses the first of two edits
    outbox: rejected: text is longer than 140 characters
  one gone, one kept:
    confirmed (seq 4)  n1:yellow:Write the release notes | n2:green:Check the budget | n3:pink:Book the big room
    pending             -
    rendered            n1:yellow:Write the release notes | n2:green:Check the budget | n3:pink:Book the big room
```

Find the rollback code: `reject()` filters one op out of `pending`. No snapshot was saved before the edit, and
none is restored. With the snapshot approach, restoring "the state before edit 1" would also have removed edit 2,
and everything colleagues did in between.

## Step 3: lose a response over HTTP

Start the server with `npm run dev`. From a second terminal (Git Bash, macOS or Linux):

```bash
OP='{"id":"op-77","boardId":"b1","noteId":"n1","kind":"update","fields":{"text":"Ship it"}}'
curl -s -X POST localhost:3000/boards/b1/ops -H 'x-lab-fault: after' -d "$OP"; echo "exit $?"
# exit 52                          <- curl: empty reply from server
curl -s -X POST localhost:3000/boards/b1/ops -d "$OP"
# {"ok":true,"event":{"seq":4,"op":{"id":"op-77",…},"actor":{"id":"u1","name":"Ada"}},"duplicate":true}
curl -s 'localhost:3000/boards/b1/ops?after=3'
# [{"seq":4,"op":{"id":"op-77",…},"actor":{"id":"u1","name":"Ada"}}]     <- one event, not two
```

The server log tells the same story:

```
update n1 op=op-77 -> seq 4
update n1 op=op-77 -> seq 4 (duplicate, not applied again)
```

The first request looked like a failure and was a success. From the client's side the two cases cannot be told
apart, so the only safe reaction is to send the same id again, and the only safe server is one that remembers it.

## Step 4: the page

Open `http://localhost:3000`. Notes with a dashed border have pending ops.

1. Set the latency to 3000 ms, edit a note, and press **Grace edits a note** before the ack arrives. Her change
   shows up in *Confirmed* and *Rendered*, your edit stays.
2. Go **offline**, add a note, edit it, delete another. Look at the queue. Go online and watch it drain from the top.
3. Choose **commit, then lose the response**, and edit a note with *Pull changes* on. The edit is confirmed by the
   pull, not by the ack. Turn *Pull changes* off and repeat: the outbox retries with growing waits until you
   choose **succeed**.
4. Choose **are rejected (403)** and edit a note. It snaps back and the reason is listed under *Rejected*. Ask
   yourself what a real product should do with the text the user typed.

## Read the results

| Behaviour | Where it comes from |
| --- | --- |
| No flicker on ack | One commit removes the op and advances the base |
| Colleague's edits survive our rollback | The base was never touched by our edit |
| Duplicates are harmless | Op id remembered by the server, `seq` compared by the client |
| Late snapshot is ignored | `snap.seq < known.seq` |
| Seq 5 before seq 4 is held back | The gap buffer; the outbox then pulls the missing op |
| A click on one note does not re-render the others | `keepIfEqual` returns the previous object |

And the costs: rendering replays all pending ops on each change (fine for tens, worth measuring for thousands),
client and server must run the same `applyOp`, and the server needs an op-id memory at least as long as
the longest offline period, 7 days for Corkboard.

## Exercises

### 1. Per-field merge

Scenario 5 ends like this:

```
5. Two people, one note: Ada changes the text, Grace the colour
  exercise 1 asks why Grace is not happy:
    confirmed (seq 5)  n1:yellow:Release notes v2 | n2:green:Check the budget | n3:pink:Book the demo room
```

Grace made the note blue at seq 4. Ada never touched the colour. Why is it yellow, and what is the smallest fix?

::: details Solution
The form sends every field it holds, so Ada's save also says "colour is yellow", a value she only *read*.
`applyOp` already merges per field; the client must stop claiming fields the user did not change. In `src/edit.ts`:

```ts
export function changedFields(opened: Note, form: NoteFields): Partial<NoteFields> {
  const fields: Partial<NoteFields> = {}
  if (form.text !== opened.text) fields.text = form.text
  if (form.color !== opened.color) fields.color = form.color
  return fields
}
```

Run the scenarios again:

```
    confirmed (seq 5)  n1:blue:Release notes v2 | n2:green:Check the budget | n3:pink:Book the demo room
```

Compare with the note *as it was when the form opened*, not with the current one: otherwise a colour that changed
while the dialog was open looks like Ada's change back to yellow. In the page, also skip the write when
the result is empty.
:::

### 2. Persist the outbox

Go offline, edit a note, reload. The edit is gone. Make it survive.

::: details Solution
In `public/app.js`, before the snapshot is fetched:

```js
const KEY = `outbox:${boardId}`
for (const op of JSON.parse(localStorage.getItem(KEY) ?? '[]')) {
  outbox.attempted.add(op.id) // it may have been sent before the reload
  store.enqueue(op)
}
store.subscribe(() => localStorage.setItem(KEY, JSON.stringify(store.pending)))
```

and after `receiveSnapshot`, `void outbox.flush()`. The ops keep their ids, so one that was sent just before the
reload is deduplicated. `localStorage` is synchronous, which is convenient here and wrong for production: use
IndexedDB, append one record per op instead of rewriting the list, and show "saved on this device" only after the
transaction completes. Two tabs would also overwrite each other's list. Give each tab its own key, or let one tab
own the outbox through the Web Locks API.
:::

### 3. Coalesce consecutive edits

Saving on every keystroke would queue 40 updates for one sentence. Merge them, without breaking idempotency.

::: details Solution
```ts
export function coalesce(pending: readonly Op[], op: Op, attempted: ReadonlySet<string>): readonly Op[] {
  const last = pending.at(-1)
  const mergeable =
    op.kind === 'update' && last?.kind === 'update' && last.noteId === op.noteId && !attempted.has(last.id)
  return mergeable
    ? [...pending.slice(0, -1), { ...last, fields: { ...last.fields, ...op.fields } }]
    : [...pending, op]
}
```

Use it in `ClientStore.enqueue`, and let the page call `store.enqueue(op, outbox.attempted)`:

```ts
enqueue(op: Op, attempted?: ReadonlySet<string>): void {
  this.#commit(this.#confirmed, attempted ? coalesce(this.#pending, op, attempted) : [...this.#pending, op])
}
```

The parameter is optional because three existing tests queue several edits to one note on purpose, and merging would
break them. With op `a` already sent, then `b` "Re", `c` blue,
`d` "Rel", the queue becomes `a`, `b { text: 'Rel', color: 'blue' }`.

The `attempted` check is the point of the exercise. If `a` reached the server and its response was lost, merging
new text into `a` sends different content under an id the server has already seen. It answers "duplicate, here is
seq 4", the client removes `a` from pending, and the new text is lost silently.
:::

### 4. Predict, then check

Remove the line `if (known && snap.seq < known.seq) return` from `receiveSnapshot`. Which user-visible bug appears,
and which test catches it?

::: details Solution
A snapshot requested before a write and delivered after it takes the board back in time, and the note shows its old
text until the next op or refetch. "Repeated events and late snapshots change nothing" fails. This is the same bug
as a slow `GET` overwriting an optimistic update in a query cache, which is why TanStack Query's optimistic
recipe begins with `cancelQueries`.
:::

## Stretch goals

- Replace the one-second pull with Server-Sent Events, resumed by `seq` (the [module 05 lab](/modules/05-apis-realtime/lab) builds the server).
- Add undo: enqueue the inverse op, and decide what the inverse of "text changed" is when a colleague edited the note after you.
- Keep 10,000 pending ops and measure `rendered`. Then cache the replay so an extra local edit costs one `applyOp`.

## What you practiced

Normalizing a nested response, deriving the UI from a confirmed base and a pending queue, idempotent retries,
ordering by sequence number, and telling a temporary failure from a final one. The capstone uses the same model.
