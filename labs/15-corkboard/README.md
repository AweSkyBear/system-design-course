# Lab 15 · Corkboard, the reference implementation

A real-time shared board of sticky notes: optimistic edits, an offline outbox, resumable Server-Sent
Events, one server-assigned order per board. Zero runtime dependencies: `node:http` and `node:sqlite`.
The long version is the [capstone module](../../docs/modules/15-capstone/index.md).

## Goal

Read, run, break and extend a small but complete sync system, and be able to say why it cannot lose or
double an edit.

## Run it

Node 24+. `npm install` once in the course root, then in this folder:

```bash
npm test
npm run dev          # http://127.0.0.1:3000, data in corkboard.db
npm run load         # starts its own server on a temporary database
npm run typecheck
```

Sign in as Ada (owner), Bo or Cy (editors) or Vi (viewer). To be two people at once, open
`http://127.0.0.1:3000` in one window and `http://localhost:3000` in another: cookies are kept per host name.
Open **Sync inspector** to see the confirmed `seq`, the pending overlay and the ops as they arrive.

`npm run load` on a laptop (Core Ultra 7 165H, Windows 11):

```text
100 clients on 20 boards, 2 edits/s each, 10 s, against http://127.0.0.1:55609

                                    p50        p95        p99        max
accepted (POST answered)         5.8 ms    13.1 ms    15.9 ms    19.0 ms
delivered (other screens)        6.1 ms    13.4 ms    16.3 ms    20.5 ms

ops accepted     2000  (200/s)
deliveries       8000 of 8000 expected  (800/s)
errors 0, seq gaps 0
load generator busy 17% of the time
```

Options: `npm run load -- --clients 500 --boards 100 --rate 2.32 --seconds 10`, or `--url` for a running server.

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `3000` | Listen port on `127.0.0.1` |
| `DB_FILE` | `corkboard.db` | SQLite file. Delete it to start over |
| `SQLITE_SYNC` | `FULL` | `NORMAL` skips the disk sync per commit: faster, may lose the last commits in a power cut |
| `SEED`, `RUNS` | all, `150` | For `npm test`: replay one convergence seed, or try more of them |

## Code tour

| Path | What to look for |
| --- | --- |
| `src/shared/ops.ts` | The reducer. Per-field last-writer-wins is one spread, because ops arrive in `seq` order |
| `src/shared/validate.ts` | `parseOp` (well formed?) and `checkOp` (possible on this board now?) |
| `src/shared/client-store.ts` | `view = confirmed + pending`: rebase, rollback, gap detection |
| `src/shared/sync-client.ts` | Snapshot, stream, one recovery path, retries with full jitter |
| `src/shared/http-transport.ts` | The network behind an interface, so tests can replace it |
| `src/board-service.ts` | The write transaction: dedupe, role, check, sequence, append |
| `src/hub.ts` | Fan-out, replay, heartbeats, presence, revocation |
| `src/storage/` | The storage interface, in memory and in SQLite |
| `src/app.ts`, `src/http.ts` | Routes, sessions, SSE, static files |
| `public/` | The board UI, plus the IndexedDB outbox in `outbox.js` |
| `test/convergence.test.ts` | 150 seeded runs on a network that drops, delays, repeats and disconnects |

Deliberate limits: one process (the hub is where Redis would go), no text merging, no service worker (a
reload needs the server), no rate limiting, and rejected ops are not remembered (see exercise 4).

## Exercises

**1. Prove the tests work.** In `client-store.ts`, let `enqueue` merge into ops that were already sent
(remove `!last.sent &&`). Which tests fail, and what would a user have seen?

<details><summary>Solution</summary>

`unsent edits to one note merge; sent ones are frozen` and `ops restored from the outbox are never merged
into` fail. The user would move a note twice quickly and then see it jump back to the first spot. The second
move was merged into an op that had already left with the old content, so it was never sent; and if the op is
retried with the new content, the server answers `duplicate` and ignores it.

</details>

**2. Commit in groups.** At 1,160 edits/s the server falls behind, because every POST pays for its own disk
sync. Let requests that arrive together share one transaction.

<details><summary>Solution</summary>

Move the body of the transaction in `submit` to `#apply(boardId, actor, rawOps)`, which returns
`{ results, accepted, state }`, then queue calls and commit once per event-loop turn:

```ts
submitGrouped(boardId: string, actor: string, ops: { id: string }[]) {
  return new Promise<OpResult[]>((resolve, reject) => {
    this.#queue.push({ boardId, actor, ops, resolve, reject })
    if (this.#queue.length === 1) setImmediate(() => this.#commitGroup())
  })
}

#commitGroup() {
  const group = this.#queue.splice(0)
  try {
    const done = this.#storage.transaction(() => group.map((g) => this.#apply(g.boardId, g.actor, g.ops)))
    done.forEach(({ results, accepted }, i) => {
      if (accepted.length) this.#publish(group[i]!.boardId, accepted)
      group[i]!.resolve(results)
    })
  } catch (error) {
    this.#cache.clear() // current() may have cached state that was just rolled back
    for (const g of group) g.reject(error)
  }
}
```

In `app.ts`, answer with `await boards.submitGrouped(...)`. With `--clients 500 --boards 100 --rate 2.32` the
p95 went from several seconds to 40 to 103 ms on the laptop above, still with a sync per commit. The cost:
requests in a group now fail together, so a production version retries a failed group one by one.

</details>

**3. Show drags live.** Others only see a note jump when it is dropped. Send the position while dragging.

<details><summary>Hint</summary>

Do not send ops. Add an optional `drag: { noteId, pos }` to presence, draw it on top of `store.view` for other
people's notes, and clear it when the op arrives, when the peer leaves, and when the cursor expires. Ephemeral
state stays out of the log.

</details>

**4. Remember rejections.** A tab dies with a request in flight. Its successor resends the op and is refused;
the board changes; now the first request arrives and is accepted. The user was told "undone", yet it happened.
Close the hole and name the price.

<details><summary>Solution</summary>

Store the final answer for every op id, also `rejected`, in the same transaction (`op_results(board_id, op_id,
code)`), and look there first. The price is a write for every refused op, which gives an abusive client a way to
fill a table: cap it per user and expire rows after the 7-day offline window.

</details>

## Troubleshooting

* **The seventh tab hangs.** Browsers open about six HTTP/1.1 connections per host, and every tab holds a
  stream. Production serves HTTP/2; here, close a tab.
* **`EADDRINUSE`**: another server uses the port. Try `PORT=3001 npm run dev`
  (PowerShell: `$env:PORT=3001; npm run dev`).
* **You are the same person in both windows.** Same host name, same cookie. Use the two addresses above or a
  private window.
* **Strange data after experiments.** Stop the server and delete `corkboard.db` with its `-wal` and `-shm` files.
