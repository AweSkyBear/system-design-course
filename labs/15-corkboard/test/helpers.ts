import type { Color, Op, Pos } from '../src/shared/ops.ts'
import type { Storage } from '../src/storage/types.ts'

/** mulberry32: a tiny seeded PRNG, so a failing run can be repeated exactly. */
export function prng(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

let n = 0
export const uid = (prefix = 'test') => `${prefix}-${String(++n).padStart(8, '0')}`
export const add = (noteId: string, o: { id?: string; text?: string; color?: Color; pos?: Pos } = {}): Op => ({
  id: o.id ?? uid('op'),
  kind: 'add',
  noteId,
  pos: o.pos ?? { x: 0, y: 0 },
  text: o.text ?? '',
  color: o.color ?? 'yellow',
})
export const set = (noteId: string, fields: Extract<Op, { kind: 'set' }>['fields'], id = uid('op')): Op => ({
  id,
  kind: 'set',
  noteId,
  fields,
})
export const del = (noteId: string, id = uid('op')): Op => ({ id, kind: 'delete', noteId })

export const N1 = 'note-0001'
export const N2 = 'note-0002'
export const BOARD = 'board-test'

export function people(storage: Storage) {
  for (const id of ['ada', 'bo', 'vi', 'mal']) storage.addUser({ id, name: id, color: '#000000' })
  storage.createBoard(BOARD, 'Test board')
  storage.setRole(BOARD, 'ada', 'owner')
  storage.setRole(BOARD, 'bo', 'editor')
  storage.setRole(BOARD, 'vi', 'viewer')
}
