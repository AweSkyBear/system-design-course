import { sparkline } from './chart.ts'
import { baseline, capacityRps, policies, run } from './experiment.ts'

const [command = 'all', ...rest] = process.argv.slice(2)
const n = (x: number) => Math.round(x).toLocaleString('en-US')

function header() {
  const c = baseline
  console.log(`Capacity ${capacityRps(c)} req/s, demand ${c.demandRps} req/s, timeout ${c.timeoutMs} ms, up to ${c.maxAttempts} attempts.`)
  console.log(`Trigger: service ${c.slowdown}x slower from ${c.triggerStartS} s to ${c.triggerEndS} s. Each character is 2 s.\n`)
}

function charts(names: string[]) {
  const ruler = ' '.repeat(baseline.triggerStartS / 2) + '^trig'
  for (const name of names) {
    const r = run(policies[name])
    console.log(name)
    console.log(`  offered  ${sparkline(r.offered, 1200)}  max ${n(Math.max(...r.offered))}/s`)
    console.log(`  goodput  ${sparkline(r.goodput, 400)}  max ${n(Math.max(...r.goodput))}/s`)
    console.log(`  queue    ${sparkline(r.queue, 4000)}  max ${n(Math.max(...r.queue))}`)
    console.log(`           ${ruler}\n`)
  }
}

function table(names: string[]) {
  console.log('                     | last 30 s of the run                    | whole run')
  console.log('policy               | offered  goodput  success  p99          | recovered      failed  wasted work')
  for (const name of names) {
    const r = run(policies[name])
    const p99 = Number.isNaN(r.after.p99Ms) ? '-' : `${n(r.after.p99Ms)} ms`
    const back = r.recoveredAfterS === undefined ? 'never' : `after ${r.recoveredAfterS} s`
    console.log(
      `${name.padEnd(20)} | ${n(r.after.offeredRps).padStart(5)}/s ${n(r.after.goodputRps).padStart(6)}/s ` +
        `${n(r.after.successRate * 100).padStart(7)}%  ${p99.padEnd(11)}  | ${back.padEnd(12)} ${n(r.failedDuring).padStart(8)} ` +
        `${n(r.wastedShare * 100).padStart(11)}%`,
    )
  }
}

/** The same trigger at different demand levels: where does the bad state start to sustain itself? */
function sweep() {
  console.log('Naive retries, same 10 s trigger, 10 simulated minutes per row.\n')
  console.log('demand  utilization  demand x attempts  goodput in the last 30 s')
  for (const demandRps of [60, 80, 100, 120, 160, 200, 240, 280]) {
    const r = run({ demandRps, durationS: 600 })
    const share = r.after.goodputRps / demandRps
    console.log(
      `${String(demandRps).padStart(4)}/s  ${n((100 * demandRps) / capacityRps(r.config)).padStart(10)}%  ` +
        `${n(demandRps * r.config.maxAttempts).padStart(15)}/s  ${n(r.after.goodputRps).padStart(6)}/s  ${share > 0.9 ? 'recovered' : 'stuck'}`,
    )
  }
}

const names = Object.keys(policies)
if (command === 'sweep') sweep()
else if (command === 'all' || policies[[command, ...rest].join(' ')]) {
  const chosen = command === 'all' ? names : [[command, ...rest].join(' ')]
  header()
  charts(chosen)
  table(chosen)
} else {
  console.error(`Unknown argument. Use "sweep", or one of: ${names.join(', ')}`)
  process.exit(1)
}
