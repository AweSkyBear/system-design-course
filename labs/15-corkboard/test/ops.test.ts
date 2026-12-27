import assert from 'node:assert/strict'
import { test } from 'node:test'
import { applyOp, applyOps } from '../src/shared/ops.ts'
import { LIMITS, checkOp, parseOp } from '../src/shared/validate.ts'
import { N1, N2, add, del, set } from './helpers.ts'

const base = applyOps(new Map(), [add(N1, { text: 'hello', pos: { x: 10, y: 10 } })])

test('edits to different fields both survive', () => {
  const notes = applyOps(base, [set(N1, { pos: { x: 99, y: 99 } }), set(N1, { color: 'pink' })])
  assert.deepEqual(notes.get(N1), { id: N1, text: 'hello', pos: { x: 99, y: 99 }, color: 'pink' })
})

test('edits to the same field: the later seq wins', () => {
  const notes = applyOps(base, [set(N1, { text: 'first' }), set(N1, { text: 'second' })])
  assert.equal(notes.get(N1)?.text, 'second')
})

test('an edit after a delete changes nothing, and the note stays gone', () => {
  assert.equal(applyOps(base, [del(N1), set(N1, { text: 'zombie' })]).size, 0)
})

test('the reducer never mutates its input', () => {
  const before = structuredClone([...base])
  applyOp(base, set(N1, { text: 'changed' }))
  applyOp(base, del(N1))
  assert.deepEqual([...base], before)
})

test('parseOp rejects malformed ops and strips unknown fields', () => {
  const good = add(N1)
  assert.deepEqual(parseOp({ ...good, seq: 5, actor: 'someone-else' }), good)
  const edit = set(N1, { text: 'a' })
  assert.deepEqual(parseOp({ ...edit, fields: { text: 'a', admin: true } }), edit)
  for (const bad of [
    null,
    'op',
    { ...good, id: 'x' },
    { ...good, pos: { x: 1.5, y: 0 } },
    { ...good, pos: { x: -1, y: 0 } },
    { ...good, pos: { x: LIMITS.boardWidth + 1, y: 0 } },
    { ...good, color: 'url(evil)' },
    { ...good, text: 'x'.repeat(LIMITS.textLength + 1) },
    { ...set(N1, {}) },
    { ...good, kind: 'explode' },
  ]) {
    assert.equal(parseOp(bad), undefined, JSON.stringify(bad))
  }
})

test('checkOp answers from board state', () => {
  assert.equal(checkOp(base, add(N1)), 'note_exists')
  assert.equal(checkOp(base, set(N2, { text: 'x' })), 'note_gone')
  assert.equal(checkOp(base, add(N2)), undefined)
  const full = new Map(Array.from({ length: LIMITS.notesPerBoard }, (_, i) => [`n${i}`, base.get(N1)!]))
  assert.equal(checkOp(full, add(N2)), 'board_full')
})
