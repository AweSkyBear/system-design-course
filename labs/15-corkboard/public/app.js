import { createHttpTransport } from '/shared/http-transport.ts'
import { COLORS } from '/shared/ops.ts'
import { canEdit } from '/shared/protocol.ts'
import { SyncClient } from '/shared/sync-client.ts'
import { LIMITS } from '/shared/validate.ts'
import { openOutbox } from '/outbox.js'

const NOTE = { width: 200, height: 160 }
const $ = (id) => document.getElementById(id)
const clamp = (value, max) => Math.round(Math.max(0, Math.min(max, value)))
const onBoard = (pos) => ({
  x: clamp(pos.x, LIMITS.boardWidth - NOTE.width),
  y: clamp(pos.y, LIMITS.boardHeight - NOTE.height),
})

/** Small DOM helper. Text always goes through textContent, so user data can never become markup. */
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag)
  for (const [key, value] of Object.entries(props)) {
    if (key in node) node[key] = value
    else node.setAttribute(key, value)
  }
  node.append(...children)
  return node
}
function avatar(person) {
  const node = el('span', { className: 'avatar', textContent: person.name.slice(0, 2), title: person.name })
  node.style.setProperty('--who', person.color)
  return node
}
function toast(text) {
  const node = el('div', { className: 'toast', textContent: text })
  $('toasts').append(node)
  setTimeout(() => node.remove(), 7000)
}
async function api(method, path, body) {
  const response = await fetch(`/api${path}`, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body && JSON.stringify(body),
  })
  const data = await response.json()
  if (!response.ok) throw Object.assign(new Error(data.title), { status: response.status })
  return data
}

// ---- Sign in --------------------------------------------------------------------------------------

async function showSignIn() {
  $('app').hidden = true
  $('sign-in').hidden = false
  const other = location.hostname === 'localhost' ? '127.0.0.1' : 'localhost'
  $('second-person').textContent =
    `To be two people at once, open http://${other}:${location.port}/ in a second window: another host name, another cookie.`
  const people = await api('GET', '/users')
  $('people').replaceChildren(
    ...people.map((person) => {
      const button = el('button', { type: 'button' }, avatar(person), person.name)
      button.onclick = async () => {
        await api('POST', '/session', { userId: person.id })
        location.reload()
      }
      return button
    }),
  )
}

// ---- Board ----------------------------------------------------------------------------------------

async function showBoard(user) {
  const boards = await api('GET', '/boards')
  const board = boards.find((b) => b.id === location.hash.slice(1)) ?? boards[0]
  $('app').hidden = false
  $('boards').replaceChildren(...boards.map((b) => el('option', { value: b.id, textContent: b.title, selected: b === board })))
  $('boards').onchange = () => (location.hash = $('boards').value)
  addEventListener('hashchange', () => location.reload())
  $('sign-out').onclick = async () => {
    await api('DELETE', '/session')
    location.reload()
  }
  setUpNewBoard()
  if (!board) return toast('You are not a member of any board yet. Create one with +.')
  document.title = `${board.title} · Corkboard`

  const clientId = crypto.randomUUID() // one per tab
  const transport = createHttpTransport({ boardId: board.id, clientId })
  const outbox = await openOutbox(`${user.id}/${board.id}`)
  if (!outbox.durable) toast('This browser refuses local storage. Unsent changes will be lost if you close the tab.')
  if (outbox.expired) toast(`${outbox.expired} change(s) older than 7 days were never sent and have been dropped.`)

  let scheduled = false
  const client = new SyncClient({
    transport,
    outbox,
    // Many ops can arrive in one frame; draw once.
    onChange: () => {
      if (scheduled) return
      scheduled = true
      requestAnimationFrame(() => {
        scheduled = false
        render()
      })
    },
    onRejected: explainRejections,
    onRemoteOps: (ops) => {
      for (const op of ops) serverLog.unshift(`#${op.seq} ${op.actor} ${describe(op)}`)
      serverLog.length = Math.min(serverLog.length, 40)
    },
  })
  const { store } = client
  const serverLog = []
  const submit = (op) => client.submit({ id: crypto.randomUUID(), ...op })
  const setFields = (noteId, fields) => submit({ kind: 'set', noteId, fields })

  function explainRejections(rejections) {
    // One lost note can take several queued edits with it; say it once.
    const useful = rejections.filter((r) => r.op.kind !== 'delete')
    if (!useful.length) return
    const { op, code } = useful[0]
    const text = op.text ?? op.fields?.text
    const why = {
      note_gone: 'Someone deleted this note, so your edit was dropped.',
      board_full: `This board has reached its limit of ${LIMITS.notesPerBoard} notes.`,
      forbidden: 'You can no longer edit this board. Your unsent changes were undone.',
    }[code]
    toast(`${why ?? 'The server refused a change, so it was undone.'}${text ? ` Your text: “${text}”` : ''}`)
  }

  // -- Notes: one element per note, reused across renders, so focus, selection and drags survive updates.
  const elements = new Map()
  let drag = null // { id, pos, dx, dy, startX, startY, moved }
  let editing = null // { id, area, saved, timer }

  function createNote(id) {
    const text = el('p')
    const recolour = el('button', { type: 'button', textContent: 'Colour', title: 'Next colour (C)', tabIndex: -1 })
    const remove = el('button', { type: 'button', textContent: 'Delete', title: 'Delete (Del)', tabIndex: -1 })
    const node = el(
      'article',
      { className: 'note', tabIndex: 0, role: 'group', 'aria-roledescription': 'sticky note', 'aria-describedby': 'help' },
      text,
      el('footer', {}, recolour, remove, el('span', { className: 'sync', textContent: 'not sent yet' })),
    )
    recolour.onclick = () => nextColour(id)
    remove.onclick = () => deleteNote(id)
    node.addEventListener('dblclick', () => startEditing(id))
    node.addEventListener('keydown', (event) => onNoteKey(event, id))
    node.addEventListener('pointerdown', (event) => onPointerDown(event, id, node))
    node.addEventListener('pointermove', onPointerMove)
    node.addEventListener('pointerup', () => endDrag(true))
    node.addEventListener('pointercancel', () => endDrag(false))
    return { node, text }
  }

  function render() {
    const editable = canEdit(client.role) && client.status !== 'no-access' && client.status !== 'signed-out'
    document.body.classList.toggle('editable', editable)
    const view = store.view
    const waiting = new Set(store.pending.filter((p) => p.ackedSeq === null).map((p) => p.op.noteId))
    if (editing && (!editable || !view.has(editing.id))) stopEditing(false)
    if (drag && (!editable || !view.has(drag.id))) drag = null

    for (const [id, { node }] of elements) {
      if (view.has(id)) continue
      const hadFocus = node.contains(document.activeElement)
      node.remove()
      elements.delete(id)
      if (hadFocus) $('viewport').focus()
    }
    for (const note of view.values()) {
      let entry = elements.get(note.id)
      if (!entry) {
        elements.set(note.id, (entry = createNote(note.id)))
        $('notes').append(entry.node)
      }
      const { node, text } = entry
      const dragging = drag?.id === note.id && drag.moved
      const pos = dragging ? drag.pos : note.pos
      node.style.setProperty('--x', `${pos.x}px`)
      node.style.setProperty('--y', `${pos.y}px`)
      node.dataset.color = note.color
      node.classList.toggle('dragging', dragging)
      node.classList.toggle('pending', waiting.has(note.id))
      if (text.textContent !== note.text) text.textContent = note.text
      const label = `${note.text || 'Empty note'}. ${note.color}${waiting.has(note.id) ? ', not sent yet' : ''}`
      if (node.getAttribute('aria-label') !== label) node.setAttribute('aria-label', label)
    }
    $('empty').hidden = view.size > 0 || !client.role

    renderStatus()
    renderPeers()
    if (!$('inspector').hidden) renderInspector(view)
  }

  function renderStatus() {
    const n = store.unacked
    const changes = `${n} change${n === 1 ? '' : 's'}`
    const [tone, text] = {
      live: n ? ['wait', `Saving ${changes}…`] : ['ok', client.role === 'viewer' ? 'Live · view only' : 'Live · all changes saved'],
      connecting: ['wait', n ? `Reconnecting… ${changes} waiting` : 'Connecting…'],
      offline: ['wait', n ? `Offline · ${changes} waiting` : 'Offline'],
      'signed-out': ['bad', 'Signed out'],
      'no-access': ['bad', 'You no longer have access to this board'],
    }[client.status]
    $('status').dataset.tone = tone
    if ($('status').textContent !== text) $('status').textContent = text
    if (client.status === 'signed-out' && $('sign-in').hidden) showSignIn() // unsent work waits in the outbox
  }

  const cursors = new Map()
  let peersShown = ''
  function renderPeers() {
    const people = new Map([[user.id, user], ...[...client.peers.values()].map((p) => [p.userId, { ...p, id: p.userId }])])
    const key = [...people.keys()].join()
    if (key !== peersShown) {
      peersShown = key
      $('peers').replaceChildren(...[...people.values()].map((p) => el('li', {}, avatar(p))))
    }
    for (const [id, node] of cursors) {
      if (client.peers.get(id)?.cursor) continue
      node.remove()
      cursors.delete(id)
    }
    for (const peer of client.peers.values()) {
      if (!peer.cursor) continue
      let node = cursors.get(peer.clientId)
      if (!node) {
        node = el('div', { className: 'cursor' }, el('span', { textContent: peer.name }))
        node.style.setProperty('--who', peer.color)
        cursors.set(peer.clientId, node)
        $('cursors').append(node)
      }
      const { x, y } = peer.cursor
      node.style.transform = `translate(${clamp(x, LIMITS.boardWidth)}px, ${clamp(y, LIMITS.boardHeight)}px)`
    }
  }

  function describe(op) {
    const what = op.kind === 'set' ? `set ${Object.keys(op.fields).join('+')}` : op.kind
    return `${what} ${op.noteId.slice(-6)}`
  }
  function renderInspector(view) {
    $('i-seq').textContent = store.seq
    $('i-notes').textContent = view.size
    $('i-count').textContent = store.pending.length
    const state = (p) => (p.ackedSeq !== null ? `accepted as #${p.ackedSeq}` : p.sent ? 'sent' : 'queued')
    const line = (text) => el('li', { textContent: text })
    $('i-pending').replaceChildren(...store.pending.map((p) => line(`${describe(p.op)} · ${state(p)}`)))
    $('i-log').replaceChildren(...serverLog.map(line))
  }

  // -- Moving with a pointer. The board only hears about the drop: one drag is one op.
  function onPointerDown(event, id, node) {
    if (event.button !== 0 || !canEdit(client.role) || editing?.id === id || event.target.closest('button')) return
    const { pos } = store.view.get(id)
    drag = { id, pos, startX: event.clientX, startY: event.clientY, from: pos, moved: false }
    node.setPointerCapture(event.pointerId)
  }
  function onPointerMove(event) {
    if (!drag) return
    const dx = event.clientX - drag.startX
    const dy = event.clientY - drag.startY
    if (!drag.moved && Math.hypot(dx, dy) < 4) return // a click, not a drag
    drag.moved = true
    drag.pos = onBoard({ x: drag.from.x + dx, y: drag.from.y + dy })
    render()
  }
  function endDrag(commit) {
    const done = drag
    drag = null
    if (done?.moved && commit) setFields(done.id, { pos: done.pos })
    render()
  }

  // -- Keyboard
  function onNoteKey(event, id) {
    if (event.target.localName === 'textarea' || event.target.localName === 'button' || !canEdit(client.role)) return
    if (event.ctrlKey || event.metaKey || event.altKey) return
    const note = store.view.get(id)
    const step = event.shiftKey ? 96 : 24
    const move = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[event.key]
    if (move) {
      const pos = onBoard({ x: note.pos.x + move[0], y: note.pos.y + move[1] })
      if (pos.x !== note.pos.x || pos.y !== note.pos.y) setFields(id, { pos })
      elements.get(id).node.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    } else if (event.key === 'Enter') startEditing(id)
    else if (event.key === 'Delete' || event.key === 'Backspace') deleteNote(id)
    else if (event.key === 'c' || event.key === 'C') nextColour(id)
    else return
    event.preventDefault()
  }
  addEventListener('keydown', (event) => {
    const typing = /^(input|textarea|select)$/.test(event.target.localName) || document.querySelector('dialog[open]')
    if (typing || event.ctrlKey || event.metaKey || event.altKey || event.key.toLowerCase() !== 'n') return
    event.preventDefault()
    addNote()
  })

  function nextColour(id) {
    const { color } = store.view.get(id)
    setFields(id, { color: COLORS[(COLORS.indexOf(color) + 1) % COLORS.length] })
  }
  const deleteNote = (id) => submit({ kind: 'delete', noteId: id })

  // -- Editing text. The textarea belongs to the user while it is open: remote text never replaces it.
  function startEditing(id) {
    if (!canEdit(client.role) || editing?.id === id) return
    stopEditing(true)
    const { node, text } = elements.get(id)
    const saved = store.view.get(id).text
    const area = el('textarea', { value: saved, maxLength: LIMITS.textLength, 'aria-label': 'Note text' })
    editing = { id, area, saved, timer: 0 }
    text.hidden = true
    text.after(area)
    area.oninput = () => {
      clearTimeout(editing.timer)
      editing.timer = setTimeout(saveText, 400) // others see it grow, without one op per keystroke
    }
    area.onblur = () => stopEditing(true)
    area.onkeydown = (event) => {
      if (event.key !== 'Escape') return
      stopEditing(true)
      node.focus()
    }
    area.focus()
    area.setSelectionRange(saved.length, saved.length)
  }
  function saveText() {
    if (!editing || editing.area.value === editing.saved) return
    editing.saved = editing.area.value
    setFields(editing.id, { text: editing.saved })
  }
  function stopEditing(save) {
    if (!editing) return
    clearTimeout(editing.timer)
    if (save) saveText()
    else if (editing.area.value !== editing.saved) toast(`This note can no longer be edited. Your text: “${editing.area.value}”`)
    const { id, area } = editing
    editing = null // before remove(): removing a focused element fires blur
    area.remove()
    const entry = elements.get(id)
    if (entry) entry.text.hidden = false
  }
  addEventListener('pagehide', () => stopEditing(true))

  // -- New notes
  let colour = 'yellow'
  $('palette').replaceChildren(
    ...COLORS.map((c) => {
      const input = el('input', { type: 'radio', name: 'colour', value: c, checked: c === colour, 'aria-label': c })
      input.dataset.color = c
      input.onchange = () => (colour = c)
      return input
    }),
  )
  function addNote() {
    if (!canEdit(client.role)) return
    const noteId = crypto.randomUUID()
    const { scrollLeft, scrollTop, clientWidth, clientHeight } = $('viewport')
    const scatter = () => (Math.random() - 0.5) * 120
    const pos = onBoard({
      x: scrollLeft + (clientWidth - NOTE.width) / 2 + scatter(),
      y: scrollTop + (clientHeight - NOTE.height) / 2 + scatter(),
    })
    submit({ kind: 'add', noteId, pos, text: '', color: colour })
    render() // the element must exist before it can take focus
    startEditing(noteId)
  }
  $('add').onclick = addNote

  // -- My cursor: at most 10 messages per second, and none when nobody is watching.
  let cursor = null
  let cursorTimer = 0
  const sendCursor = () => {
    cursorTimer = 0
    if (client.status === 'live' && client.peers.size && canEdit(client.role)) transport.cursor(cursor).catch(() => {})
  }
  const moveCursor = (next) => {
    cursor = next
    cursorTimer ||= setTimeout(sendCursor, 100)
  }
  $('canvas').addEventListener('pointermove', (event) => {
    const box = $('canvas').getBoundingClientRect()
    moveCursor({ x: Math.round(event.clientX - box.left), y: Math.round(event.clientY - box.top) })
  })
  $('canvas').addEventListener('pointerleave', () => moveCursor(null))

  // -- Header
  $('offline').onchange = () => client.setOnline(!$('offline').checked)
  addEventListener('online', () => {
    if (client.status !== 'connecting') return
    client.setOnline(false) // skip the rest of the backoff: the browser says the network is back
    client.setOnline(true)
  })
  $('inspect').onclick = () => {
    $('inspector').hidden = !$('inspector').hidden
    $('inspect').setAttribute('aria-expanded', String(!$('inspector').hidden))
    render()
  }
  $('drop').onclick = () => {
    if ($('offline').checked) return
    client.setOnline(false)
    client.setOnline(true)
  }
  $('share').onclick = () => showMembers(board, client)

  client.start(outbox.ops)
}

async function showMembers(board, client) {
  const [members, everyone] = await Promise.all([api('GET', `/boards/${board.id}/members`), api('GET', '/users')])
  const roles = new Map(members.map((m) => [m.id, m.role]))
  $('member-list').replaceChildren(
    ...everyone
      .filter((person) => client.role === 'owner' || roles.has(person.id))
      .map((person) => {
        const role = roles.get(person.id) ?? 'none'
        const row = el('li', {}, avatar(person), el('span', { textContent: person.name }))
        if (client.role !== 'owner' || role === 'owner') {
          row.append(el('span', { textContent: role }))
          return row
        }
        const names = { editor: 'editor', viewer: 'viewer', none: 'no access' }
        const select = el('select', { 'aria-label': `Role of ${person.name}` })
        for (const [value, textContent] of Object.entries(names)) select.append(el('option', { value, textContent, selected: value === role }))
        select.onchange = () => {
          const path = `/boards/${board.id}/members/${person.id}`
          const change = select.value === 'none' ? api('DELETE', path) : api('PUT', path, { role: select.value })
          change.catch((error) => toast(error.message))
        }
        row.append(select)
        return row
      }),
  )
  $('members').showModal()
}

function setUpNewBoard() {
  $('new-board').onclick = () => {
    $('board-name').value = ''
    $('board-dialog').returnValue = ''
    $('board-dialog').showModal()
  }
  $('board-cancel').onclick = () => $('board-dialog').close()
  $('board-dialog').onclose = async () => {
    const title = $('board-name').value.trim()
    if ($('board-dialog').returnValue !== 'create' || !title) return
    try {
      location.hash = (await api('POST', '/boards', { title })).id
    } catch (error) {
      toast(error.message)
    }
  }
}

try {
  await showBoard(await api('GET', '/session'))
} catch (error) {
  if (error.status === 401) await showSignIn()
  else throw error
}
