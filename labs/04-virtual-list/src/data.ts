// 100,000 notes of varying length, computed from the row number: deterministic, and no big array.
const AUTHORS = ['Ada', 'Grace', 'Linus', 'Margaret', 'Edsger', 'Barbara', 'Donald', 'Radia']
const WORDS = 'move the search launch review budget notes to next quarter and ask design for a smaller first version before we commit any dates with sales'.split(' ')

/** A tiny seeded generator (mulberry32). Same seed, same sequence, on every machine. */
export function random(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function note(i: number): { author: string; text: string } {
  const next = random(i + 1)
  const pick = (list: string[]) => list[Math.floor(next() * list.length)]!
  // Mostly short, sometimes long: squaring skews the distribution, as real content is skewed.
  const length = 4 + Math.floor(next() ** 2 * 70)
  return { author: pick(AUTHORS), text: Array.from({ length }, () => pick(WORDS)).join(' ') }
}
