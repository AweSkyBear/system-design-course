import { Client } from './client.ts'
import type { ClientOptions } from './client.ts'
import { Server } from './server.ts'
import type { ServerOptions } from './server.ts'
import { Sim } from './sim.ts'

export interface Config extends ServerOptions, ClientOptions {
  seed: number
  demandRps: number // user actions per second, before any retries
  durationS: number
  triggerStartS: number
  triggerEndS: number
  slowdown: number // service time multiplier during the trigger
}

/** 20 workers x 1000/50 = 400 requests/s of capacity, running at 70%. */
export const baseline: Config = {
  seed: 42,
  demandRps: 280,
  durationS: 120,
  triggerStartS: 20,
  triggerEndS: 30,
  slowdown: 5,
  workers: 20,
  serviceMs: 50,
  maxQueue: Infinity,
  dropExpired: false,
  timeoutMs: 1000,
  maxAttempts: 4,
  backoffMs: 0,
  backoffCapMs: 10_000,
  retryBudget: Infinity,
}

export const policies: Record<string, Partial<Config>> = {
  'no retries': { maxAttempts: 1 },
  'naive retries': {},
  'backoff + jitter': { backoffMs: 500 },
  'retry budget 10%': { retryBudget: 0.1 },
  'load shedding': { maxQueue: 100 },
  'deadline drop': { dropExpired: true },
  'all combined': { backoffMs: 500, retryBudget: 0.1, maxQueue: 100, dropExpired: true },
}

export interface Result {
  config: Config
  offered: number[] // attempts arriving, per second
  goodput: number[] // user actions that succeeded, per second
  queue: number[] // waiting requests at the end of each second
  after: Summary // the last 30 seconds, long after the trigger ended
  failedDuring: number // user actions that failed, whole run
  recoveredAfterS: number | undefined // seconds from the end of the trigger to healthy goodput
  wastedShare: number // completed work whose caller had already left, whole run
}

export interface Summary {
  offeredRps: number
  goodputRps: number
  successRate: number
  p99Ms: number // successful actions only, from first attempt to answer
}

export const capacityRps = (c: Config) => (c.workers * 1000) / c.serviceMs

export function run(overrides: Partial<Config> = {}): Result {
  const config = { ...baseline, ...overrides }
  const { durationS, demandRps } = config
  const zeros = () => new Array<number>(durationS).fill(0)
  const [offered, goodput, queue] = [zeros(), zeros(), zeros()]
  const sim = new Sim(config.seed)
  const second = () => Math.min(durationS - 1, Math.floor(sim.now / 1000))
  const triggered = () => sim.now >= config.triggerStartS * 1000 && sim.now < config.triggerEndS * 1000

  const server = new Server(sim, config, () => (triggered() ? config.slowdown : 1))
  const windowStart = (durationS - 30) * 1000
  const lateLatencies: number[] = []
  let lateFailures = 0
  let failed = 0
  const client = new Client(sim, server, config, {
    onAttempt: () => offered[second()]!++,
    onSuccess: (latency) => {
      goodput[second()]!++
      if (sim.now >= windowStart) lateLatencies.push(latency)
    },
    onFailure: () => {
      failed++
      if (sim.now >= windowStart) lateFailures++
    },
  })

  // Users arrive at random (Poisson) and do not slow down because the service is slow.
  const arrive = () => {
    client.request()
    sim.after((-Math.log(1 - sim.rng()) * 1000) / demandRps, arrive)
  }
  sim.after(0, arrive)
  for (let s = 0; s < durationS; s++) {
    sim.runUntil((s + 1) * 1000 - 0.001)
    queue[s] = server.waiting
  }

  const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length
  const settled = lateLatencies.length + lateFailures
  return {
    config,
    offered,
    goodput,
    queue,
    after: {
      offeredRps: mean(offered.slice(-30)),
      goodputRps: mean(goodput.slice(-30)),
      successRate: settled ? lateLatencies.length / settled : 0,
      p99Ms: percentile(lateLatencies, 99),
    },
    failedDuring: failed,
    recoveredAfterS: recovery(goodput, config),
    wastedShare: server.wasted / server.completed,
  }
}

/** Healthy again = the first moment that starts five seconds in a row at 90% of demand or more. */
function recovery(goodput: number[], c: Config): number | undefined {
  for (let s = c.triggerEndS; s + 5 <= goodput.length; s++)
    if (goodput.slice(s, s + 5).every((g) => g >= 0.8 * c.demandRps) && avg(goodput.slice(s, s + 5)) >= 0.9 * c.demandRps)
      return s - c.triggerEndS
  return undefined
}

const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length

export function percentile(values: number[], p: number): number {
  if (values.length === 0) return NaN
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)]!
}
