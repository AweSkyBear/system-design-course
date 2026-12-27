// Five short stories, in virtual time, that print the three states side by side: npm run scenarios
import { BoardServer, demoSnapshot, demoUsers } from './board-server.ts'
import { ClientStore } from './client-store.ts'
import { changedFields } from './edit.ts'
import type { Op, Tables } from './model.ts'
import { Outbox } from './outbox.ts'
import type { Transport } from './outbox.ts'

const [ada, grace] = [demoUsers.u1!, demoUsers.u2!]
const show = (t: Tables) => (t.boards.b1?.noteIds ?? []).map((id) => `${id}:${t.notes[id]!.color}:${t.notes[id]!.text}`).join(' | ')
const describe = (op: Op) => `${op.kind} ${op.noteId}${op.kind === 'update' ? ' ' + JSON.stringify(op.fields) : ''}`

function world(send?: (op: Op, submit: () => ReturnType<BoardServer['submit']>, attempt: number) => ReturnType<BoardServer['submit']>) {
  const server = new BoardServer()
  server.seed(demoSnapshot())
  const store = new ClientStore()
  store.receiveSnapshot(server.snapshot('b1')!)
  let attempt = 0
  let waited = 0
  const net: Transport = {
    send: async (op) => {
      const submit = () => server.submit(op, ada)
      return send ? send(op, submit, ++attempt) : submit()
    },
    pull: async (id, after) => server.since(id, after),
  }
  const outbox = new Outbox(store, net, {
    boardId: 'b1',
    random: () => 1,
    sleep: async (ms) => void (waited += ms),
    onStatus: (s) => console.log(`    outbox: ${s}`),
  })
  const print = (when: string) => {
    console.log(`  ${when}`)
    console.log(`    confirmed (seq ${store.confirmed.boards.b1!.seq})  ${show(store.confirmed)}`)
    console.log(`    pending             ${store.pending.map(describe).join(', ') || '-'}`)
    console.log(`    rendered            ${show(store.rendered)}`)
  }
  return { server, store, outbox, print, waited: () => waited }
}

let n = 0
const update = (noteId: string, fields: Partial<{ text: string; color: string }>): Op => ({ id: `op-${++n}`, boardId: 'b1', noteId, kind: 'update', fields })

{
  console.log('1. Rebase: a colleague writes while our edit is still pending')
  const w = world()
  w.store.enqueue(update('n1', { text: 'Release notes v2' }))
  w.server.submit(update('n2', { color: 'blue' }), grace)
  w.store.receiveEvents('b1', w.server.since('b1', 3))
  w.print('Grace\'s op arrived first:')
  await w.outbox.flush()
  w.print('after our ack:')
}
{
  console.log('\n2. Rollback: the server refuses the first of two edits')
  const w = world()
  w.store.enqueue(update('n1', { text: 'x'.repeat(141) }))
  w.store.enqueue(update('n3', { text: 'Book the big room' }))
  await w.outbox.flush()
  w.print('one gone, one kept:')
}
{
  console.log('\n3. Lost response: the write happened, the answer did not arrive')
  const w = world((_op, submit, attempt) => {
    const result = submit()
    if (attempt === 1) throw new Error('connection lost')
    console.log(`    server: attempt ${attempt} is a duplicate: ${'duplicate' in result}`)
    return result
  })
  w.store.enqueue({ id: 'op-add', boardId: 'b1', noteId: 'n4', kind: 'add', authorId: 'u1', fields: { text: 'Order cake', color: 'yellow' } })
  await w.outbox.flush()
  w.print(`after a retry ${w.waited()} ms later, still one cake:`)
}
{
  console.log('\n4. Out of order: seq 5 arrives before seq 4')
  const w = world()
  w.server.submit(update('n3', { text: 'first' }), grace)
  w.server.submit(update('n3', { text: 'second' }), grace)
  const [four, five] = w.server.since('b1', 3)
  console.log(`    complete after seq 5 alone: ${w.store.receiveEvents('b1', [five!])}`)
  w.print('seq 5 is buffered, not applied:')
  console.log(`    complete after seq 4: ${w.store.receiveEvents('b1', [four!])}`)
  w.print('both applied, in order:')
}
{
  console.log('\n5. Two people, one note: Ada changes the text, Grace the colour')
  const w = world()
  const opened = w.store.rendered.notes.n1!
  w.server.submit(update('n1', { color: 'blue' }), grace)
  w.store.enqueue(update('n1', changedFields(opened, { text: 'Release notes v2', color: opened.color })))
  await w.outbox.flush()
  w.print('exercise 1 asks why Grace is not happy:')
}
