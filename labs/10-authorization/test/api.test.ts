import assert from 'node:assert/strict'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { after, before, describe, test } from 'node:test'
import type { Server } from 'node:http'
import { createApi } from '../src/api.ts'
import { Engine } from '../src/engine.ts'
import { createStore } from '../src/fixture.ts'

function client(authorize: boolean) {
  let server: Server
  before(async () => {
    server = createApi(new Engine(createStore()), { authorize }).listen(0, '127.0.0.1')
    await once(server, 'listening')
  })
  after(() => {
    server.close()
    server.closeAllConnections()
  })
  return async (who: string, method: string, path: string, body?: string) => {
    const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}${path}`, {
      method,
      headers: who ? { cookie: `theme=dark; sid=demo-${who}` } : {},
      ...(body !== undefined && { body }),
    })
    return { status: res.status, body: (await res.json()) as any }
  }
}
const edit = JSON.stringify({ text: 'changed' })

describe('vulnerable API', () => {
  const call = client(false)
  test('IDOR: any signed-in user reads any board by id', async () => {
    const res = await call('bo', 'GET', '/boards/salaries')
    assert.equal(res.status, 200)
    assert.equal(res.body.notes[0].id, 'n2')
  })
  test('IDOR: a note of another board can be edited through a board in the URL', async () => {
    assert.equal((await call('bo', 'PATCH', '/boards/roadmap/notes/n2', edit)).status, 200)
  })
})

describe('fixed API', () => {
  const call = client(true)
  test('no session is 401', async () => {
    assert.equal((await call('', 'GET', '/boards')).status, 401)
    assert.equal((await call('nobody', 'GET', '/boards')).status, 401)
  })
  test('a hidden board and a missing board look the same', async () => {
    const hidden = await call('bo', 'GET', '/boards/salaries')
    assert.deepEqual(hidden, await call('bo', 'GET', '/boards/nope'))
    assert.equal(hidden.status, 404)
  })
  test('lists contain only visible boards', async () => {
    assert.deepEqual((await call('bo', 'GET', '/boards')).body.boards, ['roadmap', 'welcome'])
  })
  test('the note must belong to the board that was checked', async () => {
    assert.equal((await call('bo', 'PATCH', '/boards/roadmap/notes/n2', edit)).status, 404)
    const board = await call('ana', 'GET', '/boards/salaries')
    assert.equal(board.body.notes[0].text, 'Raise Bo by 5%')
  })
  test('viewers get 403 on writes, editors succeed', async () => {
    assert.equal((await call('bo', 'PATCH', '/boards/welcome/notes/n1', edit)).status, 403)
    assert.equal((await call('bo', 'PATCH', '/boards/roadmap/notes/n1', edit)).body.text, 'changed')
  })
  test('bad bodies are 400', async () => {
    for (const body of ['{', '[]', '{"text":1}', 'null'])
      assert.equal((await call('bo', 'PATCH', '/boards/roadmap/notes/n1', body)).status, 400, body)
  })
})
