import { DatabaseSync } from 'node:sqlite'
import type { SQLInputValue } from 'node:sqlite'
import type { Op, SequencedOp } from '../shared/ops.ts'
import type { Board, Member, Storage, User } from './types.ts'
import type { Role } from '../shared/protocol.ts'

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users    (id TEXT PRIMARY KEY, name TEXT NOT NULL, color TEXT NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id),
                                     expires_at INTEGER NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS boards   (id TEXT PRIMARY KEY, title TEXT NOT NULL,
                                     head_seq INTEGER NOT NULL DEFAULT 0) STRICT;
CREATE TABLE IF NOT EXISTS board_members (
  board_id TEXT NOT NULL REFERENCES boards(id),
  user_id  TEXT NOT NULL REFERENCES users(id),
  role     TEXT NOT NULL CHECK (role IN ('owner', 'editor', 'viewer')),
  PRIMARY KEY (board_id, user_id)
) STRICT, WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS board_members_by_user ON board_members (user_id);
CREATE TABLE IF NOT EXISTS ops (
  board_id TEXT    NOT NULL REFERENCES boards(id),
  seq      INTEGER NOT NULL,
  op_id    TEXT    NOT NULL,
  actor    TEXT    NOT NULL,
  at       INTEGER NOT NULL,
  body     TEXT    NOT NULL,
  PRIMARY KEY (board_id, seq),   -- the order, and the resume query
  UNIQUE (board_id, op_id)       -- idempotency
) STRICT, WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS board_snapshots (
  board_id TEXT    NOT NULL REFERENCES boards(id),
  seq      INTEGER NOT NULL,
  notes    TEXT    NOT NULL,
  PRIMARY KEY (board_id, seq)
) STRICT;
`

export function createSqliteStorage(path: string): Storage {
  const db = new DatabaseSync(path)
  // WAL lets readers run beside the writer. FULL syncs on every commit: once we answer "applied", it is on
  // disk. SQLITE_SYNC=NORMAL survives a process crash but may lose the last commits in a power cut.
  const sync = process.env.SQLITE_SYNC === 'NORMAL' ? 'NORMAL' : 'FULL'
  db.exec(`PRAGMA journal_mode = WAL; PRAGMA synchronous = ${sync}; PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;`)
  db.exec(SCHEMA)

  const sql = (text: string) => {
    const statement = db.prepare(text)
    return {
      get: <T>(...args: SQLInputValue[]) => statement.get(...args) as T | undefined,
      all: <T>(...args: SQLInputValue[]) => statement.all(...args) as T[],
      run: (...args: SQLInputValue[]) => statement.run(...args),
    }
  }
  const q = {
    user: sql('SELECT id, name, color FROM users WHERE id = ?'),
    users: sql('SELECT id, name, color FROM users ORDER BY rowid'),
    addUser: sql('INSERT INTO users (id, name, color) VALUES (?, ?, ?)'),
    addSession: sql('INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)'),
    session: sql(`SELECT u.id, u.name, u.color FROM sessions s JOIN users u ON u.id = s.user_id
                  WHERE s.id = ? AND s.expires_at > ?`),
    dropSession: sql('DELETE FROM sessions WHERE id = ?'),
    addBoard: sql('INSERT INTO boards (id, title) VALUES (?, ?)'),
    board: sql('SELECT id, title, head_seq AS headSeq FROM boards WHERE id = ?'),
    boardsOf: sql(`SELECT b.id, b.title, b.head_seq AS headSeq, m.role FROM board_members m
                   JOIN boards b ON b.id = m.board_id WHERE m.user_id = ? ORDER BY b.rowid`),
    role: sql('SELECT role FROM board_members WHERE board_id = ? AND user_id = ?'),
    setRole: sql(`INSERT INTO board_members (board_id, user_id, role) VALUES (?, ?, ?)
                  ON CONFLICT (board_id, user_id) DO UPDATE SET role = excluded.role`),
    dropRole: sql('DELETE FROM board_members WHERE board_id = ? AND user_id = ?'),
    members: sql(`SELECT u.id, u.name, u.color, m.role FROM board_members m JOIN users u ON u.id = m.user_id
                  WHERE m.board_id = ? ORDER BY u.rowid`),
    seqOf: sql('SELECT seq FROM ops WHERE board_id = ? AND op_id = ?'),
    bump: sql('UPDATE boards SET head_seq = ? WHERE id = ? AND head_seq = ?'),
    append: sql('INSERT INTO ops (board_id, seq, op_id, actor, at, body) VALUES (?, ?, ?, ?, ?, ?)'),
    opsAfter: sql('SELECT seq, actor, at, body FROM ops WHERE board_id = ? AND seq > ? ORDER BY seq LIMIT ?'),
    snapshot: sql('SELECT seq, notes FROM board_snapshots WHERE board_id = ? ORDER BY seq DESC LIMIT 1'),
    saveSnapshot: sql('INSERT OR REPLACE INTO board_snapshots (board_id, seq, notes) VALUES (?, ?, ?)'),
  }

  return {
    transaction(fn) {
      db.exec('BEGIN IMMEDIATE') // take the write lock now, so what we read cannot change before we write
      try {
        const result = fn()
        db.exec('COMMIT')
        return result
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
    },
    user: (id) => q.user.get<User>(id),
    users: () => q.users.all<User>(),
    addUser: (u) => void q.addUser.run(u.id, u.name, u.color),
    createSession: (id, userId, expiresAt) => void q.addSession.run(id, userId, expiresAt),
    sessionUser: (id, now) => q.session.get<User>(id, now),
    deleteSession: (id) => void q.dropSession.run(id),
    createBoard: (id, title) => void q.addBoard.run(id, title),
    board: (id) => q.board.get<Board>(id),
    boardsOf: (userId) => q.boardsOf.all<Board & { role: Role }>(userId),
    role: (boardId, userId) => q.role.get<{ role: Role }>(boardId, userId)?.role,
    setRole(boardId, userId, role) {
      if (role) q.setRole.run(boardId, userId, role)
      else q.dropRole.run(boardId, userId)
    },
    members: (boardId) => q.members.all<Member>(boardId),
    seqOf: (boardId, opId) => q.seqOf.get<{ seq: number }>(boardId, opId)?.seq,
    append(boardId, { seq, actor, at, ...op }) {
      if (q.bump.run(seq, boardId, seq - 1).changes !== 1) throw new Error(`seq ${seq} does not follow the head`)
      q.append.run(boardId, seq, op.id, actor, at, JSON.stringify(op))
    },
    opsAfter: (boardId, after, limit) =>
      q.opsAfter
        .all<{ seq: number; actor: string; at: number; body: string }>(boardId, after, limit)
        .map(({ body, ...meta }): SequencedOp => ({ ...(JSON.parse(body) as Op), ...meta })),
    latestSnapshot(boardId) {
      const row = q.snapshot.get<{ seq: number; notes: string }>(boardId)
      return row && { seq: row.seq, notes: JSON.parse(row.notes) }
    },
    saveSnapshot: (boardId, seq, notes) => void q.saveSnapshot.run(boardId, seq, JSON.stringify(notes)),
    close: () => db.close(),
  }
}
