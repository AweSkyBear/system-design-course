import { test } from 'node:test'
import assert from 'node:assert/strict'
import { demoSnapshot, demoUsers } from '../src/board-server.ts'
import { ClientStore } from '../src/client-store.ts'
import { emptyTables } from '../src/model.ts'
import type { NoteFields, Op, OpEvent } from '../src/model.ts'
import { denormalize, normalize } from '../src/tables.ts'

const update = (id: string, noteId: string, fields: Partial<NoteFields>): Op => ({ id, boardId: 'b1', noteId, kind: 'update', fields })
const event = (seq: number, op: Op, actor = demoUsers.u2!): OpEvent => ({ seq, op, actor })
function loaded() {
  const store = new ClientStore()
  store.receiveSnapshot(demoSnapshot())
  return store
}

test('normalize stores each author once and round-trips', () => {
  const t = normalize(emptyTables, demoSnapshot())
  assert.deepEqual(Object.keys(t.users), ['u1', 'u2']) // three notes, two authors
  assert.equal(t.notes.n2!.authorId, 'u2')
  assert.deepEqual(denormalize(t, 'b1'), demoSnapshot())
})

test('a refetch keeps the identity of entities that did not change', () => {
  const t = normalize(emptyTables, demoSnapshot())
  const snap = demoSnapshot()
  snap.notes[0]!.text = 'changed'
  const next = normalize(t, snap)
  assert.notEqual(next.notes.n1, t.notes.n1)
  assert.equal(next.notes.n2, t.notes.n2)
  assert.equal(next.users.u2, t.users.u2)
})

test('a snapshot drops notes that no longer exist', () => {
  const snap = demoSnapshot()
  snap.seq = 4
  snap.notes.pop()
  const store = loaded()
  store.receiveSnapshot(snap)
  assert.equal(store.confirmed.notes.n3, undefined)
})

test('a pending op shows in rendered, not in confirmed', () => {
  const store = loaded()
  store.enqueue(update('a', 'n1', { text: 'mine' }))
  assert.equal(store.rendered.notes.n1!.text, 'mine')
  assert.equal(store.confirmed.notes.n1!.text, 'Write the release notes')
})

test('rebase: pending ops are replayed on a newer base', () => {
  const store = loaded()
  store.enqueue(update('a', 'n1', { text: 'mine' }))
  store.receiveEvents('b1', [event(4, update('b', 'n1', { text: 'hers', color: 'blue' }))])
  assert.equal(store.confirmed.notes.n1!.text, 'hers')
  assert.deepEqual([store.rendered.notes.n1!.text, store.rendered.notes.n1!.color], ['mine', 'blue'])
})

test('rollback: rejecting an op removes only its own effect', () => {
  const store = loaded()
  store.enqueue(update('a', 'n1', { text: 'refused' }))
  store.enqueue(update('b', 'n1', { color: 'pink' }))
  store.receiveEvents('b1', [event(4, update('c', 'n1', { text: 'hers' }))])
  store.reject('a', 'nope')
  // Not the text from before our edit: the text that is true now.
  assert.deepEqual([store.rendered.notes.n1!.text, store.rendered.notes.n1!.color], ['hers', 'pink'])
  assert.equal(store.rejected[0]!.op.id, 'a')
})

test('rejecting an add also neutralises the edits stacked on it', () => {
  const store = loaded()
  store.enqueue({ id: 'a', boardId: 'b1', noteId: 'n9', kind: 'add', authorId: 'u1', fields: { text: 'new', color: 'pink' } })
  store.enqueue(update('b', 'n9', { text: 'newer' }))
  assert.equal(store.rendered.notes.n9!.text, 'newer')
  store.reject('a', 'board is full')
  assert.equal(store.rendered.notes.n9, undefined)
})

test('an edit to a note somebody deleted renders as deleted', () => {
  const store = loaded()
  store.enqueue(update('a', 'n1', { text: 'mine' }))
  store.receiveEvents('b1', [event(4, { id: 'b', boardId: 'b1', noteId: 'n1', kind: 'delete' })])
  assert.deepEqual(store.rendered.boards.b1!.noteIds, ['n2', 'n3'])
})

test('an ack moves the op from pending to confirmed in one notification', () => {
  const store = loaded()
  const op = update('a', 'n1', { text: 'mine' })
  store.enqueue(op)
  const seen: string[] = []
  store.subscribe(() => seen.push(store.rendered.notes.n1!.text))
  store.receiveEvents('b1', [event(4, op)])
  assert.deepEqual(seen, ['mine']) // one render, no flash of the old text
  assert.equal(store.pending.length, 0)
})

test('out-of-order events wait for the gap to close', () => {
  const store = loaded()
  assert.equal(store.receiveEvents('b1', [event(5, update('y', 'n1', { text: 'second' }))]), false)
  assert.equal(store.confirmed.boards.b1!.seq, 3)
  assert.equal(store.receiveEvents('b1', [event(4, update('x', 'n1', { text: 'first' }))]), true)
  assert.equal(store.confirmed.boards.b1!.seq, 5)
  assert.equal(store.confirmed.notes.n1!.text, 'second')
})

test('repeated events and late snapshots change nothing', () => {
  const store = loaded()
  const e = event(4, update('x', 'n1', { text: 'new' }))
  store.receiveEvents('b1', [e])
  const before = store.confirmed
  let notified = 0
  store.subscribe(() => notified++)
  store.receiveEvents('b1', [e])
  store.receiveSnapshot(demoSnapshot()) // seq 3, requested before the write
  assert.equal(store.confirmed, before)
  assert.equal(notified, 0)
})

test('a snapshot closes a gap and releases our buffered ack', () => {
  const store = loaded()
  const op = update('a', 'n1', { text: 'mine' })
  store.enqueue(op)
  store.receiveEvents('b1', [event(5, op)])
  assert.equal(store.pending.length, 1)
  store.receiveSnapshot({ ...demoSnapshot(), seq: 4 })
  assert.equal(store.confirmed.boards.b1!.seq, 5)
  assert.equal(store.pending.length, 0)
})
