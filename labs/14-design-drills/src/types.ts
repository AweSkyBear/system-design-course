export type Track = 'frontend' | 'full-stack'
export type Step = 1 | 2 | 3 | 4 | 5 | 6 | 7

export interface Criterion {
  /** Step of the seven-step method in which this evidence normally appears. */
  step: Step
  name: string
  /** Weights of one rubric add up to 100. */
  weight: number
  /** What a 3 looks like. */
  strong: string
  /** What a 0 or 1 looks like. */
  weak: string
}

export interface Drill {
  id: string
  title: string
  track: Track
  minutes: number
  /** Deliberately vague, as in a real interview. */
  prompt: string
  /** Facts the interviewer gives only when asked. Shown with the rubric. */
  ifAsked: string[]
  rubric: Criterion[]
  /** "What if" questions for the last ten minutes. */
  followUps: string[]
}
