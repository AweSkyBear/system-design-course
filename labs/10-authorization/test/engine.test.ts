import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CachedChecker } from '../src/cache.ts'
import { Engine, usersIn } from '../src/engine.ts'
import { createStore } from '../src/fixture.ts'
import { formatTuple, parseTuple, TupleStore } from '../src/store.ts'

const setup = () => {
  const store = createStore()
  return { store, engine: new Engine(store) }
}

test('tuples survive a round trip and malformed ones are rejected', () => {
  for (const t of ['board:1#editor@user:ana', 'board:1#editor@group:design#member', 'board:1#viewer@user:*', 'board:1#parent@workspace:acme'])
    assert.equal(formatTuple(parseTuple(t)), t)
  for (const bad of ['', 'board:1', 'board:1#editor', 'board:1#editor@ana', 'board:1#editor@user:*#member', 'board:1#editor@user:ana extra'])
    assert.throws(() => parseTuple(bad), /Invalid tuple/)
})

test('roles nest: owner → editor → viewer, never upwards', () => {
  const { engine } = setup()
  for (const r of ['owner', 'editor', 'viewer']) assert.ok(engine.check('user:cleo', r, 'board:roadmap').allowed)
  assert.ok(engine.check('user:bo', 'viewer', 'board:roadmap').allowed)
  assert.equal(engine.check('user:bo', 'owner', 'board:roadmap').allowed, false)
})

test('workspace roles are inherited only by boards with that parent', () => {
  const { store, engine } = setup()
  store.write('workspace:acme#member@user:eva')
  assert.ok(engine.check('user:eva', 'viewer', 'board:roadmap').allowed)
  assert.equal(engine.check('user:eva', 'editor', 'board:roadmap').allowed, false)
  assert.ok(engine.check('user:ana', 'editor', 'board:roadmap').allowed)
  assert.equal(engine.check('user:eva', 'viewer', 'board:salaries').allowed, false)
})

test('a public link grants view, not edit', () => {
  const { engine } = setup()
  assert.ok(engine.check('user:stranger', 'viewer', 'board:welcome').allowed)
  assert.equal(engine.check('user:stranger', 'editor', 'board:welcome').allowed, false)
})

test('why lists the chain from the question to the deciding tuple', () => {
  const { why } = setup().engine.check('user:dan', 'viewer', 'board:roadmap')
  assert.equal(why[0], 'user:dan viewer board:roadmap?')
  assert.equal(why.at(-1), 'tuple group:contractors#member@user:dan')
  assert.equal(why.length, 5)
})

test('cycles end, in check and in expand', () => {
  const { store, engine } = setup()
  store.write('group:contractors#member@group:design#member')
  assert.deepEqual(engine.check('user:stranger', 'editor', 'board:roadmap'), { allowed: false, why: [], truncated: false })
  assert.match(JSON.stringify(engine.expand('board:roadmap', 'editor')), /"cut":"cycle"/)
})

test('chains beyond the depth limit are denied and flagged', () => {
  const store = new TupleStore()
  const engine = new Engine(store)
  for (let i = 0; i < 12; i++) store.write(`group:g${i}#member@group:g${i + 1}#member`)
  store.write('group:g8#member@user:near')
  store.write('group:g12#member@user:far')
  assert.ok(engine.check('user:near', 'member', 'group:g0').allowed)
  assert.deepEqual(engine.check('user:far', 'member', 'group:g0'), { allowed: false, why: [], truncated: true })
})

test('an unknown relation is an error, not a quiet no', () => {
  assert.throws(() => setup().engine.check('user:ana', 'edtior', 'board:roadmap'), /Unknown relation/)
})

test('expand finds exactly the users that check allows', () => {
  const { engine } = setup()
  const users = ['user:ana', 'user:bo', 'user:cleo', 'user:dan', 'user:stranger']
  for (const relation of ['owner', 'editor', 'viewer'])
    assert.deepEqual(
      usersIn(engine.expand('board:roadmap', relation)),
      users.filter((u) => engine.check(u, relation, 'board:roadmap').allowed),
    )
})

test('listObjects returns only what the user may see', () => {
  const { engine } = setup()
  assert.deepEqual(engine.listObjects('user:bo', 'viewer', 'board'), ['board:roadmap', 'board:welcome'])
  assert.deepEqual(engine.listObjects('user:ana', 'viewer', 'board'), ['board:roadmap', 'board:salaries', 'board:welcome'])
  assert.deepEqual(engine.listObjects('user:stranger', 'viewer', 'board'), ['board:welcome'])
})

test('the cache is stale after revocation until the TTL, or until a token asks for newer data', () => {
  const { store, engine } = setup()
  let now = 0
  const cached = new CachedChecker(engine, 30_000, () => now)
  const ask = (atLeast?: number) => cached.check('user:bo', 'viewer', 'board:roadmap', atLeast)
  assert.deepEqual([ask().allowed, ask().source], [true, 'cache'])
  const token = store.delete('group:design#member@user:bo')

  now = 29_999
  assert.deepEqual([ask().allowed, ask().source], [true, 'cache'])
  const fresh = ask(token)
  assert.deepEqual([fresh.allowed, fresh.source], [false, 'engine'])
  assert.deepEqual([ask(token).allowed, ask(token).source], [false, 'cache'])
})

test('without a token, the TTL bounds the staleness', () => {
  const { store, engine } = setup()
  let now = 0
  const cached = new CachedChecker(engine, 30_000, () => now)
  cached.check('user:bo', 'viewer', 'board:roadmap')
  store.delete('group:design#member@user:bo')
  now = 30_000
  assert.equal(cached.check('user:bo', 'viewer', 'board:roadmap').allowed, false)
})
