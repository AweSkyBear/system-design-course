// The heart of Corkboard: what an operation is, and what it does to a board.
// Pure and free of I/O, so the server, the browser and the tests run exactly the same rules.

export interface Pos {
  x: number
  y: number
}

export const COLORS = ['yellow', 'pink', 'blue', 'green', 'purple', 'orange'] as const
export type Color = (typeof COLORS)[number]

/** The unit of last-writer-wins. `pos` is ONE field: merging x from one move with y from another
 *  would put the note where nobody dropped it. */
export interface NoteFields {
  pos: Pos
  text: string
  color: Color
}

export interface Note extends NoteFields {
  id: string
}

export type Op =
  | ({ id: string; kind: 'add'; noteId: string } & NoteFields)
  | { id: string; kind: 'set'; noteId: string; fields: Partial<NoteFields> }
  | { id: string; kind: 'delete'; noteId: string }

/** An op after the server accepted it: it now has a place in the board's total order. */
export type SequencedOp = Op & { seq: number; actor: string; at: number }

export type Notes = ReadonlyMap<string, Note>

export interface BoardState {
  seq: number
  notes: Notes
}

export const EMPTY_BOARD: BoardState = { seq: 0, notes: new Map() }

/** Apply ops in order and return a new map. Applying in `seq` order makes a plain assignment
 *  last-writer-wins per field: no timestamps, no version vectors, no tombstones. */
export function applyOps(notes: Notes, ops: Iterable<Op>): Notes {
  const next = new Map(notes) // copied once per batch, not once per op
  for (const op of ops) {
    const note = next.get(op.noteId)
    switch (op.kind) {
      case 'add':
        if (!note) next.set(op.noteId, { id: op.noteId, pos: op.pos, text: op.text, color: op.color })
        break
      case 'set':
        if (note) next.set(op.noteId, { ...note, ...op.fields })
        break
      case 'delete':
        next.delete(op.noteId)
        break
    }
  }
  return next
}

export const applyOp = (notes: Notes, op: Op): Notes => applyOps(notes, [op])
