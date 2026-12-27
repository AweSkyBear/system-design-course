import type { Sim } from './sim.ts'

export interface Attempt {
  deadline: number // absolute time after which the caller has stopped listening
  onDone: () => void
  onReject: () => void
}

export interface ServerOptions {
  workers: number // requests processed at the same time
  serviceMs: number // mean processing time when healthy
  maxQueue: number // load shedding: reject at once when this many are already waiting
  dropExpired: boolean // skip queued work whose caller will be gone before it could finish
}

/** A service with a fixed number of workers and a FIFO queue in front of them. */
export class Server {
  private readonly sim: Sim
  private readonly options: ServerOptions
  private readonly slowdown: () => number
  private queue: Attempt[] = []
  private head = 0 // index of the next request to serve (cheaper than shift() on a huge array)
  private busy = 0
  wasted = 0 // requests fully processed after their caller had given up
  completed = 0

  constructor(sim: Sim, options: ServerOptions, slowdown: () => number) {
    this.sim = sim
    this.options = options
    this.slowdown = slowdown
  }

  get waiting(): number {
    return this.queue.length - this.head
  }

  submit(attempt: Attempt): void {
    if (this.busy < this.options.workers) this.process(attempt)
    else if (this.waiting >= this.options.maxQueue) attempt.onReject()
    else this.queue.push(attempt)
  }

  private process(attempt: Attempt): void {
    this.busy++
    const time = this.options.serviceMs * this.slowdown() * (0.5 + this.sim.rng())
    this.sim.after(time, () => {
      this.busy--
      this.completed++
      // The server cannot see that the caller has left. It did the work either way.
      if (this.sim.now > attempt.deadline) this.wasted++
      else attempt.onDone()
      const next = this.take()
      if (next) this.process(next)
    })
  }

  private take(): Attempt | undefined {
    while (this.waiting > 0) {
      const next = this.queue[this.head++]!
      if (this.head > 10_000 && this.head * 2 > this.queue.length) {
        this.queue = this.queue.slice(this.head)
        this.head = 0
      }
      const hopeless = this.sim.now + this.options.serviceMs > next.deadline
      if (this.options.dropExpired && hopeless) continue // no reply: the caller's timer is about to fire
      return next
    }
    return undefined
  }
}
