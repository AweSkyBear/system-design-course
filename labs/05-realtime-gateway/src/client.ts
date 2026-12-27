// Shared by the browser page, the tests and the load generator. No DOM and no Node APIs in here.
import type { Note, SeqOp, Snapshot } from './types.ts'

/** The client's half of the contract: apply each op exactly once, in order, and notice gaps. */
export class BoardView {
  seq: number | null = null
  notes = new Map<string, Note>()

  applySnapshot(snapshot: Snapshot): void {
    this.seq = snapshot.seq
    this.notes = new Map(snapshot.notes.map((n) => [n.id, n]))
  }

  applyOp(op: SeqOp): 'applied' | 'duplicate' | 'gap' {
    if (this.seq === null) return 'gap'
    if (op.seq <= this.seq) return 'duplicate'
    if (op.seq !== this.seq + 1) return 'gap' // do not apply: reconnect with the last good seq
    this.seq = op.seq
    const old = this.notes.get(op.noteId)
    if (op.type === 'delete') this.notes.delete(op.noteId)
    else if (old || op.type === 'add')
      this.notes.set(op.noteId, {
        id: op.noteId,
        x: op.x ?? old?.x ?? 0,
        y: op.y ?? old?.y ?? 0,
        text: op.text ?? old?.text ?? '',
      })
    return 'applied'
  }
}

/** Full jitter: anywhere between 0 and the exponential ceiling. `random` is injected for tests. */
export function reconnectDelay(attempt: number, random: () => number, baseMs = 1000, capMs = 30_000): number {
  return random() * Math.min(capMs, baseMs * 2 ** attempt)
}
