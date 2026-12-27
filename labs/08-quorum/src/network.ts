import type { Sim } from './sim.ts'

/** Delivers messages with random delay, and drops them across partitions and to crashed nodes. */
export class Network {
  private readonly down = new Set<string>()
  private readonly group = new Map<string, number>()
  private readonly fixed = new Map<string, number>()
  private readonly sim: Sim
  private readonly minMs: number
  private readonly meanExtraMs: number

  constructor(sim: Sim, minMs = 1, meanExtraMs = 5) {
    this.sim = sim
    this.minMs = minMs
    this.meanExtraMs = meanExtraMs
  }

  /** The message is lost silently if the link is cut or the target is down: the sender cannot tell. */
  send(from: string, to: string, deliver: () => void): void {
    if (!this.reachable(from, to)) return
    this.sim.after(this.delay(from, to), () => {
      if (this.reachable(from, to)) deliver()
    })
  }

  /** Split the cluster: partition(['a', 'n1'], ['b', 'n2', 'n3']). */
  partition(...groups: string[][]): void {
    this.group.clear()
    groups.forEach((ids, i) => ids.forEach((id) => this.group.set(id, i)))
  }

  heal(): void {
    this.group.clear()
  }

  /** A crashed node loses messages, not data: it restarts with what was on its disk. */
  crash(id: string): void {
    this.down.add(id)
  }

  restart(id: string): void {
    this.down.delete(id)
  }

  /** Pin the one-way delay of a link, to stage an exact interleaving. */
  setDelay(from: string, to: string, ms: number): void {
    this.fixed.set(`${from}>${to}`, ms)
  }

  private reachable(from: string, to: string): boolean {
    if (this.down.has(from) || this.down.has(to)) return false
    return this.group.get(from) === this.group.get(to)
  }

  private delay(from: string, to: string): number {
    const pinned = this.fixed.get(`${from}>${to}`)
    if (pinned !== undefined) return pinned
    return this.minMs - Math.log(1 - this.sim.rng()) * this.meanExtraMs
  }
}
