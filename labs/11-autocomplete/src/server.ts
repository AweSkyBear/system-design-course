import { createServer } from 'node:http'
import type { Server, ServerResponse } from 'node:http'
import { readFile } from 'node:fs/promises'
import { stripTypeScriptTypes } from 'node:module'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { normalizeQuery } from './combobox.ts'
import { prng, products } from './dataset.ts'
import { PrefixIndex } from './prefix-index.ts'

const root = join(import.meta.dirname, '..')
const types: Record<string, string> = { html: 'text/html', css: 'text/css', js: 'text/javascript', ts: 'text/javascript' }
const MAX_QUERY = 100

export function createApp(log: (line: string) => void = () => {}): Server {
  const index = new PrefixIndex(products())
  const random = prng(7)

  return createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? '/', 'http://localhost')
      if (url.pathname !== '/api/suggest') return serveFile(url.pathname, res)

      const query = normalizeQuery(url.searchParams.get('q') ?? '')
      if (query.length > MAX_QUERY) return json(res, 400, { error: 'query too long' })

      // Injected trouble, chosen per request: fixed latency, plus 0..jitter, and a chance of failure.
      const num = (name: string) => Math.max(0, Number(req.headers[name]) || 0)
      const wait = Math.min(10_000, Math.round(num('x-lab-latency') + num('x-lab-jitter') * random()))
      const fails = random() * 100 < num('x-lab-fail-percent')
      const gone = new AbortController()
      res.on('close', () => gone.abort())
      try {
        await sleep(wait, undefined, { signal: gone.signal })
      } catch {
        return log(`"${query}" aborted by the client, no search done`)
      }
      if (fails) {
        log(`"${query}" 503 after ${wait} ms`)
        return json(res, 503, { error: 'injected failure' })
      }
      const started = performance.now()
      const items = index.search(query).map(({ id, label }) => ({ id, label }))
      log(`"${query}" ${items.length} results, waited ${wait} ms, searched ${(performance.now() - started).toFixed(2)} ms`)
      json(res, 200, { query, items })
    })().catch((e: unknown) => {
      console.error(e)
      if (!res.headersSent) json(res, 500, { error: 'internal error' })
    })
  })
}

async function serveFile(path: string, res: ServerResponse) {
  const name = path === '/' ? 'index.html' : path.slice(1)
  // Only flat names from two folders: no way to walk up the tree.
  const file = /^src\/[\w-]+\.ts$/.test(name) ? join(root, name) : /^[\w-]+\.(html|js|css)$/.test(name) ? join(root, 'public', name) : undefined
  const text = file && (await readFile(file, 'utf8').catch(() => undefined))
  if (!file || text === undefined) return json(res, 404, { error: 'not found' })
  res.writeHead(200, { 'content-type': `${types[file.split('.').pop()!]}; charset=utf-8`, 'cache-control': 'no-store' })
  res.end(file.endsWith('.ts') ? stripTypeScriptTypes(text) : text)
}

function json(res: ServerResponse, status: number, value: unknown) {
  // no-store keeps the browser's HTTP cache out of the experiment. In production this endpoint
  // would say something like `public, max-age=60`, so that a CDN can answer the popular prefixes.
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
  res.end(JSON.stringify(value))
}

if (import.meta.main) {
  const port = Number(process.env.PORT ?? 3000)
  createApp(console.log).listen(port, '127.0.0.1', () => console.log(`Autocomplete lab: http://localhost:${port}`))
}
