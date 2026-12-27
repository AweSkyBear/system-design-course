// Pure functions over the normalized tables. The server and the client run the same `applyOp`,
// which is why replaying the same ops in the same order gives the same board on both sides.
import type { Board, BoardSnapshot, Note, Op, Tables, User } from './model.ts'

/** Return `prev` itself when nothing changed, so subscribers can compare with `===`. */
export function keepIfEqual<T extends object>(prev: T | undefined, next: T): T {
  if (!prev) return next
  const a = prev as Record<string, unknown>
  const b = next as Record<string, unknown>
  const keys = Object.keys(b)
  if (keys.length !== Object.keys(a).length) return next
  return keys.every((k) => Object.is(a[k], b[k]) || sameIds(a[k], b[k])) ? prev : next
}

function sameIds(a: unknown, b: unknown): boolean {
  return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => x === b[i])
}

export function upsertUser(t: Tables, user: User): Tables {
  const next = keepIfEqual(t.users[user.id], user)
  return next === t.users[user.id] ? t : { ...t, users: { ...t.users, [user.id]: next } }
}

/** Merge a nested snapshot into the flat tables. Notes of this board missing from it are dropped. */
export function normalize(t: Tables, snap: BoardSnapshot): Tables {
  const users = { ...t.users }
  const notes = { ...t.notes }
  for (const id of t.boards[snap.id]?.noteIds ?? []) delete notes[id]
  for (const { author, ...rest } of snap.notes) {
    const note: Note = { ...rest, boardId: snap.id, authorId: author.id }
    users[author.id] = keepIfEqual(t.users[author.id], author)
    notes[note.id] = keepIfEqual(t.notes[note.id], note)
  }
  const board: Board = { id: snap.id, title: snap.title, seq: snap.seq, noteIds: snap.notes.map((n) => n.id) }
  return { users, notes, boards: { ...t.boards, [snap.id]: keepIfEqual(t.boards[snap.id], board) } }
}

/** The inverse, used by the server to build a response and by the UI to read a board. */
export function denormalize(t: Tables, boardId: string): BoardSnapshot | undefined {
  const board = t.boards[boardId]
  if (!board) return undefined
  return {
    id: board.id,
    title: board.title,
    seq: board.seq,
    notes: board.noteIds.map((id) => {
      const { authorId, boardId: _, ...fields } = t.notes[id]!
      return { ...fields, author: t.users[authorId] ?? { id: authorId, name: authorId } }
    }),
  }
}

/**
 * Apply one op. Ops that no longer make sense (the note is gone, or was already added) change nothing,
 * which is what makes replaying a pending op on a newer base safe.
 */
export function applyOp(t: Tables, op: Op): Tables {
  const board = t.boards[op.boardId]
  if (!board) return t
  const note = t.notes[op.noteId]
  switch (op.kind) {
    case 'add': {
      if (note) return t
      const added: Note = { id: op.noteId, boardId: op.boardId, authorId: op.authorId, ...op.fields }
      return {
        ...t,
        notes: { ...t.notes, [op.noteId]: added },
        boards: { ...t.boards, [board.id]: { ...board, noteIds: [...board.noteIds, op.noteId] } },
      }
    }
    case 'update': {
      if (!note) return t
      const next = keepIfEqual(note, { ...note, ...op.fields })
      return next === note ? t : { ...t, notes: { ...t.notes, [note.id]: next } }
    }
    case 'delete': {
      if (!note) return t
      const { [op.noteId]: _, ...notes } = t.notes
      return {
        ...t,
        notes,
        boards: { ...t.boards, [board.id]: { ...board, noteIds: board.noteIds.filter((id) => id !== op.noteId) } },
      }
    }
  }
}

export function withSeq(t: Tables, boardId: string, seq: number): Tables {
  const board = t.boards[boardId]
  return board ? { ...t, boards: { ...t.boards, [boardId]: { ...board, seq } } } : t
}
