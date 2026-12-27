import assert from 'node:assert/strict'
import { test } from 'node:test'
import { BoardService } from '../src/board-service.ts'
import { Hub } from '../src/hub.ts'
import type { HubOptions } from '../src/hub.ts'
import type { StreamEvent } from '../src/shared/protocol.ts'
import { createMemoryStorage } from '../src/storage/memory.ts'
import { BOARD, N1, add, people, set } from './helpers.ts'

function setup(options: HubOptions = {}) {
  const storage = createMemoryStorage()
  people(storage)
  const hub = new Hub(storage, options)
  let connected = true // false = the pub/sub message is lost
  const service = new BoardService(storage, { publish: (id, ops) => connected && hub.publish(id, ops) })
  const join = (userId: string, after = 0, clientId = `client-${userId}`) => {
    const events: StreamEvent[] = []
    let ended = false
    const sink = { send: (e: StreamEvent) => void events.push(e), end: () => void (ended = true) }
    const user = storage.user(userId)!
    const role = storage.role(BOARD, userId)!
    const leave = hub.connect({ boardId: BOARD, clientId, sessionId: 's', user, role, after, sink })
    const seqs = () => events.flatMap((e) => (e.type === 'ops' ? e.ops.map((op) => op.seq) : []))
    return { events, seqs, leave, ended: () => ended }
  }
  return { hub, service, join, loseMessages: (lose: boolean) => (connected = !lose) }
}

test('replays what was missed, then goes live, without gap or overlap', () => {
  const { service, join } = setup()
  service.submit(BOARD, 'ada', [add(N1), set(N1, { text: 'a' }), set(N1, { text: 'b' })])
  const bo = join('bo', 1)
  service.submit(BOARD, 'ada', [set(N1, { text: 'c' })])
  assert.deepEqual(bo.seqs(), [2, 3, 4])
  assert.deepEqual(bo.events.map((e) => e.type), ['ops', 'ready', 'ops'])
})

test('a lost pub/sub message is healed from the log by the next one', () => {
  const { service, join, loseMessages } = setup()
  const bo = join('bo')
  loseMessages(true)
  service.submit(BOARD, 'ada', [add(N1)])
  loseMessages(false)
  service.submit(BOARD, 'ada', [set(N1, { text: 'x' })])
  assert.deepEqual(bo.seqs(), [1, 2])
})

test('a lost LAST message is healed by the heartbeat', () => {
  const { hub, service, join, loseMessages } = setup()
  const bo = join('bo')
  loseMessages(true)
  service.submit(BOARD, 'ada', [add(N1)])
  assert.deepEqual(bo.seqs(), [])
  hub.heartbeat()
  assert.deepEqual(bo.seqs(), [1])
  assert.deepEqual(bo.events.at(-1), { type: 'heartbeat', seq: 1, role: 'editor' })
})

test('too far behind, or ahead of the log: reset instead of replay', () => {
  const { service, join } = setup({ maxReplay: 2 })
  service.submit(BOARD, 'ada', [add(N1), set(N1, { text: 'a' }), set(N1, { text: 'b' })])
  for (const after of [0, 99]) {
    const bo = join('bo', after)
    assert.deepEqual(bo.events, [{ type: 'reset' }])
    assert.equal(bo.ended(), true)
  }
  assert.deepEqual(join('bo', 1).seqs(), [2, 3])
})

test('role changes and revocation reach open streams', () => {
  const { hub, service, join } = setup()
  const bo = join('bo')
  hub.roleChanged(BOARD, 'bo', 'viewer')
  assert.deepEqual(bo.events.at(-1), { type: 'role', role: 'viewer' })
  hub.roleChanged(BOARD, 'bo', undefined)
  assert.deepEqual(bo.events.at(-1), { type: 'revoked' })
  assert.equal(bo.ended(), true)
  service.submit(BOARD, 'ada', [add(N1)])
  assert.deepEqual(bo.seqs(), []) // nothing leaks after revocation
})

test('presence: join, move, expire, leave; and never echoed to its author', () => {
  let now = 0
  const { hub, join } = setup({ cursorTtlMs: 1_000, now: () => now })
  const ada = join('ada')
  const bo = join('bo')
  const boEvents = bo.events.length
  hub.moveCursor(BOARD, 'client-bo', 'bo', { x: 5, y: 6 })
  assert.equal(bo.events.length, boEvents)
  const last = () => ada.events.at(-1)
  assert.deepEqual(last()?.type === 'presence' && (last() as { peer: { cursor: unknown } }).peer.cursor, { x: 5, y: 6 })
  now = 2_000
  hub.heartbeat()
  const expiry = ada.events.findLast((e) => e.type === 'presence')
  assert.equal(expiry?.type === 'presence' && expiry.peer.cursor, null)
  bo.leave()
  assert.deepEqual(last(), { type: 'leave', clientId: 'client-bo' })
})

test('a reconnecting tab replaces its old stream; nobody else can take its client id', () => {
  const { hub, join } = setup({ maxEditors: 1 })
  const old = join('bo')
  assert.equal(hub.refusal(BOARD, 'client-bo', 'bo', 'editor'), undefined)
  assert.equal(hub.refusal(BOARD, 'client-bo', 'ada', 'owner'), 'client_taken')
  assert.equal(hub.refusal(BOARD, 'client-xx', 'ada', 'owner'), 'board_full')
  assert.equal(hub.refusal(BOARD, 'client-vi', 'vi', 'viewer'), undefined)
  join('bo')
  assert.equal(old.ended(), true)
  old.leave() // the late 'close' of the old socket must not remove the new connection
  assert.deepEqual(hub.stats(), { boards: 1, connections: 1 })
})
