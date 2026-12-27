import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { stripTypeScriptTypes } from 'node:module'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'

const ROOT = join(import.meta.dirname, '..')
const MODULES = ['app', 'data', 'offsets', 'virtual'] // the only sources the browser may load

export async function startServer(port = 0) {
  const server = createServer(async (req, res) => {
    const send = (status: number, type: string, body: string) =>
      res.writeHead(status, { 'content-type': `${type}; charset=utf-8`, 'cache-control': 'no-store' }).end(body)
    try {
      const path = (req.url ?? '/').split('?')[0]!
      const name = /^\/src\/([a-z]+)\.ts$/.exec(path)?.[1]
      if (path === '/') send(200, 'text/html', await readFile(join(ROOT, 'public', 'index.html'), 'utf8'))
      else if (name && MODULES.includes(name))
        send(200, 'text/javascript', stripTypeScriptTypes(await readFile(join(ROOT, 'src', `${name}.ts`), 'utf8')))
      else send(404, 'text/plain', 'not found')
    } catch (e) {
      console.error(e)
      if (!res.headersSent) send(500, 'text/plain', 'internal error')
    }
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
