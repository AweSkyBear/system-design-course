import { conflict, inversion, partition, quorumTable, readRepairRun } from './scenarios.ts'

const pct = (x: number) => `${Math.round(100 * x)}%`
const ms = (p50: number, p99: number) => `${p50.toFixed(0)} / ${p99.toFixed(0)} ms`
const title = (text: string) => console.log(`\n=== ${text} ===\n`)
const lines = (trace: string[]) => console.log(trace.join('\n'))

const demos: Record<string, () => Promise<void>> = {
  async quorums() {
    title('quorums: N = 3, one writer, four readers, 4,000 reads')
    console.log(' R  W           R+W>N  stale  backwards  read p50/p99  write p50/p99  one replica down: reads / writes')
    for (const q of await quorumTable()) {
      console.log(
        ` ${q.r}  ${q.w} ${(q.repair ? ' + repair' : '').padEnd(10)} ${(q.overlap ? 'yes' : 'no').padEnd(5)}` +
          `  ${String(q.stale).padStart(5)}  ${String(q.backwards).padStart(9)}` +
          `  ${ms(q.readP50, q.readP99).padStart(12)}  ${ms(q.writeP50, q.writeP99).padStart(13)}` +
          `  ${pct(q.readsOk).padStart(23)} / ${pct(q.writesOk)}`,
      )
    }
  },
  async inversion() {
    title('inversion: R = 2, W = 2, N = 3, so R + W > N. Read repair off')
    const off = await inversion('off')
    lines(off.trace)
    console.log(`\n  reads that went back in time: ${off.inversions}`)
    title('inversion: the same timing with blocking read repair')
    const on = await inversion('blocking')
    lines(on.trace)
    console.log(`\n  reads that went back in time: ${on.inversions}`)
  },
  async partition() {
    title('partition: R = 2, W = 2 (refuse rather than diverge)')
    lines((await partition(2, 2)).trace)
    title('partition: R = 1, W = 1 (answer, and diverge)')
    lines((await partition(1, 1)).trace)
  },
  async repair() {
    title('repair: n3 missed one update of 100 keys. R = 1, W = 2, stale reads per 200')
    for (const mode of ['off', 'async'] as const)
      console.log(`  read repair ${mode.padEnd(6)} ${(await readRepairRun(mode)).map((n) => String(n).padStart(4)).join('')}`)
  },
  async conflict() {
    title('conflict: last-writer-wins, Ben\'s clock is 5 s slow')
    lines((await conflict('lww')).trace)
    title('conflict: version vectors, same edits')
    lines((await conflict('vector')).trace)
  },
}

const wanted = process.argv.slice(2)
for (const name of wanted.length ? wanted : Object.keys(demos)) {
  const demo = demos[name]
  if (!demo) {
    console.error(`Unknown scenario "${name}". Choose from: ${Object.keys(demos).join(', ')}`)
    process.exit(1)
  }
  await demo()
}
