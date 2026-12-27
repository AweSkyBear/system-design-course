// The capacity model. Pure functions, base units only: users, requests, bytes, seconds.
// Formatting (KB, TB, "/s") lives in format.ts so that no calculation ever mixes units.

export const DAY_SECONDS = 86_400

export interface Workload {
  /** Daily active users. */
  dau: number
  /** Share of DAU connected at the busiest moment (0.1 = 10%). */
  concurrentShare: number
  writesPerUserDay: number
  readsPerUserDay: number
  /** Bytes stored per write, before copies. */
  writeBytes: number
  /** Bytes sent per read. */
  readBytes: number
  /** Other online clients that receive each write (0 = no live updates). */
  recipientsPerWrite: number
  /** Long-lived connections per concurrent user (0 = plain request/response). */
  connectionsPerUser: number
  /** Peak rate divided by average rate. */
  peakFactor: number
  retentionDays: number
  /** Stored bytes per logical byte: 3 for three replicas, about 1.5 for erasure coding. */
  copies: number
}

/** What we believe about one server. Replace these with your own load-test results. */
export interface ServerAssumptions {
  requestsPerServer: number
  connectionsPerServer: number
  /** Plan to run at this fraction of the limit, so that p99 survives the peak. */
  targetUtilization: number
  /** Extra servers so that losing one (or deploying) at peak is a non-event. */
  spareServers: number
  /** Mean time a request spends in the system, for Little's law. */
  meanLatencySeconds: number
}

export const defaultServer: ServerAssumptions = {
  requestsPerServer: 500,
  connectionsPerServer: 20_000,
  targetUtilization: 0.6,
  spareServers: 1,
  meanLatencySeconds: 0.1,
}

export interface Rate {
  average: number
  peak: number
}

export interface Estimate {
  qps: { reads: number; writes: number; total: number }
  peakQps: { reads: number; writes: number; total: number }
  /** Messages pushed to other clients per second. */
  deliveries: Rate
  storage: { perDay: number; retained: number; withCopies: number }
  /** Bytes per second leaving the system: responses plus pushed messages. */
  egress: Rate
  connections: number
  /** Little's law: requests being served at the same instant, at peak. */
  inFlight: number
  servers: { forRequests: number; forConnections: number; total: number; limitedBy: 'requests' | 'connections' }
}

/** Little's law: L = λ × W. */
export function inFlight(ratePerSecond: number, secondsInSystem: number): number {
  return ratePerSecond * secondsInSystem
}

/** Whole servers needed for a load. */
function serversFor(load: number, limit: number, utilization: number): number {
  return Math.ceil(load / (limit * utilization))
}

export function validate(w: Workload, s: ServerAssumptions = defaultServer): void {
  for (const [name, value] of Object.entries({ ...w, ...s })) {
    if (!Number.isFinite(value) || value < 0) throw new RangeError(`${name} must be a number ≥ 0, got ${value}`)
  }
  if (w.concurrentShare > 1) throw new RangeError('concurrentShare is a fraction of DAU: use 0.1 for 10%')
  if (w.peakFactor < 1) throw new RangeError('peakFactor cannot be below 1: the peak is at least the average')
  if (w.copies < 1) throw new RangeError('copies cannot be below 1')
  if (!(s.targetUtilization > 0 && s.targetUtilization <= 1)) throw new RangeError('targetUtilization must be in (0, 1]')
  if (!(s.requestsPerServer > 0 && s.connectionsPerServer > 0)) throw new RangeError('server limits must be above 0')
}

export function estimate(w: Workload, s: ServerAssumptions = defaultServer): Estimate {
  validate(w, s)

  const writes = (w.dau * w.writesPerUserDay) / DAY_SECONDS
  const reads = (w.dau * w.readsPerUserDay) / DAY_SECONDS
  const total = writes + reads
  const deliveries = writes * w.recipientsPerWrite
  const egress = reads * w.readBytes + deliveries * w.writeBytes

  const perDay = w.dau * w.writesPerUserDay * w.writeBytes
  const retained = perDay * w.retentionDays

  const connections = w.dau * w.concurrentShare * w.connectionsPerUser
  const peakTotal = total * w.peakFactor
  const forRequests = serversFor(peakTotal, s.requestsPerServer, s.targetUtilization)
  const forConnections = serversFor(connections, s.connectionsPerServer, s.targetUtilization)

  return {
    qps: { reads, writes, total },
    peakQps: { reads: reads * w.peakFactor, writes: writes * w.peakFactor, total: peakTotal },
    deliveries: { average: deliveries, peak: deliveries * w.peakFactor },
    storage: { perDay, retained, withCopies: retained * w.copies },
    egress: { average: egress, peak: egress * w.peakFactor },
    connections,
    inFlight: inFlight(peakTotal, s.meanLatencySeconds),
    servers: {
      forRequests,
      forConnections,
      total: Math.max(forRequests, forConnections, 1) + s.spareServers,
      limitedBy: forConnections > forRequests ? 'connections' : 'requests',
    },
  }
}
