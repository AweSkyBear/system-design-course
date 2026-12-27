// The shapes shared by the server, the client and the tests.

export interface User {
  id: string
  name: string
}

/** What the server returns for a board: nested, convenient to read, full of duplicates. */
export interface BoardSnapshot {
  id: string
  title: string
  seq: number // the last op included in this snapshot
  notes: Array<NoteFields & { id: string; author: User }>
}

export interface NoteFields {
  text: string
  color: string
}

/** What we store: flat, one copy per entity, references by id. */
export interface Note extends NoteFields {
  id: string
  boardId: string
  authorId: string
}
export interface Board {
  id: string
  title: string
  seq: number
  noteIds: readonly string[]
}
export interface Tables {
  readonly users: Readonly<Record<string, User>>
  readonly boards: Readonly<Record<string, Board>>
  readonly notes: Readonly<Record<string, Note>>
}

export type Op = { id: string; boardId: string; noteId: string } & (
  | { kind: 'add'; authorId: string; fields: NoteFields }
  | { kind: 'update'; fields: Partial<NoteFields> }
  | { kind: 'delete' }
)

/** An op the server has accepted and put in order. `seq` is per board and has no gaps. */
export interface OpEvent {
  seq: number
  op: Op
  actor: User
}

export const emptyTables: Tables = { users: {}, boards: {}, notes: {} }
