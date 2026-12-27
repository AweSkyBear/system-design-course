// The same typist against seven designs, in virtual time: npm run simulate
import { products } from './dataset.ts'
import { FakeClock } from './fake-clock.ts'
import { PrefixIndex } from './prefix-index.ts'
import { Autocomplete } from './runner.ts'

const index = new PrefixIndex(products())

const KEY_MS = 120 // between two keystrokes, a brisk typist

/** Short prefixes match more, so they are slower here. That is how answers overtake each other. */
const latency = (query: string) => Math.round(400 / query.length) + 60

interface Design {
  debounceMs: number
  abort: boolean
  cache: boolean
  ignoreStale: boolean
}

async function run(keys: string, name: string, o: Design) {
  const clock = new FakeClock()
  let lastKeyAt = 0
  let doneAt = 0
  let wrong = 0
  const ac = new Autocomplete({
    clock,
    config: { debounceMs: o.debounceMs, ignoreStale: o.ignoreStale },
    fetch: (query, signal) =>
      new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason))
        clock.setTimeout(() => resolve(index.search(query)), latency(query))
      }),
    onChange: (s) => {
      if (s.status !== 'ready') return
      doneAt = clock.now()
      // What a user would notice: the list does not match the text in the box.
      if (JSON.stringify(s.items) !== JSON.stringify(index.search(s.query))) wrong++
    },
  })
  ac.useAbort = o.abort
  ac.useCache = o.cache
  let text = ''
  for (const k of keys) {
    await clock.advance(KEY_MS)
    text = k === '<' ? text.slice(0, -1) : text + k
    lastKeyAt = clock.now()
    ac.input(text)
  }
  await clock.advance(5000)
  const right = JSON.stringify(ac.state.items) === JSON.stringify(index.search(text))
  const row = [ac.stats.requests, ac.stats.aborted, ac.stats.cacheHits, wrong, right ? 'right' : 'WRONG', `${doneAt - lastKeyAt} ms`]
  console.log(name.padEnd(24) + row.map((c) => String(c).padStart(9)).join(''))
}

const designs: [string, Design][] = [
  ['naive', { debounceMs: 0, abort: false, cache: false, ignoreStale: false }],
  ['+ ignore stale answers', { debounceMs: 0, abort: false, cache: false, ignoreStale: true }],
  ['+ abort', { debounceMs: 0, abort: true, cache: false, ignoreStale: true }],
  ['+ cache', { debounceMs: 0, abort: true, cache: true, ignoreStale: true }],
  ['+ debounce 100 ms', { debounceMs: 100, abort: true, cache: true, ignoreStale: true }],
  ['  debounce 150 ms', { debounceMs: 150, abort: true, cache: true, ignoreStale: true }],
  ['  debounce 300 ms', { debounceMs: 300, abort: true, cache: true, ignoreStale: true }],
]

for (const keys of ['mug', 'oak tabel<<le']) {
  console.log(`typing ${JSON.stringify(keys)} (< is Backspace), one key every ${KEY_MS} ms`)
  const head = ['requests', 'aborted', 'cached', 'wrong', 'final', 'wait']
  console.log(''.padEnd(24) + head.map((c) => c.padStart(9)).join(''))
  for (const [name, design] of designs) await run(keys, name, design)
  console.log()
}

console.log('prefix     rows in range   (what one request scans without the precomputed short prefixes)')
for (const p of ['s', 'so', 'soft', 'soft oak', 'soft oak t']) console.log(`${p.padEnd(12)}${String(index.scan(p).scanned).padStart(8)}`)
console.log(`index: ${index.size} keys for 50000 products`)
