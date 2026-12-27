// HTTP in front of BoardService and Hub: routing, sessions, roles. No board logic lives here.
import { randomBytes, randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { BoardService, hasUsableIds } from './board-service.ts'
import { HttpError, cookie, readJson, sendJson, sendProblem, sendStatic } from './http.ts'
import { Hub } from './hub.ts'
import type { HubOptions, Sink } from './hub.ts'
import type { Pos } from './shared/ops.ts'
import { canEdit } from './shared/protocol.ts'
import type { Role } from './shared/protocol.ts'
import { formatSse } from './shared/sse.ts'
import { LIMITS, isId } from './shared/validate.ts'
import type { Storage, User } from './storage/types.ts'

const SESSION_DAYS = 7
const MAX_BUFFERED_BYTES = 1024 * 1024 // a reader this far behind is cheaper to disconnect and resume

export interface AppOptions extends HubOptions {
  snapshotEvery?: number
  secureCookies?: boolean
}

export function createApp(storage: Storage, options: AppOptions = {}) {
  const hub = new Hub(storage, options)
  const boards = new BoardService(storage, {
    snapshotEvery: options.snapshotEvery,
    publish: (boardId, ops) => hub.publish(boardId, ops),
  })
  const heartbeat = setInterval(() => hub.heartbeat(), hub.heartbeatMs)

  const server = createServer((req, res) => {
    handle(req, res).catch((error) => sendProblem(res, error))
  })

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? '/', 'http://localhost')
    const parts = url.pathname.split('/').filter(Boolean)
    const method = req.method ?? 'GET'
    if (parts[0] !== 'api') {
      if (method === 'GET' && (await sendStatic(res, url.pathname))) return
      throw new HttpError(404, 'not_found', 'Not found')
    }
    // CSRF: SameSite=Lax plus "browsers tell us where a request comes from". Non-browsers omit the header.
    const site = req.headers['sec-fetch-site']
    if (method !== 'GET' && site && site !== 'same-origin') {
      throw new HttpError(403, 'cross_site', 'Cross-site request refused')
    }
    const route = `${method} ${parts.slice(1).map((p, i) => (i === 1 || i === 3 ? ':id' : p)).join('/')}`

    // --- Session ---
    if (route === 'GET users') return sendJson(res, 200, storage.users())
    if (route === 'POST session') return signIn(req, res)
    const sessionId = cookie(req, 'sid') ?? ''
    const user = storage.sessionUser(sessionId, Date.now())
    if (!user) throw new HttpError(401, 'signed_out', 'Sign in first')
    if (route === 'GET session') return sendJson(res, 200, user)
    if (route === 'DELETE session') {
      storage.deleteSession(sessionId)
      hub.endSession(sessionId) // an open stream must not outlive the session that opened it
      res.setHeader('set-cookie', sessionCookie('', 0))
      return sendJson(res, 200, {})
    }

    // --- Boards ---
    if (route === 'GET boards') return sendJson(res, 200, storage.boardsOf(user.id))
    if (route === 'POST boards') {
      const { title } = await readJson(req)
      if (typeof title !== 'string' || !title.trim() || title.length > 100) {
        throw new HttpError(422, 'invalid_title', 'A title of 1 to 100 characters is required')
      }
      const id = randomUUID()
      storage.transaction(() => {
        storage.createBoard(id, title.trim())
        storage.setRole(id, user.id, 'owner')
      })
      return sendJson(res, 201, { id, title: title.trim(), role: 'owner' })
    }

    const boardId = parts[2]
    const role = boardId ? storage.role(boardId, user.id) : undefined
    // Same answer for "does not exist" and "not yours", so ids cannot be probed.
    if (!boardId || !role) throw new HttpError(404, 'not_found', 'No such board')

    switch (route) {
      case 'GET boards/:id': {
        const { seq, notes } = boards.current(boardId)
        const title = storage.board(boardId)!.title
        return sendJson(res, 200, { id: boardId, title, role, seq, notes: [...notes.values()] })
      }
      case 'GET boards/:id/ops': {
        const after = parseSeq(url.searchParams.get('after') ?? '0')
        const ops = storage.opsAfter(boardId, after, 500)
        return sendJson(res, 200, { ops, headSeq: storage.board(boardId)!.headSeq })
      }
      case 'POST boards/:id/ops': {
        const { ops } = await readJson(req)
        if (!Array.isArray(ops) || !ops.length || ops.length > LIMITS.opsPerBatch || !hasUsableIds(ops)) {
          throw new HttpError(400, 'bad_batch', `Send 1 to ${LIMITS.opsPerBatch} ops, each with an id`)
        }
        // 200 means "processed": viewers get one `forbidden` result per op, like any other rejection.
        return sendJson(res, 200, { results: boards.submit(boardId, user.id, ops) })
      }
      case 'GET boards/:id/events':
        return openStream(req, res, url, { boardId, role, user, sessionId })
      case 'POST boards/:id/presence': {
        const { clientId, cursor } = await readJson(req, 1024)
        if (!canEdit(role)) throw new HttpError(403, 'forbidden', 'Viewers do not share a cursor')
        if (!isId(clientId) || !isCursor(cursor)) throw new HttpError(400, 'bad_presence', 'Bad clientId or cursor')
        if (!hub.moveCursor(boardId, clientId, user.id, cursor && { x: cursor.x, y: cursor.y })) {
          throw new HttpError(409, 'not_connected', 'Open the event stream first')
        }
        return void res.writeHead(204).end()
      }
      case 'GET boards/:id/members':
        return sendJson(res, 200, storage.members(boardId))
      case 'PUT boards/:id/members/:id':
      case 'DELETE boards/:id/members/:id': {
        const target = parts[4]!
        const next = method === 'DELETE' ? undefined : (await readJson(req)).role
        if (storage.role(boardId, user.id) !== 'owner') throw new HttpError(403, 'forbidden', 'Only owners manage members')
        if (target === user.id) throw new HttpError(409, 'own_role', 'Owners cannot change their own role')
        if (!storage.user(target)) throw new HttpError(404, 'not_found', 'No such user')
        if (method === 'PUT' && next !== 'editor' && next !== 'viewer') {
          throw new HttpError(422, 'invalid_role', 'Role must be editor or viewer')
        }
        storage.setRole(boardId, target, next as Role | undefined)
        hub.roleChanged(boardId, target, next as Role | undefined)
        return sendJson(res, 200, storage.members(boardId))
      }
    }
    throw new HttpError(404, 'not_found', 'Not found')
  }

  const sessionCookie = (value: string, maxAge: number) =>
    `sid=${value}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}${options.secureCookies ? '; Secure' : ''}`

  /** Demo sign-in: pick a name, no password. The session around it is the real thing. */
  async function signIn(req: IncomingMessage, res: ServerResponse) {
    const { userId } = await readJson(req)
    const user = typeof userId === 'string' ? storage.user(userId) : undefined
    if (!user) throw new HttpError(422, 'unknown_user', 'No such demo user')
    const id = randomBytes(32).toString('base64url')
    storage.createSession(id, user.id, Date.now() + SESSION_DAYS * 86_400_000)
    res.setHeader('set-cookie', sessionCookie(id, SESSION_DAYS * 86_400))
    sendJson(res, 200, user)
  }

  function openStream(
    req: IncomingMessage,
    res: ServerResponse,
    url: URL,
    who: { boardId: string; role: Role; user: User; sessionId: string },
  ) {
    const clientId = url.searchParams.get('client')
    if (!isId(clientId)) throw new HttpError(400, 'bad_client', 'Pass ?client=<id>')
    // The header wins: a native EventSource reconnects to its original URL, where `after` is stale.
    const after = parseSeq(String(req.headers['last-event-id'] ?? url.searchParams.get('after') ?? '0'))
    const refusal = hub.refusal(who.boardId, clientId, who.user.id, who.role)
    if (refusal === 'client_taken') throw new HttpError(409, refusal, 'Client id is in use')
    if (refusal) throw new HttpError(429, refusal, 'Too many people on this board')

    res.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache, no-transform',
      'x-accel-buffering': 'no', // ask nginx-style proxies not to buffer
    })
    res.socket?.setNoDelay(true)
    const sink: Sink = {
      send({ type, ...data }, id) {
        if (res.destroyed || res.writableEnded) return
        if (res.writableLength > MAX_BUFFERED_BYTES) return void res.destroy() // slow consumer
        res.write(formatSse(type, data, id))
      },
      end: () => void res.end(),
    }
    const disconnect = hub.connect({ ...who, clientId, after, sink })
    res.on('close', disconnect)
  }

  return {
    server,
    hub,
    boards,
    /** Resolves with the port. */
    listen: (port = 0, host = '127.0.0.1') =>
      new Promise<number>((resolve, reject) => {
        server.once('error', reject)
        server.listen(port, host, () => {
          const address = server.address()
          resolve(typeof address === 'object' && address ? address.port : port)
        })
      }),
    async close() {
      clearInterval(heartbeat)
      hub.closeAll() // streams never finish on their own, so server.close() alone would wait forever
      await new Promise<void>((resolve) => {
        server.close(() => resolve())
        server.closeIdleConnections()
        setTimeout(() => server.closeAllConnections(), 1_000).unref()
      })
      storage.close()
    },
  }
}

function parseSeq(value: string): number {
  if (!/^\d{1,15}$/.test(value)) throw new HttpError(400, 'bad_seq', 'Sequence numbers are non-negative integers')
  return Number(value)
}

function isCursor(value: unknown): value is Pos | null {
  if (value === null) return true
  const pos = value as Partial<Pos> | undefined
  return Number.isFinite(pos?.x) && Number.isFinite(pos?.y)
}
