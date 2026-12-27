// Team Boards, version 1.4.0, built against contract 1.1. Deployed on its own origin.
import type { RemoteContext, Unmount } from '../contract.ts'

const BOARDS = [
  { id: 'b1', title: 'Q3 planning', notes: 48 },
  { id: 'b2', title: 'Retro: search launch', notes: 31 },
  { id: 'b3', title: 'Onboarding ideas', notes: 12 },
]

export function mount(el: HTMLElement, ctx: RemoteContext): Unmount {
  const list = document.createElement('ul')
  list.className = 'boards-list' // prefixed by team: this remote shares the page's stylesheet scope
  for (const b of BOARDS) {
    const button = document.createElement('button')
    button.type = 'button'
    button.textContent = `${b.title} (${b.notes} notes)`
    button.addEventListener(
      'click',
      () => {
        for (const x of list.querySelectorAll('button')) x.setAttribute('aria-pressed', String(x === button))
        ctx.bus.emit('board:selected', { boardId: b.id, title: b.title })
      },
      { signal: ctx.signal },
    )
    button.setAttribute('aria-pressed', 'false')
    const li = document.createElement('li')
    li.append(button)
    list.append(li)
  }
  el.append(list)
  return () => list.remove()
}
