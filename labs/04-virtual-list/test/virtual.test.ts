import { test } from 'node:test'
import assert from 'node:assert/strict'
import { FenwickOffsets, FixedOffsets } from '../src/offsets.ts'
import { applyMeasurements, scrollTopFor, visibleRange } from '../src/virtual.ts'
import { note, random } from '../src/data.ts'

test('renders only what intersects the viewport', () => {
  const index = new FixedOffsets(1000, 20)
  assert.deepEqual(visibleRange(index, 0, 100), { start: 0, end: 5 })
  assert.deepEqual(visibleRange(index, 10, 100), { start: 0, end: 6 }) // two half rows
  assert.deepEqual(visibleRange(index, 400, 100), { start: 20, end: 25 })
})

test('overscan is added on both sides and clamped at the ends', () => {
  const index = new FixedOffsets(1000, 20)
  assert.deepEqual(visibleRange(index, 400, 100, 3), { start: 17, end: 28 })
  assert.deepEqual(visibleRange(index, 0, 100, 3), { start: 0, end: 8 })
  assert.deepEqual(visibleRange(index, 19_900, 100, 3), { start: 992, end: 1000 })
})

test('survives over-scrolling, short lists and empty lists', () => {
  const index = new FixedOffsets(1000, 20)
  assert.deepEqual(visibleRange(index, -80, 100), { start: 0, end: 5 })
  assert.deepEqual(visibleRange(index, 1e9, 100), { start: 995, end: 1000 })
  assert.deepEqual(visibleRange(new FixedOffsets(2, 20), 0, 100), { start: 0, end: 2 })
  assert.deepEqual(visibleRange(new FixedOffsets(0, 20), 0, 100), { start: 0, end: 0 })
})

test('the range always covers the viewport, whatever the heights', () => {
  const rnd = random(7)
  const index = new FenwickOffsets(5000, 40)
  for (let i = 0; i < 5000; i++) index.setSize(i, 1 + Math.floor(rnd() * 400))
  for (let k = 0; k < 2000; k++) {
    const top = Math.floor(rnd() * (index.total - 600))
    const { start, end } = visibleRange(index, top, 600)
    assert.ok(index.offsetOf(start) <= top && index.offsetOf(end) >= top + 600, 'covers')
    assert.ok(index.offsetOf(start + 1) > top && index.offsetOf(end - 1) < top + 600, 'and nothing extra')
  }
})

test('measuring rows above the anchor shifts the scroll position by the same amount', () => {
  const index = new FenwickOffsets(100, 50)
  const shift = applyMeasurements(index, [{ index: 2, size: 80 }, { index: 3, size: 110 }], 500) // anchor: row 10
  assert.equal(shift, 90)
  // The row at the top edge is the same as before, at the same distance from the edge.
  assert.equal(index.indexAt(500 + shift), 10)
  assert.equal(500 + shift - index.offsetOf(10), 0)
})

test('measuring the anchor itself, or rows below it, does not move the scroll position', () => {
  const index = new FenwickOffsets(100, 50)
  assert.equal(applyMeasurements(index, [{ index: 10, size: 200 }, { index: 30, size: 5 }], 510), 0)
})

test('hidden rows report a height of 0, which is ignored', () => {
  const index = new FenwickOffsets(10, 50)
  applyMeasurements(index, [{ index: 1, size: 0 }], 0)
  assert.equal(index.sizeOf(1), 50)
})

test('scrollTopFor: auto moves the least, the others align, all are clamped', () => {
  const index = new FixedOffsets(100, 20)
  assert.equal(scrollTopFor(index, 12, 100, 200), 200) // already visible
  assert.equal(scrollTopFor(index, 5, 100, 200), 100) // above: align to the top
  assert.equal(scrollTopFor(index, 20, 100, 200), 320) // below: align to the bottom
  assert.equal(scrollTopFor(index, 50, 100, 0, 'start'), 1000)
  assert.equal(scrollTopFor(index, 50, 100, 0, 'center'), 960)
  assert.equal(scrollTopFor(index, 99, 100, 0, 'start'), 1900)
  assert.equal(scrollTopFor(index, 0, 100, 0, 'end'), 0)
})

test('jumping to a row stays exact while its neighbourhood is measured', () => {
  const index = new FenwickOffsets(100_000, 62)
  const target = 49_999
  let top = scrollTopFor(index, target, 800, 0, 'start')
  const rnd = random(3)
  for (let pass = 0; pass < 3; pass++) {
    const { start, end } = visibleRange(index, top, 800, 6)
    const rows = Array.from({ length: end - start }, (_, k) => ({ index: start + k, size: 40 + Math.floor(rnd() * 200) }))
    applyMeasurements(index, rows, top)
    top = scrollTopFor(index, target, 800, 0, 'start')
    assert.equal(index.indexAt(top), target)
  }
})

test('the data set is deterministic', () => {
  assert.deepEqual(note(49_999), note(49_999))
  assert.notDeepEqual(note(1), note(2))
})
