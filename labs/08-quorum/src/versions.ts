// What a replica stores, and how two versions of the same key are reconciled.

export type VersionVector = Record<string, number>

export interface Version {
  value: string
  ts: number // the writer's wall clock, used by last-writer-wins
  writer: string // breaks timestamp ties, so every replica picks the same winner
  vv: VersionVector // what the writer had seen, used by version vectors
}

export type Mode = 'lww' | 'vector'
export type Order = 'equal' | 'before' | 'after' | 'concurrent'

export function compareVectors(a: VersionVector, b: VersionVector): Order {
  let aAhead = false
  let bAhead = false
  for (const id of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const x = a[id] ?? 0
    const y = b[id] ?? 0
    if (x > y) aAhead = true
    if (y > x) bAhead = true
  }
  if (aAhead && bAhead) return 'concurrent'
  return aAhead ? 'after' : bAhead ? 'before' : 'equal'
}

export function mergeVectors(vectors: VersionVector[]): VersionVector {
  const out: VersionVector = {}
  for (const v of vectors) for (const [id, n] of Object.entries(v)) out[id] = Math.max(out[id] ?? 0, n)
  return out
}

const newer = (a: Version, b: Version) => a.ts > b.ts || (a.ts === b.ts && a.writer > b.writer)

/**
 * Reduce many versions to the ones worth keeping. The result does not depend on input order.
 * lww:    exactly one survivor, the highest (ts, writer). Everything else is discarded.
 * vector: every version that no other version has seen. More than one means a real conflict.
 */
export function reconcile(mode: Mode, versions: Version[]): Version[] {
  if (versions.length === 0) return []
  if (mode === 'lww') return [versions.reduce((best, v) => (newer(v, best) ? v : best))]
  const kept: Version[] = []
  for (const v of versions) {
    if (kept.some((k) => ['equal', 'after'].includes(compareVectors(k.vv, v.vv)))) continue
    for (let i = kept.length - 1; i >= 0; i--)
      if (compareVectors(kept[i]!.vv, v.vv) === 'before') kept.splice(i, 1)
    kept.push(v)
  }
  return kept.sort((a, b) => (a.writer < b.writer ? -1 : a.writer > b.writer ? 1 : 0))
}

export function sameVersions(a: Version[], b: Version[]): boolean {
  const key = (vs: Version[]) =>
    vs.map((v) => `${v.writer}:${v.ts}:${v.vv[v.writer] ?? 0}`).sort().join()
  return key(a) === key(b)
}
