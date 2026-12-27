import type { Op } from './cluster.ts'

// Judges a history from the outside, the way a user would. It assumes one writer per key that writes
// increasing integers, so "older" is simply "smaller".

const num = (op: Op) => Number(op.values[0] ?? 0)

/** Reads that returned something older than a write that had already COMPLETED when they started. */
export function staleReads(history: Op[]): Op[] {
  const writes = history.filter((op) => op.kind === 'write' && op.ok)
  return history.filter((read) => {
    if (read.kind !== 'read' || !read.ok) return false
    return writes.some((w) => w.key === read.key && w.end <= read.start && num(w) > num(read))
  })
}

/** Reads that returned something older than an EARLIER, already finished read did: time ran backwards. */
export function inversions(history: Op[]): Op[] {
  const reads = history.filter((op) => op.kind === 'read' && op.ok)
  return reads.filter((b) => reads.some((a) => a.key === b.key && a.end <= b.start && num(a) > num(b)))
}

export function percentile(values: number[], p: number): number {
  if (values.length === 0) return NaN
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)]!
}

export const latencies = (history: Op[], kind: Op['kind']) =>
  history.filter((op) => op.kind === kind && op.ok).map((op) => op.end - op.start)

export function successRate(history: Op[], kind: Op['kind']): number {
  const ops = history.filter((op) => op.kind === kind)
  return ops.filter((op) => op.ok).length / ops.length
}
