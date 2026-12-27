import type { Op } from './shared/ops.ts'
import { BoardService } from './board-service.ts'
import type { Storage } from './storage/types.ts'

export const DEMO_BOARD = 'demo-board'

/** Four demo people and two boards. Safe to call on every start. */
export function seed(storage: Storage) {
  if (storage.users().length) return
  storage.addUser({ id: 'ada', name: 'Ada', color: '#0f766e' })
  storage.addUser({ id: 'bo', name: 'Bo', color: '#b45309' })
  storage.addUser({ id: 'cy', name: 'Cy', color: '#7c3aed' })
  storage.addUser({ id: 'vi', name: 'Vi', color: '#be185d' })

  storage.createBoard(DEMO_BOARD, 'Checkout launch retro')
  storage.setRole(DEMO_BOARD, 'ada', 'owner')
  storage.setRole(DEMO_BOARD, 'bo', 'editor')
  storage.setRole(DEMO_BOARD, 'cy', 'editor')
  storage.setRole(DEMO_BOARD, 'vi', 'viewer')
  storage.createBoard('ada-private', 'Ada: private notes')
  storage.setRole('ada-private', 'ada', 'owner')

  const notes: [string, number, number, Extract<Op, { kind: 'add' }>['color']][] = [
    ['Went well: the new address form cut support tickets', 60, 60, 'green'],
    ['Went well: feature flag let us roll back in a minute', 300, 90, 'green'],
    ['Hurt: payment retries charged a test card twice', 580, 60, 'pink'],
    ['Hurt: nobody saw the error rate until the morning', 820, 100, 'pink'],
    ['Try: idempotency key on every POST', 580, 320, 'yellow'],
    ['Try: burn-rate alert on checkout', 820, 350, 'yellow'],
    ['Question: who owns the retry policy?', 180, 340, 'blue'],
  ]
  new BoardService(storage).submit(
    DEMO_BOARD,
    'ada',
    notes.map(([text, x, y, color], i) => ({
      id: `seed-op-${i + 1}`,
      kind: 'add',
      noteId: `seed-note-${i + 1}`,
      pos: { x, y },
      text,
      color,
    })),
  )
}
