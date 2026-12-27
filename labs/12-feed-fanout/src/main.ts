import { parseArgs } from 'node:util'
import { buildGraph } from './graph.ts'
import { breakEven, buildWorkload, findThreshold, percentile, run } from './simulate.ts'
import type { Result } from './simulate.ts'

const { values } = parseArgs({
  options: {
    users: { type: 'string', default: '10000' },
    following: { type: 'string', default: '50' },
    skew: { type: 'string', default: '0.8' },
    posts: { type: 'string', default: '2000' },
    reads: { type: 'string', default: '10' },
    inactive: { type: 'string', default: '0.4' },
    bias: { type: 'string', default: '0.5' },
    hybrid: { type: 'string', default: '300' },
    budget: { type: 'string', default: '1001' },
    seed: { type: 'string', default: '7' },
  },
})
const n = (key: keyof typeof values): number => {
  const v = Number(values[key])
  if (!Number.isFinite(v) || v < 0) throw new Error(`--${key} must be a non-negative number`)
  return v
}

const LIMITS = [-1, 30, 100, 300, 1000, 3000, Infinity]
const name = (limit: number) => (limit === -1 ? 'pull (none)' : limit === Infinity ? 'push (all)' : `push ≤ ${limit}`)
const fmt = (x: number) => x.toLocaleString('en-US')

function table(head: string[], rows: string[][]): void {
  const width = head.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i]!.length)))
  const line = (r: string[]) =>
    '  ' + r.map((c, i) => (i === 0 ? c.padEnd(width[i]!) : c.padStart(width[i]!))).join('  ')
  console.log(line(head))
  console.log('  ' + width.map((w) => '─'.repeat(w)).join('  '))
  for (const r of rows) console.log(line(r))
}

const graph = buildGraph({ users: n('users'), avgFollowing: n('following'), skew: n('skew'), seed: n('seed') })
const sizes = graph.followers.map((f) => f.size).sort((a, b) => a - b)
const edges = sizes.reduce((a, b) => a + b, 0)

console.log(`\n1. The graph: ${fmt(graph.users)} users, ${fmt(edges)} follows`)
console.log(
  `   followers per account: mean ${(edges / graph.users).toFixed(1)}, p50 ${percentile(sizes, 50)}, ` +
    `p99 ${percentile(sizes, 99)}, max ${fmt(sizes.at(-1)!)}`,
)

const workload = (readsPerPost: number) =>
  buildWorkload(graph, {
    posts: n('posts'),
    readsPerPost,
    inactiveShare: n('inactive'),
    postBias: n('bias'),
    seed: n('seed') + 1,
  })

const events = workload(n('reads'))
console.log(`\n2. Three strategies, same events: ${fmt(n('posts'))} posts, ${n('reads')} feed reads per post`)
const row = (label: string, r: Result) => [
  label,
  fmt(r.writes),
  fmt(r.reads),
  fmt(r.total),
  fmt(r.timelineRows),
  `${fmt(r.post.p50)} / ${fmt(r.post.p99)} / ${fmt(r.post.max)}`,
  `${fmt(r.read.p50)} / ${fmt(r.read.p99)} / ${fmt(r.read.max)}`,
]
table(
  ['strategy', 'writes', 'reads', 'total', 'copies', 'post p50/p99/max', 'read p50/p99/max'],
  [
    row('push', run(graph, events, Infinity)),
    row('pull', run(graph, events, -1)),
    row(`hybrid ≤ ${n('hybrid')}`, run(graph, events, n('hybrid'))),
  ],
)

console.log(`\n3. Best push limit per read/write mix (budget: no post may cost more than ${fmt(n('budget'))})`)
const mixes = [0.5, 2, 10, 30]
const sweeps = mixes.map((m) => findThreshold(graph, workload(m), LIMITS, n('budget')))
table(
  ['push limit', ...mixes.map((m) => `${m} reads/post`), 'biggest post'],
  LIMITS.map((limit, i) => [
    name(limit),
    ...sweeps.map((s) => fmt(s.rows[i]!.result.total) + (s.cheapest === limit ? ' *' : s.withinBudget === limit ? ' b' : '  ')),
    fmt(sweeps[0]!.rows[i]!.result.post.max),
  ]),
)
console.log('  * least total work    b least total work within the budget (when it differs)')
const predicted = mixes.map((m) => `${fmt(Math.round(breakEven(graph, m, n('bias'))))} (${m})`)
console.log(`\n4. Predicted break-even, in followers (reads/post): ${predicted.join(', ')}\n`)
