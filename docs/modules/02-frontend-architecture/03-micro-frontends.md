# Micro-frontends: when and how

> After this lesson you can decide whether independent frontend deploys are worth their price for your organization,
> choose a composition method, and design the contract and failure handling if they are.

## Why it matters

Someone proposes micro-frontends because "the codebase is too big", "builds are slow" and "teams step on each other".
Two of those three have cheaper cures. The one problem that only micro-frontends solve: **team A cannot ship on
Tuesday because team B's change is not ready.**

Measure first: take the last month of releases and add up the hours that a finished, approved change waited for
something belonging to another team: a release train, a red shared build, a joint regression test. A few hours means
you do not have the problem. Three days per change, across eight teams, means you do.

## What you are buying, and what you pay

A micro-frontend is a part of the UI that is **built, deployed and rolled back by one team without coordinating**.
Folders, packages and even separate repositories do not make one. If you must rebuild the shell to update it, it is a
package.

What you pay, before writing a feature:

| Cost | What it looks like |
| --- | --- |
| Duplicate bytes | Each bundle brings its own framework, or you share one and couple the versions |
| Runtime integration | Combinations that no CI run ever tested meet for the first time in the user's browser |
| Platform team | Manifest, deploy tooling, local development, observability: someone runs this full time |
| Consistency | Four versions of the design system on one screen |

Arithmetic makes the first two concrete. Six remotes that each bundle a 45 KB compressed framework ship 270 KB, of
which 225 KB is duplication. On a 1 MB/s connection that is about 0.23 s of download plus the CPU to evaluate six
copies. And if the page needs all six remotes and each is healthy 99.9% of the time, the *complete* page is available
0.999^6 = 99.4% of the time: about 4.3 hours a month with something missing instead of 43 minutes. Isolation does not
remove those failures. It decides whether they cost a panel or the page.

## Where to compose

| Method | Independent deploy | Isolation | Performance |
| --- | --- | --- | --- |
| **Build time** (npm packages) | No: the shell must be rebuilt | None | Best: one optimized bundle, for shared libraries |
| **Routing** (a path prefix per app, on a proxy) | Yes | Full: separate documents | Full page load between apps |
| **Server or edge** (fragments, includes) | Yes | HTML-level | Good first paint, each fragment hydrates alone |
| **Runtime JavaScript** (module federation, import maps, `import()`) | Yes | Errors only, by convention | Extra round trips, shared libraries possible |
| **iframe** | Yes | Real: origin, CSS, globals, main thread if cross-site | Heaviest: own document each |

Web components answer another question. A custom element is a good *interface* and shadow DOM isolates styles, but its
code still reaches the page by one of the rows above.

**Try the routing row first.** Splitting by URL (`/billing/*` is one app, `/boards/*` another) needs a proxy rule and
a shared header, and no runtime contract. Most organizations that need independent deploys need them between *areas*,
not between widgets on one screen.

<ArchDiagram
  title="From one deployable to runtime composition"
  :nodes="[
    { id: 'web', label: 'Browser: shell', icon: '🌐', col: 2.5, row: 1, kind: 'client', note: 'Owns layout, routing, session and fallbacks. It should contain almost no features: each one needs a shell release.' },
    { id: 'mono', label: 'One bundle', icon: '📦', col: 2.5, row: 3, kind: 'edge', until: 1, note: 'All teams, one release. Fully tested together, with shared fate on every deploy.' },
    { id: 'reg', label: 'Registry', icon: '📋', col: 2.5, row: 3, kind: 'service', at: 2, note: 'Maps each remote to a version, URL and contract. Changing this record is the deploy, and also the rollback.' },
    { id: 'ra', label: 'Boards bundle', icon: '📌', col: 1, row: 3, kind: 'edge', at: 2, note: 'Immutable files on a CDN, one folder per version.' },
    { id: 'rb', label: 'Billing bundle', icon: '💳', col: 4, row: 3, kind: 'edge', at: 2, note: 'If it cannot load, the shell shows a fallback in its slot.' },
    { id: 'pa', label: 'Boards pipeline', icon: '🚚', col: 1, row: 4.5, kind: 'async', at: 2, note: 'Builds, tests against the contract, uploads the files, then updates the registry.' },
    { id: 'pb', label: 'Billing pipeline', icon: '🚚', col: 4, row: 4.5, kind: 'async', at: 2, note: 'Independent of the other pipeline.' },
    { id: 'gate', label: 'Contract check', icon: '🛂', col: 2.5, row: 4.5, kind: 'service', at: 3, note: 'Refuses a release that no live shell can run.' },
  ]"
  :edges="[
    { from: 'web', to: 'mono', label: 'load', until: 1 },
    { from: 'web', to: 'reg', label: 'manifest', at: 2 },
    { from: 'web', to: 'ra', label: 'import()', at: 2 },
    { from: 'web', to: 'rb', label: 'import()', at: 2 },
    { from: 'pa', to: 'ra', label: 'upload', at: 2 },
    { from: 'pb', to: 'rb', label: 'upload', at: 2 },
    { from: 'pa', to: 'reg', label: 'publish', kind: 'async', until: 2, at: 2 },
    { from: 'pb', to: 'reg', label: 'publish', kind: 'async', until: 2, at: 2 },
    { from: 'pa', to: 'gate', label: 'publish', kind: 'async', at: 3 },
    { from: 'pb', to: 'gate', label: 'publish', kind: 'async', at: 3 },
    { from: 'gate', to: 'reg', label: 'activate', at: 3 },
  ]"
  :stages="[
    { title: 'Modular monolith', say: 'Every combination in production was tested together. It works until teams wait for each other.' },
    { title: 'Runtime remotes', say: 'Each team uploads its own files and points the registry at them.' },
    { title: 'A gate in front', say: 'The registry accepts only compatible releases and rolls them out gradually.' },
  ]"
/>

## The contract

Two deployments that change separately communicate through an API. Keep it small and framework-free. The lab uses this
one:

```ts
interface RemoteModule {
  mount(el: HTMLElement, ctx: RemoteContext): Unmount | Promise<Unmount>
}
interface RemoteContext {
  contract: string            // negotiated version
  user: { id: string; name: string }
  bus: ScopedBus<ShellEvents> // typed, reviewed events only
  signal: AbortSignal         // aborted on unmount or timeout
}
```

Decide explicitly:

- **Routing.** The shell owns the first path segment, the remote owns everything beneath it. Two routers that both listen
  to history must agree on who acts, so give the remote a `basePath` and a `navigate` function rather than `history`.
- **Communication.** In order of preference: the URL, props at mount, events. Never a shared store: it makes the internal
  state shape of one team into a public API. If two remotes exchange many events, they are one feature that was cut in two.
- **Auth.** The shell owns the session. With an `HttpOnly` cookie, remotes just call the API and never see a token. If you
  must use tokens, expose `getToken()`, not the token, because it expires.
- **Failure.** Every slot has a reserved size, a deadline and a fallback.

## Version skew is the normal state

A user who opened the shell on Monday loads Thursday's remote. With 6 remotes that have 2 live versions each, there
are 2^6 = 64 combinations, before counting shell versions. You cannot test them all, so test each side **against the
contract** instead.

Use `major.minor`. A remote declares what it was built against, the shell declares what it offers, and the remote runs if
the major matches and the shell's minor is at least as high. A breaking change then takes four steps with no meeting:

1. The shell ships support for contracts 1 and 2 at the same time.
2. Each team moves to 2 on its own schedule.
3. The registry reports who still uses 1. When nobody does, wait for long-open tabs to disappear.
4. The shell drops 1.

This is the expand-and-contract pattern used for database migrations, and
[contracts that evolve](/modules/05-apis-realtime/01-api-contracts) applies the same rules to HTTP APIs.

## Sharing dependencies

| Choice | You get | You accept |
| --- | --- | --- |
| Each remote bundles everything | True independence | Duplicate bytes, several framework copies |
| Shared singleton (federation `shared`, or an import map) | One copy, shared context works | One version for everyone: a major upgrade is a coordinated release |
| Shared with fallback | One copy if ranges match, otherwise a second | Two copies appear silently; stateful libraries may break |

With a shared singleton, if every team must upgrade the framework in the same week, you have reintroduced the release
train. A workable middle: share only the framework, allow two majors at a time, put a deadline on the older one, and
bundle everything else.

::: tip 🌉 Frontend bridge
A shell calling remotes is a gateway calling services, and it needs the same tools: timeouts, fallbacks, version
negotiation, canaries, and ownership in the logs. See [Failure, retries &
overload](/modules/09-reliability/02-failure-overload).
:::

::: info 📌 Corkboard
Corkboard stays a modular monolith. One product group works on it, and cutting the board view's client store in two
would put a network-style contract in the middle of a drag gesture that needs an echo in under 50 ms. If a separate
billing team appears, we split **by route**: `/billing/*` becomes its own app behind the same proxy and session
cookie. We would revisit runtime remotes if outside teams needed to ship panels into the board, and use iframes for
untrusted plugins.
:::

## Choosing

Adopt runtime micro-frontends only if **all** of these are true:

- Several teams (as a rough guide, five or more) work on one product and lose measurable time to shared releases.
- The boundaries have been stable for months inside the monolith.
- A named team will own the shell, the registry and the tooling.
- Each remote can be missing without making the page useless.
- The cheaper options were not enough.

| Option | Choose it when | Avoid it when |
| --- | --- | --- |
| Modular monolith, deployed several times a day | Almost always, as the starting point | Release coordination is a proven bottleneck |
| Split by route | Teams own separate areas | Users cross between areas all the time |
| Server-composed fragments | Content-heavy pages, first paint matters | Fragments share a lot of client state |
| Runtime remotes | Many teams on one screen, app-like | One team, or a hard bundle budget |
| iframe | Code you do not trust | You need shared focus, overlays or fluid layout |

## ▶ Walkthrough

<SequencePlayer
  title="A bad release, contained"
  :actors="[
    { id: 'team', label: 'Billing team', icon: '💳' },
    { id: 'reg', label: 'Registry', icon: '📋' },
    { id: 'shell', label: 'Shell', icon: '🌐' },
    { id: 'cdn', label: 'Remote CDN', icon: '🌍' },
  ]"
  :steps="[
    { from: 'team', to: 'cdn', label: 'upload billing 3.2.0', say: 'The billing team uploads version 3.2.0 to its own folder. No user can see it yet.' },
    { from: 'team', to: 'reg', label: 'publish, contract 1.2', say: 'Then it asks the registry to activate the release.' },
    { from: 'reg', to: 'reg', label: 'check, 10% canary', say: 'Live shells speak 1.2, so the release is accepted, for ten percent of users first.' },
    { from: 'shell', to: 'reg', label: 'GET manifest', say: 'A user in the canary group opens the product.' },
    { from: 'shell', to: 'cdn', label: 'import billing 3.2.0', say: 'The shell checks the contract, then imports the module. A three second deadline covers download and mount.' },
    { from: 'shell', to: 'shell', label: 'mount() throws', kind: 'error', say: 'The code arrives, but throws while mounting. The shell catches the error, puts a fallback into the reserved slot, and the other remotes carry on.' },
    { from: 'shell', to: 'reg', label: 'failure: billing 3.2.0', kind: 'event', say: 'The report names the remote and its version, so the alert goes to the owning team.' },
    { from: 'reg', to: 'reg', label: 'roll back to 3.1.4', say: 'Mount failures in the canary are far above the stable group, so the registry points everyone back to the previous version.' },
    { label: 'one panel, 10% of users, minutes', over: ['team', 'cdn'], kind: 'note', say: 'In a monolith without canaries, the same error could have taken down the page for everyone.' },
  ]"
/>

## 🎬 Watch

<VideoEmbed id="lV-X6byaE2E" title="Intro to Micro Front Ends" author="Women Who Code" />

## Common pitfalls

::: warning Splitting a tangled monolith
If modules import each other's internals today, separate deploys turn those imports into runtime contracts between
teams. Untangle first.
:::

::: warning Believing that an error boundary is isolation
Runtime remotes share one main thread, one origin and one set of globals. An endless loop, a patched `Array.prototype` or a
stolen session in one remote affects all of them. Only a cross-origin iframe is a security boundary.
:::

::: warning Mutable entry URLs
A `remoteEntry.js` at a fixed URL with a long cache lifetime cannot be rolled back, and with a short one it adds a
revalidation to each visit. Version the URLs, cache them as immutable, and keep only the manifest short-lived.
:::

## Quiz

<Quiz :questions="[
  { q: 'Builds take 25 minutes and the codebase is large. One team of nine works on it. What do you recommend?', options: ['Runtime remotes, one for each developer pair', 'An iframe around each of the larger features', 'Module boundaries, caching and affected-only CI', 'Separate repositories with published packages'], answer: 2, explain: 'Slow builds are a tooling problem. Nobody is waiting for another team to release.' },
  { q: 'Which approach lets customers run third-party plugins inside your product most safely?', options: ['Cross-origin iframes with a message contract', 'Module federation with strict shared versions', 'Custom elements with a closed shadow root', 'Dynamic imports from an allow-listed CDN'], answer: 0, explain: 'The others all run in your origin, with access to the session and the DOM.' },
  { q: 'All remotes share one framework instance as a singleton. What did you give up?', options: ['The ability to cache each of the bundles', 'Independent upgrades of that framework', 'Error handling at the level of a remote', 'Lazy loading for the individual remotes'], answer: 1, explain: 'A singleton means one version for everyone, so a major upgrade must be coordinated across all teams.' },
  { q: 'A remote was built for contract 1.4 and an open tab runs a shell that offers 1.2. What should happen?', options: ['Load it, because the majors are the same', 'Reload the tab at once to get a new shell', 'Load it and catch whatever error it throws', 'Refuse it and show a fallback or older version'], answer: 3, explain: 'The remote may call something added in 1.3 or 1.4. A forced reload can destroy unsaved work, so offer it instead.' },
]" />

## Key takeaways

- Micro-frontends solve **release coordination between teams**. Measure that problem before you buy the solution.
- Start with a modular monolith, then split **by route**. Compose on one screen only when you must.
- The contract is an API: small, typed, framework-free, versioned, and checked **before** loading code.
- Version skew is permanent. Test against the contract, and migrate by supporting two majors.
