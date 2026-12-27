# Lab 03 — A normalized cache with an outbox

**Goal.** Build the data layer of an optimistic client: normalized entities, a queue of pending ops, and a
rendered state that is always derived as `confirmed + pending`. Then break the network and watch it hold.

Full instructions: `docs/modules/03-client-data/lab.md`.

## Run it

Node 24+, no dependencies to install in this folder (`npm install` once in the course root).

```bash
npm test             # 20 tests
npm run typecheck
npm run scenarios    # five short stories in virtual time, printed as confirmed / pending / rendered
npm run dev          # http://localhost:3000 (PORT=4000 npm run dev for another port)
```

Scenario 1 as printed:

```
1. Rebase: a colleague writes while our edit is still pending
  Grace's op arrived first:
    confirmed (seq 4)  n1:yellow:Write the release notes | n2:blue:Check the budget | n3:pink:Book the demo room
    pending             update n1 {"text":"Release notes v2"}
    rendered            n1:yellow:Release notes v2 | n2:blue:Check the budget | n3:pink:Book the demo room
```

In the browser: raise the latency, edit a note, press **Grace edits a note** before the ack arrives, and try
each option under **Writes**. Pending notes have a dashed border.

## Code tour

| File | What to read it for |
| --- | --- |
| `src/model.ts` | Nested `BoardSnapshot` (wire) vs flat `Tables` (store); `Op` and `OpEvent` |
| `src/tables.ts` | `normalize`, `denormalize`, and `applyOp`, the pure reducer both sides run |
| `src/client-store.ts` | The overlay: confirmed base, pending ops, derived rendered state, gap buffer |
| `src/outbox.ts` | One op in flight, retries with full jitter, final vs temporary errors |
| `src/board-server.ts` | Assigns `seq`, remembers op ids, validates |
| `src/server.ts` | HTTP plus fault injection through `x-lab-latency` and `x-lab-fault` headers |
| `public/app.js` | Three views of one store |

## Exercises

1. **Per-field merge.** Scenario 5: Ada changes the text, Grace the colour, and Grace's colour is lost. Fix it.
2. **Persist the outbox.** Pending edits must survive a reload.
3. **Coalesce.** Typing produces many updates to one note. Merge the ones that have not been sent.

<details><summary>Solutions</summary>

1. In `src/edit.ts`, send only the fields that differ from the note as it was when the form was opened.
2. In `public/app.js`, before loading the snapshot, `enqueue` every saved op; subscribe a listener that saves
   `store.pending`; call `outbox.flush()` after the snapshot. Keep the original op ids.
3. In `ClientStore.enqueue`, merge into the last pending op if it is an update of the same note **and** its id
   is not in `outbox.attempted`. An op that may have reached the server must not change.

Complete code for all three is in `lab.md`.

</details>

## Troubleshooting

* **`EADDRINUSE`**: port 3000 is taken, set `PORT`. In PowerShell: `$env:PORT=4000; npm run dev`.
* **`ExperimentalWarning: stripTypeScriptTypes`**: expected. The server strips types so the browser can load `src/*.ts`.
* **Data resets**: the server keeps everything in memory, and `--watch` restarts it when you save a source file.
  Reload the page after a restart, because the client's `seq` is then ahead of the server's.
