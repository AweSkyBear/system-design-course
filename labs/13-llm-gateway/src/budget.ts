import type { Clock } from './clock.ts'

const DAY_MS = 86_400_000

export interface Reservation {
  userId: string
  day: number
  tokens: number
}

/**
 * Tokens per user and UTC day. Reserve the worst case before the call, settle with the real usage after it.
 * Checking without reserving lets ten parallel requests all pass on the last 100 tokens.
 */
export class TokenBudget {
  readonly limit: number
  readonly #clock: Clock
  #used = new Map<string, number>() // `${day}:${userId}` -> used + reserved. Old days are dropped.
  #day = -1

  constructor(limit: number, clock: Clock) {
    this.limit = limit
    this.#clock = clock
  }

  #today(): number {
    const day = Math.floor(this.#clock.now() / DAY_MS)
    if (day !== this.#day) {
      this.#used.clear()
      this.#day = day
    }
    return day
  }

  remaining(userId: string): number {
    const day = this.#today()
    return Math.max(0, this.limit - (this.#used.get(`${day}:${userId}`) ?? 0))
  }

  reserve(userId: string, tokens: number): Reservation | null {
    const day = this.#today()
    if (tokens > this.remaining(userId)) return null
    this.#add(day, userId, tokens)
    return { userId, day, tokens }
  }

  settle(reservation: Reservation, actual: number): void {
    // A run that crosses midnight must not credit the new day.
    if (reservation.day === this.#today()) this.#add(reservation.day, reservation.userId, actual - reservation.tokens)
  }

  resetInMs(): number {
    return DAY_MS - (this.#clock.now() % DAY_MS)
  }

  #add(day: number, userId: string, tokens: number): void {
    const key = `${day}:${userId}`
    this.#used.set(key, (this.#used.get(key) ?? 0) + tokens)
  }
}
