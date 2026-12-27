// The page: connects the engine to the DOM. Everything that touches layout is in this file.
import { note } from './data.ts'
import { FenwickOffsets } from './offsets.ts'
import { applyMeasurements, scrollTopFor, visibleRange } from './virtual.ts'
import type { Measurement, Range } from './virtual.ts'

const TOTAL = 100_000
const NAIVE_CAP = 5_000 // rendering all 100,000 can freeze the tab for many seconds
const ESTIMATE = 62
const OVERSCAN = 6

const $ = <T extends HTMLElement>(s: string) => document.querySelector<T>(s)!
const scroller = $('#scroller')
const sizer = $('#sizer')

function createRow(i: number): HTMLElement {
  const { author, text } = note(i)
  const row = document.createElement('article')
  row.className = 'row'
  row.dataset.index = String(i)
  const head = document.createElement('strong')
  head.textContent = `#${(i + 1).toLocaleString('en')} ${author}`
  const body = document.createElement('p')
  body.textContent = text
  row.append(head, body)
  return row
}

interface View {
  scrollToRow(i: number): void
  destroy(): void
}

function virtualView(): View {
  const index = new FenwickOffsets(TOTAL, ESTIMATE)
  const rows = new Map<number, HTMLElement>()
  let range: Range = { start: 0, end: 0 }
  let frame = 0
  let target: number | undefined // the row we jumped to, until its neighbours are measured

  const position = () => {
    sizer.style.height = `${index.total}px`
    for (const [i, el] of rows) el.style.transform = `translateY(${index.offsetOf(i)}px)`
  }

  const render = () => {
    frame = 0
    range = visibleRange(index, scroller.scrollTop, scroller.clientHeight, OVERSCAN)
    for (const [i, el] of rows) {
      if (i >= range.start && i < range.end) continue
      if (el.contains(document.activeElement)) scroller.focus({ preventScroll: true }) // do not lose focus to <body>
      observer.unobserve(el)
      el.remove()
      rows.delete(i)
    }
    for (let i = range.start; i < range.end; i++) {
      if (rows.has(i)) continue
      const el = createRow(i)
      rows.set(i, el)
      // Keep DOM order equal to visual order, for screen readers, selection and copy.
      let next: HTMLElement | null = null
      for (let k = i + 1; k < range.end && !next; k++) next = rows.get(k) ?? null
      sizer.insertBefore(el, next)
      observer.observe(el)
    }
    position()
  }

  // ResizeObserver runs after layout and before paint, so a correction made here is never visible
  // as a flicker. It also reports rows that change later: a loaded image, a new width, a new font.
  const observer = new ResizeObserver((entries) => {
    const measured: Measurement[] = []
    for (const e of entries) {
      const i = Number((e.target as HTMLElement).dataset.index)
      if (rows.get(i) === e.target) measured.push({ index: i, size: e.borderBoxSize[0]!.blockSize })
    }
    const shift = applyMeasurements(index, measured, scroller.scrollTop)
    sizer.style.height = `${index.total}px` // first, or the browser clamps the new scrollTop
    if (target !== undefined) scroller.scrollTop = scrollTopFor(index, target, scroller.clientHeight, 0, 'start')
    else if (shift) scroller.scrollTop += shift
    render()
  })

  const schedule = () => (frame ||= requestAnimationFrame(render))
  const release = () => (target = undefined)
  const userInput = ['wheel', 'pointerdown', 'keydown', 'touchstart'] as const
  scroller.addEventListener('scroll', schedule, { passive: true })
  for (const type of userInput) scroller.addEventListener(type, release, { passive: true })
  addEventListener('resize', schedule)
  render()

  return {
    scrollToRow: (i) => {
      target = i
      scroller.scrollTop = scrollTopFor(index, i, scroller.clientHeight, scroller.scrollTop, 'start')
      schedule()
    },
    destroy: () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      scroller.removeEventListener('scroll', schedule)
      for (const type of userInput) scroller.removeEventListener(type, release)
      removeEventListener('resize', schedule)
      sizer.replaceChildren()
      sizer.removeAttribute('style')
    },
  }
}

function naiveView(): View {
  const all = document.createDocumentFragment()
  for (let i = 0; i < NAIVE_CAP; i++) all.append(createRow(i))
  sizer.append(all)
  return {
    scrollToRow: (i) => sizer.children[Math.min(i, NAIVE_CAP - 1)]?.scrollIntoView({ block: 'start' }),
    destroy: () => sizer.replaceChildren(),
  }
}

// --- controls and meters -------------------------------------------------------------------

let view: View | undefined
let auto = false

function show(mode: string) {
  view?.destroy()
  scroller.scrollTop = 0
  scroller.dataset.mode = mode
  const t = performance.now()
  view = mode === 'naive' ? naiveView() : virtualView()
  void scroller.offsetHeight // force layout, so the number includes it
  const ms = performance.now() - t
  $('#rows').textContent = (mode === 'naive' ? NAIVE_CAP : TOTAL).toLocaleString('en')
  $('#render').textContent = `${ms.toFixed(1)} ms`
}

for (const radio of document.querySelectorAll<HTMLInputElement>('input[name=mode]'))
  radio.addEventListener('change', () => show(radio.value))

$('#auto').addEventListener('click', () => {
  auto = !auto
  $('#auto').setAttribute('aria-pressed', String(auto))
})

$('#jump').addEventListener('submit', (e) => {
  e.preventDefault()
  const n = Number($<HTMLInputElement>('#row').value)
  if (Number.isInteger(n) && n >= 1 && n <= TOTAL) view?.scrollToRow(n - 1)
})

// Frame meter: the gaps between animation frames. Work that blocks the main thread widens a gap.
const gaps: number[] = []
let previous = performance.now()
let painted = 0
function tick(now: number) {
  gaps.push(now - previous)
  previous = now
  if (gaps.length > 120) gaps.shift()
  if (auto) scroller.scrollTop += 40
  if (now - painted > 500) {
    painted = now
    const sorted = [...gaps].sort((a, b) => a - b)
    const p95 = sorted[Math.ceil(sorted.length * 0.95) - 1]!
    $('#p95').textContent = `${p95.toFixed(1)} ms`
    $('#worst').textContent = `${sorted.at(-1)!.toFixed(1)} ms`
    $('#nodes').textContent = document.querySelectorAll('*').length.toLocaleString('en')
  }
  requestAnimationFrame(tick)
}

show('virtual')
requestAnimationFrame(tick)
