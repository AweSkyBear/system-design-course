// Small HTTP helpers: errors as problem+json, bounded JSON bodies, cookies, static files.
import { readFile } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { stripTypeScriptTypes } from 'node:module'
import { extname, join } from 'node:path'

export class HttpError extends Error {
  status: number
  code: string
  constructor(status: number, code: string, detail: string) {
    super(detail)
    this.status = status
    this.code = code
  }
}

export function sendJson(res: ServerResponse, status: number, body: unknown, type = 'application/json') {
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' }).end(JSON.stringify(body))
}

export function sendProblem(res: ServerResponse, error: unknown) {
  const known = error instanceof HttpError
  if (!known) console.error(error)
  if (res.headersSent) return void res.destroy()
  const { status, code, message } = known ? error : { status: 500, code: 'internal', message: 'Internal error' }
  sendJson(res, status, { title: message, status, code }, 'application/problem+json')
}

export async function readJson(req: IncomingMessage, limit = 512 * 1024): Promise<Record<string, unknown>> {
  if (!req.headers['content-type']?.startsWith('application/json')) {
    throw new HttpError(415, 'unsupported_media_type', 'Send application/json')
  }
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length
    if (size > limit) throw new HttpError(413, 'too_large', `Body exceeds ${limit} bytes`)
    chunks.push(chunk)
  }
  let value: unknown
  try {
    value = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new HttpError(400, 'bad_json', 'Body is not valid JSON')
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new HttpError(400, 'bad_json', 'Body must be a JSON object')
  }
  return value as Record<string, unknown>
}

export function cookie(req: IncomingMessage, name: string): string | undefined {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const [key, value] = part.trim().split('=')
    if (key === name) return value
  }
  return undefined
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
}
const PUBLIC = join(import.meta.dirname, '..', 'public')
const SHARED = join(import.meta.dirname, 'shared')

/** `/shared/*.ts` is the same source the server runs, with the types stripped. No build step, no copies. */
export async function sendStatic(res: ServerResponse, pathname: string): Promise<boolean> {
  const match = /^\/(shared\/)?([\w-]+\.\w+)$/.exec(pathname === '/' ? '/index.html' : pathname)
  if (!match) return false
  const [, shared, file] = match as unknown as [string, string | undefined, string]
  let body: string
  try {
    body = await readFile(join(shared ? SHARED : PUBLIC, file), 'utf8')
  } catch {
    return false
  }
  if (shared) body = stripTypeScriptTypes(body)
  const type = shared ? TYPES['.js'] : TYPES[extname(file)]
  if (!type) return false
  res
    .writeHead(200, {
      'content-type': type,
      'cache-control': 'no-cache',
      'content-security-policy': "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
      'x-content-type-options': 'nosniff',
    })
    .end(body)
  return true
}
