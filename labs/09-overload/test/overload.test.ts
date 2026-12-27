import assert from 'node:assert/strict'
import { test } from 'node:test'
import { sparkline } from '../src/chart.ts'
import { baseline, capacityRps, percentile, policies, run } from '../src/experiment.ts'
import { Server } from '../src/server.ts'
import type { ServerOptions } from '../src/server.ts'
import { Sim } from '../src/sim.ts'

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0)
const mean = (xs: number[]) => sum(xs) / xs.length

test('events run in time order, ties in scheduling order', () => {
  const sim = new Sim(1)
  const seen: string[] = []
  sim.after(20, () => seen.push('c'))
  sim.after(10, () => seen.push('a'))
  sim.after(10, () => seen.push('b'))
  sim.runUntil(15)
  assert.deepEqual(seen, ['a', 'b'])
  sim.runUntil(30)
  assert.deepEqual(seen, ['a', 'b', 'c'])
})

test('percentile and sparkline', () => {
  assert.equal(percentile([4, 1, 3, 2], 50), 2)
  assert.equal(percentile([4, 1, 3, 2], 99), 4)
  assert.equal(sparkline([0, 0, 1, 1, 8, 8], 8), '·▂█')
})

function oneWorker(options: Partial<ServerOptions>) {
  const sim = new Sim(1)
  const server = new Server(sim, { workers: 1, serviceMs: 100, maxQueue: Infinity, dropExpired: false, ...options }, () => 1)
  const log: string[] = []
  const submit = (id: string, deadline: number) =>
    server.submit({ deadline, onDone: () => log.push(`${id} done`), onReject: () => log.push(`${id} rejected`) })
  return { sim, server, log, submit }
}

test('a full queue rejects immediately', () => {
  const { sim, log, submit } = oneWorker({ maxQueue: 1 })
  for (const id of ['a', 'b', 'c']) submit(id, 10_000)
  assert.deepEqual(log, ['c rejected'])
  sim.runUntil(10_000)
  assert.deepEqual(log, ['c rejected', 'a done', 'b done'])
})

test('expired work is wasted by default and skipped with dropExpired', () => {
  for (const dropExpired of [false, true]) {
    const { sim, server, log, submit } = oneWorker({ dropExpired })
    submit('a', 10_000)
    submit('b', 10) // its caller leaves while it is still queued
    submit('c', 10_000)
    sim.runUntil(10_000)
    assert.deepEqual(log, ['a done', 'c done'])
    assert.equal(server.wasted, dropExpired ? 0 : 1)
  }
})

test('the same seed gives the same run', () => {
  assert.deepEqual(run({ durationS: 40, seed: 7 }), run({ durationS: 40, seed: 7 }))
})

test('without a trigger, naive retries look perfectly healthy', () => {
  const r = run({ slowdown: 1 })
  assert.ok(r.after.successRate > 0.99)
  assert.ok(r.after.offeredRps < 1.05 * baseline.demandRps)
})

test('without retries the service recovers by itself once the backlog drains', () => {
  const r = run(policies['no retries'])
  assert.ok(r.recoveredAfterS !== undefined && r.recoveredAfterS > 5)
  assert.ok(r.after.successRate > 0.99)
})

test('naive retries are metastable: still down ten minutes after a ten-second trigger', () => {
  const r = run({ durationS: 640 })
  assert.equal(r.recoveredAfterS, undefined)
  assert.equal(sum(r.goodput.slice(60)), 0)
  assert.ok(r.after.offeredRps > 2.5 * capacityRps(baseline))
  assert.ok(r.wastedShare > 0.9)
})

test('backoff with jitter alone does not cure it: it delays retries, it does not remove them', () => {
  const r = run(policies['backoff + jitter'])
  assert.equal(r.recoveredAfterS, undefined)
  assert.ok(r.after.offeredRps > 2.5 * capacityRps(baseline))
})

test('a retry budget, load shedding and deadline drops each recover, on several seeds', () => {
  for (const seed of [1, 2, 3])
    for (const name of ['retry budget 10%', 'load shedding', 'deadline drop', 'all combined']) {
      const r = run({ ...policies[name], seed })
      assert.ok(r.recoveredAfterS !== undefined, `${name} seed ${seed} did not recover`)
      assert.ok(r.after.successRate > 0.98, `${name} seed ${seed}: ${r.after.successRate}`)
      assert.ok(r.after.p99Ms < baseline.timeoutMs)
    }
})

test('a retry budget caps amplification during the trigger', () => {
  const during = (name: string) => mean(run(policies[name]).offered.slice(22, 30))
  assert.ok(during('retry budget 10%') < 1.4 * baseline.demandRps)
  assert.ok(during('naive retries') > 2 * baseline.demandRps)
})

test('the bad state needs demand x attempts to reach capacity', () => {
  assert.notEqual(run({ demandRps: 80 }).recoveredAfterS, undefined)
  assert.equal(run({ demandRps: 120 }).recoveredAfterS, undefined)
})
