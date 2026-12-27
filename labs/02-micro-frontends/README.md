# Lab 02 · A micro-frontend shell

**Goal.** Run a shell that loads two independently deployed remotes with native `import()`, then break
them one at a time and watch the page survive. Full guide: `docs/modules/02-frontend-architecture/lab.md`.

## Run it

```bash
npm test
npm run dev
```

```
shell     http://127.0.0.1:3000
boards    http://127.0.0.1:3001
activity  http://127.0.0.1:3002
```

Three origins, one command. With `PORT=4000` the remotes move to 4001 and 4002. Open the shell, pick a
board, then use the dropdowns under **Break something** and reload:

| Mode | What it simulates | What the shell log shows |
| --- | --- | --- |
| `up` | A healthy release | `activity mounted in 8 ms` |
| `down` | The team's server is gone (the port is really closed) | `activity failed after 2 ms (load): Failed to fetch dynamically imported module: …` |
| `slow` | Every response takes 8 s | `activity failed after 3013 ms (timeout): no answer within 3000 ms` |
| `crash` | A release that throws while mounting | `activity failed after 7 ms (mount): cannot read theme of undefined` |
| `skew` | A release built for contract 2.0 | `activity failed after 0 ms (incompatible): remote needs contract 2.0, shell speaks 1.2` |

In every case Boards mounts in a few milliseconds and keeps working.

## Code tour

| File | Role |
| --- | --- |
| `src/contract.ts` | Everything the teams share: `mount(el, ctx) → unmount`, event types, version negotiation |
| `src/manifest.ts` | Validates the manifest; one bad entry never hides the others; entry origins are allow-listed |
| `src/loader.ts` | Compatibility check, download, mount, one deadline, late-arrival cleanup |
| `src/bus.ts` | Typed events, isolated subscribers, per-remote scopes, replay |
| `src/shell.ts` | Browser shell: layout, fallbacks, error attribution |
| `src/remotes/*.ts` | The remotes, including a deliberately broken release |
| `src/system.ts` | The three servers and the failure modes |

## Exercises

1. Retry a failed load with a cache-busting URL, inside the same 3 s budget.
2. Share a dependency between remotes with an import map.
3. Canary a remote release for 10% of users.

<details><summary>Solutions</summary>

All three are worked through in `docs/modules/02-frontend-architecture/lab.md`. In short: (1) wrap the
injected `importer`, so the loader does not change; (2) put `<script type="importmap">` before the module
script and import the bare name from the remote; (3) hash `remote:userId` into 100 buckets and pick the
release before negotiation.

</details>

## Troubleshooting

* **`EADDRINUSE`**: ports 3000, 3001 and 3002 must be free. Use another `PORT`.
* **A remote stays up after you choose `down`.** A module that is already loaded keeps running. Reload the
  page to become a new visitor.
* **A remote is still broken after restarting.** It should not be: modes live in memory and reset to `up`.
