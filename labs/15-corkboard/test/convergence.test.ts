// The property the whole design exists for, checked on a hostile simulated network:
//   once the network heals, every client shows exactly the server's board, every op took effect at most
//   once, and every edit a user made is either in the log or was reported back as rejected.
// Virtual time and seeded randomness: `SEED=17 npm test` replays one run exactly.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate as tick } from 'node:timers/promises'
import { BoardService } from '../src/board-service.ts'
import { Hub } from '../src/hub.ts'
import type { Sink } from '../src/hub.ts'
import { COLORS } from '../src/shared/ops.ts'
import type { Op } from '../src/shared/ops.ts'
import { TransportError, canEdit } from '../src/shared/protocol.ts'
import type { StreamEvent, Transport } from '../src/shared/protocol.ts'
import { SyncClient } from '../src/shared/sync-client.ts'
import { createMemoryStorage } from '../src/storage/memory.ts'
import { BOARD, people, prng } from './helpers.ts'

function virtualTime() {
  let now = 0
  let order = 0
  let queue: { at: number; order: number; fn: () => void }[] = []
  return {
    now: () => now,
    schedule(ms: number, fn: () => void) {
      const entry = { at: now + ms, order: order++, fn }
      queue.push(entry)
      return () => void (queue = queue.filter((e) => e !== entry))
    },
    async runUntil(end: number) {
      for (;;) {
        await tick() // let promise callbacks run before time moves on
        queue.sort((a, b) => a.at - b.at || a.order - b.order)
        if (!queue[0] || queue[0].at > end) break
        const next = queue.shift()!
        now = next.at
        next.fn()
      }
      now = end
    },
  }
}

async function simulate(seed: number) {
  const random = prng(seed)
  const chance = (p: number) => random() < p
  const pick = <T>(items: readonly T[]) => items[Math.floor(random() * items.length)]!
  const time = virtualTime()
  let hostile = true

  const storage = createMemoryStorage()
  people(storage)
  const hub = new Hub(storage, { heartbeatMs: 1_000, maxReplay: 15, now: time.now })
  const service = new BoardService(storage, {
    snapshotEvery: 7,
    now: time.now,
    publish: (id, ops) => void (hostile && chance(0.1) ? undefined : hub.publish(id, ops)), // pub/sub loses messages
  })
  const beat = () => {
    hub.heartbeat()
    time.schedule(1_000, beat)
  }
  beat()

  const delay = () => 5 + random() * (hostile && chance(0.1) ? 3_000 : 80)
  const wait = (ms: number) => new Promise<void>((resolve) => void time.schedule(ms, resolve))

  function network(userId: string, clientId: string): Transport {
    /** Requests can vanish before the server sees them, or lose their answer after it did. */
    async function request<T>(handle: () => T): Promise<T> {
      await wait(delay())
      if (hostile && chance(0.15)) throw new TransportError(0)
      const answer = structuredClone(handle())
      await wait(delay())
      if (hostile && chance(0.15)) throw new TransportError(0)
      return answer
    }
    return {
      snapshot: () =>
        request(() => {
          const { seq, notes } = service.current(BOARD)
          return { id: BOARD, title: '', role: storage.role(BOARD, userId)!, seq, notes: [...notes.values()] }
        }),
      send: (ops) => request(() => service.submit(BOARD, userId, ops)),
      open(after, handlers) {
        let open = true
        let arrival = 0
        let leave = () => {}
        const inOrder = (fn: () => void) => {
          arrival = Math.max(arrival, time.now() + delay()) // one TCP stream: late, but never reordered
          time.schedule(arrival - time.now(), () => open && fn())
        }
        const close = () => {
          open = false
          leave()
        }
        const sink: Sink = {
          send(event: StreamEvent) {
            const copy = structuredClone(event)
            if (hostile && chance(0.05)) return // a buggy proxy or gateway swallows one event
            if (hostile && chance(0.05)) inOrder(() => handlers.onEvent(copy)) // or repeats it
            inOrder(() => handlers.onEvent(copy))
            if (hostile && chance(0.04)) inOrder(() => (close(), handlers.onClose()))
          },
          end: () => inOrder(() => (close(), handlers.onClose())),
        }
        time.schedule(delay(), () => {
          if (!open) return
          const role = storage.role(BOARD, userId)!
          leave = hub.connect({ boardId: BOARD, clientId, sessionId: '', user: storage.user(userId)!, role, after, sink })
        })
        return close
      },
    }
  }

  const noteIds = Array.from({ length: 6 }, (_, i) => `note-${seed}-${i}`)
  const made = new Set<string>() // op ids
  const rejected = new Set<string>()
  const crashed = new Set<SyncClient>()
  const resentAfterCrash = new Set<string>()

  const clients = ['ada', 'bo', 'bo'].map((userId, i) => {
    const outbox = new Map<string, Op>()
    const start = (restored: Op[]) => {
      const client: SyncClient = new SyncClient({
        transport: network(userId, `client-${i}-${seed}`),
        clock: { schedule: time.schedule, random },
        batchSize: 3,
        outbox: {
          put: (op) => void outbox.set(op.id, op),
          remove: (ids) => !crashed.has(client) && ids.forEach((id) => outbox.delete(id)),
        },
        onRejected: (list) => !crashed.has(client) && list.forEach((r) => rejected.add(r.op.id)),
      })
      client.start(restored)
      return client
    }
    return { userId, outbox, start, client: start([]) }
  })

  let opCount = 0
  const edit = (c: (typeof clients)[number]) => {
    if (!canEdit(c.client.role)) return
    const id = `op-${seed}-${String(++opCount).padStart(4, '0')}`
    const noteId = pick(noteIds)
    const pos = { x: Math.floor(random() * 1000), y: Math.floor(random() * 1000) }
    const text = `t${opCount}`
    const color = pick(COLORS)
    // Mostly sensible edits to what this user sees, sometimes a deliberate clash.
    const exists = c.client.store.view.has(noteId)
    const kind = chance(0.8) ? (exists ? 0.3 + random() * 0.7 : 0) : random()
    const before = c.client.store.pending.length
    if (kind < 0.3) c.client.submit({ id, kind: 'add', noteId, pos, text, color })
    else if (kind < 0.85) c.client.submit({ id, kind: 'set', noteId, fields: pick([{ pos }, { text }, { color }, { pos, color }]) })
    else c.client.submit({ id, kind: 'delete', noteId })
    if (c.client.store.pending.length > before) made.add(id) // otherwise merged into an earlier op
  }

  for (let step = 0; step < 120; step++) {
    const c = pick(clients)
    const dice = random()
    if (dice < 0.75) edit(c)
    else if (dice < 0.83) c.client.setOnline(false)
    else if (dice < 0.93) c.client.setOnline(true)
    else if (dice < 0.96) {
      crashed.add(c.client)
      c.client.stop() // the tab crashes: memory is gone, the outbox is not
      for (const id of c.outbox.keys()) resentAfterCrash.add(id)
      c.client = c.start([...c.outbox.values()])
    } else {
      const role = pick(['editor', 'viewer'] as const)
      storage.setRole(BOARD, 'bo', role)
      hub.roleChanged(BOARD, 'bo', role)
    }
    await time.runUntil(time.now() + random() * 400)
  }

  hostile = false
  for (const c of clients) c.client.setOnline(true)
  await time.runUntil(time.now() + 120_000)

  const server = service.current(BOARD)
  const log = storage.opsAfter(BOARD, 0, 10_000)
  const plain = (notes: ReadonlyMap<string, unknown>) => Object.fromEntries(notes)
  clients.forEach(({ client, outbox }, i) => {
    assert.equal(client.status, 'live', `client ${i} is live`)
    assert.equal(client.store.seq, server.seq, `client ${i} caught up`)
    assert.equal(client.store.pending.length, 0, `client ${i} has nothing pending`)
    assert.equal(outbox.size, 0, `client ${i} has an empty outbox`)
    assert.deepEqual(plain(client.store.view), plain(server.notes), `client ${i} shows the server's board`)
    assert.equal(client.role, storage.role(BOARD, clients[i]!.userId), `client ${i} knows its role`)
  })
  assert.deepEqual(log.map((op) => op.seq), log.map((_, i) => i + 1), 'seq is gap-free')
  assert.equal(new Set(log.map((op) => op.id)).size, log.length, 'no op was applied twice')
  const inLog = new Set(log.map((op) => op.id))
  for (const id of made) {
    assert.ok(inLog.has(id) || rejected.has(id), `op ${id} vanished silently`)
    // Known limit: rejections are not remembered. A dead tab's delayed request can arrive after its
    // successor's retry was refused, and be accepted if the board changed in between.
    const both = inLog.has(id) && rejected.has(id)
    assert.ok(!both || resentAfterCrash.has(id), `op ${id} was applied, yet reported as rejected`)
  }
  return { made: made.size, applied: log.length, rejected: rejected.size }
}

test('all clients converge on a hostile network', async (t) => {
  const seeds = process.env.SEED ? [Number(process.env.SEED)] : Array.from({ length: Number(process.env.RUNS ?? 150) }, (_, i) => i + 1)
  const total = { made: 0, applied: 0, rejected: 0 }
  for (const seed of seeds) {
    try {
      const run = await simulate(seed)
      for (const key of ['made', 'applied', 'rejected'] as const) total[key] += run[key]
    } catch (error) {
      throw new Error(`seed ${seed} failed: ${(error as Error).message}`, { cause: error })
    }
  }
  t.diagnostic(`${seeds.length} runs: ${total.made} ops made, ${total.applied} applied, ${total.rejected} rejected`)
})
