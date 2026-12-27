import { test } from 'node:test'
import assert from 'node:assert/strict'
import { startServer } from '../src/http.ts'

test('serves the page and browser modules as JavaScript, and nothing else', async () => {
  const server = await startServer(0)
  try {
    assert.match(await (await fetch(server.url)).text(), /100,000 notes/)
    const js = await fetch(`${server.url}/src/offsets.ts`)
    assert.match(js.headers.get('content-type')!, /javascript/)
    const mod = await import(`data:text/javascript,${encodeURIComponent(await js.text())}`)
    assert.equal(new mod.FenwickOffsets(3, 10).total, 30)
    for (const p of ['/src/http.ts', '/src/bench.ts', '/package.json'])
      assert.equal((await fetch(server.url + p)).status, 404)
  } finally {
    await server.close()
  }
})
