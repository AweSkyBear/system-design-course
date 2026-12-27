# SPEC — Module 11: Case Studies: Frontend

Parent: [../../../SPEC.md](../../../SPEC.md) · Authoring rules: [../../SPEC.md](../../SPEC.md) · Labs: [../../../labs/SPEC.md](../../../labs/SPEC.md)

## Objectives
Apply the seven-step method (`/modules/01-method/01-framework`) to classic frontend system design problems at senior depth.

## Case format
Follow the seven steps as `##` sections with these exact headings: *1. Clarify scope*, *2. Set the numbers*, *3. Define the contract*, *4. The
simplest system that works*, *5. What breaks first*, *6. Deep dives*, *7. Trade-offs and next steps*. Before section 1: *Why it matters* and a
`::: tip Try it first` box (prompt + 20-minute timer advice). After 7: *▶ Walkthrough*, *What interviewers look for* (table: signal | weak |
strong), *Common pitfalls*, *Quiz*, *Key takeaways*. Each has a staged `<ArchDiagram>` of the client architecture and, in step 3, component API /
state shape in TypeScript. Always cover a11y, performance, failure UX, i18n where relevant.

| File | Deep dives |
| --- | --- |
| `01-autocomplete.md` | Debounce vs throttle, race conditions/abort, cache by prefix, keyboard + ARIA combobox, IME composition, ranking/highlighting safely, latency budget, backend index (trie/prefix search) sketch. |
| `02-feed-ui.md` | Cursor pagination with inserts, virtualization with variable heights, media loading, new-posts banner, optimistic like/comment, scroll restoration, normalized entities, impression tracking, `role=feed`. |
| `03-chat-client.md` | Message state machine (sending/sent/delivered/read/failed), ordering and dedupe with client ids, gap fill on reconnect, IndexedDB history, reverse infinite scroll anchoring, multi-tab leader, attachments, typing/presence. |
| `04-collaborative-editor.md` | Document model, OT vs CRDT with a worked example of concurrent inserts, cursors/awareness, undo in multi-user, snapshots + compaction, offline merge, permissions, large docs; buy vs build. |
| `05-live-dashboard.md` | Widget contract, query dedupe and batching across widgets, downsampling (LTTB/min-max), SVG vs Canvas vs WebGL thresholds, streaming updates coalesced per frame, time ranges in URL, stale/partial widgets, access control. |

## Lab `labs/11-autocomplete`
Framework-free autocomplete core as a state machine (`src/combobox.ts`, pure reducer + effects) + suggestion server with injected
latency/jitter/failures, prefix index over a generated dataset, and a page with accessible combobox. Handles debounce, abort, out-of-order
responses, LRU cache with TTL, IME, retry, empty/error states. Tests on the machine with a fake clock. Exercises: recent searches; prefetch;
highlight without `innerHTML`.
