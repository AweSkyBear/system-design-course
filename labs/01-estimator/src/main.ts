// node src/main.ts [workload] [--metric storage] [--set dau=5000000] [--set peakFactor=3]
import { parseArgs } from 'node:util'
import type { Workload } from './model.ts'
import { report } from './report.ts'
import { metrics } from './sensitivity.ts'
import type { Metric } from './sensitivity.ts'
import { findScenario, scenarios } from './workloads.ts'
import type { Scenario } from './workloads.ts'

function override(scenario: Scenario, settings: string[]): Scenario {
  const workload: Workload = { ...scenario.workload }
  for (const setting of settings) {
    const [key = '', value = ''] = setting.split('=')
    if (!(key in workload)) throw new Error(`Unknown input "${key}". Try: ${Object.keys(workload).join(', ')}`)
    if (value === '' || Number.isNaN(Number(value))) throw new Error(`--set ${key} needs a number, for example ${key}=10`)
    workload[key as keyof Workload] = Number(value)
  }
  if (settings.length === 0) return scenario
  return { ...scenario, title: `${scenario.title} with ${settings.join(', ')}`, workload }
}

try {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      metric: { type: 'string', default: 'storage' },
      set: { type: 'string', multiple: true, default: [] },
    },
  })
  if (!(values.metric in metrics)) throw new Error(`Unknown metric "${values.metric}". Try: ${Object.keys(metrics).join(', ')}`)
  const chosen = positionals.length ? positionals.map(findScenario) : scenarios
  console.log(chosen.map((s) => report(override(s, values.set), values.metric as Metric)).join('\n\n\n'))
} catch (error) {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
}
