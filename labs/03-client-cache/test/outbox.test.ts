import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import { BoardServer, demoSnapshot, demoUsers } from '../src/board-server.ts'
import { ClientStore } from '../src/client-store.ts'
import type { Op } from '../src/model.ts'
import { Outbox } from '../src/outbox.ts'
import type { Transport } from '../src/outbox.ts'
import { createApp } from '../src/server.ts'

const ada = demoUsers.u1!
const update = (id: string, text: string): Op => ({ id, boardId: 'b1', noteId: 'n1', kind: 'update', fields: { text } })

function setup(overrides: (server: BoardServer) => Partial<Transport> = () => ({})) {
  const server = new BoardServer()
  server.seed(demoSnapshot())
  const store = new ClientStore()
  store.receiveSnapshot(demoSnapshot())
  const waits: number[] = []
  const net: Transport = { send: async (op) => server.submit(op, ada), pull: async (b, n) => server.since(b, n), ...overrides(server) }
  const outbox = new Outbox(store, net, { boardId: 'b1', random: () => 1, sleep: async (ms) => void waits.push(ms) })
  return { server, store, outbox, waits }
}

test('ops are sent one at a time, in order, by a single loop', async () => {
  let inFlight = 0
  const order: string[] = []
  const w = setup((server) => ({
    send: async (op) => {
      assert.equal(++inFlight, 1)
      order.push(op.id)
      await new Promise((r) => setImmediate(r))
      inFlight--
      return server.submit(op, ada)
    },
  }))
  for (const id of ['a', 'b', 'c']) w.store.enqueue(update(id, id))
  await Promise.all([w.outbox.flush(), w.outbox.flush()])
  assert.deepEqual(order, ['a', 'b', 'c'])
  assert.equal(w.store.confirmed.notes.n1!.text, 'c')
})

test('a lost response is retried and applied once', async () => {
  let attempts = 0
  const w = setup((server) => ({
    send: async (op) => {
      const result = server.submit(op, ada)
      if (++attempts === 1) throw new Error('connection lost')
      return result
    },
  }))
  w.store.enqueue(update('a', 'once'))
  await w.outbox.flush()
  assert.equal(attempts, 2)
  assert.equal(w.server.since('b1', 3).length, 1)
  assert.equal(w.store.pending.length, 0)
})

test('5xx backs off exponentially, 4xx gives up at once', async () => {
  let attempts = 0
  const w = setup((server) => ({
    send: async (op) => {
      if (op.id === 'bad') return { ok: false, status: 422, reason: 'too long' }
      return ++attempts < 4 ? { ok: false, status: 503, reason: 'busy' } : server.submit(op, ada)
    },
  }))
  w.store.enqueue(update('bad', 'x'))
  w.store.enqueue(update('good', 'y'))
  await w.outbox.flush()
  assert.deepEqual(w.waits, [500, 1000, 2000])
  assert.deepEqual(w.store.rejected.map((r) => r.op.id), ['bad'])
  assert.equal(w.store.rendered.notes.n1!.text, 'y')
})

test('an ack that skips ahead triggers a pull for the missing ops', async () => {
  const w = setup()
  w.server.submit({ id: 'g', boardId: 'b1', noteId: 'n2', kind: 'update', fields: { color: 'blue' } }, demoUsers.u2!)
  w.store.enqueue(update('a', 'mine')) // will become seq 5 while we only know seq 3
  await w.outbox.flush()
  assert.equal(w.store.confirmed.boards.b1!.seq, 5)
  assert.equal(w.store.confirmed.notes.n2!.color, 'blue')
})

test('offline queues, online drains', async () => {
  const w = setup()
  w.outbox.online = false
  w.store.enqueue(update('a', 'later'))
  await w.outbox.flush()
  assert.equal(w.store.pending.length, 1)
  assert.equal(w.store.rendered.notes.n1!.text, 'later')
  w.outbox.online = true
  await new Promise((r) => setImmediate(r))
  assert.equal(w.store.pending.length, 0)
})

test('the server decides who the author is', () => {
  const { server } = setup()
  const r = server.submit({ id: 'a', boardId: 'b1', noteId: 'n9', kind: 'add', authorId: 'u2', fields: { text: 'hi', color: 'pink' } }, ada)
  assert.ok(r.ok && r.event.op.kind === 'add' && r.event.op.authorId === 'u1')
})

// --- over HTTP ---------------------------------------------------------------------------------------

const app = createApp()
let base = ''
before(async () => {
  await new Promise<void>((r) => app.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${(app.address() as AddressInfo).port}`
})
after(() => {
  app.close()
  app.closeAllConnections()
})
const post = (op: unknown, headers: Record<string, string> = {}) =>
  fetch(`${base}/boards/b1/ops`, { method: 'POST', headers, body: JSON.stringify(op) })

test('HTTP: a lost response, then the retry gets the original seq', async () => {
  await assert.rejects(post(update('h1', 'over http'), { 'x-lab-fault': 'after' }))
  const retry = (await (await post(update('h1', 'over http'))).json()) as { duplicate: boolean; event: { seq: number } }
  assert.deepEqual([retry.duplicate, retry.event.seq], [true, 4])
  assert.equal(((await (await fetch(`${base}/boards/b1/ops?after=3`)).json()) as unknown[]).length, 1)
})

test('HTTP: faults, validation and static files', async () => {
  assert.equal((await post(update('h2', 'x'), { 'x-lab-fault': 'before' })).status, 503)
  assert.equal((await post(update('h2', 'x'), { 'x-lab-fault': 'reject' })).status, 403)
  assert.equal((await post(update('h2', 'x'.repeat(141)))).status, 422)
  assert.equal((await post({ nonsense: true })).status, 400)
  assert.equal((await fetch(`${base}/`)).status, 200)
  assert.equal((await fetch(`${base}/package.json`)).status, 404)
  const js = await (await fetch(`${base}/src/client-store.ts`)).text()
  assert.ok(js.includes('class ClientStore') && !js.includes('import type'))
})
