import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EventBus } from '../src/bus.ts'

interface Events {
  picked: { id: string }
  count: number
}

test('delivers to every scope, and reports who emitted', () => {
  const emitted: string[] = []
  const bus = new EventBus<Events>({ onEmit: (type, _p, source) => emitted.push(`${source}:${type}`) })
  const got: string[] = []
  bus.scope('a').on('picked', (e) => got.push(`a${e.id}`))
  bus.scope('b').on('picked', (e) => got.push(`b${e.id}`))
  bus.scope('c').emit('picked', { id: '1' })
  assert.deepEqual(got, ['a1', 'b1'])
  assert.deepEqual(emitted, ['c:picked'])
})

test('a throwing subscriber is reported and the others still run', () => {
  const errors: string[] = []
  const bus = new EventBus<Events>({ onError: (_e, i) => errors.push(`${i.subscriber}/${i.type}`) })
  let count = 0
  bus.scope('bad').on('count', () => { throw new Error('boom') })
  bus.scope('good').on('count', (n) => { count = n })
  bus.scope('shell').emit('count', 7)
  assert.equal(count, 7)
  assert.deepEqual(errors, ['bad/count'])
})

test('closing a scope removes its subscriptions and silences it', () => {
  const bus = new EventBus<Events>()
  const remote = bus.scope('remote')
  const got: number[] = []
  remote.on('count', (n) => got.push(n))
  remote.on('picked', () => {})
  bus.scope('other').on('count', (n) => got.push(n * 10))
  remote.close()
  remote.emit('count', 1) // for example a timer that outlived the remote
  assert.deepEqual(got, [])
  bus.scope('other').emit('count', 2)
  assert.deepEqual(got, [20])
  assert.equal(bus.subscriberCount('picked'), 0)
})

test('replay hands the last value to a late subscriber, once', () => {
  const bus = new EventBus<Events>()
  bus.scope('a').emit('count', 1)
  bus.scope('a').emit('count', 2)
  const got: number[] = []
  bus.scope('late').on('count', (n) => got.push(n), { replay: true })
  bus.scope('late').on('count', () => got.push(-1)) // without replay: nothing yet
  assert.deepEqual(got, [2])
})

test('a handler may unsubscribe while the event is being delivered', () => {
  const bus = new EventBus<Events>()
  const s = bus.scope('a')
  const got: string[] = []
  const off = s.on('count', () => { got.push('once'); off() })
  s.on('count', () => got.push('always'))
  s.emit('count', 1)
  s.emit('count', 2)
  assert.deepEqual(got, ['once', 'always', 'always'])
})
