import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { createApi } from './api.ts'
import { CachedChecker } from './cache.ts'
import { Engine, usersIn } from './engine.ts'
import type { UsersetTree } from './engine.ts'
import { createStore } from './fixture.ts'

const store = createStore()
const engine = new Engine(store)
const title = (text: string) => console.log(`\n${text}\n${'─'.repeat(text.length)}`)

title('1. check: may this user do this?')
for (const [user, relation, board] of [
  ['user:cleo', 'editor', 'board:roadmap'],
  ['user:dan', 'viewer', 'board:roadmap'],
  ['user:ana', 'editor', 'board:roadmap'],
  ['user:cleo', 'viewer', 'board:salaries'],
  ['user:stranger', 'viewer', 'board:welcome'],
  ['user:stranger', 'editor', 'board:welcome'],
] as const) {
  store.reads = 0
  const d = engine.check(user, relation, board)
  console.log(`${d.allowed ? 'ALLOW' : 'DENY '} ${user} ${relation} ${board}  (${store.reads} tuple reads)`)
}

title('2. why was dan allowed to view the roadmap?')
engine.check('user:dan', 'viewer', 'board:roadmap').why.forEach((line, i) => console.log(`${'  '.repeat(i)}${line}`))

title('3. expand: everyone who can edit the roadmap')
const print = (tree: UsersetTree, indent = ''): void => {
  console.log(`${indent}${tree.userset}${tree.users.length ? ` = ${tree.users.join(', ')}` : ''}${tree.cut ? ` [${tree.cut}]` : ''}`)
  for (const c of tree.children) print(c.tree, `${indent}  `)
}
const tree = engine.expand('board:roadmap', 'editor')
print(tree)
console.log(`→ ${usersIn(tree).join(', ')}`)

title('4. listObjects: which boards can bo view?')
store.reads = 0
console.log(`${engine.listObjects('user:bo', 'viewer', 'board').join(', ')}  (${store.reads} tuple reads for 3 boards)`)

title('5. a group cycle does not hang the engine')
store.write('group:contractors#member@group:design#member')
console.log(`stranger editor roadmap → ${engine.check('user:stranger', 'editor', 'board:roadmap').allowed}`)
store.delete('group:contractors#member@group:design#member')

title('6. revocation meets a 30-second permission cache')
let clock = 0
const cached = new CachedChecker(engine, 30_000, () => clock)
const ask = (note: string, atLeast?: number) => {
  const d = cached.check('user:bo', 'viewer', 'board:roadmap', atLeast)
  console.log(`t=${String(clock / 1000).padStart(2)}s  bo viewer roadmap → ${d.allowed ? 'ALLOW' : 'DENY '} from ${d.source.padEnd(6)}  ${note}`)
}
ask('first check fills the cache')
clock = 10_000
const token = store.delete('group:design#member@user:bo')
console.log(`t=10s  bo is removed from group:design (revision ${token})`)
clock = 15_000
ask('no token: stale answer')
ask(`token ${token}: cache entry is too old, recomputed`, token)
ask('the recomputed answer replaced the stale one')
store.write('group:design#member@user:bo')

title('7. the same requests against a vulnerable and a fixed API (as bo)')
for (const authorize of [false, true]) {
  const server = createApi(engine, { authorize }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const call = async (method: string, path: string, body?: object) => {
    const res = await fetch(base + path, {
      method,
      headers: { cookie: 'sid=demo-bo' },
      ...(body && { body: JSON.stringify(body) }),
    })
    console.log(`  ${method.padEnd(5)} ${path.padEnd(26)} ${res.status} ${await res.text()}`)
  }
  console.log(authorize ? 'fixed' : 'vulnerable')
  await call('GET', '/boards')
  await call('GET', '/boards/salaries')
  await call('PATCH', '/boards/roadmap/notes/n2', { text: 'Raise Bo by 50%' })
  server.close()
  server.closeAllConnections()
}
