// npm run load -- --clients 100 --boards 20 --rate 2 --seconds 10
// N clients spread over M boards. Every client holds an event stream and edits at a steady rate.
// Open loop: edits are due on a fixed schedule and latency counts from the due time, so a slow server
// cannot hide by slowing the clients down.
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { Agent, request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'
import { parseArgs } from 'node:util'
import { createHttpTransport } from './shared/http-transport.ts'
import type { Op } from './shared/ops.ts'
import type { OpResult } from './shared/protocol.ts'

const { values } = parseArgs({
  options: {
    clients: { type: 'string', default: '100' },
    boards: { type: 'string', default: '20' },
    rate: { type: 'string', default: '2' }, // edits per second per client
    seconds: { type: 'string', default: '10' },
    url: { type: 'string' }, // test a running server instead of starting one
  },
})
const clients = Number(values.clients)
const boards = Number(values.boards)
const rate = Number(values.rate)
const seconds = Number(values.seconds)
if (![clients, boards, rate, seconds].every((n) => n > 0)) throw new Error('all options must be positive numbers')
if (clients / boards > 50) throw new Error('at most 50 editors per board: add boards')

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const percentile = (sorted: number[], p: number) => sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)] ?? NaN
function row(name: string, samples: number[]) {
  const sorted = samples.toSorted((a, b) => a - b)
  const cell = (p: number) => `${percentile(sorted, p).toFixed(1)} ms`.padStart(11)
  return `${name.padEnd(28)}${cell(0.5)}${cell(0.95)}${cell(0.99)}${cell(1)}`
}

/** Its own process, so generator and server do not share an event loop. */
async function startServer() {
  const dir = mkdtempSync(join(tmpdir(), 'corkboard-load-'))
  const child = spawn(
    process.execPath,
    ['--disable-warning=ExperimentalWarning', join(import.meta.dirname, 'server.ts')],
    { env: { ...process.env, PORT: '0', DB_FILE: join(dir, 'load.db') }, stdio: ['ignore', 'pipe', 'inherit'] },
  )
  const url = await new Promise<string>((resolve, reject) => {
    child.stdout.on('data', (chunk) => {
      const match = /http:\/\/127\.0\.0\.1:\d+/.exec(String(chunk))
      if (match) resolve(match[0])
    })
    child.once('exit', () => reject(new Error('server did not start')))
  })
  const stop = async () => {
    const gone = new Promise((resolve) => child.once('exit', resolve))
    child.kill()
    await gone
    rmSync(dir, { recursive: true, force: true })
  }
  return { url, stop }
}

const own = values.url ? undefined : await startServer()
const base = values.url ?? own!.url

const call = async (path: string, body: unknown, cookie = '') => {
  const response = await fetch(base + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify(body),
  })
  if (!response.ok) throw new Error(`${path}: ${response.status}`)
  return response
}

const session = await call('/api/session', { userId: 'ada' })
const cookie = session.headers.get('set-cookie')!.split(';')[0]!
const boardIds: string[] = []
for (let i = 0; i < boards; i++) {
  boardIds.push((await (await call('/api/boards', { title: `Load ${i + 1}` }, cookie)).json()).id)
}

const due = new Map<string, { at: number; author: number }>()
const accepted: number[] = []
const delivered: number[] = []
const errors = new Map<string, number>()
const fail = (what: string) => errors.set(what, (errors.get(what) ?? 0) + 1)
let gaps = 0

const fleet = Array.from({ length: clients }, (_, index) => {
  const boardId = boardIds[index % boards]!
  const transport = createHttpTransport({ boardId, clientId: randomUUID(), baseUrl: base, headers: { cookie } })
  return { index, boardId, transport, noteId: randomUUID(), seq: 0, close: () => {} }
})

// Edits go through a small pool of warm connections. With fetch, every overlapping request may open a new
// connection, and at a few hundred edits per second the generator collapses long before the server does.
const agent = new Agent({ keepAlive: true, maxSockets: 64 })
const postOp = (boardId: string, op: Op) =>
  new Promise<OpResult>((resolve, reject) => {
    const req = request(`${base}/api/boards/${boardId}/ops`, {
      method: 'POST',
      agent,
      headers: { 'content-type': 'application/json', cookie },
    })
    req.on('error', reject)
    req.on('response', (res) => {
      let body = ''
      res.setEncoding('utf8').on('data', (chunk) => (body += chunk))
      res.on('end', () => (res.statusCode === 200 ? resolve(JSON.parse(body).results[0]) : reject(new Error(`HTTP ${res.statusCode}`))))
    })
    req.end(JSON.stringify({ ops: [op] }))
  })

const send = async (client: (typeof fleet)[number], op: Op, at: number, measured: boolean) => {
  if (measured) due.set(op.id, { at, author: client.index })
  try {
    const result = await postOp(client.boardId, op)
    if (result.status !== 'applied') fail(result.code)
    if (measured) accepted.push(performance.now() - at)
  } catch (error) {
    fail((error as Error).message)
  }
}

await Promise.all(
  fleet.map(
    (client) =>
      new Promise<void>((resolve, reject) => {
        client.close = client.transport.open(0, {
          onEvent(event) {
            if (event.type === 'ready') resolve()
            if (event.type !== 'ops') return
            const now = performance.now()
            for (const op of event.ops) {
              if (op.seq !== client.seq + 1) gaps++
              client.seq = op.seq
              const sent = due.get(op.id)
              if (sent && sent.author !== client.index) delivered.push(now - sent.at)
            }
          },
          onClose: (error) => reject(error ?? new Error('stream closed')),
        })
      }),
  ),
)
const color = 'yellow'
await Promise.all(
  fleet.map((c) => send(c, { id: randomUUID(), kind: 'add', noteId: c.noteId, pos: { x: 0, y: 0 }, text: '', color }, 0, false)),
)

console.log(`${clients} clients on ${boards} boards, ${rate} edits/s each, ${seconds} s, against ${base}\n`)
const perClient = Math.round(rate * seconds)
const start = performance.now() + 200
const loopBefore = performance.eventLoopUtilization()
await Promise.all(
  fleet.map(async (client) => {
    const inFlight: Promise<void>[] = []
    for (let i = 0; i < perClient; i++) {
      // Spread the clients evenly over the interval instead of firing all at once.
      const at = start + ((i + client.index / clients) * 1000) / rate
      await sleep(Math.max(0, at - performance.now()))
      const op: Op = { id: randomUUID(), kind: 'set', noteId: client.noteId, fields: { pos: { x: i % 2000, y: client.index % 1000 } } }
      inFlight.push(send(client, op, at, true))
    }
    await Promise.all(inFlight)
  }),
)
const elapsed = (performance.now() - start) / 1000
const busy = performance.eventLoopUtilization(loopBefore).utilization

const sizes = new Map<string, number>()
for (const c of fleet) sizes.set(c.boardId, (sizes.get(c.boardId) ?? 0) + 1)
const expected = fleet.reduce((sum, c) => sum + perClient * (sizes.get(c.boardId)! - 1), 0)
for (const end = performance.now() + 5_000; delivered.length < expected && performance.now() < end; ) await sleep(20)

console.log(`${''.padEnd(28)}${['p50', 'p95', 'p99', 'max'].map((h) => h.padStart(11)).join('')}`)
console.log(row('accepted (POST answered)', accepted))
console.log(row('delivered (other screens)', delivered))
console.log(`\nops accepted     ${accepted.length}  (${(accepted.length / elapsed).toFixed(0)}/s)`)
console.log(`deliveries       ${delivered.length} of ${expected} expected  (${(delivered.length / elapsed).toFixed(0)}/s)`)
console.log(`errors ${errors.size ? JSON.stringify(Object.fromEntries(errors)) : 0}, seq gaps ${gaps}`)
// Near 100% this script is the bottleneck, and the latencies above say nothing about the server.
console.log(`load generator busy ${(busy * 100).toFixed(0)}% of the time`)

for (const client of fleet) client.close()
await own?.stop()
process.exit(errors.size || gaps || delivered.length !== expected ? 1 : 0)
