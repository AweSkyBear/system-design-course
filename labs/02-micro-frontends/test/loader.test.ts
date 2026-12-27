import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import { EventBus } from '../src/bus.ts'
import type { RemoteContext, ShellEvents } from '../src/contract.ts'
import { mountRemote } from '../src/loader.ts'
import type { MountOptions } from '../src/loader.ts'

const remote = { name: 'boards', title: 'Boards', version: '1.4.0', contracts: ['1.1'], entry: 'https://cdn/entry.js' }
const el = {} as HTMLElement
const run = (opts: MountOptions, contracts = remote.contracts) =>
  mountRemote({ ...remote, contracts }, el, { user: { id: 'u', name: 'Ada' }, bus: new EventBus<ShellEvents>().scope('t') }, opts)

test('mounts, passes the negotiated contract, and unmounts exactly once', async () => {
  let ctx: RemoteContext | undefined
  let unmounted = 0
  const mount = (_: unknown, c: RemoteContext) => { ctx = c; return () => { unmounted++ } }
  const r = await run({ importer: async () => ({ mount }) })
  assert.ok(r.ok)
  assert.equal(ctx?.contract, '1.1')
  assert.equal(ctx.signal.aborted, false)
  r.unmount()
  r.unmount()
  assert.equal(unmounted, 1)
  assert.equal(ctx.signal.aborted, true)
})

test('an incompatible remote is never downloaded', async () => {
  let calls = 0
  const r = await run({ importer: async () => { calls++; return {} } }, ['2.0'])
  assert.equal(!r.ok && r.kind, 'incompatible')
  assert.equal(calls, 0)
})

test('a network error becomes a "load" failure', async () => {
  const r = await run({ importer: async () => { throw new TypeError('Failed to fetch') } })
  assert.equal(!r.ok && r.kind, 'load')
  assert.equal(!r.ok && r.message, 'Failed to fetch')
})

test('a slow download times out, and mount is never called when it finally arrives', async () => {
  let mounted = false
  const importer = async () => { await sleep(40); return { mount: () => { mounted = true; return () => {} } } }
  const r = await run({ importer, timeoutMs: 10 })
  assert.equal(!r.ok && r.kind, 'timeout')
  await sleep(60)
  assert.equal(mounted, false)
})

test('a slow mount times out, sees the abort, and is cleaned up when it finishes', async () => {
  let cleaned = false
  let signal: AbortSignal | undefined
  const mount = async (_: unknown, c: RemoteContext) => { signal = c.signal; await sleep(40); return () => { cleaned = true } }
  const r = await run({ importer: async () => ({ mount }), timeoutMs: 10 })
  assert.equal(!r.ok && r.kind, 'timeout')
  assert.equal(signal?.aborted, true)
  await sleep(60)
  assert.equal(cleaned, true)
})

test('a throwing mount, a missing mount and a missing unmount are all contained', async () => {
  const crash = await run({ importer: async () => ({ mount: () => { throw new Error('boom') } }) })
  assert.equal(!crash.ok && `${crash.kind}: ${crash.message}`, 'mount: boom')
  const none = await run({ importer: async () => ({ default: 1 }) })
  assert.equal(!none.ok && none.kind, 'invalid')
  const leaky = await run({ importer: async () => ({ mount: () => undefined }) })
  assert.equal(!leaky.ok && leaky.kind, 'mount')
})

test('a throwing unmount is reported, not propagated', async () => {
  const errors: unknown[] = []
  const r = await run({ importer: async () => ({ mount: () => () => { throw new Error('late') } }), onCleanupError: (e) => errors.push(e) })
  assert.ok(r.ok)
  assert.doesNotThrow(() => r.unmount())
  assert.equal(errors.length, 1)
})
