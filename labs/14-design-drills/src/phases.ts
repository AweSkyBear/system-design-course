import type { Step, Track } from './types.ts'

export const stepNames: Record<Step, string> = {
  1: 'Clarify scope',
  2: 'Set the numbers',
  3: 'Define the contract',
  4: 'Draw the simplest system that works',
  5: 'Find what breaks first',
  6: 'Deepen one or two parts',
  7: 'State trade-offs and next steps',
}

/** Minutes per step in a 45-minute session. Frontend drills need more time for state and contract. */
const plan: Record<Track, number[]> = {
  'full-stack': [5, 4, 8, 7, 6, 11, 4],
  frontend: [6, 3, 9, 8, 5, 11, 3],
}

export interface Phase {
  step: Step
  name: string
  minutes: number
  /** Minute at which this phase starts. */
  start: number
}

/** Scale the plan to any duration in whole minutes (largest remainder), so the phases always add up. */
export function phasesFor(minutes: number, track: Track): Phase[] {
  if (!Number.isInteger(minutes) || minutes < 15) throw new RangeError('minutes must be a whole number, at least 15')
  const exact = plan[track].map((m) => (m * minutes) / 45)
  const whole = exact.map(Math.floor)
  const order = exact.map((x, i) => ({ i, rest: x - Math.floor(x) })).sort((a, b) => b.rest - a.rest || a.i - b.i)
  let left = minutes - whole.reduce((a, b) => a + b, 0)
  for (const { i } of order) {
    if (left-- <= 0) break
    whole[i] = (whole[i] ?? 0) + 1
  }
  let start = 0
  return whole.map((m, i) => {
    const step = (i + 1) as Step
    const phase = { step, name: stepNames[step], minutes: m, start }
    start += m
    return phase
  })
}
