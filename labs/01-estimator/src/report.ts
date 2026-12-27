import { defaultServer, estimate } from './model.ts'
import type { ServerAssumptions } from './model.ts'
import { bits, bytes, count, formatMetric } from './format.ts'
import { sensitivity } from './sensitivity.ts'
import type { Metric } from './sensitivity.ts'
import type { Scenario } from './workloads.ts'

export function report(s: Scenario, metric: Metric, server: ServerAssumptions = defaultServer): string {
  const e = estimate(s.workload, server)
  const row = (name: string, average: string, peak: string) => `  ${name.padEnd(14)}${average.padStart(14)}${peak.padStart(14)}`
  const fact = (name: string, value: string) => `  ${name.padEnd(14)}${value}`

  const lines = [
    `=== ${s.title} ===`,
    '',
    row('', 'average', 'peak'),
    row('writes', `${count(e.qps.writes)}/s`, `${count(e.peakQps.writes)}/s`),
    row('reads', `${count(e.qps.reads)}/s`, `${count(e.peakQps.reads)}/s`),
    row('deliveries', `${count(e.deliveries.average)}/s`, `${count(e.deliveries.peak)}/s`),
    row('egress', `${bytes(e.egress.average)}/s`, `${bytes(e.egress.peak)}/s`),
    '',
    fact('storage', `${bytes(e.storage.perDay)}/day → ${bytes(e.storage.retained)} retained → ${bytes(e.storage.withCopies)} with copies`),
    fact('bandwidth', `${bits(e.egress.peak)} at peak`),
    fact('connections', count(e.connections)),
    fact('in flight', `${count(e.inFlight)} requests at peak (Little's law, ${server.meanLatencySeconds * 1000} ms each)`),
    fact(
      'servers',
      `${e.servers.total} = max(${e.servers.forRequests} for requests, ${e.servers.forConnections} for connections) + ${server.spareServers} spare → limited by ${e.servers.limitedBy}`,
    ),
    '',
    '  Assumptions',
    ...s.assumptions.map((a) => `  - ${a}`),
    `  - one server: ${count(server.requestsPerServer)} req/s or ${count(server.connectionsPerServer)} connections, run at ${server.targetUtilization * 100}%`,
    '',
    `  Sensitivity: which input moves ${metric} most?`,
  ]

  for (const x of sensitivity(s.workload, s.ranges, metric, server)) {
    const range = `${count(x.range[0])} … ${count(x.range[1])}`
    const result = `${formatMetric(metric, x.low)} … ${formatMetric(metric, x.high)}`
    // Log scale: a ×4 swing gets a bar twice as long as a ×2 swing.
    const bar = '█'.repeat(Math.round(Math.log2(x.swing) * 4))
    lines.push(`  ${x.input.padEnd(20)}${range.padEnd(26)}${result.padEnd(24)}×${x.swing.toFixed(1).padEnd(6)}${bar}`.trimEnd())
  }
  return lines.join('\n')
}
