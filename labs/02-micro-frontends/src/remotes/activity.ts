// Team Activity, version 2.1.0, built against contract 1.2 (it needs `replay`, added in 1.2).
import type { RemoteContext, Unmount } from '../contract.ts'

const EVENTS: Record<string, string[]> = {
  b1: ['Ada moved "Hire SRE" to Q4', 'Grace added "Budget review"', 'Linus deleted 2 notes'],
  b2: ['Margaret added "Rollback took 40 min"', 'Ada voted on 3 notes'],
  b3: ['Grace created the board'],
}

export function mount(el: HTMLElement, ctx: RemoteContext): Unmount {
  // Shadow DOM: this team's CSS cannot leak out. Custom properties (design tokens) still get in.
  const host = document.createElement('div')
  const root = host.attachShadow({ mode: 'open' })
  const style = document.createElement('style')
  style.textContent = 'h3 { margin: 0 0 8px; font-size: 1rem; color: var(--accent) } ul { margin: 0; padding-left: 18px }'
  const heading = document.createElement('h3')
  heading.textContent = `Hello ${ctx.user.name}, pick a board`
  const list = document.createElement('ul')
  root.append(style, heading, list)
  el.append(host)

  // `replay`: if the user picked a board while this bundle was still downloading, we still hear it.
  const off = ctx.bus.on(
    'board:selected',
    ({ boardId, title }) => {
      const items = EVENTS[boardId] ?? []
      heading.textContent = `Activity on ${title}`
      list.replaceChildren(
        ...items.map((t) => {
          const li = document.createElement('li')
          li.textContent = t
          return li
        }),
      )
      ctx.bus.emit('activity:count', { boardId, count: items.length })
    },
    { replay: true },
  )
  return () => {
    off()
    host.remove()
  }
}
