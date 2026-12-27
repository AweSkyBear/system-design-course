/**
 * A deterministic 32-bit hash: FNV-1a over the characters, then the MurmurHash3 finalizer.
 * FNV alone maps similar strings ("board:1", "board:2") to nearby values, which would clump on a
 * ring; the finalizer spreads them. Not cryptographic: do not use it where an attacker picks keys.
 */
export function hash32(text: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193)
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b)
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35)
  return (h ^ (h >>> 16)) >>> 0
}
