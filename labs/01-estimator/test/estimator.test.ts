import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { bits, bytes, count } from '../src/format.ts'
import { defaultServer, estimate, inFlight } from '../src/model.ts'
import { report } from '../src/report.ts'
import { sensitivity } from '../src/sensitivity.ts'
import { findScenario, scenarios } from '../src/workloads.ts'

const corkboard = findScenario('corkboard')
const near = (actual: number, expected: number, tolerance = 0.01) =>
  assert.ok(Math.abs(actual - expected) <= expected * tolerance, `${actual} is not within ${tolerance * 100}% of ${expected}`)

describe('Corkboard matches the canonical numbers of the course', () => {
  const e = estimate(corkboard.workload)

  it('ops: about 230/s average, 1,160/s peak', () => {
    near(e.qps.writes, 230)
    near(e.peakQps.writes, 1_160)
  })
  it('board opens: about 116/s average, 580/s peak', () => {
    near(e.qps.reads, 116)
    near(e.peakQps.reads, 580)
  })
  it('storage: 4 GB a day, about 1.5 TB a year, about 4.4 TB with 3 copies', () => {
    assert.equal(e.storage.perDay, 4e9)
    near(e.storage.retained, 1.5e12, 0.03)
    near(e.storage.withCopies, 4.4e12)
  })
  it('fan-out: about 4,600 deliveries a second at peak', () => near(e.deliveries.peak, 4_600))
  it('100,000 live connections', () => assert.equal(e.connections, 100_000))
})

describe('estimate', () => {
  const w = corkboard.workload

  it('counts pushed messages in egress', () => {
    const quiet = estimate({ ...w, recipientsPerWrite: 0 })
    near(estimate(w).egress.average - quiet.egress.average, (20e6 / 86_400) * 4 * 200)
  })
  it('sizes the fleet by the scarcer resource and keeps a spare', () => {
    assert.deepEqual(estimate(w).servers, { forRequests: 6, forConnections: 9, total: 10, limitedBy: 'connections' })
    assert.equal(estimate({ ...w, connectionsPerUser: 0 }).servers.limitedBy, 'requests')
  })
  it('applies Little’s law', () => {
    assert.equal(inFlight(1_000, 0.2), 200)
    near(estimate(w).inFlight, 174)
  })
  it('rejects impossible input instead of printing nonsense', () => {
    assert.throws(() => estimate({ ...w, concurrentShare: 10 }), /fraction of DAU/)
    assert.throws(() => estimate({ ...w, peakFactor: 0.5 }), /peakFactor/)
    assert.throws(() => estimate({ ...w, dau: Number.NaN }), /dau/)
    assert.throws(() => estimate(w, { ...defaultServer, targetUtilization: 0 }), /targetUtilization/)
  })
})

describe('sensitivity', () => {
  it('ranks the size of an op first for Corkboard storage', () => {
    const effects = sensitivity(corkboard.workload, corkboard.ranges, 'storage')
    assert.equal(effects[0]?.input, 'writeBytes')
    near(effects[0]?.swing ?? 0, 10)
  })
  it('shows that some inputs cannot change some results', () => {
    const effects = sensitivity(corkboard.workload, corkboard.ranges, 'storage')
    for (const input of ['readBytes', 'concurrentShare', 'peakFactor'] as const) {
      assert.equal(effects.find((x) => x.input === input)?.swing, 1)
    }
  })
  it('has the baseline inside every range', () => {
    for (const s of scenarios)
      for (const [input, [low, high]] of Object.entries(s.ranges)) {
        const base = s.workload[input as keyof typeof s.workload]
        assert.ok(low <= base && base <= high, `${s.id}.${input}`)
      }
  })
})

describe('formatting', () => {
  it('uses decimal units and three significant digits', () => {
    assert.equal(bytes(4.38e12), '4.38 TB')
    assert.equal(bytes(999), '999 B')
    assert.equal(bytes(999_999), '1 MB')
    assert.equal(bits(125_000_000), '1 Gbit/s')
    assert.equal(count(1157.4), '1,160')
  })
  it('prints every scenario with its assumptions', () => {
    for (const s of scenarios) {
      const text = report(s, 'servers')
      assert.ok(text.includes(s.title))
      for (const a of s.assumptions) assert.ok(text.includes(a))
    }
  })
})
