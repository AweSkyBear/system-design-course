import type { Criterion, Drill } from './types.ts'

export const MAX_SCORE = 3
export const scale = [
  '0  missing',
  '1  mentioned: the right word, no mechanism',
  '2  explained: a mechanism that works for this problem',
  '3  defended: mechanism, a number, its cost and a rejected alternative',
]

export interface Result {
  /** 0–100, weighted. */
  percent: number
  band: string
  /** Criteria that lost the most weighted points, worst first. */
  practice: { criterion: Criterion; score: number; lost: number }[]
}

export function parseScores(args: string[]): number[] {
  // PowerShell turns 3,2,1 into three arguments, so accept commas and spaces alike.
  return args.flatMap((a) => a.split(',')).map((s) => s.trim()).filter(Boolean).map(Number)
}

export function score(drill: Drill, scores: number[]): Result {
  const { rubric } = drill
  if (scores.length !== rubric.length)
    throw new Error(`${drill.id} has ${rubric.length} criteria, got ${scores.length} scores. See: rubric ${drill.id}`)
  for (const s of scores) if (!Number.isInteger(s) || s < 0 || s > MAX_SCORE) throw new Error(`Scores are whole numbers from 0 to ${MAX_SCORE}`)

  const rows = rubric.map((criterion, i) => {
    const value = scores[i] ?? 0
    return { criterion, score: value, lost: (criterion.weight * (MAX_SCORE - value)) / MAX_SCORE }
  })
  const percent = Math.round(100 - rows.reduce((sum, r) => sum + r.lost, 0))
  const practice = rows.filter((r) => r.score < MAX_SCORE).sort((a, b) => b.lost - a.lost).slice(0, 2)
  return { percent, band: bandFor(percent), practice }
}

function bandFor(percent: number): string {
  if (percent >= 80) return 'Strong. Repeat with a harder follow-up or in less time.'
  if (percent >= 60) return 'Solid. Turn the explained parts into defended ones.'
  if (percent >= 40) return 'Partial. Redo this drill in a week, starting with the two gaps below.'
  return 'Early. Read the related case study, then redo it without a timer.'
}
