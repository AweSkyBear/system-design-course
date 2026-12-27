import { parseArgs } from 'node:util'
import { drills, findDrill } from './drills.ts'
import { phasesFor } from './phases.ts'
import type { Phase } from './phases.ts'
import { pick } from './random.ts'
import { MAX_SCORE, parseScores, scale, score } from './scoring.ts'
import type { Drill, Track } from './types.ts'

export interface Io {
  print: (line: string) => void
  /** Injected so that tests can run a 45-minute timer instantly. */
  sleep: (ms: number) => Promise<void>
  /** Seed for `random` without --seed. */
  today: () => number
}

const clock = (minute: number) => `${String(minute).padStart(2, '0')}:00`

function list(): string[] {
  const row = (d: Drill) => `  ${d.id.padEnd(18)}${`${d.minutes} min`.padEnd(9)}${d.title}`
  const group = (track: Track) => [`${track}`, ...drills.filter((d) => d.track === track).map(row), '']
  return [
    ...group('frontend'),
    ...group('full-stack'),
    'start <id> [--minutes 30] [--timer]   prompt and time plan',
    'rubric <id>                           reveal facts, criteria and follow-ups',
    'score <id> 3,2,1,...                  one score per criterion, 0 to 3',
    'random [--track frontend] [--seed 7]  pick one for me',
  ]
}

function start(d: Drill, phases: Phase[]): string[] {
  const end = phases.reduce((sum, p) => sum + p.minutes, 0)
  return [
    `${d.title} (${d.track}, ${end} minutes)`,
    '',
    `  "${d.prompt}"`,
    '',
    ...phases.map((p) => `  ${clock(p.start)}  ${p.step}. ${p.name.padEnd(37)}${p.minutes} min`),
    `  ${clock(end)}  stop`,
    '',
    `The prompt is vague on purpose. Write down your questions and assumptions, then run: rubric ${d.id}`,
  ]
}

function rubric(d: Drill): string[] {
  return [
    `${d.title}: rubric`,
    '',
    'Facts, if you asked',
    ...d.ifAsked.map((f) => `  - ${f}`),
    '',
    'Scale',
    ...scale.map((s) => `  ${s}`),
    '',
    ...d.rubric.flatMap((c, i) => [
      `${i + 1}. ${c.name} (weight ${c.weight}, step ${c.step})`,
      `   3: ${c.strong}`,
      `   1: ${c.weak}`,
    ]),
    '',
    'Follow-ups',
    ...d.followUps.map((f) => `  - ${f}`),
    '',
    `Then: score ${d.id} ${d.rubric.map(() => '_').join(',')}`,
  ]
}

function scored(d: Drill, scores: number[]): string[] {
  const r = score(d, scores)
  return [
    `${d.title}: ${r.percent}/100`,
    r.band,
    '',
    ...d.rubric.map((c, i) => {
      const s = scores[i] ?? 0
      return `  ${'●'.repeat(s)}${'○'.repeat(MAX_SCORE - s)}  ${c.name} (weight ${c.weight})`
    }),
    ...(r.practice.length ? ['', 'Practice next'] : []),
    ...r.practice.map((p) => `  - ${p.criterion.name} (−${Math.round(p.lost)}): ${p.criterion.strong}`),
  ]
}

async function runTimer(phases: Phase[], io: Io): Promise<void> {
  for (const p of phases) {
    io.print(`▶ ${clock(p.start)}  ${p.step}. ${p.name} (${p.minutes} min)`)
    if (p.minutes > 1) {
      await io.sleep((p.minutes - 1) * 60_000)
      io.print('  … one minute left')
    }
    await io.sleep(60_000)
  }
  io.print('■ Time. Say your last sentence, then open the rubric.')
}

export async function run(argv: string[], io: Io): Promise<void> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      timer: { type: 'boolean', default: false },
      minutes: { type: 'string' },
      seed: { type: 'string' },
      track: { type: 'string' },
    },
  })
  const [command = 'list', id, ...rest] = positionals
  const show = (lines: string[]) => lines.forEach(io.print)
  const startDrill = async (d: Drill) => {
    const phases = phasesFor(values.minutes === undefined ? d.minutes : Number(values.minutes), d.track)
    show(start(d, phases))
    if (values.timer) {
      io.print('')
      await runTimer(phases, io)
    }
  }

  switch (command) {
    case 'list':
      return show(list())
    case 'start':
      return startDrill(findDrill(id))
    case 'rubric':
      return show(rubric(findDrill(id)))
    case 'score':
      return show(scored(findDrill(id), parseScores(rest)))
    case 'random': {
      const pool = values.track === undefined ? drills : drills.filter((d) => d.track === values.track)
      if (pool.length === 0) throw new Error('--track is frontend or full-stack')
      const seed = values.seed === undefined ? io.today() : Number(values.seed)
      if (!Number.isInteger(seed)) throw new Error('--seed must be a whole number')
      return startDrill(pick(pool, seed))
    }
    default:
      throw new Error(`Unknown command "${command}". Try: list, start, rubric, score, random`)
  }
}
