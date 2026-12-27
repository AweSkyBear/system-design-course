# Module 02 · Frontend Architecture at Scale

> Choose a rendering strategy per route, keep a large codebase changeable, and know when micro-frontends pay
> for themselves.

## What you'll learn

- To place **CSR, SSR, SSG, streaming, islands and server components** on two axes (where HTML is produced, how
  much JavaScript runs) and predict TTFB, LCP, INP, cacheability and server cost from the position.
- To draw **module boundaries** that survive growth: public APIs, one dependency direction, and rules that a
  machine enforces.
- To judge **micro-frontends** as an organizational tool with a technical price, and to design the contract,
  isolation and failure handling if you do adopt them.
- To run a **design system** as a platform with an API, versions, migrations and adoption numbers.

## Why it matters for frontend developers

You know how to build with these techniques. The harder job is to decide between them for a system with 40
routes, six teams and a five-year life, and to explain the decision to people who will pay for it. These choices
are expensive to reverse: a rendering strategy shapes your hosting bill and your caches, and a boundary drawn in
the wrong place costs a little on every pull request.

You will also meet familiar distributed-systems problems in the browser. A micro-frontend shell is a gateway
that calls unreliable services. A shared package is a coordinated deploy. A design-system release is a schema
migration with 200 consumers.

## Lessons

| # | Lesson | In one line |
| --- | --- | --- |
| 1 | [Rendering: CSR, SSR, SSG, streaming & islands](/modules/02-frontend-architecture/01-rendering-strategies) | Two axes, a cost model, and a decision per route |
| 2 | [Module boundaries & dependency rules](/modules/02-frontend-architecture/02-boundaries) | Public APIs, dependency direction, ownership and the price of sharing |
| 3 | [Micro-frontends: when and how](/modules/02-frontend-architecture/03-micro-frontends) | Independent deploys, composition options and what they cost |
| 4 | [Design systems as a platform](/modules/02-frontend-architecture/04-design-systems) | Tokens, layers, versioning, codemods and adoption |
| Lab | [A micro-frontend shell](/modules/02-frontend-architecture/lab) | Load remotes at runtime, then break them |

## Prerequisites

- [The seven-step method](/modules/01-method/01-framework) and
  [Quality attributes & trade-offs](/modules/01-method/04-tradeoffs): every lesson here ends in a trade-off.
- [Back-of-the-envelope estimation](/modules/01-method/03-estimation), for the server-cost arithmetic in lesson 1.

## The lab

You will run a **shell and two remotes on three origins**, wired together at runtime by a manifest and native
`import()`. Then you will take a remote down, slow it down, ship a release that crashes and publish one built for
the wrong contract. The rest of the page has to keep working each time. About 90 minutes, no dependencies.
