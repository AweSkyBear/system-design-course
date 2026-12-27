// Every scenario in virtual time: instant to run, identical on every machine.
import { VirtualClock } from './clock.ts'
import { GatewayError, ModelGateway } from './gateway.ts'
import type { Run } from './gateway.ts'
import { defaultConfig } from './server.ts'

const clock = new VirtualClock()
const { config, large, small } = defaultConfig(clock)
const gateway = new ModelGateway(config)
const ask = (content: string, extra = {}) =>
  gateway.start('alice', { messages: [{ role: 'user', content }], requestId: crypto.randomUUID(), ...extra })

const columns = [34, 13, 11, 6, 7, 7, 5, 5, 9]
const row = (cells: (string | number)[]) =>
  console.log(cells.map((c, i) => (i < 3 ? String(c).padEnd(columns[i]) : String(c).padStart(columns[i]))).join(' '))

async function scenario(name: string, run: Run, script?: (run: Run, leave: () => void) => Promise<void>): Promise<void> {
  const leave = gateway.subscribe(run.id, 'alice', 0, () => {})
  await script?.(run, leave)
  while (!run.finished) await clock.advance(1000)
  const r = gateway.ledger.at(-1)!
  row([name, r.reason, r.model, r.attempts, r.firstTokenMs ?? '-', r.totalMs, r.inputTokens, r.outputTokens, r.credits.toFixed(6)])
}

row(['scenario', 'result', 'model', 'tries', 'ttft ms', 'total', 'in', 'out', 'credits'])
await scenario('normal', ask('What does a gateway add?'))
await scenario('same question again: cache', ask('What does a gateway add?'))
large.fault = 'fail-once'
await scenario('fails once before first token', ask('Q2'))
large.fault = 'down'
await scenario('primary is down', ask('Q3'))
large.fault = 'stall'
await scenario('primary accepts, never answers', ask('Q4'))
large.fault = 'cut'
await scenario('cut after 20 tokens', ask('Q5'))
await scenario('user presses Stop after 1 s', ask('Q6'), async (run) => {
  await clock.advance(1000)
  gateway.cancel(run.id, 'alice')
})
await scenario('reload: away for 1 s', ask('Q7'), async (run, leave) => {
  await clock.advance(800)
  const seen = run.events.length
  leave()
  await clock.advance(1000)
  gateway.subscribe(run.id, 'alice', seen, () => {})
})
gateway.config.graceMs = 1000 // shorter than the answer, to make the effect visible
await scenario('tab closed: never comes back', ask('Q8'), async (_run, leave) => {
  await clock.advance(800)
  leave()
})
large.fault = small.fault = 'down'
await scenario('everything is down', ask('Q9'))
large.fault = small.fault = 'none'

console.log(`\nbudget left: ${gateway.budget.remaining('alice')} of ${gateway.budget.limit} tokens`)
let served = 0
try {
  for (;;) {
    await scenarioQuiet(ask(`more ${served}`))
    served++
  }
} catch (error) {
  if (!(error instanceof GatewayError)) throw error
  console.log(`after ${served} more runs: ${error.status} ${error.code}, ${gateway.budget.remaining('alice')} tokens left, less than one worst case`)
}
console.log(`the cached question still works: ${ask('What does a gateway add?').events.some((e) => e.type === 'delta')}`)

async function scenarioQuiet(run: Run): Promise<void> {
  gateway.subscribe(run.id, 'alice', 0, () => {})
  while (!run.finished) await clock.advance(1000)
}
