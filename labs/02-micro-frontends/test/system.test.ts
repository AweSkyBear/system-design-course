import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { parseManifest } from '../src/manifest.ts'
import type { RemoteEntry } from '../src/manifest.ts'
import { startSystem } from '../src/system.ts'

let system: Awaited<ReturnType<typeof startSystem>>
before(async () => { system = await startSystem({ slowMs: 50 }) })
after(() => system.close())

const manifest = async () => {
  const raw = await (await fetch(`${system.shellUrl}/manifest.json`)).json()
  const r = parseManifest(raw, Object.values(system.remoteUrls))
  assert.deepEqual(r.problems, [])
  return Object.fromEntries(r.remotes.map((x) => [x.name, x])) as Record<string, RemoteEntry>
}
const set = (name: string, mode: string, headers = {}) =>
  fetch(`${system.shellUrl}/dev/remotes/${name}/${mode}`, { method: 'POST', headers })

test('each remote is served from its own origin, as JavaScript, with CORS', async () => {
  const { boards, activity } = await manifest()
  assert.notEqual(new URL(boards!.entry).origin, new URL(activity!.entry).origin)
  for (const r of [boards!, activity!]) {
    const res = await fetch(r.entry)
    assert.equal(res.headers.get('access-control-allow-origin'), '*')
    assert.match(res.headers.get('content-type')!, /javascript/)
    const mod = await import(`data:text/javascript,${encodeURIComponent(await res.text())}`)
    assert.equal(typeof mod.mount, 'function')
  }
})

test('the shell serves its page and its own modules, and nothing else', async () => {
  assert.match(await (await fetch(system.shellUrl)).text(), /Corkboard shell/)
  assert.equal((await fetch(`${system.shellUrl}/src/shell.ts`)).status, 200)
  for (const p of ['/src/system.ts', '/src/remotes/boards.ts', '/../package.json'])
    assert.equal((await fetch(system.shellUrl + p)).status, 404)
})

test('"down" closes the port of one remote only, and "up" brings it back', async () => {
  const { boards, activity } = await manifest()
  await set('activity', 'down')
  await assert.rejects(fetch(activity!.entry))
  assert.equal((await fetch(boards!.entry)).status, 200)
  await set('activity', 'up')
  assert.equal((await fetch(activity!.entry)).status, 200)
})

test('"skew" and "crash" publish a new release without touching the shell', async () => {
  await set('boards', 'skew')
  assert.deepEqual((await manifest()).boards!.contracts, ['2.0'])
  await set('boards', 'crash')
  assert.match(await (await fetch((await manifest()).boards!.entry)).text(), /throw new Error/)
  await set('boards', 'up')
})

test('the control endpoint rejects unknown modes and other origins', async () => {
  assert.equal((await set('boards', 'explode')).status, 404)
  assert.equal((await set('boards', 'down', { origin: 'https://evil.example' })).status, 403)
})
