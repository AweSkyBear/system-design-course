import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ClientStore } from '../src/shared/client-store.ts'
import type { Op, SequencedOp } from '../src/shared/ops.ts'
import { N1, N2, add, del, set } from './helpers.ts'

const at = (seq: number, op: Op, actor = 'bo'): SequencedOp => ({ ...op, seq, actor, at: 0 })
const applied = (op: Op, seq: number) => [{ id: op.id, status: 'applied' as const, seq }]

function loaded(settled: string[] = []) {
  const store = new ClientStore((ids) => settled.push(...ids))
  store.loadSnapshot({ seq: 10, notes: [{ id: N1, text: 'start', color: 'yellow', pos: { x: 0, y: 0 } }] })
  return store
}

test('rebase: a remote op lands under my pending one, and other fields still come through', () => {
  const store = loaded()
  store.enqueue(set(N1, { text: 'mine' }))
  store.receive([at(11, set(N1, { text: 'theirs', color: 'pink' }))])
  assert.equal(store.confirmed.get(N1)?.text, 'theirs')
  assert.equal(store.view.get(N1)?.text, 'mine') // mine will get a later seq, so this predicts the outcome
  assert.equal(store.view.get(N1)?.color, 'pink')
})

test('rollback: a rejected op disappears and later remote state shows through', () => {
  const store = loaded()
  const op = set(N1, { text: 'mine' })
  store.enqueue(op)
  store.receive([at(11, set(N1, { text: 'theirs' }))])
  const rejections = store.acknowledge([{ id: op.id, status: 'rejected', code: 'forbidden' }])
  assert.deepEqual(rejections, [{ op, code: 'forbidden' }])
  assert.equal(store.view.get(N1)?.text, 'theirs') // not 'start', which a saved "previous value" would restore
})

test('acknowledged before the stream: the edit stays visible and is not sent again', () => {
  const settled: string[] = []
  const store = loaded(settled)
  const op = set(N1, { text: 'mine' })
  store.enqueue(op)
  store.acknowledge(applied(op, 12)) // seq 11 is someone else's, still on its way
  assert.equal(store.view.get(N1)?.text, 'mine')
  assert.equal(store.unacked, 0)
  assert.deepEqual(store.takeBatch(10), [])
  assert.deepEqual(settled, [op.id])
  store.receive([at(11, set(N1, { text: 'theirs' })), at(12, op, 'ada')])
  assert.equal(store.pending.length, 0)
  assert.equal(store.view.get(N1)?.text, 'mine')
})

test('the stream before the acknowledgement: the late answer changes nothing', () => {
  const store = loaded()
  const op = add(N2)
  store.enqueue(op)
  store.receive([at(11, op, 'ada'), at(12, del(N2))])
  store.acknowledge(applied(op, 11))
  assert.equal(store.view.has(N2), false)
  assert.equal(store.pending.length, 0)
})

test('overlap between snapshot and stream is skipped', () => {
  const store = loaded()
  assert.equal(store.receive([at(9, del(N1)), at(10, del(N1)), at(11, set(N1, { text: 'new' }))]), 'ok')
  assert.equal(store.view.get(N1)?.text, 'new')
  assert.equal(store.seq, 11)
})

test('a gap is reported and nothing after it is applied', () => {
  const store = loaded()
  assert.equal(store.receive([at(11, set(N1, { text: 'ok' })), at(13, del(N1))]), 'gap')
  assert.equal(store.seq, 11)
  assert.equal(store.view.get(N1)?.text, 'ok')
})

test('a snapshot that already contains a pending op does not lose or duplicate it', () => {
  const store = loaded()
  const op = add(N2, { text: 'mine' })
  store.enqueue(op)
  store.takeBatch(10) // sent, but the answer was lost
  store.loadSnapshot({ seq: 11, notes: [{ id: N2, text: 'mine', color: 'yellow', pos: { x: 0, y: 0 } }] })
  assert.equal(store.view.size, 1)
  assert.deepEqual(store.takeBatch(10), [op]) // same id again: the server will say "duplicate, seq 11"
  store.acknowledge(applied(op, 11))
  assert.equal(store.pending.length, 0)
})

test('an accepted op missing from a newer snapshot is offered to the server again', () => {
  const store = loaded()
  const op = add(N2)
  store.enqueue(op)
  store.acknowledge(applied(op, 12))
  store.loadSnapshot({ seq: 5, notes: [] }) // the server was restored from a backup
  assert.deepEqual(store.takeBatch(10), [op])
})

test('unsent edits to one note merge; sent ones are frozen', () => {
  const store = loaded()
  const first = set(N1, { pos: { x: 1, y: 1 } })
  store.enqueue(first)
  store.enqueue(set(N1, { pos: { x: 2, y: 2 } }))
  assert.equal(store.pending.length, 1)
  const [sent] = store.takeBatch(10)
  assert.deepEqual(sent, { ...first, fields: { pos: { x: 2, y: 2 } } })
  store.enqueue(set(N1, { pos: { x: 3, y: 3 } }))
  assert.equal(store.pending.length, 2) // merging now could change an op the server has already applied
  assert.deepEqual(sent, { ...first, fields: { pos: { x: 2, y: 2 } } })
})

test('ops restored from the outbox are never merged into', () => {
  const store = new ClientStore()
  const old = set(N1, { text: 'before the crash' })
  store.restore([old])
  store.enqueue(set(N1, { text: 'after' }))
  assert.equal(store.pending.length, 2)
  assert.deepEqual(store.pending[0]?.op, old)
})
