# Lab: a micro-frontend shell

> Run a shell that loads two independently deployed remotes at runtime, then break them one at a time and
> check that the page survives every failure.

## Goal

By the end you will have:

- Loaded code from two other origins with native `import()`, with no bundler and no federation plugin.
- Seen failures contained, each with its own diagnosis: `load`, `timeout`, `mount` and `incompatible` in the
  browser, `invalid` in the tests.
- Negotiated a contract version **before** downloading a byte of the remote.
- Decided, with the code in front of you, which parts of this machinery you would want to own.

<LabLink lab="02-micro-frontends" />

## Architecture

```
                 GET /manifest.json
 browser ───────────────────────────▶ shell     :3000   layout, session, bus, fallbacks
    │  import(entry)
    ├───────────────────────────────▶ boards    :3001   built against contract 1.1
    └───────────────────────────────▶ activity  :3002   built against contract 1.2
```

One command starts all three servers, but they are three origins, so CORS, connection failures and module
isolation are real. The whole agreement between the teams is this:

```ts
interface RemoteModule {
  mount(el: HTMLElement, ctx: RemoteContext): Unmount | Promise<Unmount>
}
interface RemoteContext {
  contract: string                 // negotiated version, e.g. '1.1'
  user: { id: string; name: string }
  bus: ScopedBus<ShellEvents>      // typed events
  signal: AbortSignal              // aborted on unmount, or when the shell gives up
}
```

There is no framework in it. A React remote would call `createRoot(el).render(…)` in `mount` and return
`() => root.unmount()`.

## Step 1: run the tests, then the system

```bash
cd labs/02-micro-frontends
npm test
npm run dev
```

The 27 tests cover the manifest, negotiation, loader, bus and the three servers. The loader takes its
`importer` as an argument, so timeouts and crashes are tested without a browser. `npm run dev` prints:

```
shell     http://127.0.0.1:3000
boards    http://127.0.0.1:3001
activity  http://127.0.0.1:3002
```

Open the shell. Pick **Q3 planning** in Boards: the Activity card fills in. The two remotes have never heard
of each other. The log at the bottom shows what crossed the boundary (newest first on the page, in time order
here):

```
0.07s  boards mounted in 7 ms
0.07s  activity mounted in 8 ms
1.52s  boards emitted board:selected {"boardId":"b1","title":"Q3 planning"}
1.52s  activity emitted activity:count {"boardId":"b1","count":3}
```

## Step 2: unmount and mount again

With a board selected, press **Unmount** on Activity, then **Mount**:

```
1.52s  activity unmounted, board:selected has 0 subscriber(s)
1.53s  activity emitted activity:count {"boardId":"b1","count":3}
1.53s  activity mounted in 9 ms
```

Two details matter. The subscriber count went to 0, because the shell closes the remote's bus *scope* even if
the remote forgets to unsubscribe. And after mounting again, Activity knew which board was selected, although
nobody clicked: it subscribes with `replay: true`. Without replay, any click that happens while a remote is
still downloading is lost, a bug that only shows up on slow networks.

## Step 3: kill a remote

Choose `down` for Activity. **Nothing happens**, and that is the first lesson: a loaded module does not need
its server. Existing sessions survive an outage of the remote's origin; new visitors do not. Now reload:

```
0.21s  activity failed after 2 ms (load): Failed to fetch dynamically imported module: http://127.0.0.1:3002/activity/2.1.0/entry.js
0.21s  boards mounted in 7 ms
```

The card shows a fallback in the space reserved for it, so nothing shifts, and Boards works normally.

## Step 4: slow, crash, skew

Try the other modes, reloading each time. These are the observed log lines:

```
slow   3.26s  activity failed after 3013 ms (timeout): no answer within 3000 ms
crash  0.09s  activity failed after 7 ms (mount): cannot read theme of undefined
skew   0.15s  activity failed after 0 ms (incompatible): remote needs contract 2.0, shell speaks 1.2
```

You can do the same from a terminal, which is how you would script it:

```bash
curl -X POST http://127.0.0.1:3000/dev/remotes/activity/crash
# {"activity":"crash"}
```

## Read the results

| Failure | Time to fallback | Bytes of remote code run | Who should be paged |
| --- | --- | --- | --- |
| `incompatible` | 0 ms | None | Nobody at night: the registry should have refused the release |
| `load` | 2 ms here; a dropped packet instead of a closed port would hit the timeout | None | The remote's team, or whoever runs its hosting |
| `mount` | 7 ms | All of it | The remote's team |
| `timeout` | 3,013 ms | Maybe, and maybe later | Unclear, which is why you log it separately |

**Slow is the expensive one.** The three quick failures cost the user nothing. The slow one costs 3 seconds of
an empty card. You will see the same pattern in servers in
[Failure, retries & overload](/modules/09-reliability/02-failure-overload).

**A timeout does not cancel anything.** `import()` takes no `AbortSignal`. After the deadline the module can
still arrive and still be evaluated. Look at the two `abort.signal.aborted` checks in `src/loader.ts`: one
stops a late module from mounting over the fallback, the other unmounts a `mount()` that finished too late.
Delete either and a test fails.

**The boundary is not a sandbox.** Remotes run in the shell's origin with the user's session. A remote that
blocks the main thread for 5 seconds blocks everyone, and no `try/catch` helps. That is why the manifest
parser accepts entries only from allow-listed origins. If you need real isolation, you need an `iframe`.

**Errors after mount escape the loader.** The shell listens for `error` on `window` and uses the script's
origin to name the owning team. Unhandled promise rejections carry no filename, so there you need the stack.

## Exercises

### 1. Retry with cache-busting

A single dropped connection should not cost the user a feature. Retry failed loads up to three times with
backoff and jitter, on a different URL each time, without exceeding the 3 s budget.

::: details Solution
Wrap the injected importer. `mountRemote` does not change, and its deadline already covers all attempts:

```ts
// src/retry.ts
export function withRetry(
  importer: (url: string) => Promise<unknown>,
  { attempts = 3, delayMs = 250, sleep = (ms: number) => new Promise((r) => setTimeout(r, ms)) } = {},
) {
  return async (url: string): Promise<unknown> => {
    for (let n = 1; ; n++) {
      try {
        const u = new URL(url)
        if (n > 1) u.searchParams.set('retry', String(n))
        return await importer(u.href)
      } catch (error) {
        if (n >= attempts) throw error
        await sleep(delayMs * 2 ** (n - 1) * (0.5 + Math.random() / 2))
      }
    }
  }
}
```

In `src/shell.ts` use `importer: withRetry((url) => import(url))` and add `'retry'` to `SHELL_MODULES` in
`src/system.ts`.

Why a new URL? Browsers key modules by URL, and the HTML standard long required them to remember a *failed*
fetch too, so importing the same URL again could fail without touching the network. The standard changed in
July 2026: failed fetches are no longer remembered, and engines have adopted it since. In Chromium 159, a second `import()` of the same URL after a refused connection
succeeded once the server was back. Older browsers remain in use, so keep the cache-busting.

The cost: `entry.js?retry=2` is a different module from `entry.js`. If both ever evaluate, you have two copies
of its state. The query also applies only to the entry: a failed *static import inside* the remote keeps its
own URL. That is one reason to publish the entry as a single bundled file.
:::

### 2. Share a dependency with an import map

Both remotes need `plural(3, 'note')`. Let them import it as `@corkboard/format`, with the shell deciding which
file that is.

::: details Solution
Create `src/format.ts` and add `'format'` to `SHELL_MODULES`:

```ts
export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
```

In `public/index.html`, **before** the module script:

```html
<script type="importmap">{ "imports": { "@corkboard/format": "/src/format.ts" } }</script>
```

In a remote: `import { plural } from '@corkboard/format'`. For TypeScript, add
`"paths": { "@corkboard/format": ["./src/format.ts"] }` to `compilerOptions`.

It works in the browser, and one test now fails: *each remote is served from its own origin* imports the remote
in Node, which has no import map, and reports `Failed to resolve module specifier`. That failure is accurate.
The remote used to be self-contained; now it only runs inside a page that provides the right version. You have
added a line to the contract, so version it like one, or bundle the 60 bytes and accept the duplication.
:::

### 3. Canary a remote for 10% of users

Team Activity wants version 2.2.0 to reach 10% of users first. The same user must always get the same version.

::: details Solution
Let the manifest carry both releases, and choose before negotiation:

```ts
// src/canary.ts
import type { RemoteEntry } from './manifest.ts'

export type Rollout = RemoteEntry & {
  canary?: { percent: number; release: Omit<RemoteEntry, 'name' | 'title'> }
}

/** FNV-1a: tiny, stable, and spread evenly enough for bucketing. Not for security. */
function bucket(key: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 0x01000193)
  return (h >>> 0) % 100
}

export function pickRelease({ canary, ...stable }: Rollout, userId: string): RemoteEntry {
  const chosen = canary && bucket(`${stable.name}:${userId}`) < canary.percent
  return chosen ? { ...stable, ...canary.release } : stable
}
```

Over 10,000 synthetic user ids this put 1,017 users in a 10% canary and 2,517 in a 25% one. Hashing the remote's
name together with the user id matters: with the user id alone, the same unlucky 10% would get *every* team's
canary. Raising the percentage only adds users, because each bucket number is fixed.

`parseManifest` drops unknown fields, so pick the release **before** parsing, or teach the parser about
`canary` and validate the canary's origin too. If you skip that check, the canary field is a way around the
allow-list. In production, choose on the server so that the browser receives a single entry.
:::

## Stretch goals

- Have the shell speak `['1.2', '2.0']`, publish a remote with `contracts: ['2.0']`, and write down the steps
  that let you retire contract 1 without a coordinated release.
- Fall back to the *previous version* of a remote when the current one fails with `mount`. What would you need
  to store, and when is running old code worse than showing nothing?
- Load Activity in an `iframe` with a `postMessage` version of the bus. List what you gained and what broke
  (height, focus, keyboard shortcuts, theming).

## What you practiced

- Treating another team's code as a dependency that can be absent, slow, broken or incompatible.
- Making failure a value with a kind, so that the UI and the on-call engineer both know what happened.
- Versioning a contract by capability, with a negotiation step that supports migrations.
- Noticing how much you now own. If your teams do not need independent deploys, the
  [modular monolith](/modules/02-frontend-architecture/02-boundaries) gives you most of this for free.
