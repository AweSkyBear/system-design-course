export interface Suggestion {
  id: string
  label: string
}

/** Everything timer-related goes through this, so tests can own time. */
export interface Clock {
  now(): number
  setTimeout(fn: () => void, ms: number): unknown
  clearTimeout(handle: unknown): void
}
