import { test } from 'node:test'
import assert from 'node:assert/strict'
import { announcement, defaults, initial, normalizeQuery, reduce } from '../src/combobox.ts'
import type { Config, Effect, Event, State } from '../src/combobox.ts'

const A = { id: 'a', label: 'Oak table' }
const B = { id: 'b', label: 'Oak tray' }
const C = { id: 'c', label: 'Oak trolley' }

/** Feed events to the reducer; return the final state and the effects of the last event. */
function play(events: Event[], config: Config = defaults, from: State = initial): [State, Effect[]] {
  let state = from
  let effects: Effect[] = []
  for (const e of events) [state, effects] = reduce(state, e, config)
  return [state, effects]
}
const loaded = (): Event[] => [
  { type: 'input', value: 'oak' },
  { type: 'debounced' },
  { type: 'resolved', requestId: 1, items: [A, B, C] },
]

test('input waits, the timer fetches, the answer opens the list', () => {
  const [waiting, e1] = play([{ type: 'input', value: 'oak' }])
  assert.equal(waiting.status, 'waiting')
  assert.deepEqual(e1, [{ type: 'abort' }, { type: 'startTimer', ms: 150, then: 'debounced' }])
  const [, e2] = play([{ type: 'debounced' }], defaults, waiting)
  assert.deepEqual(e2, [{ type: 'fetch', query: 'oak', requestId: 1 }])
  const [ready] = play(loaded())
  assert.deepEqual([ready.status, ready.open, ready.active, ready.items.length], ['ready', true, -1, 3])
})

test('an answer to an old request is ignored', () => {
  const [s] = play([
    { type: 'input', value: 'oa' },
    { type: 'debounced' }, // request 1
    { type: 'input', value: 'oak' },
    { type: 'debounced' }, // request 2
    { type: 'resolved', requestId: 2, items: [A] },
    { type: 'resolved', requestId: 1, items: [B, C] },
  ])
  assert.deepEqual(s.items, [A])
})

test('an answer that arrives while the next debounce is running is ignored too', () => {
  const [s] = play([
    { type: 'input', value: 'oa' },
    { type: 'debounced' },
    { type: 'input', value: 'oak' },
    { type: 'resolved', requestId: 1, items: [B] },
  ])
  assert.equal(s.status, 'waiting')
  assert.deepEqual(s.items, [])
})

test('with the guard off, the late answer wins: the bug', () => {
  const [s] = play(
    [
      { type: 'input', value: 'oa' },
      { type: 'debounced' },
      { type: 'input', value: 'oak' },
      { type: 'debounced' },
      { type: 'resolved', requestId: 2, items: [A] },
      { type: 'resolved', requestId: 1, items: [B, C] },
    ],
    { ...defaults, ignoreStale: false },
  )
  assert.equal(s.query, 'oak')
  assert.deepEqual(s.items, [B, C])
})

test('a cached answer skips timer and network', () => {
  const [s, effects] = play([{ type: 'input', value: 'oak', cached: [A] }])
  assert.equal(s.status, 'ready')
  assert.deepEqual(effects, [{ type: 'stopTimer' }, { type: 'abort' }])
})

test('old items stay visible while the next answer loads', () => {
  const [s] = play([...loaded(), { type: 'input', value: 'oak t' }, { type: 'debounced' }])
  assert.deepEqual([s.status, s.items.length, s.itemsFor, s.query], ['loading', 3, 'oak', 'oak t'])
})

test('a trailing space or an accent is the same question', () => {
  const [ready] = play(loaded())
  const [s, effects] = play([{ type: 'input', value: 'Oák ' }], defaults, ready)
  assert.deepEqual([s.status, s.value, effects.length], ['ready', 'Oák ', 0])
  assert.equal(normalizeQuery('  Crème   BRÛLÉE '), 'creme brulee')
})

test('IME: nothing is searched and no key is handled until the composition ends', () => {
  const [composing, e1] = play([{ type: 'compositionstart' }, { type: 'input', value: 'たn' }])
  assert.deepEqual([composing.value, composing.status, e1], ['たn', 'idle', []])
  const [withList] = play([...loaded(), { type: 'key', key: 'ArrowDown' }, { type: 'compositionstart' }])
  const [same, e2] = play([{ type: 'key', key: 'Enter' }], defaults, withList)
  assert.deepEqual([same.open, e2], [true, []])
  const [after, e3] = play([{ type: 'compositionend', value: '棚' }], defaults, composing)
  assert.equal(after.status, 'waiting')
  assert.equal(e3.at(-1)!.type, 'startTimer')
})

test('arrows cycle through the options and the input', () => {
  const [ready] = play(loaded())
  const seen: number[] = []
  let s = ready
  for (let i = 0; i < 4; i++) {
    ;[s] = reduce(s, { type: 'key', key: 'ArrowDown' })
    seen.push(s.active)
  }
  assert.deepEqual(seen, [0, 1, 2, -1])
  assert.equal(reduce(ready, { type: 'key', key: 'ArrowUp' })[0].active, 2)
})

test('Enter commits the active option, and only that', () => {
  const [ready] = play(loaded())
  assert.deepEqual(reduce(ready, { type: 'key', key: 'Enter' })[1], []) // no silent first choice
  const [s, effects] = play([{ type: 'key', key: 'ArrowDown' }, { type: 'key', key: 'Enter' }], defaults, ready)
  assert.deepEqual([s.value, s.open], ['Oak table', false])
  assert.deepEqual(effects.at(-1), { type: 'commit', item: A })
})

test('Escape closes first, clears second', () => {
  const [closed] = play([...loaded(), { type: 'key', key: 'Escape' }])
  assert.deepEqual([closed.open, closed.value], [false, 'oak'])
  const [cleared] = play([{ type: 'key', key: 'Escape' }], defaults, closed)
  assert.deepEqual([cleared.value, cleared.requestId], ['', 1]) // ids keep growing, or an old answer could match
})

test('the highlighted option follows its id into the new list', () => {
  const events: Event[] = [
    ...loaded(),
    { type: 'input', value: 'oak t' },
    { type: 'debounced' },
    { type: 'key', key: 'ArrowDown' },
    { type: 'key', key: 'ArrowDown' }, // on B, still from the old list
  ]
  assert.equal(play([...events, { type: 'resolved', requestId: 2, items: [C, B] }])[0].active, 1)
  assert.equal(play([...events, { type: 'resolved', requestId: 2, items: [C] }])[0].active, -1)
})

test('blur stops work in progress but keeps finished results', () => {
  const [s, effects] = play([{ type: 'input', value: 'oak' }, { type: 'blur' }])
  assert.equal(s.status, 'idle')
  assert.deepEqual(effects, [{ type: 'stopTimer' }, { type: 'abort' }])
  const [back] = play([...loaded(), { type: 'blur' }, { type: 'focus' }])
  assert.deepEqual([back.open, back.items.length], [true, 3])
})

test('announcements speak about results, not about loading', () => {
  assert.equal(announcement(play(loaded())[0]), '3 suggestions')
  assert.equal(announcement(play([{ type: 'input', value: 'oak' }])[0]), '')
  const [empty] = play([{ type: 'input', value: 'zz' }, { type: 'debounced' }, { type: 'resolved', requestId: 1, items: [] }])
  assert.equal(announcement(empty), 'No results for zz')
})
