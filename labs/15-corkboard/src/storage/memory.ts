// In-memory storage for tests. JavaScript runs `transaction` without interleaving, so it is serialized;
// it has no rollback, which is fine because BoardService validates before it writes.
import type { Note, SequencedOp } from '../shared/ops.ts'
import type { Role } from '../shared/protocol.ts'
import type { Storage, User } from './types.ts'

interface BoardRecord {
  id: string
  title: string
  ops: SequencedOp[] // ops[i].seq === i + 1
  seqById: Map<string, number>
  snapshot?: { seq: number; notes: Note[] }
  roles: Map<string, Role>
}

export function createMemoryStorage(): Storage {
  const users = new Map<string, User>()
  const sessions = new Map<string, { userId: string; expiresAt: number }>()
  const boards = new Map<string, BoardRecord>()
  const get = (id: string) => {
    const board = boards.get(id)
    if (!board) throw new Error(`unknown board ${id}`)
    return board
  }
  const row = (b: BoardRecord) => ({ id: b.id, title: b.title, headSeq: b.ops.length })

  return {
    transaction: (fn) => fn(),
    user: (id) => users.get(id),
    users: () => [...users.values()],
    addUser: (user) => void users.set(user.id, user),
    createSession: (id, userId, expiresAt) => void sessions.set(id, { userId, expiresAt }),
    sessionUser(id, now) {
      const session = sessions.get(id)
      return session && session.expiresAt > now ? users.get(session.userId) : undefined
    },
    deleteSession: (id) => void sessions.delete(id),
    createBoard: (id, title) => void boards.set(id, { id, title, ops: [], seqById: new Map(), roles: new Map() }),
    board: (id) => (boards.has(id) ? row(get(id)) : undefined),
    boardsOf: (userId) =>
      [...boards.values()].flatMap((b) => {
        const role = b.roles.get(userId)
        return role ? [{ ...row(b), role }] : []
      }),
    role: (boardId, userId) => boards.get(boardId)?.roles.get(userId),
    setRole(boardId, userId, role) {
      if (role) get(boardId).roles.set(userId, role)
      else get(boardId).roles.delete(userId)
    },
    members: (boardId) => [...get(boardId).roles].map(([id, role]) => ({ ...users.get(id)!, role })),
    seqOf: (boardId, opId) => get(boardId).seqById.get(opId),
    append(boardId, op) {
      const board = get(boardId)
      if (op.seq !== board.ops.length + 1) throw new Error(`seq ${op.seq} does not follow ${board.ops.length}`)
      if (board.seqById.has(op.id)) throw new Error(`duplicate op ${op.id}`)
      board.ops.push(op)
      board.seqById.set(op.id, op.seq)
    },
    opsAfter: (boardId, after, limit) => get(boardId).ops.slice(after, after + limit),
    latestSnapshot: (boardId) => get(boardId).snapshot,
    saveSnapshot: (boardId, seq, notes) => void (get(boardId).snapshot = { seq, notes }),
    close() {},
  }
}
