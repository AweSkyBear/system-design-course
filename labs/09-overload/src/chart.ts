const BARS = '▁▂▃▄▅▆▇█'

/** One character per `step` values, scaled so that `max` is a full block. Zero is a dot. */
export function sparkline(values: number[], max: number, step = 2): string {
  let out = ''
  for (let i = 0; i < values.length; i += step) {
    const chunk = values.slice(i, i + step)
    const mean = chunk.reduce((a, b) => a + b, 0) / chunk.length
    const level = Math.min(BARS.length - 1, Math.floor((mean / max) * BARS.length))
    out += mean === 0 ? '·' : BARS[level]
  }
  return out
}
