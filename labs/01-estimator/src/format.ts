import type { Metric } from './sensitivity.ts'

function scale(x: number, units: string[]): string {
  let i = 0
  while (x >= 999.5 && i < units.length - 1) {
    x /= 1000
    i++
  }
  // Three significant digits: more would claim precision the inputs do not have.
  return `${Number(x.toPrecision(3))} ${units[i]}`.trim()
}

/** Decimal units (1 KB = 1,000 bytes), as used by networks, disks and cloud bills. */
export const bytes = (x: number) => scale(x, ['B', 'KB', 'MB', 'GB', 'TB', 'PB', 'EB'])
export const bits = (bytesPerSecond: number) => scale(bytesPerSecond * 8, ['bit/s', 'kbit/s', 'Mbit/s', 'Gbit/s', 'Tbit/s'])
export const count = (x: number) => Number(x.toPrecision(3)).toLocaleString('en-US')

export function formatMetric(metric: Metric, x: number): string {
  if (metric === 'storage') return bytes(x)
  if (metric === 'egress') return `${bytes(x)}/s`
  if (metric === 'peakQps' || metric === 'deliveries') return `${count(x)}/s`
  return count(x)
}
