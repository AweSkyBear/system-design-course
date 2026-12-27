import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate as tick } from 'node:timers/promises'
import { Bus } from '../src/bus.ts'
import { BoardStore } from '../src/store.ts'
import { Gateway } from '../src/gateway.ts'
import type { Sink } from '../src/gateway.ts'
import { BoardView, reconnectDelay } from '../src/client.ts'
import { SseParser } from '../src/sse.ts'

/** A transport we can block and unblock, plus the client's view of what arrived. */
class FakeSink implements Sink {
  blocked = false
  closed = false
  pending: string[] = []
  events: { event: string; id?: string; data: any }[] = []
  view = new BoardView()
  #parser = new SseParser()
  write(chunk: string): boolean {
    this.pending.push(chunk)
    if (!this.blocked) this.flush()
    return !this.blocked
  }
  buffered(): number {
    return this.pending.reduce((n, c) => n + c.length, 0)
  }
  close(): void {
    this.closed = true
  }
  flush(): void {
    for (const chunk of this.pending.splice(0))
      for (const e of this.#parser.push(chunk)) {
        const data = JSON.parse(e.data)
        this.events.push({ ...e, data })
        if (e.event === 'snapshot') this.view.applySnapshot(data)
        if (e.event === 'op') assert.equal(this.view.applyOp(data), 'applied', `op ${data.seq} out of order`)
      }
  }
  kinds(): string[] {
    return this.events.map((e) => e.event)
  }
}

let n = 0
const add = (store: BoardStore, text = 'x', board = 'b') =>
  store.append(board, { opId: `op${++n}`, type: 'add', noteId: `n${n}`, x: 1, y: 1, text })

function setup(history = 10, options = {}) {
  const bus = new Bus()
  const store = new BoardStore(bus, history)
  return { bus, store, a: new Gateway('A', store, options), b: new Gateway('B', store, options) }
}

test('a new client gets a snapshot, then live ops', async () => {
  const { store, a } = setup()
  add(store)
  const sink = new FakeSink()
  a.connect('b', 'c1', sink, null)
  await tick()
  add(store)
  await tick()
  assert.deepEqual(sink.kinds(), ['snapshot', 'op'])
  assert.equal(sink.view.seq, 2)
  assert.equal(sink.view.notes.size, 2)
})

test('fan-out crosses instances but not boards', async () => {
  const { store, a, b } = setup()
  const [onA, onB, other] = [new FakeSink(), new FakeSink(), new FakeSink()]
  a.connect('b', 'c1', onA, null)
  b.connect('b', 'c2', onB, null)
  b.connect('another', 'c3', other, null)
  await tick()
  add(store)
  await tick()
  assert.equal(onA.view.seq, 1)
  assert.equal(onB.view.seq, 1)
  assert.deepEqual(other.kinds(), ['snapshot'])
})

test('resume replays exactly the missed ops, even on another instance', async () => {
  const { store, a, b } = setup()
  const sink = new FakeSink()
  const connection = a.connect('b', 'c1', sink, null)
  await tick()
  add(store)
  await tick()
  a.disconnect(connection)
  add(store)
  add(store)
  b.connect('b', 'c1', sink, sink.view.seq)
  await tick()
  assert.deepEqual(sink.kinds(), ['snapshot', 'op', 'op', 'op'])
  assert.equal(b.stats.replayedOps, 2)
  assert.equal(b.stats.snapshots, 0)
})

test('a gap older than the history falls back to a snapshot', async () => {
  const { store, a } = setup(10)
  for (let i = 0; i < 30; i++) add(store)
  // History holds 21..30. Last seen 20 can be replayed, last seen 19 cannot.
  const [edge, old, future] = [new FakeSink(), new FakeSink(), new FakeSink()]
  edge.view.seq = 20
  a.connect('b', 'edge', edge, 20)
  a.connect('b', 'old', old, 19)
  a.connect('b', 'future', future, 99)
  await tick()
  assert.equal(edge.events.length, 10)
  assert.deepEqual(old.kinds(), ['snapshot'])
  assert.deepEqual(future.kinds(), ['snapshot'])
})

test('ops that land while history is being read are neither lost nor duplicated', async () => {
  const { store, a } = setup()
  add(store)
  const realSnapshot = store.snapshot.bind(store)
  let interfere = true
  store.snapshot = async (id) => {
    const snapshot = await realSnapshot(id)
    if (interfere) {
      interfere = false
      add(store) // after the read, before the gateway sees the result
      await tick()
    }
    return snapshot
  }
  const sink = new FakeSink()
  a.connect('b', 'c1', sink, null)
  for (let i = 0; i < 5; i++) await tick()
  assert.deepEqual(sink.kinds(), ['snapshot', 'op'])
  assert.equal(sink.view.seq, 2)
})

test('a message lost by the bus is healed by the next op', async () => {
  const { bus, store, a } = setup()
  const sink = new FakeSink()
  a.connect('b', 'c1', sink, null)
  await tick()
  bus.dropNext(1)
  add(store)
  await tick()
  assert.equal(sink.view.seq, 0, 'the loss is silent')
  add(store)
  await tick()
  assert.equal(sink.view.seq, 2)
})

test('if the LAST message is lost, the heartbeat heals it', async () => {
  const { bus, store, a } = setup()
  const sink = new FakeSink()
  a.connect('b', 'c1', sink, null)
  await tick()
  bus.dropNext(1)
  add(store)
  a.heartbeat()
  await tick()
  assert.equal(sink.view.seq, 1)
})

test('slow consumer: buffer stays bounded, cursors are dropped, ops are replayed after drain', async () => {
  const { bus, store, a } = setup(100, { maxBufferedBytes: 1000, cursorBufferedBytes: 100 })
  const [slow, fast] = [new FakeSink(), new FakeSink()]
  const connection = a.connect('b', 'slow', slow, null)
  a.connect('b', 'fast', fast, null)
  await tick()
  slow.blocked = true
  for (let i = 0; i < 50; i++) add(store, 'y'.repeat(100))
  bus.publish('b', { kind: 'cursor', cursor: { clientId: 'someone', x: 1, y: 1 } })
  await tick()
  assert.ok(slow.buffered() < 1500, `buffered ${slow.buffered()}`)
  assert.equal(a.stats.cursorsDropped, 1)
  assert.equal(fast.view.seq, 50, 'one slow client does not delay the others')

  slow.blocked = false
  slow.flush()
  a.drained(connection)
  await tick()
  assert.equal(slow.view.seq, 50)
  assert.equal(a.stats.slowDisconnects, 0)
})

test('slow consumer: lagging too long means disconnect', async () => {
  let now = 0
  const { store, a } = setup(100, { maxBufferedBytes: 500, maxLagMs: 1000, now: () => now })
  const sink = new FakeSink()
  a.connect('b', 'slow', sink, null)
  await tick()
  sink.blocked = true
  for (let i = 0; i < 10; i++) add(store, 'y'.repeat(100))
  await tick()
  now = 900
  a.heartbeat()
  assert.equal(sink.closed, false)
  now = 1100
  a.heartbeat()
  assert.equal(sink.closed, true)
  assert.equal(a.stats.slowDisconnects, 1)
})

test('a board nobody watches costs the instance no bus traffic', async () => {
  const { bus, a } = setup()
  const connection = a.connect('b', 'c1', new FakeSink(), null)
  assert.equal(bus.channels, 1)
  a.disconnect(connection)
  assert.equal(bus.channels, 0)
})

test('a retried op is stored once', () => {
  const { store } = setup()
  const op = { opId: 'same', type: 'add', noteId: 'n', text: 'hi' } as const
  assert.equal(store.append('b', op).op.seq, 1)
  assert.deepEqual(store.append('b', op).duplicate, true)
  assert.equal(store.head('b'), 1)
})

test('client: duplicates are ignored, gaps are refused', () => {
  const view = new BoardView()
  view.applySnapshot({ seq: 5, notes: [] })
  const op = (seq: number) => ({ seq, opId: `o${seq}`, type: 'add', noteId: `n${seq}` }) as const
  assert.equal(view.applyOp(op(5)), 'duplicate')
  assert.equal(view.applyOp(op(7)), 'gap')
  assert.equal(view.seq, 5)
  assert.equal(view.applyOp(op(6)), 'applied')
})

test('reconnect delay grows, is capped, and uses full jitter', () => {
  assert.equal(reconnectDelay(0, () => 0.5), 500)
  assert.equal(reconnectDelay(3, () => 0.5), 4000)
  assert.equal(reconnectDelay(20, () => 1), 30_000)
  assert.equal(reconnectDelay(3, () => 0), 0)
})
