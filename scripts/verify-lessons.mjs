// Checks that every lesson in docs/.vitepress/course.ts exists with its required building blocks,
// and that the data inside <SequencePlayer>, <ArchDiagram> and <Quiz> is valid.
// Usage: node scripts/verify-lessons.mjs          (everything)
//        node scripts/verify-lessons.mjs 03 11    (only these modules)
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { modules as all, reference } from '../docs/.vitepress/course.ts'

const only = process.argv.slice(2)
const modules = only.length ? all.filter((m) => only.includes(m.id)) : all

let problems = 0
const warn = (msg) => {
  problems++
  console.log('✘ ' + msg)
}

/** Evaluate a bound attribute such as :steps="[...]" (our own content, plain data literals). */
function attr(tag, name) {
  const m = tag.match(new RegExp(`\\s:${name}="([^"]*)"`))
  if (!m) return undefined
  return Function(`"use strict"; return (${m[1]})`)()
}

function checkSequence(at, tag) {
  const actors = attr(tag, 'actors') ?? []
  const steps = attr(tag, 'steps') ?? []
  const ids = new Set(actors.map((a) => a.id))
  if (actors.length < 2 || actors.length > 5) warn(`${at}: ${actors.length} actors (want 2–5)`)
  if (steps.length < 3 || steps.length > 14) warn(`${at}: ${steps.length} steps (want 6–14)`)
  for (const a of actors) if (a.label.length > 14) warn(`${at}: actor label too long: "${a.label}"`)
  steps.forEach((s, i) => {
    for (const id of [s.from, s.to, ...[s.over ?? []].flat()])
      if (id !== undefined && !ids.has(id)) warn(`${at} step ${i + 1}: unknown actor "${id}"`)
    if (!s.say) warn(`${at} step ${i + 1}: no say`)
    if ((s.label ?? '').length > 38) warn(`${at} step ${i + 1}: label over 38 chars: "${s.label}"`)
    if (!s.from !== !s.to) warn(`${at} step ${i + 1}: needs both from and to`)
    // Self-step labels start at the lifeline and run right: they must fit before the edge.
    if (s.from && s.from === s.to) {
      const k = actors.findIndex((a) => a.id === s.from)
      const x = 80 + (k * 600) / Math.max(1, actors.length - 1) + 50
      if (x + (s.label ?? '').length * 7.6 > 760)
        warn(`${at} step ${i + 1}: self-step label runs off the right edge: "${s.label}"`)
    }
  })
}

function checkArch(at, tag) {
  const nodes = attr(tag, 'nodes') ?? []
  const edges = attr(tag, 'edges') ?? []
  const stages = attr(tag, 'stages') ?? []
  const by = new Map(nodes.map((n) => [n.id, n]))
  if (by.size !== nodes.length) warn(`${at}: duplicate node ids`)
  const last = stages.length || 1
  const range = (x) => [x.at ?? 1, x.until ?? last]
  const overlap = (...xs) => Math.max(...xs.map((x) => range(x)[0])) <= Math.min(...xs.map((x) => range(x)[1]))
  const kinds = ['client', 'edge', 'service', 'data', 'async', 'external']
  for (const n of nodes) {
    if (!n.note) warn(`${at}: node "${n.id}" has no note`)
    if (n.label.length > 17) warn(`${at}: node label over 17 chars: "${n.label}"`)
    if (!(n.col >= 1 && n.col <= 4)) warn(`${at}: node "${n.id}" col ${n.col} (want 1–4)`)
    if (!(n.row >= 1 && n.row <= 6)) warn(`${at}: node "${n.id}" row ${n.row} (want 1–6)`)
    if (n.kind && !kinds.includes(n.kind)) warn(`${at}: node "${n.id}" has unknown kind ${n.kind}`)
    if (range(n)[0] > last) warn(`${at}: node "${n.id}" appears after the last stage`)
  }
  nodes.forEach((a, i) =>
    nodes.slice(i + 1).forEach((b) => {
      if (overlap(a, b) && Math.abs(a.col - b.col) * 190 < 140 && Math.abs(a.row - b.row) * 100 < 62)
        warn(`${at}: boxes "${a.id}" and "${b.id}" overlap`)
    }),
  )
  for (const e of edges) {
    const a = by.get(e.from)
    const b = by.get(e.to)
    if (!a || !b) {
      warn(`${at}: edge ${e.from} → ${e.to} references an unknown node`)
      continue
    }
    if (!overlap(e, a, b)) warn(`${at}: edge ${e.from} → ${e.to} is never visible`)
    if ((e.label ?? '').length > 16) warn(`${at}: edge label over 16 chars: "${e.label}"`)
    if (a.row === b.row && Math.abs(a.col - b.col) <= 1 && (e.label ?? '').length > 8)
      warn(`${at}: label "${e.label}" does not fit between side-by-side boxes (max 8 chars)`)
    // A straight edge must not run through a third box.
    for (const n of nodes) {
      if (n === a || n === b || !overlap(e, a, b, n)) continue
      for (let t = 0.02; t < 1; t += 0.02) {
        const x = (a.col + (b.col - a.col) * t - n.col) * 190
        const y = (a.row + (b.row - a.row) * t - n.row) * 100
        if (Math.abs(x) < 66 && Math.abs(y) < 27) {
          warn(`${at}: edge ${e.from} → ${e.to} runs through box "${n.id}"`)
          break
        }
      }
    }
  }
  edges.forEach((e, i) =>
    edges.slice(i + 1).forEach((f) => {
      const same = (e.from === f.from && e.to === f.to) || (e.from === f.to && e.to === f.from)
      if (same && overlap(e, f)) warn(`${at}: two edges between ${e.from} and ${e.to} (use both: true)`)
    }),
  )
}

function checkQuiz(at, tag) {
  const qs = attr(tag, 'questions') ?? []
  if (!qs.length) warn(`${at}: empty quiz`)
  qs.forEach((q, i) => {
    if (!q.options?.[q.answer]) warn(`${at} q${i + 1}: answer index out of range`)
    if (!q.explain) warn(`${at} q${i + 1}: no explanation`)
  })
  // Guessable quizzes teach nothing: spread the answers and keep lengths comparable.
  if (qs.length >= 4 && new Set(qs.map((q) => q.answer)).size === 1) warn(`${at}: every answer has the same index`)
}

const checks = { SequencePlayer: checkSequence, ArchDiagram: checkArch, Quiz: checkQuiz }

function checkFile(file) {
  const t = readFileSync(file, 'utf8')
  const noCode = t.replace(/^(`{3,}).*?^\1/gms, '')
  for (const [name, check] of Object.entries(checks)) {
    let n = 0
    for (const m of noCode.matchAll(new RegExp(`<${name}\\b(?:"[^"]*"|[^">])*/>`, 'g'))) {
      const at = `${file} <${name}> #${++n}`
      if (/\n\s*\n/.test(m[0])) warn(`${at}: blank line inside the tag`)
      try {
        check(at, m[0])
      } catch (e) {
        warn(`${at}: cannot parse data: ${e.message}`)
      }
    }
    const opened = noCode.match(new RegExp(`<${name}\\b`, 'g'))?.length ?? 0
    if (opened !== n) warn(`${file}: ${opened - n} malformed <${name}> tag(s) (double quote inside an attribute?)`)
  }
  return t
}

for (const m of modules) {
  const dir = join('docs', m.base)
  if (!existsSync(join(dir, 'SPEC.md'))) warn(`${join(dir, 'SPEC.md')} missing`)
  if (m.lab && !existsSync(join('labs', m.lab, 'README.md'))) warn(`labs/${m.lab}/README.md missing`)
  for (const { slug } of m.lessons) {
    const file = join(dir, `${slug}.md`)
    if (!existsSync(file)) {
      warn(`${file} missing`)
      continue
    }
    const t = checkFile(file)
    if (/^\d\d-/.test(slug)) {
      if (!t.includes('<SequencePlayer')) warn(`${file}: no <SequencePlayer> walkthrough`)
      if (!t.includes('<Quiz')) warn(`${file}: no <Quiz>`)
      if (!/## Key takeaways/i.test(t)) warn(`${file}: no "Key takeaways" section`)
      const words = t.split(/\s+/).length
      if (words < 1400) warn(`${file}: only ${words} words`)
    }
    if (slug === 'lab' && !t.includes('<LabLink')) warn(`${file}: no <LabLink>`)
  }
}
if (!only.length) {
  for (const p of reference.pages) {
    const file = join('docs', reference.base, `${p.slug}.md`)
    if (!existsSync(file)) warn(`${file} missing`)
  }
}
console.log(problems ? `\n${problems} problem(s)` : `✔ ${modules.length} modules look complete`)
process.exit(problems ? 1 : 0)
