import { createServer } from 'node:http'
import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { readFile } from 'node:fs/promises'
import { stripTypeScriptTypes } from 'node:module'
import { Bus } from './bus.ts'
import { BoardStore } from './store.ts'
import { Gateway } from './gateway.ts'
import type { GatewayOptions, Sink } from './gateway.ts'
import type { Cursor, Op } from './types.ts'

const root = new URL('../', import.meta.url)
const files: Record<string, [path: string, type: string]> = {
  '/': ['public/index.html', 'text/html'],
  '/styles.css': ['public/styles.css', 'text/css'],
  '/app.js': ['public/app.js', 'text/javascript'],
  '/client.js': ['src/client.ts', 'text/javascript'],
}

export interface Instance {
  gateway: Gateway
  url: string
  close(): Promise<void>
}

export interface InstanceOptions extends Partial<GatewayOptions> {
  port?: number
  heartbeatMs?: number
  /** Base URLs of all instances, shown to the page. */
  peers?: string[]
}

export async function startInstance(name: string, store: BoardStore, options: InstanceOptions = {}): Promise<Instance> {
  const { port = 0, heartbeatMs = 15_000, peers = [], ...gatewayOptions } = options
  const gateway = new Gateway(name, store, gatewayOptions)
  const server: Server = createServer((req, res) => {
    handle(gateway, peers, req, res).catch((error: unknown) => {
      if (res.headersSent) return res.destroy()
      const status = error instanceof HttpError ? error.status : 500
      res.writeHead(status, { 'content-type': 'application/problem+json' })
      res.end(JSON.stringify({ title: error instanceof HttpError ? error.message : 'Internal error', status }))
    })
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', resolve)
  })
  const timer = setInterval(() => gateway.heartbeat(), heartbeatMs)
  return {
    gateway,
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: () =>
      new Promise((resolve) => {
        clearInterval(timer)
        for (const c of [...gateway.connections()]) gateway.disconnect(c)
        server.close(() => resolve())
        server.closeAllConnections()
      }),
  }
}

class HttpError extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

async function handle(gateway: Gateway, peers: string[], req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? '/', 'http://localhost')
  // The page on instance A also talks to instance B, which is another origin. Fine for a local lab only.
  res.setHeader('access-control-allow-origin', '*')
  res.setHeader('access-control-allow-headers', 'content-type')
  if (req.method === 'OPTIONS') return void res.writeHead(204).end()

  const file = req.method === 'GET' ? files[url.pathname] : undefined
  if (file) {
    const source = await readFile(new URL(file[0], root), 'utf8')
    res.writeHead(200, { 'content-type': `${file[1]}; charset=utf-8`, 'cache-control': 'no-store' })
    return void res.end(file[0].endsWith('.ts') ? stripTypeScriptTypes(source) : source)
  }

  const json = (status: number, body: unknown): void => {
    res.writeHead(status, { 'content-type': 'application/json' })
    res.end(JSON.stringify(body))
  }
  const [, kind, id = '', action] = url.pathname.split('/')
  const route = `${req.method} ${kind}/${action ?? ''}`

  if (route === 'GET peers/') return json(200, peers)
  if (route === 'GET stats/') return json(200, gateway.summary())
  if (route === 'GET boards/events') return openStream(gateway, id, url, req, res)
  if (route === 'POST boards/ops') {
    const { op, duplicate } = gateway.store.append(id, parseOp(await readJson(req)))
    return json(duplicate ? 200 : 201, { seq: op.seq, duplicate })
  }
  if (route === 'POST boards/cursor') {
    const body = (await readJson(req)) as Cursor
    gateway.store.bus.publish(id, {
      kind: 'cursor',
      cursor: { clientId: String(body.clientId), x: Number(body.x), y: Number(body.y) },
    })
    return void res.writeHead(202).end()
  }
  if (route === 'POST clients/drop') {
    const connection = gateway.find(id)
    if (connection) gateway.disconnect(connection)
    return json(200, { dropped: Boolean(connection) })
  }
  throw new HttpError(404, 'Not found')
}

function openStream(gateway: Gateway, boardId: string, url: URL, req: IncomingMessage, res: ServerResponse): void {
  // A native EventSource reconnect sends the header. A client that reopens the stream itself uses the query.
  const raw = req.headers['last-event-id'] ?? url.searchParams.get('lastSeq')
  const lastSeq = typeof raw === 'string' && /^\d+$/.test(raw) ? Number(raw) : null

  res.writeHead(200, {
    'content-type': 'text/event-stream',
    'cache-control': 'no-cache, no-transform',
    'x-accel-buffering': 'no', // asks nginx-style proxies not to buffer the stream
    'x-gateway': gateway.name,
  })
  res.flushHeaders()
  const sink: Sink = {
    write: (chunk) => res.write(chunk),
    buffered: () => res.writableLength,
    close: () => res.destroy(),
  }
  const connection = gateway.connect(boardId, url.searchParams.get('client') ?? 'anonymous', sink, lastSeq)
  res.on('drain', () => gateway.drained(connection))
  res.on('close', () => gateway.disconnect(connection))
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length
    if (size > 64 * 1024) throw new HttpError(413, 'Body too large')
    chunks.push(chunk)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new HttpError(400, 'Invalid JSON')
  }
}

function parseOp(body: unknown): Op {
  const o = (body ?? {}) as Record<string, unknown>
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)
  if (typeof o.opId !== 'string' || typeof o.noteId !== 'string') throw new HttpError(422, 'opId and noteId are required')
  if (o.type !== 'add' && o.type !== 'update' && o.type !== 'delete') throw new HttpError(422, 'Unknown op type')
  const text = typeof o.text === 'string' ? o.text.slice(0, 500) : undefined
  return { opId: o.opId, noteId: o.noteId, type: o.type, x: num(o.x), y: num(o.y), text }
}

if (import.meta.main) {
  const port = Number(process.env.PORT ?? 3000)
  const store = new BoardStore(new Bus(), 50)
  store.append('demo', { opId: 'seed-1', type: 'add', noteId: 'n1', x: 8, y: 12, text: 'Ship resume' })
  store.append('demo', { opId: 'seed-2', type: 'add', noteId: 'n2', x: 52, y: 45, text: 'Test the gap' })
  const peers = [port, port + 1].map((p) => `http://127.0.0.1:${p}`)
  const instances = [
    await startInstance('A', store, { port, peers, heartbeatMs: 5000 }),
    await startInstance('B', store, { port: port + 1, peers, heartbeatMs: 5000 }),
  ]
  for (const i of instances) console.log(`gateway ${i.gateway.name}  ${i.url}`)
  console.log(`\nOpen ${instances[0].url}`)
}
