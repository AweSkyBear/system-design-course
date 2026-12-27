import { inversions, latencies, percentile, staleReads, successRate } from './analysis.ts'
import { Cluster } from './cluster.ts'
import type { ClusterOptions, Op } from './cluster.ts'
import { Network } from './network.ts'
import { Sim } from './sim.ts'
import type { Mode, Version } from './versions.ts'

export const SEED = 42

const show = (versions: Version[] | undefined) =>
  versions === undefined
    ? 'TIMEOUT'
    : versions.length === 0
      ? '(nothing)'
      : versions.map((v) => `"${v.value}"`).join(' and ')

function setup(options: Partial<ClusterOptions>, seed = SEED) {
  const sim = new Sim(seed)
  const net = new Network(sim)
  return { sim, net, cluster: new Cluster(sim, net, options) }
}

/** One writer and four readers hammer one key. Returns everything they saw. */
export async function workload(options: Partial<ClusterOptions>, crashed: string[] = [], seed = SEED): Promise<Op[]> {
  const { sim, net, cluster } = setup(options, seed)
  crashed.forEach((id) => net.crash(id))
  const writer = cluster.client('w')
  void (async () => {
    for (let i = 1; i <= 500; i++) {
      await writer.write('note', String(i))
      await sim.sleep(sim.rng() * 20)
    }
  })()
  for (let c = 1; c <= 4; c++) {
    const reader = cluster.client(`r${c}`)
    void (async () => {
      for (let i = 0; i < 1000; i++) {
        await reader.read('note')
        await sim.sleep(sim.rng() * 10)
      }
    })()
  }
  await sim.run()
  return cluster.history
}

export interface QuorumRow {
  r: number
  w: number
  overlap: boolean
  repair: boolean
  reads: number
  stale: number
  backwards: number // reads older than an earlier, finished read
  readP50: number
  readP99: number
  writeP50: number
  writeP99: number
  readsOk: number // share of reads that succeed with one replica down
  writesOk: number
}

export async function quorumTable(n = 3): Promise<QuorumRow[]> {
  const rows: QuorumRow[] = []
  const settings: [r: number, w: number, repair?: boolean][] = [[1, 1], [1, 2], [2, 1], [2, 2], [2, 2, true], [1, 3], [3, 1]]
  for (const [r, w, repair = false] of settings) {
    const options = { n, r, w, readRepair: repair ? 'blocking' : 'off' } as const
    const healthy = await workload(options)
    const degraded = await workload(options, ['n3'])
    const read = latencies(healthy, 'read')
    const write = latencies(healthy, 'write')
    rows.push({
      r,
      w,
      overlap: r + w > n,
      repair,
      reads: read.length,
      stale: staleReads(healthy).length,
      backwards: inversions(healthy).length,
      readP50: percentile(read, 50),
      readP99: percentile(read, 99),
      writeP50: percentile(write, 50),
      writeP99: percentile(write, 99),
      readsOk: successRate(degraded, 'read'),
      writesOk: successRate(degraded, 'write'),
    })
  }
  return rows
}

/** R + W > N, and still a later read returns an older value. Blocking read repair closes the gap. */
export async function inversion(readRepair: 'off' | 'blocking') {
  const { sim, net, cluster } = setup({ n: 3, r: 2, w: 2, readRepair })
  // Each client hears from two particular replicas first. n2 and n3 get the new value late.
  const pin = (id: string, delays: number[]) =>
    delays.forEach((ms, i) => {
      net.setDelay(id, `n${i + 1}`, ms)
      net.setDelay(`n${i + 1}`, id, ms)
    })
  pin('writer', [1, 60, 60])
  pin('ann', [1, 2, 50])
  pin('ben', [50, 2, 1])
  const [writer, ann, ben] = ['writer', 'ann', 'ben'].map((id) => cluster.client(id))

  await Promise.all([
    (async () => {
      await writer!.write('note', '1')
      await sim.sleep(100) // let "1" reach every replica
      sim.log('writer', 'write "2" starts (needs 2 acks)')
      await writer!.write('note', '2')
      sim.log('writer', 'write "2" acknowledged')
    })(),
    (async () => {
      await sim.sleep(230)
      sim.log('ann', `read returns ${show(await ann!.read('note'))}`)
      sim.log('ben', 'read starts, after Ann has her answer')
      sim.log('ben', `read returns ${show(await ben!.read('note'))}`)
    })(),
    sim.run(),
  ])
  return { trace: sim.trace, inversions: inversions(cluster.history).length, stale: staleReads(cluster.history).length }
}

/** Ann is cut off with one replica; Ben has the other two. */
export async function partition(r: number, w: number) {
  const { sim, net, cluster } = setup({ n: 3, r, w, readRepair: 'async' })
  const ann = cluster.client('ann')
  const ben = cluster.client('ben')
  const write = async (c: typeof ann, value: string) => {
    const ok = await c.write('note', value)
    sim.log(c.id, `write "${value}" ${ok ? 'OK' : 'TIMEOUT'}`)
    return ok
  }
  const result = { ann: false, ben: false, final: '' }
  await Promise.all([
    (async () => {
      await write(ann, 'draft')
      await sim.sleep(50)
      net.partition(['ann', 'n1'], ['ben', 'n2', 'n3'])
      sim.log('net', 'partition: {ann, n1} | {ben, n2, n3}')
      result.ben = await write(ben, 'from Ben')
      result.ann = await write(ann, 'from Ann')
      sim.log('ann', `read returns ${show(await ann.read('note'))}`)
      sim.log('ben', `read returns ${show(await ben.read('note'))}`)
      net.heal()
      sim.log('net', 'partition heals')
      for (let i = 0; i < 5; i++) {
        await ben.read('note') // read repair spreads whatever version wins
        await sim.sleep(50)
      }
      result.final = show(await ben.read('note'))
      sim.log('ben', `read returns ${result.final}`)
    })(),
    sim.run(),
  ])
  return { trace: sim.trace, ...result }
}

/** n3 sleeps through one update of every key, then returns. Stale reads per batch of 200. */
export async function readRepairRun(readRepair: 'off' | 'async'): Promise<number[]> {
  const { sim, net, cluster } = setup({ n: 3, r: 1, w: 2, readRepair })
  const KEYS = 100
  const client = cluster.client('c')
  const batches: number[] = []
  const all = async (value: string) => {
    for (let k = 0; k < KEYS; k++) await client.write(`note-${k}`, value)
    await sim.sleep(100)
  }
  await Promise.all([
    (async () => {
      await all('1')
      net.crash('n3')
      await all('2')
      net.restart('n3')
      for (let batch = 0; batch < 6; batch++) {
        const before = cluster.history.length
        for (let i = 0; i < 200; i++) await client.read(`note-${Math.floor(sim.rng() * KEYS)}`)
        const reads = new Set(cluster.history.slice(before))
        batches.push(staleReads(cluster.history).filter((op) => reads.has(op)).length)
      }
    })(),
    sim.run(),
  ])
  return batches
}

/** Two people edit the same note without seeing each other's change. Ben's clock is 5 s slow. */
export async function conflict(mode: Mode) {
  const { sim, cluster } = setup({ n: 3, r: 2, w: 2, mode })
  const ann = cluster.client('ann')
  const ben = cluster.client('ben', -5000)
  let after: Version[] | undefined
  let resolved: Version[] | undefined
  await Promise.all([
    (async () => {
      await sim.sleep(10_000)
      await ann.write('note', 'Ship on Friday')
      await sim.sleep(50)
      await Promise.all([ann.read('note'), ben.read('note')])
      sim.log('both', 'have read "Ship on Friday"')
      const a = await ann.write('note', 'Ship on Monday')
      sim.log('ann', `write "Ship on Monday" ${a ? 'OK' : 'TIMEOUT'}`)
      await sim.sleep(1000)
      const b = await ben.write('note', 'Ship on Friday, after QA')
      sim.log('ben', `write "Ship on Friday, after QA" ${b ? 'OK' : 'TIMEOUT'}, one second later`)
      await sim.sleep(100)
      after = await ann.read('note')
      sim.log('ann', `read returns ${show(after)}`)
      if ((after?.length ?? 0) > 1) {
        await ann.write('note', 'Ship on Monday, after QA')
        sim.log('ann', 'merges both and writes "Ship on Monday, after QA"')
        await sim.sleep(100)
        resolved = await ben.read('note')
        sim.log('ben', `read returns ${show(resolved)}`)
      }
    })(),
    sim.run(),
  ])
  return { trace: sim.trace, after: after?.map((v) => v.value), resolved: resolved?.map((v) => v.value) }
}
