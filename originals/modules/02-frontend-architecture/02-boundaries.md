# Module boundaries & dependency rules

> After this lesson you can split a large frontend into modules that change independently, enforce the split with
> tools, and decide when to share code and when to copy it.

## Why it matters

A one-line change to the date format on a card breaks the billing page. The pull request touches 3 files and needs 4
teams to approve it. Nobody can say what will break if you delete `utils/helpers.ts`, because 214 files import it. The
app works. It has simply become expensive to change.

Architecture is what decides the price of the *next* change. Rendering strategy sets how fast the product runs;
boundaries set how fast it evolves. A useful test for any structure is: **take the last 20 pull requests and count
how many modules each one touched.** If most touched one, your boundaries match the work. If a typical feature touches
five, they do not, however tidy the folders look.

## Layers or features

| | By technical layer | By feature |
| --- | --- | --- |
| Top folders | `components/ hooks/ services/ store/` | `boards/ billing/ search/` |
| A new feature touches | Every folder | One folder |
| Deleting a feature | An investigation | `rm -r` and one import |
| Ownership | By file, argued in review | By folder |
| Good up to | Roughly one team | Many teams |

Group by feature first, then use layers *inside* the feature if it is large enough to need them. What remains at the
top is a small hierarchy with one rule, **dependencies point downwards only**:

<ArchDiagram
  title="A modular monolith: one direction, public doors only"
  :nodes="[
    { id: 'app', label: 'app', icon: '🧭', col: 2.5, row: 1, kind: 'client', note: 'Routing, providers and composition. The only place that knows every feature. Nothing imports it.' },
    { id: 'boards', label: 'boards', icon: '📌', col: 1, row: 2.5, kind: 'service', note: 'A feature: its UI, state and API calls. Others see only what index.ts exports.' },
    { id: 'activity', label: 'activity', icon: '📈', col: 2.5, row: 2.5, kind: 'service', note: 'Another feature. It must not import boards. The app passes what it needs, or a contract below carries it.' },
    { id: 'billing', label: 'billing', icon: '💳', col: 4, row: 2.5, kind: 'service', note: 'Changes for different reasons, at a different pace, with a different owner. That is what makes it a module.' },
    { id: 'domain', label: 'entities', icon: '🧱', col: 1.7, row: 4, kind: 'data', note: 'Shared domain types and rules: Board, User, permission checks. Small, stable, and without any UI.' },
    { id: 'ui', label: 'ui kit', icon: '🎨', col: 3.3, row: 4, kind: 'data', note: 'Domain-free components. If a button knows what a board is, it is in the wrong place.' },
  ]"
  :edges="[
    { from: 'app', to: 'boards' },
    { from: 'app', to: 'activity' },
    { from: 'app', to: 'billing' },
    { from: 'boards', to: 'domain' },
    { from: 'activity', to: 'domain' },
    { from: 'activity', to: 'ui' },
    { from: 'billing', to: 'ui' },
    { from: 'boards', to: 'activity', label: 'forbidden', kind: 'async' },
  ]"
/>

The dashed edge is the interesting one. Activity must show the selected board. It has three legal ways to learn about
it: the `app` layer passes it as a prop, both read it from the URL, or a small contract lives in `entities`. Choose
them in that order. A direct import would be less typing today and would weld the two features together.

## A public API per module

A folder becomes a module when it has a door. Everything else is an implementation detail:

```ts
// features/boards/index.ts: the only file others may import
export { BoardPicker } from './ui/BoardPicker.ts'
export { useSelectedBoard } from './model/selection.ts'
export type { BoardSummary } from './model/types.ts'
// The store, the API client and 40 components stay private.
```

Export **capabilities, not internals**: `useSelectedBoard()` rather than the store that holds it. The day you replace
the store, nothing outside notices. The number of exports is a rough measure of coupling, and it should grow far more
slowly than the module.

There is a cost. A barrel file that re-exports everything can defeat tree shaking when modules have side effects, and
it slows down dev servers and tests that load the whole barrel for one symbol. Use a barrel at the module boundary
only, never inside the module, and mark packages as `"sideEffects": false` when that is true.

## Rules that a machine enforces

A boundary that lives in a wiki lasts until the first deadline. Three levels, in rising cost and strength:

| Mechanism | What it stops | Limits |
| --- | --- | --- |
| Lint rule on import paths | Deep imports, wrong direction | Can be disabled with a comment |
| Workspace packages with `exports` | Deep imports do not resolve at all; undeclared dependencies fail | A `package.json` per module, build ordering |
| Separate repositories | Everything not published | Every cross-cutting change becomes a release |

Start with lint. The rule itself is small; this is the core of what boundary plugins do:

```ts
const LAYERS = ['app', 'features', 'entities', 'ui'] as const

/** Both paths look like 'features/boards/model/x'. Returns a reason when the import is illegal. */
export function checkImport(from: string, to: string): string | undefined {
  const [fromLayer, fromModule] = from.split('/')
  const [toLayer, toModule, ...rest] = to.split('/')
  const a = LAYERS.indexOf(fromLayer as (typeof LAYERS)[number])
  const b = LAYERS.indexOf(toLayer as (typeof LAYERS)[number])
  if (a === -1 || b === -1) return 'file is outside the known layers'
  if (a === b && fromModule === toModule) return undefined // inside one module, anything goes
  if (b < a) return `${fromLayer} may not import ${toLayer}`
  if (a === b) return `${fromLayer} may not import each other`
  return rest.length ? 'import the module index, not its internals' : undefined
}
```

On an existing codebase you will find hundreds of violations. Record them as a baseline, fail CI only on *new* ones,
and let the number fall. A rule that starts by demanding a rewrite is switched off in a week.

**Cycles** deserve their own check. If A imports B and B imports A, they are one module with two names: neither can be
tested, extracted or loaded lazily without the other, and evaluation order can produce `undefined` at startup. The
usual cure is to move the shared part down into a third module, or to invert one direction with a callback or slot.

## Sharing is coupling, copying is a debt

"Don't repeat yourself" is about *knowledge*, not text. Two functions that look the same but change for different
reasons should stay separate. Compare the costs over time:

- **Duplicated**: a change costs N edits, and a missed one is a bug in one place.
- **Shared**: a change costs one edit, plus understanding and testing N call sites, and a mistake is a bug in N places.

So share what must be identical to be *correct* (permission rules, money formatting, the wire protocol) and copy what
only happens to look alike (two cards, two forms). The warning sign of bad sharing is a component with a growing list
of booleans: `showFooter`, `isCompact`, `hideAvatarOnBilling`. Each flag is a caller's requirement stored in the wrong
module. Undoing it is legitimate work: inline the component into its callers, delete the unused branches, and extract
again only what is still common.

**State needs an owner too.** Shared mutable state is the tightest coupling available, because any writer can break any
reader. Give each piece one owning module, let others read it through a selector or hook, and let them request changes
through a function rather than by writing. [A taxonomy of state](/modules/03-client-data/01-state-taxonomy) goes
further. Server data usually needs no feature owner at all, because the client cache owns it.

::: tip 🌉 Frontend bridge
You already apply this to components: props in, events out, private internal state. A module is a component for
developers. `index.ts` is its props, reaching into `../boards/model/store` is reading another component's private
state, and a cycle is two components that can only render each other.
:::

## One repository or many

| | Monorepo | Polyrepo |
| --- | --- | --- |
| Change across modules | One pull request, atomic | Publish, bump, repeat for each consumer |
| Versions in use | One: today's | Several, indefinitely |
| Breaking change paid by | The author, now | Every consumer, eventually |
| CI | Needs caching and "affected only" runs | Naturally small |
| Access control | Coarse, by review rules | Strict |

Put a number on it. A shared package with 8 consumers in separate repositories needs 1 release and 8 upgrade pull
requests per breaking change. At 2 hours each that is 16 hours, spread over weeks and over 8 teams' backlogs. In a
monorepo the author does it with a codemod in one afternoon. In exchange, a monorepo needs someone to own its tooling:
without a task cache, 60 packages × 1 minute of tests is an hour of compute on every pull request.

Default to a monorepo inside one organization. Choose separate repositories where there is a real wall: open source,
contractors, regulated code. And note that repository layout is not deployment layout. A monorepo can deploy ten apps.

## Conway's law, used on purpose

Systems come to resemble the communication structure of the organizations that build them. You can treat that as a
prediction: if three teams share one module, it will grow three styles and a meeting. So draw boundaries where the
*people* already have boundaries, and when a new structure is needed, change the ownership together with the folders.

`CODEOWNERS` makes it concrete: one team per module, no file with two owners, and no orphans. Shared modules need a
real owner most of all, because "everyone" in practice means nobody. If a module changes in most of another team's pull
requests, one of the two boundaries is wrong.

**Feature flags are part of the architecture.** They separate deploying from releasing, which lets a team merge unfinished
work without a long-lived branch and turn off a bad feature without a rollback. They also multiply states: 10
independent flags give 2^10 = 1,024 combinations, and you test about two of them. Keep it bounded: evaluate a flag once
at the edge of a module, not in 15 components; give each an owner and a removal date; delete the losing branch.

::: info 📌 Corkboard
One repository and one deployable client, split into `boards`, `activity`, `billing` and `account`. The normalized
client store belongs to `boards`. Presence cursors sit in their own module, because they are ephemeral and update far
more often than notes. The op format (the ≈ 200-byte change record sent to `POST /boards/:id/ops`) is shared between
client and server in `entities`, since both must agree exactly. The sticky-note card and the board-list card look alike
and are deliberately two components.
:::

## Choosing

| Option | Choose it when | Avoid it when |
| --- | --- | --- |
| Folders and lint rules | One team up to a few dozen developers, one release | Teams already ignore the rules |
| Workspace packages | Several teams, shared pieces, slow CI that caching can cut | Under ten developers: mostly overhead |
| Separate repositories | A legal, security or open-source wall | You want "clean separation": rules give you that |
| Independent deploys ([micro-frontends](/modules/02-frontend-architecture/03-micro-frontends)) | Release coordination is a measured bottleneck | The boundaries are not stable yet |

A bad boundary inside a monolith costs one refactoring pull request. The same bad boundary between two deployments
costs a migration. Get boundaries right where they are cheap to move.

## ▶ Walkthrough

<SequencePlayer
  title="Removing a forbidden import"
  :actors="[
    { id: 'dev', label: 'Developer', icon: '🧑‍💻' },
    { id: 'ci', label: 'CI', icon: '🤖' },
    { id: 'act', label: 'activity', icon: '📈' },
    { id: 'boards', label: 'boards', icon: '📌' },
  ]"
  :steps="[
    { from: 'dev', to: 'act', label: 'show board title', say: 'A developer on the activity team needs the title of the selected board in their panel.' },
    { from: 'act', to: 'boards', label: 'import its store', say: 'The quickest way is to import the store of the boards feature and read the title from it. It works on the first try.' },
    { from: 'dev', to: 'ci', label: 'open pull request', say: 'They open a pull request.' },
    { from: 'ci', to: 'dev', label: 'boundary violated', kind: 'error', say: 'The boundary rule fails the build with a message that says what is wrong. No reviewer had to notice it.' },
    { label: 'who should own this knowledge?', over: ['act', 'boards'], kind: 'note', say: 'The useful question is not how to silence the rule. It is who owns the fact that a board is selected. The answer is the URL, and boards decides how to interpret it.' },
    { over: ['act', 'boards'], label: 'boards exports useSelectedBoard', kind: 'note', say: 'The boards team exports a hook, useSelectedBoard, from its index file. The store itself stays private.' },
    { from: 'dev', to: 'act', label: 'accept title as a prop', say: 'The activity panel now takes the title as a prop. It no longer knows where the title comes from, so its tests need no store.' },
    { from: 'dev', to: 'ci', label: 'app connects the two', say: 'The app layer, which may see both features, calls the hook and passes the title down.' },
    { from: 'ci', to: 'dev', label: 'green', kind: 'res', say: 'The build passes.' },
    { over: ['act', 'boards'], label: 'later: boards swaps its store', kind: 'note', say: 'Six months later the boards team replaces its store. Activity does not change, and its team is not even asked for a review. That is what the detour bought.' },
  ]"
/>

## Common pitfalls

::: warning A shared folder with no entry criteria
`shared/`, `common/` and `utils/` collect everything without a home, and then everything depends on them. Allow only
domain-free code with an owner, and split it by topic (`dates`, `money`), not by "misc".
:::

::: warning Boundaries around nouns instead of changes
`User`, `Board` and `Note` modules look clean, but each feature crosses all three. Draw boundaries around what changes
together: `sharing`, `editing`, `billing`.
:::

::: warning Extracting on the second use
Two examples do not show you what varies. Copy once, wait for the third use, and extract what turned out to be common.
The exception is anything that must be identical to be correct.
:::

::: warning Splitting packages to fix a slow build
Forty packages with cycles or one hub that everything imports rebuild just as much, now with more configuration. Look
at the dependency graph first: the gain comes from a wide, shallow graph.
:::

## Quiz

<Quiz :questions="[
  { q: 'Two features have a nearly identical price table. Legal rules for one are about to change. What do you do?', options: ['Merge them and add a boolean for the rule', 'Keep two components and share the money formatting', 'Move both tables into the common UI kit', 'Let one feature import the table of the other'], answer: 1, explain: 'They change for different reasons, so the tables should stay apart. The money formatting must be identical to be correct, so that part is shared.' },
  { q: 'You add a boundary lint rule to a 5-year-old app and get 600 violations. What is the best next step?', options: ['Disable the rule until a rewrite is funded', 'Fix all 600 of them in one pull request', 'Set it to warning so nobody is blocked', 'Baseline them and fail CI only on new ones'], answer: 3, explain: 'A baseline stops the damage today and lets the number fall as files are touched. Warnings are ignored, and a giant pull request collides with everyone.' },
  { q: 'Feature A imports B, and B now needs one function from A. What is the right move?', options: ['Move the function to a module below both', 'Import it lazily so the cycle disappears', 'Merge every export into one barrel file', 'Duplicate feature A inside of feature B'], answer: 0, explain: 'A cycle means A and B are one unit. Moving the shared part down restores a single direction. A lazy import hides the cycle at load time and keeps the coupling.' },
  { q: 'A breaking change in a shared package needs 8 consumer updates across 8 repositories. What does that tell you?', options: ['The package needs more documentation', 'Semantic versioning has been misused', 'The repository split pushes cost to consumers', 'Eight consumers is too many for a package'], answer: 2, explain: 'In a polyrepo each consumer pays for a change on its own schedule, so old versions live on. In a monorepo the author pays once.' },
  { q: 'Which signal best shows that module boundaries are wrong?', options: ['Some modules have many more files than others', 'Typical features change files in five modules', 'Modules use different libraries for state', 'The dependency graph has more than three levels'], answer: 1, explain: 'Boundaries exist to keep a change local. If normal work crosses many of them, they do not match how the product changes.' },
]" />

## Key takeaways

- Judge a structure by **how many modules a typical change touches**, not by how tidy the tree looks.
- Organize by feature, give each module **one public door**, and let dependencies point one way.
- Rules need a machine: lint first, workspace `exports` when teams grow, and a baseline for old violations.
- Share what must be identical to be correct. Copy what only looks similar.
- Align modules with **teams**, and give shared modules a real owner.
- Fix boundaries inside the monolith, where moving them is cheap, before you put a deployment on them.
