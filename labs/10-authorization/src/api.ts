import { createServer } from 'node:http'
import type { IncomingMessage, Server } from 'node:http'
import type { Engine } from './engine.ts'

interface Note {
  id: string
  boardId: string
  text: string
}

/** Demo sessions. A real app creates these at login and stores only a hash of the id. */
const SESSIONS = new Map([
  ['demo-ana', 'user:ana'],
  ['demo-bo', 'user:bo'],
  ['demo-cleo', 'user:cleo'],
])

function currentUser(req: IncomingMessage): string | undefined {
  const sid = /(?:^|;\s*)sid=([^;]+)/.exec(req.headers.cookie ?? '')?.[1]
  return sid ? SESSIONS.get(sid) : undefined
}

class HttpError extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

/**
 *   GET   /boards            boards I can view
 *   GET   /boards/:id        one board with its notes
 *   PATCH /boards/:id/notes/:noteId   { text }
 *
 * `authorize: false` is the vulnerable version: it knows WHO is asking and never asks whether they MAY.
 */
export function createApi(engine: Engine, { authorize }: { authorize: boolean }): Server {
  const notes = new Map<string, Note>(
    [
      { id: 'n1', boardId: 'roadmap', text: 'Ship offline mode' },
      { id: 'n2', boardId: 'salaries', text: 'Raise Bo by 5%' },
    ].map((n) => [n.id, n]),
  )
  const boards = ['roadmap', 'salaries', 'welcome']

  function requireAccess(user: string, relation: 'viewer' | 'editor', boardId: string): void {
    if (!authorize) return
    const board = `board:${boardId}`
    if (engine.check(user, relation, board).allowed) return
    // Someone who may view the board can be told "no". For anyone else the board does not exist.
    if (relation !== 'viewer' && engine.check(user, 'viewer', board).allowed) throw new HttpError(403, 'Read-only access')
    throw new HttpError(404, 'Board not found')
  }

  async function handle(req: IncomingMessage): Promise<unknown> {
    const user = currentUser(req)
    if (!user) throw new HttpError(401, 'Sign in first')
    const path = new URL(req.url ?? '/', 'http://localhost').pathname.split('/').slice(1)
    const [root, boardId, sub, noteId] = path

    if (req.method === 'GET' && root === 'boards' && path.length === 1) {
      const visible = authorize ? engine.listObjects(user, 'viewer', 'board') : boards.map((b) => `board:${b}`)
      return { boards: visible.map((b) => b.slice('board:'.length)) }
    }
    if (root !== 'boards' || !boardId || !boards.includes(boardId)) throw new HttpError(404, 'Board not found')

    if (req.method === 'GET' && path.length === 2) {
      requireAccess(user, 'viewer', boardId)
      return { id: boardId, notes: [...notes.values()].filter((n) => n.boardId === boardId) }
    }
    if (req.method === 'PATCH' && sub === 'notes' && noteId && path.length === 4) {
      requireAccess(user, 'editor', boardId)
      const note = notes.get(noteId)
      // The check covered the board in the URL. The note must belong to that board, or the check
      // protected the wrong thing. In SQL: WHERE id = $1 AND board_id = $2.
      if (!note || (authorize && note.boardId !== boardId)) throw new HttpError(404, 'Note not found')
      const body = await readJson(req)
      if (typeof body.text !== 'string' || body.text.length > 1000) throw new HttpError(400, 'text must be a short string')
      note.text = body.text
      return note
    }
    throw new HttpError(404, 'Not found')
  }

  return createServer((req, res) => {
    handle(req).then(
      (body) => send(200, body),
      (err: unknown) =>
        err instanceof HttpError ? send(err.status, { error: err.message }) : send(500, { error: 'Internal error' }),
    )
    function send(status: number, body: unknown): void {
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'private, no-store' })
      res.end(JSON.stringify(body))
    }
  })
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  let text = ''
  for await (const chunk of req) {
    text += chunk
    if (text.length > 10_000) throw new HttpError(413, 'Body too large')
  }
  try {
    const value: unknown = JSON.parse(text)
    if (typeof value === 'object' && value !== null) return value as Record<string, unknown>
  } catch {
    // fall through to the 400 below
  }
  throw new HttpError(400, 'Expected a JSON object')
}
