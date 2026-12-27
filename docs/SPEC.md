# SPEC — Course site, platform & authoring guide

Scope: everything under `docs/`. Parent spec: [../SPEC.md](../SPEC.md).

## 1. Platform

* **VitePress 1.6**, `cleanUrls: true`, local search, `SPEC.md` and `README.md` files are not published.
* `docs/.vitepress/course.ts` is the **single source of truth** for modules and lessons. Sidebar, lesson
  header, "mark complete", "up next" and the progress dashboard are generated from it.
* `DOCS_BASE` sets the base path; `COURSE_REPO` sets the GitHub URL used by `<LabLink>`.
* Progress is stored in `localStorage` (`sdc-progress-v1`).

| Component | Purpose |
| --- | --- |
| `<SequencePlayer title :actors :steps />` | Animated, narrated sequence diagram |
| `<ArchDiagram title :nodes :edges :stages />` | Clickable architecture diagram, optionally evolving in stages |
| `<Estimator title :dau :writes :reads :write-kb :read-kb :peak :years :copies />` | Interactive capacity calculator |
| `<VideoEmbed id title author />` | Click-to-load YouTube |
| `<Quiz :questions />` | Multiple choice with explanations |
| `<LabLink lab="01-estimator" />` | Card with lab path and commands |
| `<CourseProgress />` | Module dashboard |

`LessonMeta` (top) and `LessonFooter` (bottom) are injected automatically: **never add them**, and do not
add your own "next lesson" links at the end.

## 2. Lesson template

Files: `docs/modules/NN-slug/NN-lesson-slug.md`.

````md
# Lesson title (same as in course.ts)

> After this lesson you can … (one sentence).

## Why it matters
## <2–5 concept sections, with tables, numbers, short TypeScript>

<ArchDiagram … />      (when a system or topology is discussed)

::: tip 🌉 Frontend bridge
…
:::

::: info 📌 Corkboard
How this lesson's decision plays out in the running example (facts: root SPEC, section 5).
:::

## Choosing          (a decision table: option | choose it when | avoid it when)

## ▶ Walkthrough

<SequencePlayer … />

## 🎬 Watch          (optional)
## Common pitfalls   (3–4 `::: warning Short title` blocks)
## Quiz
## Key takeaways     (4–6 bullets)
````

### SequencePlayer

```
<SequencePlayer
  title="Optimistic write, then a conflict"
  :actors="[
    { id: 'ui', label: 'Browser', icon: '🌐' },
    { id: 'api', label: 'API', icon: '🖥️' },
  ]"
  :steps="[
    { from: 'ui', to: 'ui', label: 'apply locally', say: 'The UI updates at once.' },
    { from: 'ui', to: 'api', label: 'POST /ops', say: 'Then the write is sent.' },
    { from: 'api', to: 'ui', label: '409 Conflict', kind: 'error', say: 'Someone else got there first.' },
    { label: 'reconcile', over: ['ui', 'api'], say: 'Notes span actors.' },
  ]"
/>
```

`actors`: 2–5, label ≤ 14 chars. `steps`: 6–14, each `{ from?, to?, label?, say, kind?, over? }`; label
≤ 38 chars (shorter between neighbouring actors: about 20 with 5 actors, 24 with 4); `say` is 1–3
plain-text sentences that will be read aloud; `kind`: `req` (default), `res` (response), `event`
(async/push), `error`, `note`, `self`. Self-step labels run to the right, so on the last actor keep them
under ~10 chars or use a note with `over` instead.

### ArchDiagram

```
<ArchDiagram
  title="From one server to a cached, queued system"
  :nodes="[
    { id: 'web', label: 'Browser', icon: '🌐', col: 2, row: 1, kind: 'client', note: 'Why this box exists, 1–2 sentences.' },
    { id: 'api', label: 'API', icon: '🖥️', col: 2, row: 2, kind: 'service', note: '…' },
    { id: 'db', label: 'PostgreSQL', icon: '🐘', col: 1, row: 3, kind: 'data', note: '…' },
    { id: 'q', label: 'Queue', icon: '📬', col: 3, row: 3, kind: 'async', at: 2, note: '…' },
  ]"
  :edges="[
    { from: 'web', to: 'api', label: 'HTTPS' },
    { from: 'api', to: 'db', label: 'SQL' },
    { from: 'api', to: 'q', label: 'enqueue', kind: 'async', at: 2 },
  ]"
  :stages="[
    { title: 'Start simple', say: 'What this stage handles and where it breaks.' },
    { title: 'Move slow work out', say: 'What changed and why.' },
  ]"
/>
```

* Grid: `col` 1–4, `row` 1–6, fractions allowed (e.g. `col: 2.5`). Boxes are straight-line connected:
  **no edge may pass through another box**; stagger rows/columns to avoid it. Prefer 4–9 boxes.
* `kind`: `client`, `edge`, `service`, `data`, `async`, `external`. Node label ≤ 17 chars.
* Edge label ≤ 16 chars, ≤ 8 between side-by-side boxes; `kind: 'async'` = dashed; `both: true` = two-way.
* `at` / `until`: first / last stage in which a node or edge is visible (default: all). Omit `stages` for a
  static diagram.

### Quiz

`{ q, options, answer (0-based), explain }`, 4–5 per lesson. Test **judgement** ("which would you choose
and why"), not recall. **Vary the position of the right answer and keep options similar in length** so the
longest option is not a giveaway. Inline HTML such as `<code>` is allowed in `q`, `options`, `explain`.

### Quoting rules for all component data (the build breaks otherwise)

* Attribute values are JS in double quotes: strings use **single quotes**; escape apostrophes as `\'` or
  rephrase. **Never** a double quote inside the attribute. No template literals.
* `<` in data must be written `&lt;` except for the quiz's inline HTML tags; prefer words ("under 200 ms").
* **No blank lines inside a component tag.**
* `{{ }}` outside fenced code blocks is interpolated by Vue: avoid it. Bare `<Component>` or `<T>` in prose
  must be in backticks.

Validate as you go: `node scripts/verify-lessons.mjs 03` checks one module.

## 3. Videos

Only IDs that pass `node scripts/verify-videos.mjs <id>`; copy the exact title and author it prints.
0–2 per lesson. If none fits, omit the section.

## 4. Writing style

* Reader: a senior frontend developer. Peer to peer, direct, second person. **Do not explain JS, HTTP
  basics, React hooks or what an API is.**
* Lead with the decision and the trade-off. Every technique gets a **cost** and a **"when not to"**.
* Use real numbers and show the arithmetic. Label rough figures as orders of magnitude. **Do not invent
  statistics, quotes, company claims or citations**; describe well-known public designs only when sure,
  otherwise say "a common approach".
* 1,600–2,600 words per lesson including component data; case studies up to 3,200. Short paragraphs.
* Plain sentences. No hype, no filler, no "in today's world". Avoid em dashes. Sentence-case headings, no
  emojis in headings except `▶ Walkthrough` and `🎬 Watch`.
* Framework-neutral; when a concrete API helps, name React/Vue/TanStack Query equivalents briefly.
* TypeScript samples must be correct and short (≤ 40 lines).
* Internal links use absolute paths without extension: `/modules/06-building-blocks/02-caching`. Only link to
  pages listed in `course.ts`.

## 5. Module pages

* `index.md`: `# Module NN · Title`, one-line promise as a blockquote, then *What you'll learn*, *Why it
  matters for frontend developers*, *Lessons* (table with links), *Prerequisites*, *The lab*.
* `lab.md`: goal, `<LabLink>`, steps with commands and **real, observed output**, "read the results"
  analysis, 3–4 exercises with `::: details Solution`, stretch goals, "What you practiced".

## 6. Acceptance

`npm run verify:lessons`, `npm run verify:videos` and `npm run docs:build` pass.
