import { test } from 'node:test'
import assert from 'node:assert/strict'
import { VirtualClock } from '../src/clock.ts'
import { GatewayError, ModelGateway } from '../src/gateway.ts'
import type { GatewayConfig, RunEvent } from '../src/gateway.ts'
import { TokenBudget } from '../src/budget.ts'
import { ResponseCache } from '../src/cache.ts'
import { defaultConfig } from '../src/server.ts'

function setup(overrides: Partial<GatewayConfig> = {}) {
  const clock = new VirtualClock()
  const { config, large, small } = defaultConfig(clock)
  const gateway = new ModelGateway({ ...config, ...overrides })
  const start = (content = 'Hello', extra = {}, user = 'alice') =>
    gateway.start(user, { messages: [{ role: 'user', content }], requestId: crypto.randomUUID(), ...extra })
  const listen = (runId: string, last = 0, user = 'alice') => {
    const events: RunEvent[] = []
    return { events, leave: gateway.subscribe(runId, user, last, (e) => events.push(e)) }
  }
  return { clock, large, small, gateway, start, listen }
}

const text = (events: RunEvent[]) => events.map((e) => (e.type === 'delta' ? e.text : '')).join('')
const types = (events: RunEvent[]) => [...new Set(events.map((e) => e.type))]
const done = (events: RunEvent[]) => events.find((e) => e.type === 'done')

test('streams deltas in order, then usage, then done', async () => {
  const { clock, start, listen } = setup()
  const { events } = listen(start().id)
  await clock.advance(600)
  assert.equal(events.filter((e) => e.type === 'delta').length, 1, 'first token after 600 ms')
  await clock.advance(10_000)
  assert.deepEqual(types(events), ['start', 'status', 'delta', 'usage', 'done'])
  assert.deepEqual(events.map((e) => e.id), events.map((_, i) => i + 1))
  assert.match(text(events), /What a gateway adds/)
})

test('retries on the same model when it fails before the first token', async () => {
  const { clock, large, small, start, listen } = setup()
  large.fault = 'fail-once'
  const { events } = listen(start().id)
  await clock.advance(10_000)
  assert.equal(large.calls, 2)
  assert.equal(small.calls, 0)
  assert.deepEqual(done(events), { id: events.length, type: 'done', reason: 'stop' })
})

test('falls back to the second model when the primary stays down or silent', async () => {
  for (const fault of ['down', 'stall'] as const) {
    const { clock, large, gateway, start, listen } = setup()
    large.fault = fault
    listen(start().id)
    await clock.advance(10_000)
    assert.equal(large.calls, 2, fault)
    assert.equal(gateway.ledger[0].model, 'mock-small', fault)
    assert.equal(gateway.ledger[0].reason, 'stop', fault)
  }
})

test('never retries after the first token: the partial answer stays, with an error', async () => {
  const { clock, large, small, gateway, start, listen } = setup()
  large.fault = 'cut'
  const { events } = listen(start().id)
  await clock.advance(10_000)
  assert.equal(large.calls + small.calls, 1)
  assert.equal(text(events).length, 80, '20 tokens of 4 characters')
  assert.equal(events.find((e) => e.type === 'error')?.code, 'interrupted')
  assert.equal(gateway.ledger[0].outputTokens, 20, 'what was produced is paid for')
})

test('everything down: one honest error, no charge', async () => {
  const { clock, large, small, gateway, start, listen } = setup()
  large.fault = small.fault = 'down'
  const { events } = listen(start().id)
  await clock.advance(10_000)
  assert.equal(events.find((e) => e.type === 'error')?.code, 'unavailable')
  assert.equal(gateway.budget.remaining('alice'), 5000)
})

test('Stop aborts the model and charges only what was produced', async () => {
  const { clock, large, gateway, start, listen } = setup()
  const run = start()
  const { events } = listen(run.id)
  await clock.advance(1000)
  gateway.cancel(run.id, 'alice')
  await clock.advance(10_000)
  assert.equal(large.tokensProduced, 17)
  assert.equal(gateway.ledger[0].outputTokens, 17)
  assert.deepEqual(done(events), { id: events.length, type: 'done', reason: 'cancelled' })
})

test('resume by event id: the two halves make the whole, nothing twice', async () => {
  const { clock, start, listen } = setup()
  const run = start()
  const first = listen(run.id)
  await clock.advance(1000)
  first.leave()
  await clock.advance(1000) // the model keeps going while the client is away
  const second = listen(run.id, first.events.at(-1)!.id)
  await clock.advance(10_000)
  const all = [...first.events, ...second.events]
  assert.deepEqual(all.map((e) => e.id), all.map((_, i) => i + 1))
  assert.equal(text(all), run.text)
  assert.deepEqual(done(all), { id: all.length, type: 'done', reason: 'stop' })
})

test('disconnect: the run stops after the grace period', async () => {
  const { clock, large, gateway, start, listen } = setup({ graceMs: 500 })
  const { leave } = listen(start().id)
  await clock.advance(1000)
  leave()
  await clock.advance(10_000)
  assert.equal(gateway.ledger[0].reason, 'disconnected')
  assert.ok(large.tokensProduced < 45, `${large.tokensProduced} tokens`)
})

test('a second listener keeps the run alive when the first one leaves', async () => {
  const { clock, gateway, start, listen } = setup({ graceMs: 500 })
  const run = start()
  const one = listen(run.id)
  listen(run.id)
  one.leave()
  await clock.advance(10_000)
  assert.equal(gateway.ledger[0].reason, 'stop')
})

test('budget: parallel requests cannot spend the same tokens', async () => {
  const { clock, gateway, start } = setup({ dailyTokens: 700 })
  start('a')
  start('b')
  assert.throws(() => start('c'), (e) => e instanceof GatewayError && e.status === 429 && e.retryAfterMs === 86_400_000)
  assert.doesNotThrow(() => start('c', {}, 'bob'), 'other users are not affected')
  await clock.advance(4900)
  assert.ok(gateway.budget.remaining('alice') > 400, 'unused reservations are returned')
  assert.doesNotThrow(() => start('c'))
})

test('budget: resets at midnight UTC, and a run across midnight does not credit the new day', async () => {
  const clock = new VirtualClock()
  const budget = new TokenBudget(1000, clock)
  const reservation = budget.reserve('u', 900)!
  assert.equal(budget.reserve('u', 200), null)
  await clock.advance(86_400_000)
  budget.settle(reservation, 100)
  assert.equal(budget.remaining('u'), 1000)
})

test('cache: a repeated question costs nothing and works with an empty budget', async () => {
  const { clock, large, gateway, start, listen } = setup({ dailyTokens: 320 })
  listen(start('Same').id)
  await clock.advance(10_000)
  assert.throws(() => start('Different'), GatewayError)
  const { events } = listen(start('Same').id)
  assert.equal(large.calls, 1)
  assert.equal(events.find((e) => e.type === 'usage')?.cached, true)
  assert.equal(gateway.ledger[1].credits, 0)
})

test('cache: separate per user, skipped by regenerate, never filled by partial answers', async () => {
  const { clock, large, start, listen } = setup({ dailyTokens: 50_000 })
  large.fault = 'cut'
  const ask = async (extra = {}, user = 'alice') => {
    listen(start('Q', extra, user).id, 0, user)
    await clock.advance(10_000)
  }
  await ask() // cut: not cached
  await ask() // miss, stored
  assert.equal(large.calls, 2)
  await ask() // hit
  assert.equal(large.calls, 2)
  await ask({ fresh: true })
  assert.equal(large.calls, 3)
  await ask({}, 'bob')
  assert.equal(large.calls, 4)
})

test('cache: entries expire, and the least recently used one is evicted', async () => {
  const clock = new VirtualClock()
  const cache = new ResponseCache(clock, 1000, 2)
  cache.set('a', '1')
  cache.set('b', '2')
  cache.get('a')
  cache.set('c', '3')
  assert.deepEqual([cache.get('a'), cache.get('b'), cache.get('c')], ['1', undefined, '3'])
  await clock.advance(1000)
  assert.equal(cache.get('a'), undefined)
})

test('a retried start request returns the same run', () => {
  const { large, start } = setup()
  assert.equal(start('Q', { requestId: 'r1' }), start('Q', { requestId: 'r1' }))
  assert.equal(large.calls, 1)
})

test('truncated answers end with reason length', async () => {
  const { clock, start, listen } = setup({ maxOutputTokens: 10 })
  const { events } = listen(start().id)
  await clock.advance(10_000)
  assert.equal(text(events).length, 40)
  assert.deepEqual(done(events), { id: events.length, type: 'done', reason: 'length' })
})

test('runs of other users look like missing runs', () => {
  const { gateway, start, listen } = setup()
  const run = start()
  assert.throws(() => listen(run.id, 0, 'bob'), (e) => e instanceof GatewayError && e.status === 404)
  assert.throws(() => gateway.cancel(run.id, 'bob'), GatewayError)
})

test('usage: credits follow the price of the model that answered', async () => {
  const { clock, large, gateway, start, listen } = setup()
  large.fault = 'down'
  listen(start().id)
  await clock.advance(10_000)
  const [r] = gateway.ledger
  assert.equal(r.credits, (r.inputTokens * 0.5 + r.outputTokens * 2) / 1_000_000)
  assert.equal(gateway.budget.remaining('alice'), 5000 - r.inputTokens - r.outputTokens)
})
