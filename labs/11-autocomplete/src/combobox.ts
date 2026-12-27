// The autocomplete as a state machine. `reduce` is pure: (state, event) -> [state, effects].
// It never touches the DOM, the network or a clock. It returns descriptions of what should happen,
// and src/runner.ts makes them happen.
import type { Suggestion } from './types.ts'

export type Status = 'idle' | 'waiting' | 'loading' | 'ready' | 'empty' | 'error'

export interface State {
  readonly value: string // exactly what is in the input
  readonly query: string // normalized: what we ask for and cache by
  readonly composing: boolean // an IME composition is in progress
  readonly open: boolean
  readonly status: Status
  readonly items: readonly Suggestion[]
  readonly itemsFor: string // the query `items` answers; differs from `query` while loading
  readonly active: number // highlighted option, -1 = none
  readonly requestId: number // the only request whose answer we accept
  readonly attempt: number
}

export type Event =
  // `cached` is looked up by the caller, which keeps the reducer pure.
  | { type: 'input'; value: string; cached?: readonly Suggestion[] | undefined }
  | { type: 'compositionstart' }
  | { type: 'compositionend'; value: string; cached?: readonly Suggestion[] | undefined }
  | { type: 'debounced' }
  | { type: 'resolved'; requestId: number; items: readonly Suggestion[] }
  | { type: 'failed'; requestId: number }
  | { type: 'retry' } // the timer after a failure, or the user pressing "Try again"
  | { type: 'key'; key: 'ArrowDown' | 'ArrowUp' | 'Enter' | 'Escape' }
  | { type: 'pick'; index: number }
  | { type: 'focus' }
  | { type: 'blur' }

export type Effect =
  | { type: 'startTimer'; ms: number; then: 'debounced' | 'retry' } // replaces a running timer
  | { type: 'stopTimer' }
  | { type: 'fetch'; query: string; requestId: number } // aborts the previous request
  | { type: 'abort' }
  | { type: 'commit'; item: Suggestion }

export interface Config {
  minChars: number
  debounceMs: number
  retries: number
  retryMs: number
  /** Only for the experiments in the lab. Never turn this off in a product. */
  ignoreStale: boolean
}

export const defaults: Config = { minChars: 1, debounceMs: 150, retries: 2, retryMs: 300, ignoreStale: true }

export const initial: State = {
  value: '',
  query: '',
  composing: false,
  open: false,
  status: 'idle',
  items: [],
  itemsFor: '',
  active: -1,
  requestId: 0,
  attempt: 0,
}

/** 'Crème  BRÛLÉE ' and 'creme brulee' are the same question, so they share a cache entry. */
export function normalizeQuery(value: string): string {
  return value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim()
}

const none: Effect[] = []

export function reduce(s: State, e: Event, c: Config = defaults): [State, Effect[]] {
  switch (e.type) {
    case 'input':
      // During composition the input holds unfinished text ('ㅎ', 'にh'). Show it, do not search it.
      return s.composing ? [{ ...s, value: e.value }, none] : search(s, e.value, e.cached, c)

    case 'compositionstart':
      return [{ ...s, composing: true }, [{ type: 'stopTimer' }]]

    case 'compositionend':
      return search({ ...s, composing: false }, e.value, e.cached, c)

    case 'debounced':
      return s.status === 'waiting' || !c.ignoreStale ? request(s, 0) : [s, none]

    case 'resolved': {
      if (c.ignoreStale && (e.requestId !== s.requestId || s.status !== 'loading')) return [s, none]
      // The user may have arrowed onto an old item that is also in the new list: keep it highlighted.
      const activeId = s.items[s.active]?.id
      const active = activeId === undefined ? -1 : e.items.findIndex((i) => i.id === activeId)
      return [{ ...s, ...results(s.query, e.items), active }, none]
    }

    case 'failed': {
      if (e.requestId !== s.requestId || s.status !== 'loading') return [s, none]
      if (s.attempt >= c.retries) return [{ ...s, status: 'error', items: [], itemsFor: s.query, active: -1 }, none]
      return [s, [{ type: 'startTimer', ms: c.retryMs * 2 ** s.attempt, then: 'retry' }]]
    }

    case 'retry':
      if (s.status === 'error') return request(s, 0) // the user asked: a fresh budget
      return s.status === 'loading' ? request(s, s.attempt + 1) : [s, none]

    case 'key':
      return key(s, e.key)

    case 'pick':
      return pick(s, e.index)

    case 'focus':
      return [s.status === 'idle' ? s : { ...s, open: true }, none]

    case 'blur': {
      // Nobody is looking any more: stop working. What we already have stays for the next focus.
      const busy = s.status === 'waiting' || s.status === 'loading'
      const closed = { ...s, open: false, active: -1, composing: false }
      return busy ? [{ ...closed, status: 'idle', items: [], itemsFor: '' }, stop()] : [closed, none]
    }
  }
}

function search(s: State, value: string, cached: readonly Suggestion[] | undefined, c: Config): [State, Effect[]] {
  const query = normalizeQuery(value)
  // A trailing space or an accent does not change the question: keep the answer (or the wait for it).
  if (query === s.query && s.status !== 'idle') return [{ ...s, value, open: true }, s.status === 'waiting' ? [startDebounce(c)] : none]

  const next: State = { ...s, value, query, active: -1, attempt: 0, open: true }
  if (query.length < c.minChars) return [{ ...next, open: false, status: 'idle', items: [], itemsFor: '' }, stop()]
  if (cached) return [{ ...next, ...results(query, cached) }, stop()]
  // The old items stay visible while we wait. An empty flash on every keystroke is worse than
  // a list that is 200 ms behind.
  return [{ ...next, status: 'waiting' }, [{ type: 'abort' }, startDebounce(c)]]
}

const startDebounce = (c: Config): Effect => ({ type: 'startTimer', ms: c.debounceMs, then: 'debounced' })
const stop = (): Effect[] => [{ type: 'stopTimer' }, { type: 'abort' }]

function request(s: State, attempt: number): [State, Effect[]] {
  const requestId = s.requestId + 1
  return [{ ...s, status: 'loading', requestId, attempt }, [{ type: 'fetch', query: s.query, requestId }]]
}

const results = (query: string, items: readonly Suggestion[]) => ({
  status: items.length ? ('ready' as const) : ('empty' as const),
  items,
  itemsFor: query,
  active: -1,
})

function key(s: State, k: 'ArrowDown' | 'ArrowUp' | 'Enter' | 'Escape'): [State, Effect[]] {
  if (s.composing) return [s, none] // the IME owns these keys: Enter confirms the composed text
  switch (k) {
    case 'ArrowDown':
    case 'ArrowUp': {
      if (!s.items.length) return [s, none]
      const n = s.items.length + 1 // the options plus "back in the input"
      const step = k === 'ArrowDown' ? 1 : -1
      const active = s.open ? ((s.active + 1 + step + n) % n) - 1 : k === 'ArrowDown' ? 0 : s.items.length - 1
      return [{ ...s, open: true, active }, none]
    }
    case 'Enter':
      return s.open && s.active >= 0 ? pick(s, s.active) : [s, none]
    case 'Escape':
      if (s.open) return [{ ...s, open: false, active: -1 }, none]
      return [{ ...initial, requestId: s.requestId }, stop()]
  }
}

function pick(s: State, index: number): [State, Effect[]] {
  const item = s.items[index]
  if (!item) return [s, none]
  const done: State = { ...initial, value: item.label, query: normalizeQuery(item.label), requestId: s.requestId }
  return [done, [...stop(), { type: 'commit', item }]]
}

/** What a screen reader should hear. Empty while loading: announcing every keystroke is noise. */
export function announcement(s: State): string {
  if (!s.open) return ''
  if (s.status === 'empty') return `No results for ${s.value.trim()}`
  if (s.status === 'error') return 'Suggestions are not available. Press Enter to search anyway.'
  if (s.status === 'ready') return s.items.length === 1 ? '1 suggestion' : `${s.items.length} suggestions`
  return ''
}
