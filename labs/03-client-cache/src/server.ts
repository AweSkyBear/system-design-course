import { createServer } from 'node:http'
import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import { readFile } from 'node:fs/promises'
import { stripTypeScriptTypes } from 'node:module'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { BoardServer, demoSnapshot, demoUsers } from './board-server.ts'
import type { Op } from './model.ts'

const root = join(import.meta.dirname, '..')
const types: Record<string, string> = { html: 'text/html', css: 'text/css', js: 'text/javascript', ts: 'text/javascript' }

/** Faults come from request headers, so two tabs can misbehave differently at the same time. */
type Fault = 'none' | 'before' | 'after' | 'reject'

export function createApp(): Server {
  const boards = new BoardServer()
  boards.seed(demoSnapshot())

  return createServer((req, res) => {
    handle(req, res).catch((e: unknown) => {
      if (e instanceof SyntaxError) return json(res, 400, { reason: 'invalid JSON' })
      console.error(e)
      json(res, 500, { reason: 'internal error' })
    })
  })

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? '/', 'http://localhost')
    const [, api, boardId = '', ops] = url.pathname.split('/')
    if (api !== 'boards') return serveFile(url.pathname, res)

    await sleep(Math.min(10_000, Number(req.headers['x-lab-latency']) || 0))
    const fault = (req.headers['x-lab-fault'] ?? 'none') as Fault

    if (req.method === 'GET' && !ops) {
      const snap = boards.snapshot(boardId)
      return snap ? json(res, 200, snap) : json(res, 404, { reason: 'no such board' })
    }
    if (req.method === 'GET') return json(res, 200, boards.since(boardId, Number(url.searchParams.get('after')) || 0))
    if (req.method !== 'POST') return json(res, 405, { reason: 'method not allowed' })

    const op = JSON.parse(await body(req)) as Op
    if (typeof op?.id !== 'string' || typeof op.noteId !== 'string' || op.boardId !== boardId || !['add', 'update', 'delete'].includes(op.kind))
      return json(res, 400, { reason: 'not an op' })
    if (op.kind !== 'delete' && (typeof op.fields !== 'object' || op.fields === null)) return json(res, 400, { reason: 'fields missing' })

    if (fault === 'before') return json(res, 503, { reason: '503 before the write' })
    if (fault === 'reject') return json(res, 403, { reason: 'you are a viewer on this board' })

    // A real server takes the actor from the session cookie, never from a header the page can choose.
    const actor = demoUsers[String(req.headers['x-lab-user'])] ?? demoUsers.u1!
    const result = boards.submit(op, actor)
    console.log(`${op.kind} ${op.noteId} op=${op.id.slice(0, 8)} -> ${result.ok ? `seq ${result.event.seq}${result.duplicate ? ' (duplicate, not applied again)' : ''}` : `${result.status} ${result.reason}`}`)
    if (fault === 'after') return void req.socket.destroy() // committed, but the client never learns it
    return result.ok ? json(res, 200, result) : json(res, result.status, { reason: result.reason })
  }
}

async function serveFile(path: string, res: ServerResponse) {
  const name = path === '/' ? 'index.html' : path.slice(1)
  // Only flat names from two folders: no way to walk up the tree.
  const file = /^src\/[\w-]+\.ts$/.test(name) ? join(root, name) : /^[\w-]+\.(html|js|css)$/.test(name) ? join(root, 'public', name) : undefined
  const text = file && (await readFile(file, 'utf8').catch(() => undefined))
  if (!file || text === undefined) return json(res, 404, { reason: 'not found' })
  res.writeHead(200, { 'content-type': `${types[file.split('.').pop()!]}; charset=utf-8`, 'cache-control': 'no-store' })
  res.end(file.endsWith('.ts') ? stripTypeScriptTypes(text) : text)
}

async function body(req: IncomingMessage): Promise<string> {
  let text = ''
  for await (const chunk of req) if ((text += chunk).length > 100_000) throw new SyntaxError('too large')
  return text
}

function json(res: ServerResponse, status: number, value: unknown) {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
  res.end(JSON.stringify(value))
}

if (import.meta.main) {
  const port = Number(process.env.PORT ?? 3000)
  createApp().listen(port, '127.0.0.1', () => console.log(`Client cache lab: http://localhost:${port}`))
}
