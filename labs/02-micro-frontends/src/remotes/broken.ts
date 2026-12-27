// A bad release: it loads fine, then throws while mounting.
import type { RemoteContext, Unmount } from '../contract.ts'

export function mount(_el: HTMLElement, ctx: RemoteContext): Unmount {
  const settings = (ctx as unknown as { settings?: { theme: string } }).settings
  throw new Error(`cannot read theme of ${settings}`)
}
