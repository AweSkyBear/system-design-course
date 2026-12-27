import { createServer } from 'node:http'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { readFile } from 'node:fs/promises'
import { stripTypeScriptTypes } from 'node:module'
import { realClock } from './clock.ts'
import { FAULTS, MockModel } from './model.ts'
import type { Fault, Message } from './model.ts'
import { GatewayError, ModelGateway } from './gateway.ts'
import type { GatewayConfig } from './gateway.ts'

const root = new URL('../', import.meta.url)
const files: Record<string, [path: string, type: string]> = {
  '/': ['public/index.html', 'text/html'],
  '/styles.css': ['public/styles.css', 'text/css'],
  '/app.js': ['public/app.js', 'text/javascript'],
  '/markdown.js': ['src/markdown.ts', 'text/javascript'],
}

export async function startServer(gateway: ModelGateway, mocks: MockModel[], port = 0, heartbeatMs = 15_000) {
  const server = createServer((req, res) => {
    handle(gateway, mocks, heartbeatMs, req, res).catch((error: unknown) => {
      if (res.headersSent) return res.destroy()
      const known = error instanceof GatewayError
      if (!known) console.error(error)
      const status = known ? error.status : 500
      if (known && error.retryAfterMs) res.setHeader('retry-after', Math.ceil(error.retryAfterMs / 1000))
      res.writeHead(status, { 'content-type': 'application/problem+json' })
      res.end(JSON.stringify({ type: known ? error.code : 'internal', title: known ? error.message : 'Internal error', status }))
    })
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', resolve)
  })
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve())
        server.closeAllConnections()
      }),
  }
}

async function handle(gateway: ModelGateway, mocks: MockModel[], heartbeatMs: number, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? '/', 'http://localhost')
  const file = req.method === 'GET' ? files[url.pathname] : undefined
  if (file) {
    const source = await readFile(new URL(file[0], root), 'utf8')
    res.writeHead(200, {
      'content-type': `${file[1]}; charset=utf-8`,
      'cache-control': 'no-store',
      // Second line of defence if the renderer ever has a bug: no inline script, no foreign images.
      'content-security-policy': "default-src 'self'; img-src 'self'; base-uri 'none'; form-action 'self'",
    })
    return void res.end(file[0].endsWith('.ts') ? stripTypeScriptTypes(source) : source)
  }

  const json = (status: number, body: unknown): void => {
    res.writeHead(status, { 'content-type': 'application/json' })
    res.end(JSON.stringify(body))
  }
  const [, kind, id = '', action] = url.pathname.split('/')
  const route = `${req.method} ${kind}/${action ?? ''}`

  if (route === 'POST session/') {
    // Demo login. A real session cookie holds a random id that maps to a user on the server.
    const { user } = (await readJson(req)) as { user?: unknown }
    if (user !== 'alice' && user !== 'bob') throw new GatewayError(422, 'unknown-user', 'Unknown user')
    res.setHeader('set-cookie', `user=${user}; HttpOnly; SameSite=Strict; Path=/`)
    return json(200, { user })
  }
  const userId = /(?:^|;\s*)user=(alice|bob)(?:;|$)/.exec(req.headers.cookie ?? '')?.[1]
  if (!userId) throw new GatewayError(401, 'signed-out', 'Sign in first')

  if (route === 'POST runs/') {
    const body = (await readJson(req)) as { messages?: unknown; requestId?: unknown; fresh?: unknown }
    if (typeof body.requestId !== 'string') throw new GatewayError(422, 'invalid', 'requestId is required')
    const run = gateway.start(userId, { messages: parseMessages(body.messages), requestId: body.requestId, fresh: body.fresh === true })
    return json(201, { runId: run.id })
  }
  if (route === 'GET runs/events') return streamRun(gateway, id, userId, heartbeatMs, req, res)
  if (route === 'POST runs/cancel') {
    gateway.cancel(id, userId)
    return json(202, {})
  }
  if (route === 'GET usage/')
    return json(200, {
      remaining: gateway.budget.remaining(userId),
      limit: gateway.budget.limit,
      faults: Object.fromEntries(mocks.map((m) => [m.name, m.fault])),
      runs: gateway.ledger.filter((r) => r.userId === userId).slice(-10).reverse(),
    })
  if (route === 'POST faults/') {
    const { model, fault } = (await readJson(req)) as { model?: unknown; fault?: unknown }
    const mock = mocks.find((m) => m.name === model)
    if (!mock || !FAULTS.includes(fault as Fault)) throw new GatewayError(422, 'invalid', 'Unknown model or fault')
    mock.fault = fault as Fault
    return json(200, { model, fault })
  }
  throw new GatewayError(404, 'not-found', 'Not found')
}

function streamRun(gateway: ModelGateway, runId: string, userId: string, heartbeatMs: number, req: IncomingMessage, res: ServerResponse): void {
  const run = gateway.find(runId, userId)
  const header = req.headers['last-event-id']
  const last = typeof header === 'string' && /^\d+$/.test(header) ? Number(header) : 0
  // 204 tells EventSource to stop reconnecting: this client already has the whole run.
  if (run.finished && last >= run.events.length) return void res.writeHead(204).end()

  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache, no-transform', 'x-accel-buffering': 'no' })
  res.flushHeaders()
  const heartbeat = setInterval(() => res.write(': keep-alive\n\n'), heartbeatMs) // models can think for a long time
  const unsubscribe = gateway.subscribe(runId, userId, last, ({ id, type, ...data }) => {
    res.write(`id: ${id}\nevent: ${type}\ndata: ${JSON.stringify(data)}\n\n`)
    if (type === 'done') res.end()
  })
  res.on('close', () => {
    clearInterval(heartbeat)
    unsubscribe()
  })
}

/** Only user and assistant turns: a client must not be able to add system messages. */
function parseMessages(input: unknown): Message[] {
  const ok =
    Array.isArray(input) &&
    input.length > 0 &&
    input.every((m) => (m?.role === 'user' || m?.role === 'assistant') && typeof m.content === 'string' && m.content.trim())
  if (!ok || input.at(-1).role !== 'user') throw new GatewayError(422, 'invalid', 'messages must end with a user message')
  return input.map((m) => ({ role: m.role, content: m.content }))
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  // Requiring JSON forces a CORS preflight, so other sites cannot post with a plain form.
  if (!req.headers['content-type']?.startsWith('application/json')) throw new GatewayError(415, 'invalid', 'Send JSON')
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length
    if (size > 128 * 1024) throw new GatewayError(413, 'too-long', 'Body too large')
    chunks.push(chunk)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) ?? {}
  } catch {
    throw new GatewayError(400, 'invalid', 'Invalid JSON')
  }
}

export function defaultConfig(clock = realClock): { config: GatewayConfig; large: MockModel; small: MockModel } {
  const large = new MockModel('mock-large', clock, { firstTokenMs: 600, tokenMs: 25 })
  const small = new MockModel('mock-small', clock, { firstTokenMs: 250, tokenMs: 12 })
  return {
    large,
    small,
    config: {
      clock,
      models: [
        { model: large, price: { input: 4, output: 20 }, attempts: 2 },
        { model: small, price: { input: 0.5, output: 2 }, attempts: 1 },
      ],
      systemPrompt: 'You are a helpful assistant. Answer briefly.',
      policyVersion: 'v1',
      dailyTokens: 5000,
      maxOutputTokens: 300,
      maxInputTokens: 4000,
      firstTokenTimeoutMs: 2000,
      retryDelayMs: 200, // add jitter when many clients can fail together
      graceMs: 5000,
      retentionMs: 5 * 60_000,
    },
  }
}

if (import.meta.main) {
  const { config, large, small } = defaultConfig()
  const { url } = await startServer(new ModelGateway(config), [large, small], Number(process.env.PORT ?? 3000))
  console.log(`Open ${url}`)
}
