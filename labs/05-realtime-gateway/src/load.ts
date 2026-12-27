// Real sockets on this machine: opens many SSE clients on two gateway instances, measures delivery latency,
// then drops everybody and compares reconnect behaviour. The absolute numbers depend on your hardware.
import { request } from 'node:http'
import type { ClientRequest } from 'node:http'
import { setTimeout as sleep } from 'node:timers/promises'
import { Bus } from './bus.ts'
import { BoardStore } from './store.ts'
import { startInstance } from './server.ts'
import type { Instance } from './server.ts'
import { BoardView } from './client.ts'
import { SseParser } from './sse.ts'

const CLIENTS = Number(process.env.CLIENTS ?? 1000)
const PER_BOARD = 5
const OPS_PER_SECOND = 200
const SECONDS = 5
const WINDOW_MS = 5000 // reconnect jitter window
const BUCKET_MS = 100

/** mulberry32: a tiny seeded PRNG, so the jittered schedule is the same on every run. */
function prng(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const percentile = (sorted: number[], p: number) => sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * p) - 1)] ?? NaN

const sentAt = new Map<string, number>()
const latencies: number[] = []

class LoadClient {
  view = new BoardView()
  gaps = 0
  duplicates = 0
  snapshots = 0
  #req: ClientRequest | undefined
  onClose: () => void = () => {}
  readonly id: number
  constructor(id: number) {
    this.id = id
  }

  /** Resolves when the first event arrives (snapshot, replayed op or ping). */
  connect(instance: Instance): Promise<void> {
    return new Promise((resolve, reject) => {
      const board = `board-${Math.floor(this.id / PER_BOARD)}`
      const resume = this.view.seq === null ? '' : `&lastSeq=${this.view.seq}`
      const parser = new SseParser()
      this.#req = request(`${instance.url}/boards/${board}/events?client=c${this.id}${resume}`, { agent: false })
      this.#req.on('error', reject)
      this.#req.on('response', (res) => {
        resolve()
        res.setEncoding('utf8')
        res.on('data', (chunk: string) => {
          for (const e of parser.push(chunk)) {
            if (e.event === 'snapshot') {
              this.view.applySnapshot(JSON.parse(e.data))
              this.snapshots++
            } else if (e.event === 'op') {
              const op = JSON.parse(e.data)
              const result = this.view.applyOp(op)
              if (result === 'gap') this.gaps++
              if (result === 'duplicate') this.duplicates++
              const sent = sentAt.get(op.opId)
              if (sent !== undefined) latencies.push(performance.now() - sent)
            }
          }
        })
        res.on('error', () => {}) // a dropped connection is the point of this script
        res.on('close', () => this.onClose())
      })
      this.#req.end()
    })
  }

  close(): void {
    this.onClose = () => {}
    this.#req?.destroy()
  }
}

const bus = new Bus()
const store = new BoardStore(bus, 200)
const instances = [await startInstance('A', store), await startInstance('B', store)]
const pick = (id: number, attempt = 0) => instances[(id + attempt) % 2]
const boards = CLIENTS / PER_BOARD
let opCount = 0
const append = () => {
  const n = opCount++
  store.append(`board-${n % boards}`, { opId: `op-${n}`, type: 'add', noteId: `n${n % 50}`, x: n % 90, y: n % 80, text: 'load' })
}

console.log(`${CLIENTS} clients, ${boards} boards, ${PER_BOARD} per board, 2 gateway instances\n`)
const clients = Array.from({ length: CLIENTS }, (_, id) => new LoadClient(id))
const before = process.memoryUsage().rss
for (let i = 0; i < clients.length; i += 50) await Promise.all(clients.slice(i, i + 50).map((c) => c.connect(pick(c.id))))
await sleep(200)
console.log(`connected        ${instances.map((i) => i.gateway.summary().connections).join(' + ')}`)
console.log(`memory           ~${Math.round((process.memoryUsage().rss - before) / 1024 / CLIENTS)} KB per connection (server AND client side, one process)`)

const start = performance.now()
for (let sent = 0; sent < OPS_PER_SECOND * SECONDS; ) {
  const due = ((performance.now() - start) / 1000) * OPS_PER_SECOND
  while (sent < due && sent < OPS_PER_SECOND * SECONDS) {
    sentAt.set(`op-${opCount}`, performance.now())
    append()
    sent++
  }
  await sleep(2)
}
await sleep(300)
latencies.sort((a, b) => a - b)
console.log(`ops sent         ${sentAt.size} at ${OPS_PER_SECOND}/s, ${latencies.length} deliveries (fan-out ${latencies.length / sentAt.size})`)
console.log(`delivery latency p50 ${percentile(latencies, 0.5).toFixed(1)} ms   p95 ${percentile(latencies, 0.95).toFixed(1)} ms   p99 ${percentile(latencies, 0.99).toFixed(1)} ms`)

async function reconnectStorm(label: string, delay: () => number): Promise<void> {
  const buckets = new Map<number, number>()
  let refused = 0
  const t0 = performance.now()
  const all = clients.map(
    (c) =>
      new Promise<void>((resolve) => {
        const attempt = (n: number) =>
          setTimeout(() => {
            const bucket = Math.floor((performance.now() - t0) / BUCKET_MS)
            buckets.set(bucket, (buckets.get(bucket) ?? 0) + 1)
            // First try the OTHER instance. If the accept queue overflows, the OS refuses: wait again.
            c.connect(pick(c.id, n)).then(resolve, () => {
              refused++
              attempt(n + 1)
            })
          }, delay())
        c.onClose = () => {
          c.onClose = () => {}
          attempt(1)
        }
      }),
  )
  for (const i of instances) for (const c of [...i.gateway.connections()]) i.gateway.disconnect(c)
  for (let i = 0; i < 400; i++) append() // edits made while everybody is away
  await Promise.all(all)
  const seconds = (performance.now() - t0) / 1000
  await sleep(200)
  const peak = Math.max(...buckets.values())
  const behind = clients.filter((c) => c.view.seq !== store.head(`board-${Math.floor(c.id / PER_BOARD)}`)).length
  console.log(
    `${label.padEnd(16)} peak ${String(peak).padStart(4)} connects per ${BUCKET_MS} ms, ${refused} refused, ` +
      `all back after ${seconds.toFixed(1)} s, ${behind} clients behind`,
  )
}

console.log('\nDrop every connection, then reconnect to the other instance:')
await reconnectStorm('fixed 1 s', () => 1000)
const random = prng(42)
await reconnectStorm('jitter 0-5 s', () => random() * WINDOW_MS)

const sum = (f: (c: LoadClient) => number) => clients.reduce((a, c) => a + f(c), 0)
console.log(`\ngaps ${sum((c) => c.gaps)}, duplicates ${sum((c) => c.duplicates)}, snapshots ${sum((c) => c.snapshots)} (one per client, at first connect)`)
console.log(`ops replayed on resume ${instances.reduce((a, i) => a + i.gateway.stats.replayedOps, 0)}`)
for (const c of clients) c.close()
await Promise.all(instances.map((i) => i.close()))
