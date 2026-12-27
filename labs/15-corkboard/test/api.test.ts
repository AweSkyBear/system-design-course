import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { TestContext } from 'node:test'
import { createApp } from '../src/app.ts'
import type { AppOptions } from '../src/app.ts'
import { DEMO_BOARD, seed } from '../src/seed.ts'
import { createHttpTransport } from '../src/shared/http-transport.ts'
import { createSseParser, formatSse } from '../src/shared/sse.ts'
import type { SseMessage } from '../src/shared/sse.ts'
import { SyncClient } from '../src/shared/sync-client.ts'
import { createMemoryStorage } from '../src/storage/memory.ts'
import { createSqliteStorage } from '../src/storage/sqlite.ts'
import { N1, add, set, uid } from './helpers.ts'

async function until(what: string, condition: () => boolean, ms = 4_000) {
  const end = Date.now() + ms
  while (!condition()) {
    if (Date.now() > end) assert.fail(`timed out waiting for: ${what}`)
    await new Promise((r) => setTimeout(r, 5))
  }
}

async function setup(t: TestContext, options: AppOptions = {}) {
  const storage = createMemoryStorage()
  seed(storage)
  const app = createApp(storage, options)
  const base = `http://127.0.0.1:${await app.listen()}`
  const clients: SyncClient[] = []
  t.after(async () => {
    clients.forEach((c) => c.stop())
    await app.close()
  })
  return { app, base, ...clientsFor(() => base, clients) }
}

function clientsFor(base: () => string, clients: SyncClient[]) {
  const signIn = async (userId: string) => {
    const res = await fetch(`${base()}/api/session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ userId }),
    })
    const setCookie = res.headers.get('set-cookie') ?? ''
    const headers = { cookie: setCookie.split(';')[0]!, 'content-type': 'application/json' }
    const call = async (method: string, path: string, body?: unknown, extra: Record<string, string> = {}) => {
      const r = await fetch(base() + path, { method, headers: { ...headers, ...extra }, body: body === undefined ? undefined : JSON.stringify(body) })
      return { status: r.status, body: r.status === 204 ? null : await r.json() }
    }
    return { headers, call, setCookie }
  }
  const connect = async (userId: string) => {
    const { headers, call } = await signIn(userId)
    const transport = createHttpTransport({ boardId: DEMO_BOARD, clientId: uid('client'), baseUrl: base(), headers })
    const rejected: string[] = []
    const client = new SyncClient({ transport, onRejected: (r) => rejected.push(...r.map((x) => x.code)) })
    clients.push(client)
    client.start()
    await until(`${userId} live`, () => client.status === 'live')
    return { client, transport, call, rejected }
  }
  return { signIn, connect }
}
const OPS = `/api/boards/${DEMO_BOARD}/ops`

test('the session cookie is HttpOnly and SameSite, and required', async (t) => {
  const { base, signIn } = await setup(t)
  assert.equal((await fetch(`${base}/api/boards`)).status, 401)
  assert.match((await signIn('ada')).setCookie, /^sid=[\w-]{43}; HttpOnly; SameSite=Lax; Path=\/; Max-Age=604800$/)
})

test('roles: owner manages, editor writes, viewer reads, outsider sees 404', async (t) => {
  const { signIn } = await setup(t)
  const [ada, bo, vi] = [await signIn('ada'), await signIn('bo'), await signIn('vi')]
  assert.equal((await bo.call('POST', OPS, { ops: [add(N1)] })).body.results[0].status, 'applied')
  const refused = await vi.call('POST', OPS, { ops: [set(N1, { text: 'x' })] })
  assert.equal(refused.body.results[0].code, 'forbidden')
  assert.equal((await vi.call('GET', `/api/boards/${DEMO_BOARD}`)).body.role, 'viewer')
  assert.equal((await bo.call('PUT', `/api/boards/${DEMO_BOARD}/members/vi`, { role: 'editor' })).status, 403)
  assert.equal((await ada.call('PUT', `/api/boards/${DEMO_BOARD}/members/vi`, { role: 'owner' })).status, 422)
  assert.equal((await ada.call('PUT', `/api/boards/${DEMO_BOARD}/members/vi`, { role: 'editor' })).status, 200)
  assert.equal((await vi.call('POST', OPS, { ops: [set(N1, { text: 'x' })] })).body.results[0].status, 'applied')
  for (const path of ['', '/ops', '/events?client=client-0001', '/members']) {
    assert.equal((await bo.call('GET', `/api/boards/ada-private${path}`)).status, 404, path)
  }
  assert.equal((await bo.call('POST', '/api/boards/ada-private/ops', { ops: [add(N1)] })).status, 404)
})

test('bad requests get problem+json, and cross-site writes are refused', async (t) => {
  const { signIn, base } = await setup(t)
  const ada = await signIn('ada')
  assert.equal((await ada.call('POST', OPS, { ops: [] })).body.code, 'bad_batch')
  assert.equal((await ada.call('POST', OPS, { ops: [{ kind: 'add' }] })).body.code, 'bad_batch')
  assert.equal((await ada.call('GET', `${OPS}?after=-1`)).status, 400)
  assert.equal((await ada.call('POST', OPS, { ops: [add(N1)] }, { 'sec-fetch-site': 'cross-site' })).status, 403)
  assert.equal((await ada.call('POST', OPS, { ops: [add(N1)] }, { 'content-type': 'text/plain' })).status, 415)
  const huge = { ops: [{ ...add(N1), text: 'x'.repeat(600_000) }] }
  assert.equal((await ada.call('POST', OPS, huge)).status, 413)
  assert.equal((await fetch(`${base}/shared/..%2f..%2fpackage.json`)).status, 404)
})

test('a retried POST returns the original seq', async (t) => {
  const { signIn } = await setup(t)
  const ada = await signIn('ada')
  const ops = [add(N1)]
  const first = (await ada.call('POST', OPS, { ops })).body.results[0]
  const again = (await ada.call('POST', OPS, { ops })).body.results[0]
  assert.deepEqual(again, { ...first, duplicate: true })
  const log = (await ada.call('GET', `${OPS}?after=${first.seq - 1}`)).body
  assert.equal(log.ops.length, 1)
  assert.equal(log.headSeq, first.seq)
})

test('Last-Event-ID resumes after that seq, and wins over ?after=', async (t) => {
  const { signIn, base } = await setup(t) // the seed wrote seq 1 to 7
  const { headers } = await signIn('ada')
  const abort = new AbortController()
  const url = `${base}/api/boards/${DEMO_BOARD}/events?client=client-0001&after=1`
  const res = await fetch(url, { headers: { ...headers, 'last-event-id': '5' }, signal: abort.signal })
  const first = new TextDecoder().decode((await res.body!.getReader().read()).value)
  abort.abort()
  assert.match(first, /^id: 7\nevent: ops\n/)
  assert.deepEqual(JSON.parse(/^data: (.*)$/m.exec(first)![1]!).ops.map((op: { seq: number }) => op.seq), [6, 7])
})

test('two clients: edits, cursors and deletes travel both ways', async (t) => {
  const { connect } = await setup(t)
  const [ada, bo] = [await connect('ada'), await connect('bo')]
  ada.client.submit(add(N1, { text: 'from ada' }))
  assert.equal(ada.client.store.view.get(N1)?.text, 'from ada') // local echo, before any network
  await until('bo sees the note', () => bo.client.store.view.get(N1)?.text === 'from ada')
  bo.client.submit(set(N1, { color: 'blue' }))
  await until('ada sees the colour', () => ada.client.store.view.get(N1)?.color === 'blue')
  await bo.transport.cursor({ x: 10, y: 20 })
  await until('ada sees the cursor', () => [...ada.client.peers.values()].some((p) => p.cursor?.x === 10))
  bo.client.stop()
  await until('ada sees bo leave', () => ada.client.peers.size === 0)
})

test('offline edits are kept and merged field by field on return', async (t) => {
  const { connect } = await setup(t)
  const [ada, bo] = [await connect('ada'), await connect('bo')]
  ada.client.setOnline(false)
  ada.client.submit(set('seed-note-1', { text: 'edited on the train' }))
  bo.client.submit(set('seed-note-1', { color: 'purple' }))
  bo.client.submit(set('seed-note-1', { text: 'edited in the office' }))
  await until('bo is synced', () => bo.client.store.unacked === 0)
  ada.client.setOnline(true)
  for (const { client } of [ada, bo]) {
    await until('both converge', () => client.store.pending.length === 0 && client.store.seq === 10)
    const note = client.store.view.get('seed-note-1')
    assert.equal(note?.text, 'edited on the train') // reached the server last, so it wins this field
    assert.equal(note?.color, 'purple') // nobody else touched this one
  }
})

test('demotion rolls back unsent work; removal ends the stream', async (t) => {
  const { connect } = await setup(t)
  const [ada, bo] = [await connect('ada'), await connect('bo')]
  bo.client.setOnline(false)
  bo.client.submit(set('seed-note-1', { text: 'too late' }))
  await ada.call('PUT', `/api/boards/${DEMO_BOARD}/members/bo`, { role: 'viewer' })
  bo.client.setOnline(true)
  await until('the edit is refused', () => bo.rejected.length === 1)
  assert.deepEqual(bo.rejected, ['forbidden'])
  assert.match(bo.client.store.view.get('seed-note-1')!.text, /^Went well/)
  assert.equal(bo.client.role, 'viewer')
  await ada.call('DELETE', `/api/boards/${DEMO_BOARD}/members/bo`)
  await until('bo is out', () => bo.client.status === 'no-access')
})

test('signing out ends the open stream', async (t) => {
  const { connect } = await setup(t)
  const ada = await connect('ada')
  await ada.call('DELETE', '/api/session')
  await until('ada is signed out', () => ada.client.status === 'signed-out')
})

test('the editor cap answers 429 for a new tab', async (t) => {
  const { connect, signIn, base } = await setup(t, { maxEditors: 1 })
  await connect('ada')
  const { headers } = await signIn('bo')
  assert.equal((await fetch(`${base}/api/boards/${DEMO_BOARD}/events?client=client-0009`, { headers })).status, 429)
  await connect('vi') // viewers have their own cap
})

test('the server dies mid-edit and restarts on the same file: nothing is lost or doubled', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'corkboard-'))
  const file = join(dir, 'test.db')
  const boot = async (port = 0) => {
    const storage = createSqliteStorage(file)
    seed(storage)
    const app = createApp(storage)
    return { app, port: await app.listen(port) }
  }
  let { app, port } = await boot()
  const clients: SyncClient[] = []
  t.after(async () => {
    clients.forEach((c) => c.stop())
    await app.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const { connect } = clientsFor(() => `http://127.0.0.1:${port}`, clients)
  const [ada, bo] = [await connect('ada'), await connect('bo')]
  await app.close()
  ada.client.submit(add(N1, { text: 'written while the server was down' }))
  await until('ada noticed', () => ada.client.status === 'connecting')
  ;({ app } = await boot(port)) // sessions live in the database, so nobody has to sign in again
  await until('bo receives it', () => bo.client.store.view.get(N1)?.text === 'written while the server was down', 10_000)
  await until('ada is settled', () => ada.client.store.pending.length === 0)
  assert.equal(bo.client.store.seq, 8)
})

test('the page and the shared modules are served as browser JavaScript', async (t) => {
  const { base } = await setup(t)
  const page = await fetch(base)
  assert.match(page.headers.get('content-security-policy') ?? '', /default-src 'self'/)
  const module = await fetch(`${base}/shared/ops.ts`)
  assert.match(module.headers.get('content-type') ?? '', /^text\/javascript/)
  assert.doesNotMatch(await module.text(), /export interface/)
})

test('the SSE parser survives any chunking', () => {
  const wire = `: comment\n\n${formatSse('ops', { ops: ['a\nb'] }, 7)}event: x\r\ndata: 1\r\ndata: 2\r\n\r\n`
  for (let size = 1; size <= wire.length; size++) {
    const got: SseMessage[] = []
    const parse = createSseParser((m) => got.push(m))
    for (let i = 0; i < wire.length; i += size) parse(wire.slice(i, i + size))
    assert.deepEqual(got, [{ event: 'ops', data: '{"ops":["a\\nb"]}', id: '7' }, { event: 'x', data: '1\n2' }])
  }
})
