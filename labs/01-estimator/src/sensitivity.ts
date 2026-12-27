import { defaultServer, estimate } from './model.ts'
import type { Estimate, ServerAssumptions, Workload } from './model.ts'

export type Ranges = Partial<Record<keyof Workload, readonly [low: number, high: number]>>

export const metrics = {
  peakQps: (e: Estimate) => e.peakQps.total,
  storage: (e: Estimate) => e.storage.withCopies,
  egress: (e: Estimate) => e.egress.peak,
  deliveries: (e: Estimate) => e.deliveries.peak,
  connections: (e: Estimate) => e.connections,
  servers: (e: Estimate) => e.servers.total,
} satisfies Record<string, (e: Estimate) => number>

export type Metric = keyof typeof metrics

export interface Effect {
  input: keyof Workload
  range: readonly [low: number, high: number]
  low: number
  high: number
  /** high ÷ low: 1 means this input cannot change the answer. */
  swing: number
}

/**
 * One-at-a-time sensitivity: move each input across its plausible range while the others stay put,
 * and rank the inputs by how far the chosen result moves.
 */
export function sensitivity(
  workload: Workload,
  ranges: Ranges,
  metric: Metric,
  server: ServerAssumptions = defaultServer,
): Effect[] {
  const read = metrics[metric]
  const effects: Effect[] = []
  for (const input of Object.keys(ranges) as (keyof Workload)[]) {
    const range = ranges[input]
    if (!range) continue
    const low = read(estimate({ ...workload, [input]: range[0] }, server))
    const high = read(estimate({ ...workload, [input]: range[1] }, server))
    effects.push({ input, range, low, high, swing: low === high ? 1 : high / low })
  }
  return effects.sort((a, b) => b.swing - a.swing)
}
