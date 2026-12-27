import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseManifest } from '../src/manifest.ts'

const CDN = 'https://remotes.example.com'
const good = { name: 'boards', title: 'Boards', version: '1.4.0', contracts: ['1.1'], entry: `${CDN}/boards/1.4.0/entry.js` }
const parse = (...remotes: unknown[]) => parseManifest({ remotes }, [CDN])

test('accepts a valid entry and drops unknown fields', () => {
  assert.deepEqual(parse({ ...good, extra: 1 }), { remotes: [good], problems: [] })
})

test('one bad entry does not take the others down', () => {
  const r = parse({ ...good, name: 'activity', version: 'latest' }, good)
  assert.deepEqual(r.remotes.map((x) => x.name), ['boards'])
  assert.deepEqual(r.problems, ['activity: version must look like 1.2.3'])
})

test('refuses code from an origin that is not on the allow list', () => {
  const r = parse({ ...good, entry: 'https://evil.example/entry.js' })
  assert.equal(r.remotes.length, 0)
  assert.match(r.problems[0]!, /origin https:\/\/evil\.example is not allowed/)
  // A prefix check would let this one through; comparing origins does not.
  assert.equal(parse({ ...good, entry: `${CDN}.evil.example/entry.js` }).remotes.length, 0)
  assert.equal(parse({ ...good, entry: 'data:text/javascript,1' }).remotes.length, 0)
})

test('refuses relative entries, bad contracts and duplicate names', () => {
  assert.match(parse({ ...good, entry: '/entry.js' }).problems[0]!, /absolute URL/)
  assert.match(parse({ ...good, contracts: ['1'] }).problems[0]!, /contracts/)
  assert.match(parse({ ...good, contracts: [] }).problems[0]!, /contracts/)
  assert.deepEqual(parse(good, good).problems, ['boards: duplicate name'])
})

test('survives a manifest that is not a manifest', () => {
  for (const input of [null, undefined, 'x', {}, { remotes: {} }]) assert.equal(parseManifest(input, [CDN]).problems.length, 1)
  assert.equal(parse(null).problems.length, 1)
})
