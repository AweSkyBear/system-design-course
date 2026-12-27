// Three HTTP servers on three origins: the shell, and one per team. They share a process only so
// that one command starts them. "down" really closes the team's port.
import { createServer } from 'node:http'
import type { IncomingMessage, RequestListener, Server, ServerResponse } from 'node:http'
import { readFile } from 'node:fs/promises'
import { stripTypeScriptTypes } from 'node:module'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import type { RemoteEntry } from './manifest.ts'

const SRC = import.meta.dirname
const PUBLIC = join(SRC, '..', 'public')
const HOST = '127.0.0.1'

export const MODES = ['up', 'slow', 'down', 'crash', 'skew'] as const
export type Mode = (typeof MODES)[number]
type Release = Omit<RemoteEntry, 'name' | 'entry'>

const RELEASES: Record<string, Release> = {
  boards: { title: 'Boards', version: '1.4.0', contracts: ['1.1'] },
  activity: { title: 'Activity', version: '2.1.0', contracts: ['1.2'] },
}
const SHELL_MODULES = ['shell', 'bus', 'contract', 'loader', 'manifest']

const send = (res: ServerResponse, status: number, type: string, body: string) =>
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' }).end(body)

/** TypeScript in, JavaScript out. Import specifiers keep their .ts ending, so we serve .ts URLs. */
const script = async (res: ServerResponse, file: string) =>
  send(res, 200, 'text/javascript; charset=utf-8', stripTypeScriptTypes(await readFile(file, 'utf8')))

const listen = (server: Server, port: number) =>
  new Promise<number>((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, HOST, () => {
      server.off('error', reject)
      resolve((server.address() as AddressInfo).port)
    })
  })

const close = (server: Server) =>
  new Promise<void>((resolve) => {
    server.close(() => resolve())
    server.closeAllConnections()
  })

const guard = (fn: (req: IncomingMessage, res: ServerResponse) => Promise<unknown>): RequestListener => (req, res) => {
  fn(req, res).catch((e) => {
    console.error(e)
    if (!res.headersSent) send(res, 500, 'text/plain', 'internal error')
  })
}

class RemoteHost {
  name: string
  release: Release
  mode: Mode = 'up'
  port = 0
  #server: Server | undefined
  #slowMs: number
  #timers = new Set<NodeJS.Timeout>()

  constructor(name: string, release: Release, slowMs: number) {
    this.name = name
    this.release = release
    this.#slowMs = slowMs
  }

  get origin() {
    return `http://${HOST}:${this.port}`
  }

  /** What the deployment pipeline would publish for this team. */
  get entry(): RemoteEntry {
    const { title, version, contracts } = this.release
    const r = this.mode === 'crash' ? { version: '9.0.0', contracts } : this.mode === 'skew' ? { version: '3.0.0', contracts: ['2.0'] } : { version, contracts }
    return { name: this.name, title, ...r, entry: `${this.origin}/${this.name}/${r.version}/entry.js` }
  }

  async start(port: number) {
    this.#server = createServer(guard((req, res) => this.#handle(req, res)))
    this.port = await listen(this.#server, port)
  }

  async stop() {
    const s = this.#server
    this.#server = undefined
    for (const t of this.#timers) clearTimeout(t)
    this.#timers.clear()
    if (s) await close(s)
  }

  async setMode(mode: Mode) {
    this.mode = mode
    if (mode === 'down') await this.stop()
    else if (!this.#server) await this.start(this.port)
  }

  async #handle(req: IncomingMessage, res: ServerResponse) {
    // import() of a cross-origin module is always a CORS request: without this header it fails.
    res.setHeader('access-control-allow-origin', '*')
    if (this.mode === 'slow') await new Promise<void>((r) => this.#timers.add(setTimeout(r, this.#slowMs)))
    const { pathname } = new URL(req.url ?? '/', this.origin) // ignore the query: cache-busting must work
    if (pathname !== new URL(this.entry.entry).pathname) return send(res, 404, 'text/plain', 'not found')
    const file = this.mode === 'crash' ? 'broken' : this.name
    return script(res, join(SRC, 'remotes', `${file}.ts`))
  }
}

export async function startSystem({ port = 0, slowMs = 8000 }: { port?: number; slowMs?: number } = {}) {
  const remotes = new Map(Object.entries(RELEASES).map(([n, r]) => [n, new RemoteHost(n, r, slowMs)]))
  let next = port
  for (const r of remotes.values()) await r.start(port ? ++next : 0)

  const shell = createServer(
    guard(async (req, res) => {
      const { pathname } = new URL(req.url ?? '/', 'http://shell')
      const all = [...remotes.values()]
      if (req.method === 'GET') {
        if (pathname === '/') return send(res, 200, 'text/html; charset=utf-8', await readFile(join(PUBLIC, 'index.html'), 'utf8'))
        if (pathname === '/manifest.json')
          return send(res, 200, 'application/json', JSON.stringify({ remotes: all.map((r) => r.entry) }, null, 2))
        if (pathname === '/dev/config') {
          const modes = Object.fromEntries(all.map((r) => [r.name, r.mode]))
          return send(res, 200, 'application/json', JSON.stringify({ allowedOrigins: all.map((r) => r.origin), modes: MODES, remotes: modes }))
        }
        const name = /^\/src\/([a-z]+)\.ts$/.exec(pathname)?.[1]
        if (name && SHELL_MODULES.includes(name)) return script(res, join(SRC, `${name}.ts`))
      }
      // Development only: play the part of the team that deploys or breaks a remote.
      const [, name = '', mode = ''] = /^\/dev\/remotes\/([a-z]+)\/([a-z]+)$/.exec(pathname) ?? []
      const remote = remotes.get(name)
      if (req.method === 'POST' && remote && MODES.includes(mode as Mode)) {
        const { origin, host } = req.headers
        if (origin && new URL(origin).host !== host) return send(res, 403, 'text/plain', 'cross-origin')
        await remote.setMode(mode as Mode)
        return send(res, 200, 'application/json', JSON.stringify({ [name]: mode }) + '\n')
      }
      return send(res, 404, 'text/plain', 'not found')
    }),
  )
  const shellPort = await listen(shell, port)

  return {
    shellUrl: `http://${HOST}:${shellPort}`,
    remoteUrls: Object.fromEntries([...remotes].map(([n, r]) => [n, r.origin])),
    close: async () => {
      await Promise.all([close(shell), ...[...remotes.values()].map((r) => r.stop())])
    },
  }
}
