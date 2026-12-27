// The DOM adapter: DOM events in, state out. Every decision is made in /src/combobox.ts.
import { announcement } from '/src/combobox.ts'
import { Autocomplete } from '/src/runner.ts'

const $ = (id) => document.getElementById(id)
const q = $('q')

const ac = new Autocomplete({
  clock: { now: () => performance.now(), setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (h) => clearTimeout(h) },
  async fetch(query, signal) {
    const res = await fetch(`/api/suggest?q=${encodeURIComponent(query)}`, {
      signal,
      headers: { 'x-lab-latency': $('latency').value, 'x-lab-jitter': $('jitter').value, 'x-lab-fail-percent': $('fail').value },
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return (await res.json()).items
  },
  onChange: render,
  onCommit: (item) => ($('chosen').textContent = `Chosen: ${item.label} (${item.id})`),
})

// --- DOM -> machine ---------------------------------------------------------------------------------

q.addEventListener('input', () => ac.input(q.value))
q.addEventListener('compositionstart', () => ac.dispatch({ type: 'compositionstart' }))
q.addEventListener('compositionend', () => ac.compositionEnd(q.value))
q.addEventListener('focus', () => ac.dispatch({ type: 'focus' }))
// Tab from the input to "Try again" stays inside the widget, so it is not a blur.
$('search').addEventListener('focusout', (e) => {
  if (e.relatedTarget !== q && !$('popup').contains(e.relatedTarget)) ac.dispatch({ type: 'blur' })
})
q.addEventListener('keydown', (e) => {
  // keyCode 229: Safari ends the composition before it reports the Enter that ended it.
  if (e.isComposing || e.keyCode === 229) return
  if (!['ArrowDown', 'ArrowUp', 'Enter', 'Escape'].includes(e.key) || e.altKey || e.ctrlKey || e.metaKey) return
  if (e.key === 'Enter' && (!ac.state.open || ac.state.active < 0)) return // let the form submit
  e.preventDefault()
  ac.dispatch({ type: 'key', key: e.key })
})
// Keep focus in the input when the popup is pressed, otherwise blur closes it before the click lands.
$('popup').addEventListener('pointerdown', (e) => e.preventDefault())
$('popup').addEventListener('mousedown', (e) => e.preventDefault())
$('options').addEventListener('click', (e) => {
  const li = e.target.closest('li')
  if (li) ac.dispatch({ type: 'pick', index: [...$('options').children].indexOf(li) })
})
$('again').addEventListener('click', () => {
  q.focus() // before the button disappears and takes the focus with it
  ac.dispatch({ type: 'retry' })
})
$('search').addEventListener('submit', (e) => {
  e.preventDefault()
  $('chosen').textContent = `Full search for “${q.value}”`
  if (ac.state.open) ac.dispatch({ type: 'key', key: 'Escape' })
})

// --- machine -> DOM ---------------------------------------------------------------------------------

let shown
function render(s) {
  if (q.value !== s.value) q.value = s.value // never write an equal value: it would disturb caret and IME

  if (s.items !== shown) {
    shown = s.items
    $('options').replaceChildren(
      ...s.items.map((item, i) => {
        const li = document.createElement('li')
        li.id = `option-${i}`
        li.setAttribute('role', 'option')
        li.textContent = item.label // data from a server: text, never markup
        return li
      }),
    )
  }
  ;[...$('options').children].forEach((li, i) => li.setAttribute('aria-selected', String(i === s.active)))
  const old = s.itemsFor !== s.query
  $('options').classList.toggle('old', old)

  const message = { empty: 'No products match.', error: 'Suggestions are not available right now.', loading: s.items.length ? '' : 'Searching…' }[s.status] ?? ''
  $('message').textContent = message
  $('message').hidden = !message
  $('again').hidden = s.status !== 'error'

  const visible = s.open && (s.items.length > 0 || message !== '')
  $('popup').hidden = !visible
  q.setAttribute('aria-expanded', String(visible && s.items.length > 0))
  if (visible && s.active >= 0) {
    q.setAttribute('aria-activedescendant', `option-${s.active}`)
    $(`option-${s.active}`).scrollIntoView({ block: 'nearest' })
  } else q.removeAttribute('aria-activedescendant')

  announce(announcement(s))
  debug()
}

let speaking
function announce(text) {
  clearTimeout(speaking)
  // Wait for a pause, so that a fast typist hears one summary instead of five.
  speaking = setTimeout(() => ($('live').textContent = text), 500)
}

function debug() {
  const { items, ...rest } = ac.state
  $('state').textContent = JSON.stringify({ ...rest, items: items.length }, null, 2)
  const names = { inputs: 'Input events', requests: 'Requests sent', aborted: 'Aborted', cacheHits: 'Answered from cache', late: 'Answers that came too late' }
  $('stats').replaceChildren(
    ...Object.entries(names).flatMap(([key, name]) => [
      Object.assign(document.createElement('dt'), { textContent: name }),
      Object.assign(document.createElement('dd'), { textContent: ac.stats[key] }),
    ]),
  )
}

// --- the control panel ------------------------------------------------------------------------------

function readControls() {
  for (const id of ['latency', 'jitter', 'debounce', 'fail'])
    $(id).parentElement.querySelector('output').textContent = `${$(id).value} ${id === 'fail' ? '%' : 'ms'}`
  ac.config.debounceMs = Number($('debounce').value)
  ac.config.ignoreStale = $('stale').checked
  ac.useAbort = $('abort').checked
  ac.useCache = $('cache').checked
}
for (const input of document.querySelectorAll('.panel input')) input.addEventListener('input', readControls)
$('reset').addEventListener('click', () => {
  for (const key of Object.keys(ac.stats)) ac.stats[key] = 0
  debug()
})
q.value = '' // browsers restore form values on reload
readControls()
render(ac.state)
