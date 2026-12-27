// Live delivery: who is connected to which board, how far each connection has got, and who is where.
// The rule that makes it correct: a published op is only a HINT. The log is the truth. If a hint does not
// follow directly on what a connection has already been sent, read the log instead.
import type { Pos, SequencedOp } from './shared/ops.ts'
import { canEdit } from './shared/protocol.ts'
import type { Peer, Role, StreamEvent } from './shared/protocol.ts'
import type { Storage, User } from './storage/types.ts'

/** One open stream. The HTTP layer writes SSE; tests write to an array. */
export interface Sink {
  send(event: StreamEvent, id?: number): void
  end(): void
}

interface Connection {
  sink: Sink
  boardId: string
  clientId: string
  sessionId: string
  user: User
  role: Role
  seq: number // last op written to this connection
  cursor: Pos | null
  cursorAt: number
}

export interface HubOptions {
  heartbeatMs?: number
  cursorTtlMs?: number
  maxReplay?: number
  maxEditors?: number
  maxViewers?: number
  now?: () => number
}

const PAGE = 500

export class Hub {
  #storage: Storage
  #boards = new Map<string, Map<string, Connection>>() // board -> client -> connection
  #o: Required<HubOptions>

  constructor(storage: Storage, options: HubOptions = {}) {
    this.#storage = storage
    this.#o = {
      heartbeatMs: 10_000,
      cursorTtlMs: 10_000,
      maxReplay: 1_000,
      maxEditors: 50,
      maxViewers: 1_000,
      now: Date.now,
      ...options,
    }
  }

  get heartbeatMs() {
    return this.#o.heartbeatMs
  }

  /** Why this stream may not open, if so. Reconnecting with your own client id never counts twice. */
  refusal(boardId: string, clientId: string, userId: string, role: Role): 'board_full' | 'client_taken' | undefined {
    const board = this.#boards.get(boardId)
    const current = board?.get(clientId)
    // Client ids are visible to everyone on the board; without this check one member could evict another.
    if (current && current.user.id !== userId) return 'client_taken'
    const others = [...(board?.values() ?? [])].filter((c) => c !== current)
    const same = others.filter((c) => canEdit(c.role) === canEdit(role)).length
    return same >= (canEdit(role) ? this.#o.maxEditors : this.#o.maxViewers) ? 'board_full' : undefined
  }

  /** Registers the stream, replays what it missed, then says `ready`. Returns a disconnect function. */
  connect(input: Omit<Connection, 'seq' | 'cursor' | 'cursorAt'> & { after: number }): () => void {
    const { after, ...rest } = input
    const connection: Connection = { ...rest, seq: after, cursor: null, cursorAt: 0 }
    const board = this.#boards.get(rest.boardId) ?? new Map<string, Connection>()
    board.get(rest.clientId)?.sink.end() // the same tab reconnected before we noticed it had gone
    this.#boards.set(rest.boardId, board.set(rest.clientId, connection)) // subscribe FIRST, then read the log

    if (this.#catchUp(connection)) {
      connection.sink.send({
        type: 'ready',
        seq: connection.seq,
        role: connection.role,
        peers: [...board.values()].filter((c) => c !== connection).map(toPeer),
        heartbeatMs: this.#o.heartbeatMs,
      })
      this.#broadcast(connection, { type: 'presence', peer: toPeer(connection) })
    }
    return () => this.#remove(connection)
  }

  /** New ops were committed (by this instance or, via pub/sub, another one). */
  publish(boardId: string, ops: SequencedOp[]) {
    for (const connection of [...(this.#boards.get(boardId)?.values() ?? [])]) {
      const fresh = ops.filter((op) => op.seq > connection.seq)
      if (!fresh.length) continue
      if (fresh[0]!.seq === connection.seq + 1) this.#write(connection, fresh)
      else this.#catchUp(connection)
    }
  }

  moveCursor(boardId: string, clientId: string, userId: string, cursor: Pos | null): boolean {
    const connection = this.#boards.get(boardId)?.get(clientId)
    if (!connection || connection.user.id !== userId) return false
    connection.cursor = cursor
    connection.cursorAt = this.#o.now()
    this.#broadcast(connection, { type: 'presence', peer: toPeer(connection) })
    return true
  }

  /** Call every heartbeatMs. Heals lost hints, reveals lost tails, and fades cursors nobody moves. */
  heartbeat() {
    for (const [boardId, board] of [...this.#boards]) {
      const head = this.#headOf(boardId) // one query per board, not per connection
      for (const connection of [...board.values()]) {
        if (connection.cursor && this.#o.now() - connection.cursorAt > this.#o.cursorTtlMs) {
          connection.cursor = null
          this.#broadcast(connection, { type: 'presence', peer: toPeer(connection) })
        }
        if (this.#catchUp(connection, head)) {
          connection.sink.send({ type: 'heartbeat', seq: connection.seq, role: connection.role })
        }
      }
    }
  }

  /** Permissions are checked when a stream opens, so a change must reach the streams already open. */
  roleChanged(boardId: string, userId: string, role: Role | undefined) {
    for (const connection of [...(this.#boards.get(boardId)?.values() ?? [])]) {
      if (connection.user.id !== userId) continue
      if (!role) {
        connection.sink.send({ type: 'revoked' })
        this.#drop(connection)
        continue
      }
      connection.role = role
      if (!canEdit(role)) connection.cursor = null
      connection.sink.send({ type: 'role', role })
      this.#broadcast(connection, { type: 'presence', peer: toPeer(connection) })
    }
  }

  endSession(sessionId: string) {
    this.#dropWhere((c) => c.sessionId === sessionId)
  }
  closeAll() {
    this.#dropWhere(() => true)
  }
  stats() {
    return { boards: this.#boards.size, connections: [...this.#boards.values()].reduce((n, b) => n + b.size, 0) }
  }

  #headOf(boardId: string) {
    return this.#storage.board(boardId)?.headSeq ?? 0
  }

  /** Bring one connection up to the head of the log. False if it had to be reset. */
  #catchUp(connection: Connection, head = this.#headOf(connection.boardId)): boolean {
    if (connection.seq > head || head - connection.seq > this.#o.maxReplay) {
      // From the future (restored backup), or so far behind that a snapshot is cheaper than the replay.
      connection.sink.send({ type: 'reset' })
      this.#drop(connection)
      return false
    }
    while (connection.seq < head) {
      const ops = this.#storage.opsAfter(connection.boardId, connection.seq, PAGE)
      if (!ops.length) break
      this.#write(connection, ops)
    }
    return true
  }

  #write(connection: Connection, ops: SequencedOp[]) {
    connection.seq = ops.at(-1)!.seq
    connection.sink.send({ type: 'ops', ops }, connection.seq)
  }

  #broadcast(from: Connection, event: StreamEvent) {
    for (const c of this.#boards.get(from.boardId)?.values() ?? []) if (c !== from) c.sink.send(event)
  }

  #dropWhere(match: (c: Connection) => boolean) {
    const all = [...this.#boards.values()].flatMap((b) => [...b.values()])
    for (const connection of all) if (match(connection)) this.#drop(connection)
  }

  #drop(connection: Connection) {
    this.#remove(connection)
    connection.sink.end()
  }

  #remove(connection: Connection) {
    const board = this.#boards.get(connection.boardId)
    if (board?.get(connection.clientId) !== connection) return // already replaced by a newer connection
    board.delete(connection.clientId)
    if (board.size === 0) this.#boards.delete(connection.boardId)
    else this.#broadcast(connection, { type: 'leave', clientId: connection.clientId })
  }
}

const toPeer = (c: Connection): Peer => ({
  clientId: c.clientId,
  userId: c.user.id,
  name: c.user.name,
  color: c.user.color,
  role: c.role,
  cursor: c.cursor,
})
