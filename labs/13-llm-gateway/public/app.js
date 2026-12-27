import { parseBlocks } from '/markdown.js'

const $ = (selector) => document.querySelector(selector)
const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props)
  node.append(...children)
  return node
}
const post = (url, body = {}) =>
  fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })

const STORE = 'lab13'
let state = { user: 'alice', messages: [], runId: null } // messages: { role, content, note?, error? }
let source = null

const save = () => sessionStorage.setItem(STORE, JSON.stringify(state))

// ---- Rendering model output: data to DOM nodes. innerHTML is never used. ----

function inlineNode(part) {
  if (part.type === 'strong') return el('strong', { textContent: part.text })
  if (part.type === 'code') return el('code', { textContent: part.text })
  if (part.type === 'link') return el('a', { href: part.href, textContent: part.text, rel: 'noopener noreferrer', target: '_blank' })
  return document.createTextNode(part.text)
}

function blockNode(block) {
  if (block.type === 'code') return el('pre', {}, el('code', { textContent: block.text }))
  if (block.type === 'list') return el('ul', {}, ...block.items.map((item) => el('li', {}, ...item.map(inlineNode))))
  return el(block.type === 'heading' ? 'h3' : 'p', {}, ...block.inlines.map(inlineNode))
}

/** Replaces only blocks whose source changed. While streaming that is the last one. */
function renderMarkdown(container, markdown) {
  const blocks = parseBlocks(markdown)
  blocks.forEach((block, i) => {
    const old = container.children[i]
    if (old?.rawSource === block.raw) return
    const node = blockNode(block)
    node.rawSource = block.raw
    if (old) old.replaceWith(node)
    else container.append(node)
  })
  while (container.children.length > blocks.length) container.lastChild.remove()
}

const box = $('#messages')

function addMessage(message) {
  const article = el('article', { className: `message ${message.role}` })
  article.setAttribute('aria-label', message.role === 'user' ? 'You' : 'Assistant')
  if (message.role === 'user') {
    article.textContent = message.content
    box.append(article)
    return { update() {} }
  }
  const body = el('div')
  const meta = el('p', { className: 'meta' })
  article.append(body, meta)
  box.append(article)
  const update = () => {
    // Only follow the text if the reader is already at the bottom.
    const follow = box.scrollHeight - box.scrollTop - box.clientHeight < 60
    renderMarkdown(body, message.content)
    meta.textContent = message.note ?? ''
    meta.classList.toggle('error', Boolean(message.error))
    if (follow) box.scrollTop = box.scrollHeight
  }
  update()
  return { update }
}

function renderAll() {
  box.replaceChildren()
  const views = state.messages.map(addMessage)
  box.scrollTop = box.scrollHeight
  return views.at(-1)
}

function log(text) {
  const list = $('#log')
  list.append(el('li', { textContent: text }))
  while (list.children.length > 300) list.firstChild.remove()
  list.scrollTop = list.scrollHeight
}

function setBusy(busy) {
  $('#send').hidden = busy
  $('#stop').hidden = !busy
  $('#regenerate').disabled = busy || state.messages.at(-1)?.role !== 'assistant'
  $('#user').disabled = busy
}

// ---- Runs ----

async function ask(fresh = false) {
  setBusy(true)
  $('#announce').textContent = 'The assistant is answering.'
  // Notes and errors are ours. Only the conversation goes back to the server.
  const messages = state.messages.filter((m) => m.content).map(({ role, content }) => ({ role, content }))
  const answer = { role: 'assistant', content: '', note: 'Thinking…' }
  state.messages.push(answer)
  const view = addMessage(answer)
  box.scrollTop = box.scrollHeight
  try {
    const res = await post('/runs', { requestId: crypto.randomUUID(), messages, fresh })
    const body = await res.json()
    if (!res.ok) throw new Error(body.title)
    state.runId = body.runId
    save()
    listen(answer, view)
  } catch (error) {
    finish(answer, view, error instanceof TypeError ? 'The gateway is unreachable. Your question is kept.' : error.message, true)
  }
}

/** Also used after a reload: the run is replayed from its first event, then continues live. */
function listen(answer, view) {
  answer.content = ''
  let frame
  const schedule = () => {
    // Tokens can arrive faster than frames. Parse and paint at most once per frame.
    frame ??= requestAnimationFrame(() => {
      frame = undefined
      view.update()
    })
  }
  source = new EventSource(`/runs/${state.runId}/events`)
  const on = (type, handler) =>
    source.addEventListener(type, (e) => {
      const data = JSON.parse(e.data)
      log(`${e.lastEventId} ${type} ${type === 'delta' ? JSON.stringify(data.text.slice(0, 24)) : e.data}`)
      handler(data)
    })
  let error
  let usage
  on('start', () => {})
  on('status', ({ model, attempt }) => {
    answer.note = attempt === 1 ? 'Thinking…' : `Still working (attempt ${attempt}, ${model})…`
    schedule()
  })
  on('delta', ({ text }) => {
    answer.content += text
    answer.note = ''
    schedule()
  })
  on('usage', (data) => (usage = data))
  // EventSource fires its own 'error' event without data when the connection drops.
  source.addEventListener('error', (e) => {
    if (e.data) error = JSON.parse(e.data).message
    else if (source.readyState === EventSource.CLOSED) finish(answer, view, 'This answer is no longer available.', true)
    else log('connection lost, EventSource retries')
  })
  on('done', ({ reason }) => {
    cancelAnimationFrame(frame)
    const cost = usage ? `${usage.model} · ${usage.inputTokens} in, ${usage.outputTokens} out${usage.cached ? ' · cached' : ''}` : ''
    const notes = { stop: cost, length: `Stopped at the length limit · ${cost}`, cancelled: `You stopped this answer · ${cost}`, disconnected: `Stopped: nobody was listening · ${cost}` }
    finish(answer, view, reason === 'error' ? `${error} Press Regenerate to try again.` : notes[reason], reason === 'error')
  })
}

function finish(answer, view, note, isError) {
  source?.close() // otherwise EventSource reconnects after a normal end
  source = null
  state.runId = null
  answer.note = note
  answer.error = isError
  view.update()
  // Announce once, when it is complete. Announcing every token makes a screen reader unusable.
  $('#announce').textContent = isError ? note : `Answer complete. ${answer.content}`
  save()
  setBusy(false)
  refreshUsage()
}

// ---- Side panel ----

async function refreshUsage() {
  const { remaining, limit, runs, faults } = await (await fetch('/usage')).json()
  $('#budget').max = limit
  $('#budget').value = remaining
  $('#budget-text').textContent = `${remaining} of ${limit} tokens left`
  // One-shot faults reset themselves on the server, so show what is really set.
  for (const select of document.querySelectorAll('.fault')) select.value = faults[select.dataset.model]
  const row = (tag, cells) => el('tr', {}, ...cells.map((c) => el(tag, { textContent: c })))
  $('#ledger').replaceChildren(
    row('th', ['model', 'result', 'tries', 'first token ms', 'total ms', 'tokens in', 'tokens out', 'credits']),
    ...runs.map((r) =>
      row('td', [r.model, r.reason, r.attempts, r.firstTokenMs ?? '–', r.totalMs, r.inputTokens, r.outputTokens, r.credits.toFixed(6)]),
    ),
  )
}

const FAULTS = { none: 'works', 'fail-once': 'fails once', down: 'is down', stall: 'never answers', cut: 'cuts off once' }
for (const select of document.querySelectorAll('.fault')) {
  select.append(...Object.entries(FAULTS).map(([value, text]) => el('option', { value, textContent: text })))
  select.addEventListener('change', () => post('/faults', { model: select.dataset.model, fault: select.value }))
}

$('#composer').addEventListener('submit', (e) => {
  e.preventDefault()
  const input = $('#question')
  if (source || !input.value.trim()) return
  const message = { role: 'user', content: input.value.trim() }
  state.messages.push(message)
  addMessage(message)
  input.value = ''
  ask()
})
$('#question').addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return
  e.preventDefault()
  $('#composer').requestSubmit()
})
$('#stop').addEventListener('click', () => state.runId && post(`/runs/${state.runId}/cancel`))
$('#regenerate').addEventListener('click', () => {
  state.messages.pop()
  renderAll()
  ask(true)
})
$('#clear').addEventListener('click', () => {
  if (state.runId) post(`/runs/${state.runId}/cancel`)
  source?.close()
  source = null
  state = { ...state, messages: [], runId: null }
  save()
  renderAll()
  setBusy(false)
  $('#question').focus()
})
$('#examples').addEventListener('click', (e) => {
  if (e.target.tagName !== 'BUTTON') return
  $('#question').value = e.target.textContent
  $('#question').focus()
})
$('#user').addEventListener('change', async () => {
  state = { user: $('#user').value, messages: [], runId: null } // never show one user's chat to another
  save()
  await post('/session', { user: state.user })
  renderAll()
  setBusy(false)
  refreshUsage()
})

// ---- Start, or continue after a reload ----

state = JSON.parse(sessionStorage.getItem(STORE) ?? 'null') ?? state
$('#user').value = state.user
await post('/session', { user: state.user })
const lastView = renderAll()
setBusy(Boolean(state.runId))
if (state.runId) listen(state.messages.at(-1), lastView)
refreshUsage()
