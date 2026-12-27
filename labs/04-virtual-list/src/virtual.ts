// The virtual list engine: pure functions and one small class, no DOM. The page feeds it numbers
// (scroll position, viewport height, measured heights) and it answers with numbers.
import type { OffsetIndex } from './offsets.ts'

export interface Range {
  /** First row to render. */
  start: number
  /** One past the last row to render. */
  end: number
}

/** The rows that intersect the viewport, plus `overscan` extra rows on each side. */
export function visibleRange(index: OffsetIndex, scrollTop: number, viewport: number, overscan = 0): Range {
  if (index.count === 0 || viewport <= 0) return { start: 0, end: 0 }
  const top = Math.max(0, Math.min(scrollTop, index.total - viewport)) // rubber-band scrolling goes out of range
  const first = index.indexAt(top)
  let last = index.indexAt(top + viewport)
  if (last > first && index.offsetOf(last) >= top + viewport) last-- // only touches the bottom edge
  return { start: Math.max(0, first - overscan), end: Math.min(index.count, last + 1 + overscan) }
}

export type Align = 'start' | 'center' | 'end' | 'auto'

/** The scrollTop that brings row i into view. 'auto' moves as little as possible, like focus does. */
export function scrollTopFor(index: OffsetIndex, i: number, viewport: number, scrollTop: number, align: Align = 'auto'): number {
  const top = index.offsetOf(i)
  const bottom = top + index.sizeOf(i)
  let target: number
  if (align === 'start') target = top
  else if (align === 'end') target = bottom - viewport
  else if (align === 'center') target = (top + bottom - viewport) / 2
  else if (top < scrollTop) target = top
  else if (bottom > scrollTop + viewport) target = bottom - viewport
  else target = scrollTop
  return Math.max(0, Math.min(target, index.total - viewport))
}

export interface Measurement {
  index: number
  size: number
}

/**
 * Stores measured heights and returns how far scrollTop must move so that the content does not
 * appear to jump. The anchor is the row at the top edge: if rows above it turn out to be 90 px
 * taller than estimated, everything on screen moved down 90 px, so we scroll 90 px further.
 */
export function applyMeasurements(index: OffsetIndex, measured: Iterable<Measurement>, scrollTop: number): number {
  const anchor = index.indexAt(scrollTop)
  const before = index.offsetOf(anchor)
  for (const m of measured) if (m.size > 0) index.setSize(m.index, m.size)
  return index.offsetOf(anchor) - before
}
