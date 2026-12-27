import { BoardView, reconnectDelay } from '/client.js'

const BOARD = 'demo'
const peers = await (await fetch('/peers')).json()
const post = (url, body) =>
  fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
const $ = (root, selector) => root.querySelector(selector)

class Client {
  constructor(number, gateway) {
    this.id = `client-${number}-${crypto.randomUUID().slice(0, 8)}`
    this.gateway = gateway
    this.view = new BoardView()
    this.attempt = 0
    this.offline = false
    this.cursors = new Map()

    const root = document.querySelector('#client').content.cloneNode(true).querySelector('article')
    this.el = {
      title: $(root, 'h2'), status: $(root, '.status'), board: $(root, '.board'), log: $(root, '.log'),
      switch: $(root, '.switch'), offline: $(root, '.offline'),
    }
    this.number = number
    this.el.board.setAttribute('aria-label', `Board of client ${number}. Arrow keys move a focused note, Delete removes it.`)
    $(root, 'form').addEventListener('submit', (e) => {
      e.preventDefault()
      const input = e.target.elements.text
      this.send({ type: 'add', noteId: crypto.randomUUID(), x: 10 + Math.random() * 60, y: 10 + Math.random() * 60, text: input.value })
      input.value = ''
    })
    $(root, '.drop').addEventListener('click', () => post(`${peers[this.gateway]}/clients/${this.id}/drop`, {}))
    this.el.offline.addEventListener('click', () => this.toggleOffline())
    this.el.board.addEventListener('pointermove', (e) => this.sendCursor(e))
    document.querySelector('#clients').append(root)
    this.connect()
  }

  connect() {
    clearTimeout(this.timer)
    const resume = this.view.seq === null ? '' : `&lastSeq=${this.view.seq}`
    const source = new EventSource(`${peers[this.gateway]}/boards/${BOARD}/events?client=${this.id}${resume}`)
    this.source = source
    this.setStatus('waiting', 'connecting')
    source.addEventListener('open', () => {
      this.attempt = 0
      this.log('status-line', `connected to ${'AB'[this.gateway]}${resume ? `, resuming after ${this.view.seq}` : ''}`)
      this.setStatus('live')
    })
    source.addEventListener('snapshot', (e) => {
      const snapshot = JSON.parse(e.data)
      this.view.applySnapshot(snapshot)
      this.log('snapshot', `snapshot  seq ${snapshot.seq}, ${snapshot.notes.length} notes`)
      this.render()
    })
    source.addEventListener('op', (e) => {
      const op = JSON.parse(e.data)
      const result = this.view.applyOp(op)
      this.log('replay', `op ${op.seq}  ${op.type}  ${result}`)
      if (result === 'gap') return this.reconnect('gap detected')
      this.render()
    })
    source.addEventListener('cursor', (e) => {
      const cursor = JSON.parse(e.data)
      this.cursors.set(cursor.clientId, cursor)
      this.render()
    })
    source.onerror = () => this.reconnect('connection lost')
  }

  /** We take over from EventSource's own fixed-delay retry to add backoff, jitter and a gateway switch. */
  reconnect(reason) {
    this.source.close()
    if (this.offline) return
    if (this.el.switch.checked) this.gateway = 1 - this.gateway
    const delay = reconnectDelay(this.attempt++, Math.random)
    this.log('status-line', `${reason}, retrying in ${Math.round(delay)} ms`)
    this.setStatus('waiting', 'reconnecting')
    clearTimeout(this.timer)
    this.timer = setTimeout(() => this.connect(), delay)
  }

  toggleOffline() {
    this.offline = !this.offline
    this.el.offline.textContent = this.offline ? 'Go online' : 'Go offline'
    this.el.offline.setAttribute('aria-pressed', String(this.offline))
    if (!this.offline) return this.connect()
    clearTimeout(this.timer)
    this.source.close()
    this.log('status-line', `offline at seq ${this.view.seq}`)
    this.setStatus('offline')
  }

  /** No outbox here: that is lab 03. While offline, edits from this client are refused. */
  async send(op) {
    if (this.offline) return this.log('status-line', 'offline: op not sent (see lab 03 for the outbox)')
    try {
      const res = await post(`${peers[this.gateway]}/boards/${BOARD}/ops`, { opId: crypto.randomUUID(), ...op })
      if (!res.ok) this.log('status-line', `op rejected: ${res.status}`)
    } catch {
      this.log('status-line', 'op failed: gateway unreachable')
    }
  }

  sendCursor(e) {
    const now = performance.now()
    if (this.offline || now - (this.lastCursor ?? 0) < 50) return
    this.lastCursor = now
    const box = this.el.board.getBoundingClientRect()
    const x = ((e.clientX - box.left) / box.width) * 100
    const y = ((e.clientY - box.top) / box.height) * 100
    post(`${peers[this.gateway]}/boards/${BOARD}/cursor`, { clientId: this.id, x, y }).catch(() => {})
  }

  setStatus(state, text = state) {
    this.state = state
    this.stateText = text
    this.renderStatus()
  }

  renderStatus() {
    this.el.title.textContent = `Client ${this.number} → gateway ${'AB'[this.gateway]}`
    this.el.status.dataset.state = this.state
    this.el.status.textContent = `${this.stateText} · seq ${this.view.seq ?? '–'}`
  }

  render() {
    this.frame ??= requestAnimationFrame(() => {
      this.frame = undefined
      this.renderStatus()
      const { board } = this.el
      const old = new Map([...board.querySelectorAll('.note')].map((n) => [n.dataset.id, n]))
      for (const note of this.view.notes.values()) {
        const el = old.get(note.id) ?? this.createNote(note.id)
        old.delete(note.id)
        el.textContent = note.text
        if (el === this.dragging) continue
        el.style.left = `${note.x}%`
        el.style.top = `${note.y}%`
      }
      for (const el of old.values()) el.remove()
      board.querySelectorAll('.cursor').forEach((c) => c.remove())
      for (const { x, y } of this.cursors.values()) {
        const el = document.createElement('div')
        el.className = 'cursor'
        el.style.left = `${x}%`
        el.style.top = `${y}%`
        board.append(el)
      }
    })
  }

  createNote(id) {
    const el = document.createElement('button')
    el.type = 'button'
    el.className = 'note'
    el.dataset.id = id
    el.addEventListener('keydown', (e) => {
      const note = this.view.notes.get(id)
      const step = { ArrowLeft: [-4, 0], ArrowRight: [4, 0], ArrowUp: [0, -4], ArrowDown: [0, 4] }[e.key]
      if (e.key === 'Delete') this.send({ type: 'delete', noteId: id })
      if (!step || !note) return
      e.preventDefault()
      this.send({ type: 'update', noteId: id, x: clamp(note.x + step[0]), y: clamp(note.y + step[1]) })
    })
    el.addEventListener('pointerdown', (down) => {
      el.setPointerCapture(down.pointerId)
      this.dragging = el
      const box = this.el.board.getBoundingClientRect()
      const start = el.getBoundingClientRect()
      const at = (e) => ({
        x: clamp(((start.left - box.left + e.clientX - down.clientX) / box.width) * 100),
        y: clamp(((start.top - box.top + e.clientY - down.clientY) / box.height) * 100),
      })
      const move = (e) => {
        el.style.left = `${at(e).x}%`
        el.style.top = `${at(e).y}%`
      }
      const end = (e) => {
        el.removeEventListener('pointermove', move)
        this.dragging = undefined
        const moved = Math.abs(e.clientX - down.clientX) + Math.abs(e.clientY - down.clientY) > 2
        if (moved && e.type === 'pointerup') this.send({ type: 'update', noteId: id, ...at(e) })
        else this.render()
      }
      el.addEventListener('pointermove', move)
      el.addEventListener('pointerup', end, { once: true })
      el.addEventListener('pointercancel', end, { once: true })
    })
    this.el.board.append(el)
    return el
  }

  log(kind, text) {
    const li = document.createElement('li')
    li.className = kind
    li.textContent = text
    this.el.log.append(li)
    while (this.el.log.children.length > 200) this.el.log.firstChild.remove()
    this.el.log.scrollTop = this.el.log.scrollHeight
  }
}

const clamp = (v) => Math.round(Math.max(0, Math.min(88, v)) * 10) / 10

new Client(1, 0)
new Client(2, 1)

let burst = 0
async function addOps(count) {
  // Moves one "robot" note around, so a burst makes history without filling the board.
  await post(`${peers[0]}/boards/${BOARD}/ops`, { opId: 'robot', type: 'add', noteId: 'robot', x: 30, y: 70, text: 'robot' })
  for (let i = 0; i < count; i++) {
    const angle = (burst++ / 20) * Math.PI
    await post(`${peers[0]}/boards/${BOARD}/ops`, {
      opId: crypto.randomUUID(), type: 'update', noteId: 'robot', x: 40 + 30 * Math.cos(angle), y: 40 + 30 * Math.sin(angle),
    })
  }
}
document.querySelector('#burst-10').addEventListener('click', () => addOps(10))
document.querySelector('#burst-100').addEventListener('click', () => addOps(100))

async function renderStats() {
  const rows = await Promise.all(peers.map((p) => fetch(`${p}/stats`).then((r) => r.json()).catch(() => null)))
  const live = rows.filter(Boolean)
  if (!live.length) return
  const table = document.querySelector('#stats')
  const cell = (tag, text) => Object.assign(document.createElement(tag), { textContent: text })
  const row = (tag, values) => {
    const tr = document.createElement('tr')
    tr.append(...values.map((v) => cell(tag, v)))
    return tr
  }
  const keys = Object.keys(live[0])
  const words = (k) => k.replace(/[A-Z]/g, (c) => ` ${c.toLowerCase()}`)
  table.replaceChildren(row('th', keys.map(words)), ...live.map((r) => row('td', keys.map((k) => r[k]))))
}
renderStats()
setInterval(renderStats, 1000)
