import type { Network } from './network.ts'
import type { Sim } from './sim.ts'
import { mergeVectors, reconcile, sameVersions } from './versions.ts'
import type { Mode, Version, VersionVector } from './versions.ts'

export interface ClusterOptions {
  n: number // replicas per key
  r: number // replies a read waits for
  w: number // acknowledgements a write waits for
  mode: Mode
  /** off: never. async: fix lagging replicas after answering. blocking: before answering. */
  readRepair: 'off' | 'async' | 'blocking'
  timeoutMs: number
}

/** One completed or failed operation, as its caller saw it. */
export interface Op {
  kind: 'read' | 'write'
  client: string
  key: string
  start: number
  end: number
  ok: boolean
  values: string[]
}

export class Replica {
  readonly id: string
  private readonly mode: Mode
  private readonly data = new Map<string, Version[]>()

  constructor(id: string, mode: Mode) {
    this.id = id
    this.mode = mode
  }

  get(key: string): Version[] {
    return this.data.get(key) ?? []
  }

  apply(key: string, incoming: Version[]): void {
    this.data.set(key, reconcile(this.mode, [...this.get(key), ...incoming]))
  }
}

export class Cluster {
  readonly replicas: Replica[]
  readonly history: Op[] = []
  readonly sim: Sim
  readonly net: Network
  readonly options: ClusterOptions

  constructor(sim: Sim, net: Network, options: Partial<ClusterOptions> = {}) {
    this.sim = sim
    this.net = net
    this.options = { n: 3, r: 2, w: 2, mode: 'lww', readRepair: 'off', timeoutMs: 200, ...options }
    this.replicas = Array.from({ length: this.options.n }, (_, i) => new Replica(`n${i + 1}`, this.options.mode))
  }

  client(id: string, clockSkewMs = 0): Client {
    return new Client(this, id, clockSkewMs)
  }
}

/** A client that coordinates its own requests: it talks to all N replicas and counts replies. */
export class Client {
  readonly id: string
  private readonly cluster: Cluster
  private readonly skew: number
  private readonly context = new Map<string, VersionVector>() // what this client has seen, per key
  private lastTs = 0

  constructor(cluster: Cluster, id: string, skew: number) {
    this.cluster = cluster
    this.id = id
    this.skew = skew
  }

  /** Resolves true after W acks, or false on timeout. False does NOT mean "nothing was written". */
  async write(key: string, value: string): Promise<boolean> {
    const { sim, options, history } = this.cluster
    const start = sim.now
    this.lastTs = Math.max(this.lastTs + 1, Math.round(sim.now + this.skew))
    const seen = this.context.get(key) ?? {}
    const vv = { ...seen, [this.id]: (seen[this.id] ?? 0) + 1 }
    this.context.set(key, vv)
    const version: Version = { value, ts: this.lastTs, writer: this.id, vv }
    const ok = await this.store(key, [version], this.cluster.replicas, options.w)
    history.push({ kind: 'write', client: this.id, key, start, end: sim.now, ok, values: [value] })
    return ok
  }

  /** Resolves with the reconciled versions of the first R replies, or undefined on timeout. */
  async read(key: string): Promise<Version[] | undefined> {
    const { sim, options, history } = this.cluster
    const start = sim.now
    const replies = new Map<Replica, Version[]>()
    const enough = await this.quorum<Version[]>(
      this.cluster.replicas,
      options.r,
      (replica) => replica.get(key),
      (replica, versions) => replies.set(replica, versions),
    )
    let ok = enough
    let result: Version[] = []
    if (enough) {
      result = reconcile(options.mode, [...replies.values()].flat())
      const holders = [...replies].filter(([, v]) => sameVersions(v, result)).map(([replica]) => replica)
      const others = this.cluster.replicas.filter((replica) => !holders.includes(replica))
      if (options.readRepair === 'blocking') {
        // Do not report a value until W replicas hold it, so no later quorum read can miss it.
        ok = await this.store(key, result, others, options.w - holders.length)
      } else if (options.readRepair === 'async') {
        // Give the slower replicas time to answer, then push the winner to everyone who lacks it.
        sim.after(options.timeoutMs, () => {
          const latest = reconcile(options.mode, [...replies.values()].flat())
          const lagging = [...replies].filter(([, v]) => !sameVersions(v, latest)).map(([replica]) => replica)
          void this.store(key, latest, lagging, 0)
        })
      }
    }
    if (ok) this.context.set(key, mergeVectors([this.context.get(key) ?? {}, ...result.map((v) => v.vv)]))
    const values = ok ? result.map((v) => v.value) : []
    history.push({ kind: 'read', client: this.id, key, start, end: sim.now, ok, values })
    return ok ? result : undefined
  }

  private store(key: string, versions: Version[], targets: Replica[], acks: number): Promise<boolean> {
    return this.quorum(targets, acks, (replica) => replica.apply(key, versions))
  }

  /** Ask every target; resolve true once `need` replies arrived, or false at the timeout. */
  private quorum<T>(
    targets: Replica[],
    need: number,
    handle: (replica: Replica) => T,
    onReply?: (replica: Replica, value: T) => void,
  ): Promise<boolean> {
    const { sim, net, options } = this.cluster
    return new Promise((resolve) => {
      let got = 0
      let done = false
      const finish = (ok: boolean) => {
        done = true
        resolve(ok)
      }
      for (const replica of targets) {
        net.send(this.id, replica.id, () => {
          const value = handle(replica)
          net.send(replica.id, this.id, () => {
            onReply?.(replica, value) // late replies still count, but only for read repair
            if (++got >= need && !done) finish(true)
          })
        })
      }
      if (need <= 0) finish(true)
      else sim.after(options.timeoutMs, () => done || finish(false))
    })
  }
}
