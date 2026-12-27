import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBlocks, parseInline } from '../src/markdown.ts'

test('an open code fence is already a code block', () => {
  const [block] = parseBlocks('```ts\nconst a = 1')
  assert.equal(block.type, 'code')
  assert.equal(block.type === 'code' && block.text, 'const a = 1')
})

test('while streaming, only the last block changes', () => {
  const a = parseBlocks('# Title\n\nFirst paragraph.\n\n- one')
  const b = parseBlocks('# Title\n\nFirst paragraph.\n\n- one\n- two')
  assert.deepEqual(a.slice(0, 2), b.slice(0, 2))
  assert.notEqual(a[2].raw, b[2].raw)
})

test('HTML stays text, unsafe links stay text, images are never loaded', () => {
  assert.deepEqual(parseInline('<img src=x onerror=alert(1)>'), [{ type: 'text', text: '<img src=x onerror=alert(1)>' }])
  assert.ok(parseInline('[x](javascript:alert)').every((i) => i.type === 'text'))
  assert.deepEqual(parseInline('![pic](https://evil.example/?q=s)'), [{ type: 'text', text: '[image: pic]' }])
  assert.deepEqual(parseInline('[ok](https://example.com)'), [{ type: 'link', text: 'ok', href: 'https://example.com' }])
})

test('bold, code and unfinished markers', () => {
  assert.deepEqual(parseInline('a **b** `c` **d').map((i) => i.type), ['text', 'strong', 'text', 'code', 'text'])
})
