# Lab 10: Relationship-based authorization

**Goal:** answer "may this user do this to this object?" from stored relationships, explain every answer, see a
permission cache serve a revoked permission, and exploit then fix an IDOR in a tiny API that runs on your machine.

Full guide: [docs/modules/10-security/lab.md](../../docs/modules/10-security/lab.md).

## Run it

```bash
npm install            # once, in the course root
cd labs/10-authorization
npm test
npm run dev            # seven scenarios in the terminal
npm run api            # fixed API on :3000, vulnerable API on :3001 (localhost only)
```

Part of the `npm run dev` output:

```text
2. why was dan allowed to view the roadmap?
───────────────────────────────────────────
user:dan viewer board:roadmap?
  every editor is a viewer
    tuple board:roadmap#editor@group:design#member
      tuple group:design#member@group:contractors#member
        tuple group:contractors#member@user:dan

6. revocation meets a 30-second permission cache
────────────────────────────────────────────────
t= 0s  bo viewer roadmap → ALLOW from engine  first check fills the cache
t=10s  bo is removed from group:design (revision 14)
t=15s  bo viewer roadmap → ALLOW from cache   no token: stale answer
t=15s  bo viewer roadmap → DENY  from engine  token 14: cache entry is too old, recomputed
t=15s  bo viewer roadmap → DENY  from cache   the recomputed answer replaced the stale one
```

Try the two servers from another terminal (on Windows PowerShell 5, type `curl.exe`):

```bash
curl -b sid=demo-bo http://127.0.0.1:3001/boards/salaries   # vulnerable: 200 and the note
curl -b sid=demo-bo http://127.0.0.1:3000/boards/salaries   # fixed: {"error":"Board not found"}
```

## Code tour

| File | What it does |
| --- | --- |
| `src/store.ts` | Relation tuples, a revision number per change, a read counter |
| `src/schema.ts` | Which relations imply which others, as data |
| `src/engine.ts` | `check` with an explanation, `expand`, `listObjects`, cycle and depth protection |
| `src/cache.ts` | Cached checks with a TTL and a consistency token |
| `src/api.ts` | The same three routes, with and without authorization |
| `src/fixture.ts`, `src/main.ts`, `src/server.ts` | Demo data, the scenarios, the servers |

## Exercises

1. **Ban a user.** A banned user is denied even if a group or a public link grants access.
2. **Expiring share links.** Anyone holding the link may view the board until a given time.
3. **List without N checks.** Make `listObjects` cost depend on what the user can reach, not on how many boards exist.

<details><summary>Solution notes</summary>

1. Add `banned: []` to the board schema and combine two checks: allowed only if not `banned` and `viewer`. Keep it in
   one function that every caller uses, including lists. A public link still works for a banned person who signs out.
2. Store the grant for a link subject, `board:roadmap#viewer@link:<hash of the token>`, with an expiry that
   `subjects()` filters on. A cached "allow" must not outlive the link.
3. Keep a reverse index from subject to `object#relation` and walk it from the user upwards. With 1,000 extra boards
   the lab's version needs 5,013 tuple reads for bo; the reverse walk needs 10.

Code for each: see the lab page.

</details>

## Troubleshooting

- `EADDRINUSE`: ports 3000 and 3001 must be free. Set another base port with the `PORT` environment variable.
- `Unknown relation board#…`: a typo in a relation name. The engine throws on purpose.
- `Unknown file extension ".ts"`: you need Node 24 or newer.
