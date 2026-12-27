import type { BoardStore } from './store.ts'
import type { BusMessage, Cursor, SeqOp } from './types.ts'
import { frame } from './sse.ts'

/** The part of an HTTP response the gateway needs. Tests pass a fake one. */
export interface Sink {
  /** Returns false when the transport is full; `gateway.drained(conn)` must be called when it empties. */
  write(chunk: string): boolean
  /** Bytes accepted by write() that the client has not taken yet. */
  buffered(): number
  close(): void
}

export interface GatewayOptions {
  /** Above this, a connection is "lagging": we stop writing to it. Keep it above the socket's highWaterMark. */
  maxBufferedBytes: number
  /** Above this, cursors are skipped. They are worthless a moment later anyway. */
  cursorBufferedBytes: number
  /** A connection that lags for longer than this is closed. It can resume later. */
  maxLagMs: number
  now: () => number
}

export interface Connection {
  readonly clientId: string
  readonly boardId: string
  readonly sink: Sink
  /** Last seq written to this client; null until it has a snapshot. */
  lastSeq: number | null
  laggingSince: number | null
  catchingUp: boolean
  again: boolean
  closed: boolean
}

export class Gateway {
  readonly name: string
  readonly store: BoardStore
  readonly options: GatewayOptions
  /** The subscription registry: which connections on THIS instance want which board. */
  #boards = new Map<string, { connections: Set<Connection>; unsubscribe: () => void }>()
  stats = {
    opsDelivered: 0,
    cursorsDelivered: 0,
    cursorsDropped: 0,
    resumes: 0,
    replayedOps: 0,
    snapshots: 0,
    slowDisconnects: 0,
  }

  constructor(name: string, store: BoardStore, options: Partial<GatewayOptions> = {}) {
    this.name = name
    this.store = store
    this.options = {
      maxBufferedBytes: 256 * 1024,
      cursorBufferedBytes: 16 * 1024,
      maxLagMs: 10_000,
      now: () => performance.now(),
      ...options,
    }
  }

  /** Register first, read history second. The other order loses ops that land in between. */
  connect(boardId: string, clientId: string, sink: Sink, lastSeq: number | null): Connection {
    const connection: Connection = {
      clientId, boardId, sink, lastSeq,
      laggingSince: null, catchingUp: false, again: false, closed: false,
    }
    let board = this.#boards.get(boardId)
    if (!board) {
      const connections = new Set<Connection>()
      const unsubscribe = this.store.bus.subscribe(boardId, (m) => this.#onMessage(connections, m))
      board = { connections, unsubscribe }
      this.#boards.set(boardId, board)
    }
    board.connections.add(connection)
    if (lastSeq !== null) this.stats.resumes++
    void this.#catchUp(connection)
    return connection
  }

  disconnect(connection: Connection): void {
    if (connection.closed) return
    connection.closed = true
    const board = this.#boards.get(connection.boardId)
    board?.connections.delete(connection)
    if (board?.connections.size === 0) {
      board.unsubscribe() // nobody here watches this board any more: stop receiving its traffic
      this.#boards.delete(connection.boardId)
    }
    connection.sink.close()
  }

  #onMessage(connections: Set<Connection>, message: BusMessage): void {
    if (message.kind === 'cursor') return this.#fanOutCursor(connections, message.cursor)
    const { op } = message
    const encoded = frame('op', op, op.seq) // encode once per instance, not once per connection
    for (const c of connections) {
      if (c.laggingSince !== null) continue // it will read what it missed from the store
      if (c.catchingUp) c.again = true
      else if (c.lastSeq !== null && op.seq <= c.lastSeq) continue // duplicate
      else if (op.seq === (c.lastSeq ?? -1) + 1) this.#sendOp(c, op, encoded)
      else void this.#catchUp(c) // the bus lost something: heal from the store
    }
  }

  #fanOutCursor(connections: Set<Connection>, cursor: Cursor): void {
    const encoded = frame('cursor', cursor) // no id: a cursor must never move Last-Event-ID
    for (const c of connections) {
      if (c.clientId === cursor.clientId) continue
      if (c.laggingSince !== null || c.sink.buffered() > this.options.cursorBufferedBytes) {
        this.stats.cursorsDropped++
        continue
      }
      this.#write(c, encoded)
      this.stats.cursorsDelivered++
    }
  }

  /**
   * Bring one connection to the head of the log. The loop matters: ops that arrive while we await the
   * store set `again`, so nothing is missed and nothing needs a per-connection queue.
   */
  async #catchUp(c: Connection): Promise<void> {
    if (c.catchingUp) {
      c.again = true
      return
    }
    c.catchingUp = true
    do {
      c.again = false
      const missed = c.lastSeq === null ? null : await this.store.since(c.boardId, c.lastSeq)
      const snapshot = missed ? null : await this.store.snapshot(c.boardId)
      if (c.closed) return
      if (snapshot) {
        c.lastSeq = snapshot.seq
        this.stats.snapshots++
        this.#write(c, frame('snapshot', snapshot, snapshot.seq))
      }
      for (const op of missed ?? []) {
        if (c.laggingSince !== null) break
        this.#sendOp(c, op, frame('op', op, op.seq))
        this.stats.replayedOps++
      }
    } while (c.again && c.laggingSince === null)
    c.catchingUp = false
  }

  #sendOp(c: Connection, op: SeqOp, encoded: string): void {
    c.lastSeq = op.seq
    this.stats.opsDelivered++
    this.#write(c, encoded)
  }

  #write(c: Connection, chunk: string): void {
    const accepted = c.sink.write(chunk)
    if (!accepted && c.sink.buffered() > this.options.maxBufferedBytes && c.laggingSince === null)
      c.laggingSince = this.options.now()
  }

  /** The transport is empty again. Continue from lastSeq: replay, or a snapshot if it fell too far behind. */
  drained(c: Connection): void {
    if (c.laggingSince === null || c.closed) return
    c.laggingSince = null
    void this.#catchUp(c)
  }

  /** Called every few seconds: keep connections alive, heal silent gaps, evict hopeless clients. */
  heartbeat(): void {
    for (const [boardId, { connections }] of this.#boards) {
      const head = this.store.head(boardId)
      const ping = frame('ping', { head })
      for (const c of [...connections]) {
        if (c.laggingSince !== null) {
          if (this.options.now() - c.laggingSince > this.options.maxLagMs) {
            this.stats.slowDisconnects++
            this.disconnect(c)
          }
          continue
        }
        if (!c.catchingUp && c.lastSeq !== head) void this.#catchUp(c) // the LAST message was lost
        this.#write(c, ping)
      }
    }
  }

  find(clientId: string): Connection | undefined {
    for (const c of this.connections()) if (c.clientId === clientId) return c
    return undefined
  }

  *connections(): Generator<Connection> {
    for (const board of this.#boards.values()) yield* board.connections
  }

  summary() {
    const all = [...this.connections()]
    return {
      gateway: this.name,
      connections: all.length,
      boards: this.#boards.size,
      lagging: all.filter((c) => c.laggingSince !== null).length,
      ...this.stats,
    }
  }
}
