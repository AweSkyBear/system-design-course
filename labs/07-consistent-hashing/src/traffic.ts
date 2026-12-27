/** mulberry32: a tiny seeded PRNG, so every run prints the same numbers. */
export function createRandom(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** `hotShare` of the requests go to the first key; the rest are spread evenly over all the others. */
export function hotKeyRequests(keys: readonly string[], count: number, hotShare: number, seed: number): string[] {
  const random = createRandom(seed)
  return Array.from({ length: count }, () =>
    random() < hotShare ? keys[0]! : keys[1 + Math.floor(random() * (keys.length - 1))]!,
  )
}
