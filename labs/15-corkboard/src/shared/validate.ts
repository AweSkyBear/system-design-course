// Two different questions:
//   parseOp  - is this well formed? (depends only on the input)
//   checkOp  - is it allowed on this board right now? (depends on state, so only the server's answer counts)
import { COLORS } from './ops.ts'
import type { Color, NoteFields, Notes, Op, Pos } from './ops.ts'

export const LIMITS = {
  notesPerBoard: 5_000,
  textLength: 1_000,
  boardWidth: 2_400,
  boardHeight: 1_600,
  opsPerBatch: 100,
} as const

export type RejectCode = 'invalid' | 'note_exists' | 'note_gone' | 'board_full' | 'forbidden'

const ID = /^[A-Za-z0-9_-]{8,64}$/
export const isId = (v: unknown): v is string => typeof v === 'string' && ID.test(v)

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

function parsePos(v: unknown): Pos | undefined {
  if (!isRecord(v)) return
  const { x, y } = v
  if (!Number.isInteger(x) || !Number.isInteger(y)) return
  const pos = { x: x as number, y: y as number }
  if (pos.x < 0 || pos.y < 0 || pos.x > LIMITS.boardWidth || pos.y > LIMITS.boardHeight) return
  return pos
}
const parseText = (v: unknown) => (typeof v === 'string' && v.length <= LIMITS.textLength ? v : undefined)
const parseColor = (v: unknown) => (COLORS.includes(v as Color) ? (v as Color) : undefined)

/** Rebuilds the op from known fields only, so nothing unexpected reaches the log. */
export function parseOp(v: unknown): Op | undefined {
  if (!isRecord(v) || !isId(v.id) || !isId(v.noteId)) return
  const { id, noteId } = v
  if (v.kind === 'delete') return { id, kind: 'delete', noteId }
  if (v.kind === 'add') {
    const pos = parsePos(v.pos)
    const text = parseText(v.text)
    const color = parseColor(v.color)
    if (!pos || text === undefined || !color) return
    return { id, kind: 'add', noteId, pos, text, color }
  }
  if (v.kind === 'set' && isRecord(v.fields)) {
    const fields: Partial<NoteFields> = {}
    if ('pos' in v.fields) {
      const pos = parsePos(v.fields.pos)
      if (!pos) return
      fields.pos = pos
    }
    if ('text' in v.fields) {
      const text = parseText(v.fields.text)
      if (text === undefined) return
      fields.text = text
    }
    if ('color' in v.fields) {
      const color = parseColor(v.fields.color)
      if (!color) return
      fields.color = color
    }
    if (Object.keys(fields).length === 0) return
    return { id, kind: 'set', noteId, fields }
  }
  return undefined
}

export function checkOp(notes: Notes, op: Op): RejectCode | undefined {
  const exists = notes.has(op.noteId)
  if (op.kind !== 'add') return exists ? undefined : 'note_gone'
  if (exists) return 'note_exists'
  if (notes.size >= LIMITS.notesPerBoard) return 'board_full'
  return undefined
}
