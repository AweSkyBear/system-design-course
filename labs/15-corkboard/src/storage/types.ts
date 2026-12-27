// The seam between Corkboard and its database. SQLite implements it here; PostgreSQL would in production,
// with the same tables, async methods, and `SELECT ... FOR UPDATE` on the board row inside `transaction`.
import type { Note, SequencedOp } from '../shared/ops.ts'
import type { Role } from '../shared/protocol.ts'

export interface User {
  id: string
  name: string
  color: string
}
export interface Board {
  id: string
  title: string
  headSeq: number
}
export interface Member extends User {
  role: Role
}

export interface Storage {
  /** Runs `fn` atomically and serialized against every other writer. */
  transaction<T>(fn: () => T): T

  user(id: string): User | undefined
  users(): User[]
  addUser(user: User): void

  createSession(id: string, userId: string, expiresAt: number): void
  sessionUser(id: string, now: number): User | undefined
  deleteSession(id: string): void

  createBoard(id: string, title: string): void
  board(id: string): Board | undefined
  boardsOf(userId: string): (Board & { role: Role })[]
  role(boardId: string, userId: string): Role | undefined
  setRole(boardId: string, userId: string, role: Role | undefined): void
  members(boardId: string): Member[]

  /** The seq an op id already has on this board: the idempotency check. */
  seqOf(boardId: string, opId: string): number | undefined
  /** Appends to the log and moves headSeq. Throws unless op.seq is exactly headSeq + 1. */
  append(boardId: string, op: SequencedOp): void
  opsAfter(boardId: string, after: number, limit: number): SequencedOp[]
  latestSnapshot(boardId: string): { seq: number; notes: Note[] } | undefined
  saveSnapshot(boardId: string, seq: number, notes: Note[]): void

  close(): void
}
