import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import { BoardService } from '../src/board-service.ts'
import type { SequencedOp } from '../src/shared/ops.ts'
import { createMemoryStorage } from '../src/storage/memory.ts'
import { createSqliteStorage } from '../src/storage/sqlite.ts'
import { BOARD, N1, N2, add, del, people, set } from './helpers.ts'

// The same behaviour is required of every Storage implementation.
for (const [name, create] of [
  ['memory', createMemoryStorage],
  ['sqlite', () => createSqliteStorage(':memory:')],
] as const) {
  describe(`BoardService on ${name} storage`, () => {
    const setup = (snapshotEvery = 100) => {
      const storage = create()
      people(storage)
      const published: SequencedOp[] = []
      const service = new BoardService(storage, { snapshotEvery, publish: (_, ops) => published.push(...ops) })
      return { storage, service, published }
    }

    test('assigns gap-free seqs, also around rejected ops', () => {
      const { service, published } = setup()
      const results = service.submit(BOARD, 'ada', [add(N1), set(N2, { text: 'x' }), add(N1), set(N1, { text: 'hi' })])
      assert.deepEqual(
        results.map((r) => (r.status === 'applied' ? r.seq : r.code)),
        [1, 'note_gone', 'note_exists', 2],
      )
      assert.deepEqual(published.map((op) => op.seq), [1, 2])
      assert.equal(service.current(BOARD).notes.get(N1)?.text, 'hi')
    })

    test('a retried batch gets the same answer and is not published again', () => {
      const { service, published } = setup()
      const batch = [add(N1), del(N1)]
      const first = service.submit(BOARD, 'ada', batch)
      const second = service.submit(BOARD, 'ada', batch) // without dedupe, `add` would now succeed again
      assert.deepEqual(second, first.map((r) => ({ ...r, duplicate: true })))
      assert.equal(published.length, 2)
      assert.equal(service.current(BOARD).notes.size, 0)
    })

    test('one malformed op does not block its neighbours', () => {
      const { service } = setup()
      const [bad, good] = service.submit(BOARD, 'ada', [{ id: 'bad-op-001' }, add(N1)])
      assert.deepEqual(bad, { id: 'bad-op-001', status: 'rejected', code: 'invalid' })
      assert.equal(good?.status, 'applied')
    })

    test('snapshot plus tail equals a full replay', () => {
      const { storage, service } = setup(10)
      for (let i = 0; i < 27; i++) service.submit(BOARD, 'ada', [i === 0 ? add(N1) : set(N1, { text: `v${i}` })])
      assert.equal(storage.latestSnapshot(BOARD)?.seq, 20)
      const cold = new BoardService(storage).current(BOARD) // a fresh instance with an empty cache
      assert.equal(cold.seq, 27)
      assert.deepEqual([...cold.notes], [...service.current(BOARD).notes])
    })

    test('two instances on one database keep a single order', () => {
      const { storage, service } = setup()
      const other = new BoardService(storage)
      service.submit(BOARD, 'ada', [add(N1)])
      assert.equal(other.submit(BOARD, 'bo', [set(N1, { text: 'bo' })])[0]?.status, 'applied')
      service.submit(BOARD, 'ada', [set(N1, { color: 'blue' })]) // its cache is one op behind here
      assert.deepEqual(storage.opsAfter(BOARD, 0, 10).map((op) => op.seq), [1, 2, 3])
      assert.deepEqual([...service.current(BOARD).notes], [...other.current(BOARD).notes])
    })
  })
}

test('sqlite rolls the whole batch back when a write fails', () => {
  const storage = createSqliteStorage(':memory:')
  people(storage)
  let appends = 0
  const flaky = {
    ...storage,
    append: (boardId: string, op: SequencedOp) => {
      if (++appends === 2) throw new Error('disk full')
      storage.append(boardId, op)
    },
  }
  const published: SequencedOp[] = []
  const service = new BoardService(flaky, { publish: (_, ops) => published.push(...ops) })
  assert.throws(() => service.submit(BOARD, 'ada', [add(N1), add(N2)]), /disk full/)
  assert.equal(storage.board(BOARD)?.headSeq, 0)
  assert.equal(service.current(BOARD).notes.size, 0) // the cache did not keep uncommitted state
  assert.equal(published.length, 0)
})

test('sqlite data survives closing and reopening the file', () => {
  const dir = mkdtempSync(join(tmpdir(), 'corkboard-'))
  try {
    const first = createSqliteStorage(join(dir, 'test.db'))
    people(first)
    new BoardService(first).submit(BOARD, 'ada', [add(N1, { text: 'kept' })])
    first.close()
    const second = createSqliteStorage(join(dir, 'test.db'))
    assert.equal(new BoardService(second).current(BOARD).notes.get(N1)?.text, 'kept')
    second.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
