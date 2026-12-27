import { createRng, weightedPicker } from './random.ts'

export interface Graph {
  users: number
  /** following[u] = the accounts u follows */
  following: Set<number>[]
  /** followers[u] = the accounts that follow u */
  followers: Set<number>[]
}

export interface GraphOptions {
  users: number
  avgFollowing: number
  /** Zipf exponent: 0 = everyone equally popular, 1 = extreme celebrities. */
  skew: number
  seed: number
}

/** User 0 is the most popular account, user 1 the second, and so on. */
export function buildGraph({ users, avgFollowing, skew, seed }: GraphOptions): Graph {
  const rng = createRng(seed)
  const following = Array.from({ length: users }, () => new Set<number>())
  const followers = Array.from({ length: users }, () => new Set<number>())
  const pick = weightedPicker(Array.from({ length: users }, (_, i) => (i + 1) ** -skew), rng)

  for (let u = 0; u < users; u++) {
    // Exponentially distributed: most people follow a few accounts, some follow hundreds.
    const wanted = Math.min(users - 1, avgFollowing * 8, Math.max(1, Math.round(-Math.log(1 - rng()) * avgFollowing)))
    for (let tries = 0; following[u]!.size < wanted && tries < wanted * 20; tries++) {
      const v = pick()
      if (v !== u) {
        following[u]!.add(v)
        followers[v]!.add(u)
      }
    }
  }
  return { users, following, followers }
}

/** Every strategy mutates the graph (follow/unfollow), so each run gets its own copy. */
export function cloneGraph(g: Graph): Graph {
  return {
    users: g.users,
    following: g.following.map((s) => new Set(s)),
    followers: g.followers.map((s) => new Set(s)),
  }
}
