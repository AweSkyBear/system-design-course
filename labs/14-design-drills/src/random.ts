/** mulberry32: a tiny seeded generator, so the same seed always picks the same drill. */
export function seeded(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296
  }
}

export function pick<T>(items: readonly T[], seed: number): T {
  const item = items[Math.floor(seeded(seed)() * items.length)]
  if (item === undefined) throw new Error('Nothing to pick from')
  return item
}
