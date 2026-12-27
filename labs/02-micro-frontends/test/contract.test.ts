import { test } from 'node:test'
import assert from 'node:assert/strict'
import { negotiate } from '../src/contract.ts'

test('a remote built against an older minor runs on a newer host', () => {
  assert.deepEqual(negotiate(['1.1'], ['1.2']), { ok: true, contract: '1.1' })
})

test('a remote that needs a newer minor is refused', () => {
  const r = negotiate(['1.3'], ['1.2'])
  assert.equal(r.ok, false)
  assert.match(r.ok ? '' : r.reason, /needs contract 1\.3, shell speaks 1\.2/)
})

test('a different major is refused in both directions', () => {
  assert.equal(negotiate(['2.0'], ['1.2']).ok, false)
  assert.equal(negotiate(['1.2'], ['2.0']).ok, false)
})

test('during a migration the highest mutual version wins', () => {
  assert.deepEqual(negotiate(['1.2', '2.0'], ['1.4', '2.1']), { ok: true, contract: '2.0' })
  assert.deepEqual(negotiate(['1.2', '2.0'], ['1.4']), { ok: true, contract: '1.2' })
})

test('minors are compared as numbers and garbage never matches', () => {
  assert.equal(negotiate(['1.10'], ['1.9']).ok, false)
  assert.equal(negotiate(['1.9'], ['1.10']).ok, true)
  assert.equal(negotiate(['latest', ''], ['1.2']).ok, false)
})
