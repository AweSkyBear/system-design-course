# Design systems as a platform

> After this lesson you can design a design system like any other platform: with a layered API, a versioning policy, a
> migration path and a way to know whether it is working.

## Why it matters

The button needs a new focus style for an accessibility audit. In a healthy system that is one pull request and a week of
automatic updates. In most companies it is a spreadsheet: 14 apps, 6 versions of the library, 3 apps that copied the button
in 2023, and a team of four that has to chase everyone.

The components are the easy part. The difficulty is that a design system is a **dependency of everything**, which
makes its small mistakes the most widely distributed ones in the company. Treat it as a platform: its users are
developers, its API must stay stable, and its real product is the ability to change the UI everywhere without a
project.

## Four layers, decreasing in stability

| Layer | Example | Changes | Who may depend on it |
| --- | --- | --- | --- |
| **Tokens** | `color.action.background` | Names rarely, values often | Everything, including native apps and email |
| **Primitives** | Popover, focus trap, listbox behaviour | Rarely | Components, and advanced product teams |
| **Components** | Button, Dialog, Select | Monthly, compatibly | All product teams |
| **Patterns** | "Filter bar", "Destructive confirmation" | Often | Copy or follow; not always code |

The earlier the layer, the more depends on it and the more a breaking change costs. Most product-specific requests
belong in patterns, not in one more prop on a component.

## Token architecture

A flat list of colors cannot say *why* a value is used. Use three tiers, in which each refers only to the one before:

```css
:root {
  --teal-700: #0f766e;                                       /* 1. raw palette: never used by apps */
  --color-action-bg: var(--teal-700);                        /* 2. semantic: the public API */
  --button-bg: var(--color-action-bg);                       /* 3. component: an override point */
}
[data-theme='dark'] { --color-action-bg: #2dd4bf; }
[data-brand='acme'] { --color-action-bg: #7c3aed; }
```

The middle tier is what makes theming cheap. With 40 semantic tokens, a new theme is 40 decisions. If components used the
palette directly, the same theme would mean reviewing each color use in, say, 60 components.

**Name tokens by intent, not appearance**: `color-text-danger` survives a rebrand and `red-text` does not. **Define
tokens in pairs**: each background comes with the text color to be used on it, and a test checks the contrast of every
pair in every theme. Three themes and 20 pairs are 60 checks, impossible to do reliably by eye.

Store tokens in a neutral format (JSON) and generate CSS variables, TypeScript types and native formats from it. Emitting
CSS custom properties lets themes switch at runtime without re-rendering. The cost is one more indirection when debugging,
and that the name of a variable becomes API: renaming `--color-action-bg` breaks apps that no type checker can see.

## Headless, styled, or both

- **Styled** components deliver consistency by default. When a team needs something different, they override your CSS, and
  your internal DOM structure silently becomes part of your API.
- **Headless** primitives deliver behaviour and accessibility (focus, keyboard, ARIA) without appearance. Nothing
  keeps two products looking alike.

Publish both layers: styled components built on headless primitives. Teams use the styled version 90% of the time and
step down one layer for the rest, instead of leaving the system.

Prefer composition (`<Dialog><DialogTitle/>…`) to configuration (`<Dialog title icon footerLeft footerRight …>`),
restrict variants to a union type, and think twice about `className`: allowing it buys flexibility today and costs you
the freedom to change markup tomorrow. A middle way: allow layout properties (margin, width) and offer component
tokens for everything else.

## Distribution

| Model | How an update reaches an app | Good | Bad |
| --- | --- | --- | --- |
| **Versioned package** | Someone merges an upgrade | Predictable, tested by the consumer | Old versions live for years |
| **Monorepo source** | At once, with the next deploy | One version, the author fixes the callers | Only within one repository |
| **Runtime** (loaded from a URL) | At once, without a deploy | A fix reaches everything today | So does a bug, and nobody tested it with their app |
| **Copy-in** (code generated into the app) | It does not | Full freedom, no dependency | Every copy is a fork: fixes need a codemod or a person |

A sensible mix: tokens change often and safely, so they can be delivered at runtime as a CSS file; components come as a
package; patterns are copied in as starting points.

<ArchDiagram
  title="A design system as a pipeline"
  :nodes="[
    { id: 'src', label: 'Token source', icon: '🎨', col: 1, row: 1, kind: 'data', note: 'JSON, reviewed like code.' },
    { id: 'build', label: 'Token build', icon: '⚙️', col: 2.5, row: 1, kind: 'service', note: 'Generates CSS variables, types and native formats, and fails on a contrast pair that is too low.' },
    { id: 'prim', label: 'Primitives', icon: '🧬', col: 1, row: 3, kind: 'service', note: 'Headless behaviour: focus, keyboard, ARIA.' },
    { id: 'comp', label: 'Components', icon: '🧩', col: 2.5, row: 3, kind: 'service', note: 'Styled with semantic tokens only.' },
    { id: 'app', label: 'Product apps', icon: '🌐', col: 2.5, row: 5, kind: 'client', note: 'Consume components, and tokens for their own custom UI.' },
    { id: 'scan', label: 'Usage scanner', icon: '🔎', col: 4, row: 4, kind: 'async', note: 'Runs over all repositories every night: versions, deprecated props, hard-coded colors.' },
  ]"
  :edges="[
    { from: 'src', to: 'build', label: 'commit' },
    { from: 'build', to: 'comp', label: 'CSS variables' },
    { from: 'prim', to: 'comp', label: 'wrapped' },
    { from: 'comp', to: 'app', label: 'package' },
    { from: 'app', to: 'scan', label: 'scan', kind: 'async' },
    { from: 'scan', to: 'comp', label: 'adoption', kind: 'async' },
  ]"
/>

## Changing it without a project

Say you have 30 consuming apps and a breaking change takes a team half a day to absorb. Each major release costs the
company **15 working days**. Four majors a year is 60 days, before counting teams that give up and stay behind. So:

1. **Add, do not change.** Ship the new prop or component beside the old one in a minor version.
2. **Deprecate loudly and precisely.** A `@deprecated` tag that names the replacement shows up in every editor.
3. **Ship a codemod** with each deprecation. If the migration cannot be automated, that is feedback about the new API.
4. **Watch the count** of remaining uses, per repository. Open the pull requests yourself for the long tail.
5. **Remove in a major** that contains only removals of things nobody uses any more.

The decision to remove becomes a query:

```ts
interface Usage { repo: string; symbol: string; count: number }

/** Is it safe to delete a deprecated symbol, and if not, who is left? */
export function removalPlan(symbol: string, usages: Usage[], maxAutomated = 200) {
  const left = usages.filter((u) => u.symbol === symbol && u.count > 0)
  const total = left.reduce((sum, u) => sum + u.count, 0)
  if (total === 0) return { action: 'remove' as const }
  if (total <= maxAutomated) return { action: 'send-pull-requests' as const, repos: left.map((u) => u.repo) }
  return { action: 'wait' as const, total }
}
```

**What counts as breaking** is wider than the types: DOM structure that tests query, default sizes, event order, a new
required accessible name. Write down what you guarantee, often "props, tokens and accessibility behaviour are stable;
DOM structure and class names are not".

## Accessibility as a guarantee

An accessible combobox is weeks of work across browsers and screen readers. Do it once and reuse it 200 times. Be
exact about the promise:

- **The system guarantees** roles, keyboard behaviour, focus management, contrast of token pairs, and target sizes.
- **The product team still owns** labels, heading order, error text, and what happens between components.

Encode the second list where you can: make the accessible name of an icon button a required prop, so forgetting it is
a type error.

## Is it working?

Downloads and component counts measure output. These measure outcomes:

| Metric | How to get it | What it tells you |
| --- | --- | --- |
| Share of UI from the system | Scan source for system imports against raw elements and custom ones | Adoption, by area |
| Version spread | Lockfiles in all repositories | How long a fix takes to arrive |
| Time to apply a change everywhere | Track the last focus-style change | The number the platform exists to reduce |
| Detached copies and overrides | Search for copied names and CSS that targets internals | Where the API is too tight |

Read low adoption as product feedback, not disobedience. If five teams built their own date picker, yours is missing something.

**Governance**: one team maintains the core, anyone can propose, and there is a published answer time. A new component
needs, say, three teams that want it; until then it is a pattern.

**Several frameworks** multiply the cost. Three framework versions of 50 components are 150 implementations. Cheaper
options, in order: share tokens only; share tokens plus headless logic in plain TypeScript with thin adapters; publish
custom elements. Custom elements work in every framework, with friction around server rendering, forms and typing.

::: tip 🌉 Frontend bridge
A design-system release behaves like a database migration. Consumers do not upgrade at the same moment, so old and new
must coexist, and you may remove the old one only when nothing reads it: expand, migrate, contract.
:::

::: info 📌 Corkboard
One product and one repository need no separate design-system team. Corkboard keeps a `ui` module: about 30 semantic
tokens, light and dark themes, and styled components on top of an existing headless library. Note colors are
**content**, not theme. They get their own tokens (`note-yellow-bg`, `note-yellow-text`), with contrast checked in
both themes. We would extract a versioned package only when a second product needs it.
:::

## Choosing

| Option | Choose it when | Avoid it when |
| --- | --- | --- |
| Tokens and guidelines only | Small company, or very different products and stacks | Everyone rebuilds dialogs, badly |
| Adopt a library and theme it | You need quality quickly and your brand is flexible | Your design fights the library on every screen |
| Styled layer over a headless library | Distinct brand, ordinary behaviour: the usual best value | Nobody can own the layer |
| Build everything | Unusual interaction, many products, a funded team | The motivation is "it would be cleaner" |

A team of 4 costs about 4 × 220 = 880 working days a year. With 100 product developers, it has to save each of them
about 9 days a year to break even. That is realistic at 100 developers and rarely at 15 (59 days each).

## ▶ Walkthrough

<SequencePlayer
  title="Renaming a prop across 30 apps"
  :actors="[
    { id: 'ds', label: 'System team', icon: '🎨' },
    { id: 'npm', label: 'Package', icon: '📦' },
    { id: 'app', label: 'Product app', icon: '🌐' },
    { id: 'scan', label: 'Scanner', icon: '🔎' },
  ]"
  :steps="[
    { from: 'ds', to: 'scan', label: 'who uses kind?', say: 'The team wants to rename the button prop kind to intent.' },
    { from: 'scan', to: 'ds', label: '1,840 uses, 30 apps', kind: 'res', say: 'It is used 1,840 times in 30 apps. Changing it in one step would break them all.' },
    { from: 'ds', to: 'npm', label: 'minor: add intent', say: 'Version 5.3 accepts both props. The old one is marked as deprecated, and a codemod ships in the same release.' },
    { from: 'npm', to: 'app', label: 'automated upgrade', kind: 'event', say: 'A bot opens an upgrade pull request in each app and runs the codemod in it.' },
    { from: 'app', to: 'app', label: 'tests pass, merge', say: 'Most teams merge it within a week.' },
    { from: 'scan', to: 'ds', label: '90 left, 2 apps', kind: 'res', say: 'The nightly scan finds two apps left. They build the prop dynamically, so the codemod could not handle them.' },
    { from: 'ds', to: 'app', label: 'pull request by hand', say: 'The system team sends those two pull requests itself.' },
    { from: 'ds', to: 'npm', label: 'major: remove kind', say: 'The count is now zero, so version 6 removes the old prop and nobody has to do anything.' },
  ]"
/>

## Common pitfalls

::: warning Building the system before the products
Without two or three real screens, you are guessing which variants matter. Extract from working products.
:::

::: warning Semantic tokens that are only aliases
`--color-teal-primary` and `--color-gray-3-hover` describe appearance. If a dark theme needs components to change
*which* token they use, the names were not semantic.
:::

::: warning Peer dependency traps
A component library with its own pinned copy of the framework or of a context provider causes duplicate instances, and
context silently reads as empty. Declare them as peer dependencies with a wide range, and test the lowest and highest version.
:::

## Quiz

<Quiz :questions="[
  { q: 'A second brand is coming. Components reference palette tokens such as teal-700 directly. What do you change first?', options: ['Add a brand prop to every single component', 'Insert semantic tokens and move components to them', 'Fork the component package for the new brand', 'Override the palette values for the new brand'], answer: 1, explain: 'Semantic tokens turn a brand into a set of values. Overriding the palette would leave a token called teal-700 that is purple.' },
  { q: 'Your scanner shows that five teams built their own date picker although the system has one. What is the best first reaction?', options: ['Add a lint rule that bans custom date pickers', 'Announce the component again to all the teams', 'Find out what the existing component cannot do', 'Delete the component, since nobody is using it'], answer: 2, explain: 'Five independent workarounds are evidence of a missing capability or an API that is hard to use.' },
  { q: 'Which part of the system is the best candidate for delivery at runtime without a rebuild of the apps?', options: ['Semantic token values in a CSS file', 'The dialog and its focus handling', 'The TypeScript types of components', 'New required props on form fields'], answer: 0, explain: 'New token values are low-risk and useful at once. Behaviour delivered at runtime reaches every app without any of them having tested it.' },
  { q: 'You must rename a widely used prop. Which plan costs consumers least?', options: ['A major release with a migration guide', 'A patch release, because it is only a name', 'A new package with the improved API', 'Both props in a minor, a codemod, then removal'], answer: 3, explain: 'The major version arrives when nobody uses the old prop, so it costs nothing.' },
]" />

## Key takeaways

- The product of a design system is **cheap change across every app**, so measure how long one change takes to arrive.
- Keep layers with decreasing stability: tokens, primitives, components, patterns.
- **Semantic tokens** are the theming API. Name them by intent and test contrast in pairs.
- Expand, migrate with a codemod, contract.
