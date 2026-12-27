import { policies } from './policies.ts'
import { latencyTable, sizeTable, stampede, synchronizedExpiry, traceTable } from './scenarios.ts'
import type { Strategy } from './scenarios.ts'
import { int, ms, pct, table } from './table.ts'

const names = Object.keys(policies)

const sections: Record<string, () => void> = {
  policies() {
    console.log('\n1. Hit rate by cache size (20,000 keys, Zipf 0.9)\n')
    console.log(table(['cache holds', ...names], sizeTable().map((r) => [`${r.share * 100}% of keys`, ...r.rates.map(pct)])))
    console.log('\n2. Hit rate by traffic shape (cache holds 5% of keys)\n')
    console.log(table(['traffic', ...names], traceTable().map((r) => [r.name, ...r.rates.map(pct)])))
  },
  latency() {
    console.log('\n3. Hit rate becomes latency (LRU, 2,000 requests/s, origin capacity 1,000 loads/s)\n')
    const rows = latencyTable().map(({ share, report: r }) => [
      `${share * 100}% of keys`, pct(r.hitRate), `${int(r.originPerSecond)}/s`, ms(r.p50), ms(r.p99),
    ])
    console.log(table(['cache holds', 'hit rate', 'origin load', 'p50', 'p99'], rows))
  },
  stampede() {
    console.log('\n4. Stampede: one hot key, 1,000 requests/s, TTL 10 s, 200 ms to load, 20 workers, 60 s\n')
    const runs: [Strategy, number][] = [
      ['none', 1], ['coalescing', 1], ['coalescing', 10], ['stale-while-revalidate', 1], ['stale-while-revalidate', 10],
    ]
    const rows = runs.map(([strategy, instances]) => {
      const r = stampede(strategy, instances)
      return [
        strategy, String(instances), int(r.originCalls), int(r.peakOutstanding),
        pct(r.hitRate), ms(r.p99), ms(r.max), `${(r.maxAgeMs / 1000).toFixed(1)} s`,
      ]
    })
    console.log(table(['strategy', 'instances', 'loads', 'peak queue', 'hit rate', 'p99', 'max', 'oldest data'], rows))
  },
  expiry() {
    console.log('\n5. Synchronized expiry: 5,000 keys warmed together, TTL 30 s, 2,000 requests/s, 120 s\n')
    const r = synchronizedExpiry()
    console.log(table(
      ['TTL', 'hit rate', 'avg origin load', 'peak origin load', 'p99'],
      [['30 s, no jitter', pct(r.hitRate), `${int(r.originPerSecond)}/s`, `${int(r.peakOriginPerSecond)}/s`, ms(r.p99)]],
    ))
  },
}

const wanted = process.argv[2]
if (wanted && !sections[wanted]) {
  console.error(`Unknown section "${wanted}". Choose one of: ${Object.keys(sections).join(', ')}`)
  process.exitCode = 1
} else {
  for (const [name, run] of Object.entries(sections)) if (!wanted || wanted === name) run()
}
