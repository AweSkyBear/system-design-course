import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import { products } from '../src/dataset.ts'
import { PrefixIndex } from '../src/prefix-index.ts'
import { createApp } from '../src/server.ts'

const all = products()
const index = new PrefixIndex(all)

test('the index agrees with a full scan', () => {
  const byRank = [...all].sort((a, b) => a.rank - b.rank)
  for (const q of ['s', 'so', 'oak', 'oak t', 'steel la', 'etag', 'warm wool whisk', 'nothing']) {
    const slow = byRank.filter((p) => {
      const text = p.label.toLowerCase().replace('é', 'e')
      return text.startsWith(q) || text.includes(` ${q}`)
    })
    assert.deepEqual(index.search(q).map((p) => p.label), slow.slice(0, 8).map((p) => p.label), q)
  }
})

test('accents and case do not matter', () => {
  assert.equal(index.search('ÉTAG')[0]!.label, index.search('etag')[0]!.label)
  assert.equal(index.search('   ').length, 0)
})

const lines: string[] = []
const app = createApp((line) => lines.push(line))
let base = ''
before(async () => {
  await new Promise<void>((r) => app.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${(app.address() as AddressInfo).port}`
})
after(() => {
  app.close()
  app.closeAllConnections()
})

test('HTTP: suggestions, failures and limits', async () => {
  const ok = (await (await fetch(`${base}/api/suggest?q=Oak%20Tab`)).json()) as { query: string; items: { label: string }[] }
  assert.equal(ok.query, 'oak tab')
  assert.equal(ok.items.length, 8)
  assert.ok(ok.items.every((i) => i.label.endsWith('Oak Table')))
  assert.equal((await fetch(`${base}/api/suggest?q=oak`, { headers: { 'x-lab-fail-percent': '100' } })).status, 503)
  assert.equal((await fetch(`${base}/api/suggest?q=${'x'.repeat(101)}`)).status, 400)
})

test('HTTP: the server stops working for a client that left', async () => {
  const aborted = fetch(`${base}/api/suggest?q=steel`, { headers: { 'x-lab-latency': '5000' }, signal: AbortSignal.timeout(100) })
  await assert.rejects(aborted)
  for (let i = 0; i < 50 && !lines.some((l) => l.includes('aborted')); i++) await new Promise((r) => setTimeout(r, 10))
  assert.ok(lines.includes('"steel" aborted by the client, no search done'))
})

test('HTTP: the page and its modules are served, other files are not', async () => {
  assert.equal((await fetch(`${base}/`)).status, 200)
  assert.equal((await fetch(`${base}/package.json`)).status, 404)
  const js = await (await fetch(`${base}/src/runner.ts`)).text()
  assert.ok(js.includes('class Autocomplete') && !js.includes('import type'))
})
