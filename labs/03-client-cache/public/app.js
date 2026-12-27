// The page: three views of one ClientStore. All data logic lives in /src and is shared with the tests.
import { ClientStore } from '/src/client-store.ts'
import { changedFields } from '/src/edit.ts'
import { Outbox } from '/src/outbox.ts'

const boardId = 'b1'
const $ = (id) => document.getElementById(id)
const store = new ClientStore()

const headers = (user) => ({ 'content-type': 'application/json', 'x-lab-user': user, 'x-lab-latency': $('latency').value })
const net = {
  async send(op) {
    const res = await fetch(`/boards/${boardId}/ops`, {
      method: 'POST',
      headers: { ...headers('u1'), 'x-lab-fault': $('fault').value },
      body: JSON.stringify(op),
    })
    const body = await res.json()
    return res.ok ? body : { ok: false, status: res.status, reason: body.reason }
  },
  async pull(id, after) {
    const res = await fetch(`/boards/${id}/ops?after=${after}`, { headers: headers('u1') })
    if (!res.ok) throw new Error(`pull failed: ${res.status}`)
    return res.json()
  },
}
const outbox = new Outbox(store, net, { boardId, onStatus: (s) => ($('status').textContent = `Outbox: ${s}`) })

const newId = () => crypto.randomUUID()
function write(op) {
  store.enqueue({ id: newId(), boardId, ...op })
  void outbox.flush()
}

// --- rendering -------------------------------------------------------------------------------------

function noteItem(tables, id, editable) {
  const note = tables.notes[id]
  const li = document.createElement('li')
  li.className = 'note'
  li.style.background = `var(--${note.color})`
  const body = document.createElement('div')
  const author = document.createElement('small')
  author.textContent = tables.users[note.authorId]?.name ?? 'you'
  body.append(note.text, author)
  li.append(body)
  if (editable) {
    li.classList.toggle('is-pending', store.pending.some((op) => op.noteId === id))
    li.append(button('Edit', `Edit ${note.text}`, `edit-${id}`, () => openEditor(id)))
    li.append(button('✕', `Delete ${note.text}`, `delete-${id}`, () => write({ kind: 'delete', noteId: id })))
  }
  return li
}

function button(label, name, id, onClick) {
  const b = document.createElement('button')
  b.type = 'button'
  b.id = id
  b.textContent = label
  b.setAttribute('aria-label', name)
  b.addEventListener('click', onClick)
  return b
}

const line = (text) => Object.assign(document.createElement('li'), { textContent: text })
const summary = (op) => `${op.kind} ${op.noteId.slice(0, 8)} ${op.fields ? JSON.stringify(op.fields) : ''}`

let shownRejections = 0
let hadPending = true
function render() {
  const focused = document.activeElement?.id
  const list = (tables, editable) => (tables.boards[boardId]?.noteIds ?? []).map((id) => noteItem(tables, id, editable))
  $('rendered').replaceChildren(...list(store.rendered, true))
  $('confirmed').replaceChildren(...list(store.confirmed, false))
  $('pending').replaceChildren(...store.pending.map((op) => line(summary(op))))
  $('rejected').replaceChildren(...store.rejected.map((r) => line(`${summary(r.op)}: ${r.reason}`)))
  $('seq').textContent = String(store.confirmed.boards[boardId]?.seq ?? 0)
  if (store.rejected.length > shownRejections) {
    shownRejections = store.rejected.length
    $('status').textContent = `Not saved, change undone: ${store.rejected.at(-1).reason}.`
  } else if (!store.pending.length && hadPending) $('status').textContent = 'Everything is saved.'
  hadPending = store.pending.length > 0
  if (focused) $(focused)?.focus() // the lists are rebuilt on every change: keep keyboard focus in place
}
store.subscribe(render)

// --- controls --------------------------------------------------------------------------------------

function openEditor(noteId) {
  const opened = store.rendered.notes[noteId]
  $('edit-text').value = opened.text
  $('edit-color').value = opened.color
  const dialog = $('editor')
  dialog.returnValue = ''
  dialog.onclose = () => {
    if (dialog.returnValue === 'save')
      write({ kind: 'update', noteId, fields: changedFields(opened, { text: $('edit-text').value, color: $('edit-color').value }) })
    $(`edit-${noteId}`)?.focus() // the button we came from was rebuilt meanwhile
  }
  dialog.showModal()
}

$('add').addEventListener('submit', (e) => {
  e.preventDefault()
  write({ kind: 'add', noteId: newId(), authorId: 'u1', fields: { text: $('new-text').value, color: 'yellow' } })
  $('new-text').value = ''
})
$('network').addEventListener('submit', (e) => e.preventDefault())
$('latency').addEventListener('input', () => ($('latency-value').textContent = `${$('latency').value} ms`))
$('offline').addEventListener('change', () => {
  outbox.online = !$('offline').checked
  $('status').textContent = outbox.online ? 'Back online.' : 'Offline: edits are queued.'
})

let turn = 0
$('colleague').addEventListener('click', async () => {
  // Straight to the server as another user: our page learns about it from the next pull.
  const board = await (await fetch(`/boards/${boardId}`)).json()
  const note = board.notes[turn++ % board.notes.length]
  if (!note) return
  const colors = ['yellow', 'green', 'pink', 'blue']
  const color = colors[(colors.indexOf(note.color) + 1) % colors.length]
  const op = { id: newId(), boardId, noteId: note.id, kind: 'update', fields: { color } }
  await fetch(`/boards/${boardId}/ops`, { method: 'POST', headers: { ...headers('u2'), 'x-lab-latency': '0' }, body: JSON.stringify(op) })
  $('status').textContent = `Grace made "${note.text}" ${color} on the server.`
})

async function pullForever() {
  for (;;) {
    await new Promise((r) => setTimeout(r, 1000))
    if ($('autopull').checked) await outbox.pull()
  }
}

$('latency-value').textContent = `${$('latency').value} ms` // browsers restore form values on reload
outbox.online = !$('offline').checked
store.receiveSnapshot(await (await fetch(`/boards/${boardId}`)).json())
void pullForever()
