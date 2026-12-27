import { test } from 'node:test'
import type { TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { connect } from 'node:net'
import { Bus } from '../src/bus.ts'
import { BoardStore } from '../src/store.ts'
import { startInstance } from '../src/server.ts'
import { SseParser } from '../src/sse.ts'
import type { SseEvent } from '../src/sse.ts'

async function twoInstances(t: TestContext, options = {}, history = 50) {
  const store = new BoardStore(new Bus(), history)
  const a = await startInstance('A', store, options)
  const b = await startInstance('B', store, options)
  t.after(() => Promise.all([a.close(), b.close()]))
  return { store, a, b }
}

/** Opens a stream and returns a function that waits for the next event. */
async function open(t: TestContext, url: string, headers: Record<string, string> = {}) {
  const abort = new AbortController()
  t.after(() => abort.abort())
  const res = await fetch(url, { headers, signal: abort.signal })
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader()
  const parser = new SseParser()
  const queue: SseEvent[] = []
  const next = async (): Promise<SseEvent> => {
    while (queue.length === 0) {
      const { value, done } = await reader.read()
      if (done) throw new Error('stream ended')
      queue.push(...parser.push(value))
    }
    return queue.shift()!
  }
  return { res, next, close: () => abort.abort() }
}

const post = (url: string, body: unknown) =>
  fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })

test('HTTP: write through B, receive on A, resume on B with Last-Event-ID', async (t) => {
  const { a, b } = await twoInstances(t)
  const first = await open(t, `${a.url}/boards/x/events?client=c1`)
  assert.equal(first.res.headers.get('content-type'), 'text/event-stream')
  assert.equal((await first.next()).event, 'snapshot')

  const op = { opId: 'o1', type: 'add', noteId: 'n1', x: 1, y: 2, text: 'hi' }
  assert.equal((await post(`${b.url}/boards/x/ops`, op)).status, 201)
  assert.equal((await post(`${b.url}/boards/x/ops`, op)).status, 200, 'same opId: not applied twice')
  const live = await first.next()
  assert.equal(live.id, '1')
  first.close()

  await post(`${a.url}/boards/x/ops`, { opId: 'o2', type: 'update', noteId: 'n1', text: 'edited' })
  const second = await open(t, `${b.url}/boards/x/events?client=c1`, { 'last-event-id': '1' })
  const missed = await second.next()
  assert.equal(missed.event, 'op')
  assert.equal(JSON.parse(missed.data).text, 'edited')
})

test('HTTP: cursors have no id, so they cannot move the resume point', async (t) => {
  const { a, b } = await twoInstances(t)
  const stream = await open(t, `${a.url}/boards/x/events?client=c1`)
  await stream.next()
  assert.equal((await post(`${b.url}/boards/x/cursor`, { clientId: 'c2', x: 5, y: 6 })).status, 202)
  const cursor = await stream.next()
  assert.equal(cursor.event, 'cursor')
  assert.equal(cursor.id, undefined)
})

test('HTTP: a client that stops reading is evicted, and memory stays bounded', { timeout: 20_000 }, async (t) => {
  const { store, a } = await twoInstances(t, { maxBufferedBytes: 128 * 1024, maxLagMs: 100, heartbeatMs: 50 })
  const { port, hostname } = new URL(a.url)
  const socket = connect(Number(port), hostname)
  t.after(() => socket.destroy())
  socket.on('error', () => {})
  socket.write('GET /boards/x/events?client=slow HTTP/1.1\r\nHost: localhost\r\n\r\n')
  socket.pause() // never reads
  while (a.gateway.summary().connections === 0) await new Promise((r) => setTimeout(r, 5))

  let peak = 0
  const text = 'z'.repeat(16 * 1024)
  for (let i = 0; a.gateway.stats.slowDisconnects === 0; i++) {
    store.append('x', { opId: `o${i}`, type: 'add', noteId: 'n', text })
    await new Promise((r) => setTimeout(r, 1))
    for (const c of a.gateway.connections()) peak = Math.max(peak, c.sink.buffered())
  }
  assert.ok(peak < 1024 * 1024, `peak buffer ${peak}`)
  assert.equal(a.gateway.summary().connections, 0)
})

test('HTTP: bad input gets a problem+json error', async (t) => {
  const { a } = await twoInstances(t)
  const res = await post(`${a.url}/boards/x/ops`, { type: 'add' })
  assert.equal(res.status, 422)
  assert.equal(res.headers.get('content-type'), 'application/problem+json')
})

test('HTTP: the page and its stripped TypeScript module are served', async (t) => {
  const { a } = await twoInstances(t)
  const js = await (await fetch(`${a.url}/client.js`)).text()
  assert.match(js, /export class BoardView/)
  assert.doesNotMatch(js, /import type/)
  for (const path of ['/', '/app.js', '/styles.css']) assert.equal((await fetch(a.url + path)).status, 200)
})
