import { test } from 'node:test'
import assert from 'node:assert/strict'
import { FenwickOffsets, FixedOffsets, LinearOffsets, PrefixSumOffsets } from '../src/offsets.ts'
import { random } from '../src/data.ts'

const variable = { LinearOffsets, PrefixSumOffsets, FenwickOffsets }

for (const [name, Index] of Object.entries(variable)) {
  test(`${name}: offsets, total and lookups with mixed heights`, () => {
    const index = new Index(4, 10)
    index.setSize(1, 30) // rows: 0-10, 10-40, 40-50, 50-60
    assert.deepEqual([0, 1, 2, 3, 4].map((i) => index.offsetOf(i)), [0, 10, 40, 50, 60])
    assert.equal(index.total, 60)
    assert.equal(index.sizeOf(1), 30)
    // A boundary pixel belongs to the row that starts there.
    assert.deepEqual([0, 9, 10, 39, 40, 59].map((y) => index.indexAt(y)), [0, 0, 1, 1, 2, 3])
  })

  test(`${name}: clamps out-of-range pixels and handles an empty list`, () => {
    const index = new Index(3, 10)
    assert.equal(index.indexAt(-50), 0)
    assert.equal(index.indexAt(30), 2)
    assert.equal(index.indexAt(1e9), 2)
    const empty = new Index(0, 10)
    assert.equal(empty.total, 0)
    assert.equal(empty.indexAt(5), 0)
  })
}

test('fixed heights match the variable strategies', () => {
  const fixed = new FixedOffsets(50, 24)
  const tree = new FenwickOffsets(50, 24)
  for (const y of [-1, 0, 23, 24, 599, 1199, 1200, 5000]) assert.equal(fixed.indexAt(y), tree.indexAt(y))
  assert.equal(fixed.total, tree.total)
  assert.throws(() => fixed.setSize(0, 25))
})

test('all strategies agree after 2,000 random updates, for awkward sizes too', () => {
  for (const n of [1, 2, 7, 64, 100, 1023]) {
    const rnd = random(n)
    const all = [new LinearOffsets(n, 40), new PrefixSumOffsets(n, 40), new FenwickOffsets(n, 40)] as const
    for (let k = 0; k < 2000; k++) {
      const i = Math.floor(rnd() * n)
      const size = 1 + Math.floor(rnd() * 300)
      for (const x of all) x.setSize(i, size)
      const y = Math.floor(rnd() * all[0].total)
      const [a, b, c] = all.map((x) => `${x.indexAt(y)}/${x.offsetOf(i)}/${x.total}`)
      assert.equal(b, a)
      assert.equal(c, a)
    }
  }
})
