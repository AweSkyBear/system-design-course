// 50,000 made-up products, the same ones every time.
import type { Suggestion } from './types.ts'

const w = (s: string) => s.split(' ')
const adjectives = w('Antique Bold Bright Calm Classic Compact Cosy Crisp Curved Deep Durable Elegant Fine Firm Flat Fluffy Folding Glossy Grand Heavy Hidden Large Light Little Long Matte Mini Modern Narrow Nordic Plain Quiet Round Rustic Simple Sleek Slim Soft Sturdy Warm')
const materials = w('Acacia Bamboo Beech Birch Brass Bronze Ceramic Copper Cork Cotton Felt Glass Granite Jute Leather Linen Maple Marble Oak Pine Steel Teak Velvet Walnut Wool')
const things = w('Armchair Basket Bench Blanket Blender Bookcase Bowl Box Cabinet Candle Carpet Chair Clock Coaster Cupboard Curtain Cushion Desk Drawer Fan Footstool Frame Hammock Hook Jug Kettle Ladder Lamp Lantern Mirror Mug Napkin Pan Pillow Plate Platter Poster Rack Rug Shelf Sideboard Sofa Stool Table Tray Trolley Vase Wardrobe Whisk Étagère')

/** A small seeded generator (mulberry32), so runs are repeatable. */
export function prng(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32
  }
}

export interface Product extends Suggestion {
  rank: number // popularity, 0 is the best seller; no ties
}

export function products(seed = 1): Product[] {
  const all = adjectives.flatMap((a) => materials.flatMap((m) => things.map((t) => `${a} ${m} ${t}`)))
  const ranks = all.map((_, i) => i)
  const random = prng(seed)
  for (let i = ranks.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[ranks[i], ranks[j]] = [ranks[j]!, ranks[i]!]
  }
  return all.map((label, i) => ({ id: `p${i}`, label, rank: ranks[i]! }))
}
