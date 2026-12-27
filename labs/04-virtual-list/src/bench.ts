// npm run bench: what does each offset strategy cost at 100,000 rows?
import { FenwickOffsets, LinearOffsets, PrefixSumOffsets } from './offsets.ts'
import type { OffsetIndex } from './offsets.ts'
import { random } from './data.ts'

const N = 100_000
const ESTIMATE = 60
const strategies: [string, () => OffsetIndex, rounds: number][] = [
  ['linear scan', () => new LinearOffsets(N, ESTIMATE), 300],
  ['prefix sums', () => new PrefixSumOffsets(N, ESTIMATE), 300],
  ['Fenwick tree', () => new FenwickOffsets(N, ESTIMATE), 100_000],
]

function time(rounds: number, fn: (i: number) => void): number {
  for (let i = 0; i < Math.min(rounds, 200); i++) fn(i) // warm up the JIT
  const t = performance.now()
  for (let i = 0; i < rounds; i++) fn(i)
  return ((performance.now() - t) * 1000) / rounds
}
const us = (n: number) => (n < 1 ? n.toFixed(3) : n.toFixed(1)).padStart(10) + ' µs'

console.log(`${N.toLocaleString('en')} rows, mean time per operation\n`)
console.log(`${'strategy'.padEnd(14)}${'lookup'.padStart(13)}${'measure 1 row'.padStart(15)}${'one frame *'.padStart(15)}`)
let sink = 0
for (const [name, create, rounds] of strategies) {
  const index = create()
  const rnd = random(42)
  for (let i = 0; i < 1000; i++) index.setSize(Math.floor(rnd() * N), 20 + Math.floor(rnd() * 200))
  const lookup = time(rounds, () => (sink += index.indexAt(rnd() * N * ESTIMATE)))
  const update = time(rounds, () => index.setSize(Math.floor(rnd() * N), 20 + Math.floor(rnd() * 200)))
  // * A scroll frame in a variable-height list: 2 lookups, then 20 rows measured for the first time.
  const frame = time(Math.max(50, Math.floor(rounds / 20)), () => {
    const first = index.indexAt(rnd() * (N - 100) * ESTIMATE)
    for (let k = 0; k < 20; k++) index.setSize(first + k, 20 + Math.floor(rnd() * 200))
    sink += index.offsetOf(first + 20)
  })
  console.log(`${name.padEnd(14)}${us(lookup)}${us(update).padStart(15)}${us(frame).padStart(15)}`)
}
console.log('\n* 2 lookups + 20 newly measured rows. The whole frame budget at 60 fps is 16,667 µs.')
if (Number.isNaN(sink)) console.log(sink) // keeps the optimizer from deleting the work
