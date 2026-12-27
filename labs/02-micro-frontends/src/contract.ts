// The contract between the shell and every remote. This file is the only thing the teams share,
// and remotes import it with `import type`, so nothing here ends up in their bundles.
import type { ScopedBus } from './bus.ts'

/** Every contract the shell can speak, one entry per major. Minors only ever add things. */
export const HOST_CONTRACTS = ['1.2']

/** Events that may cross a team boundary. Adding one is a contract change, so it is reviewed. */
export interface ShellEvents {
  'board:selected': { boardId: string; title: string }
  'activity:count': { boardId: string; count: number }
}

export interface RemoteContext {
  /** The contract version negotiated for this mount, e.g. "1.1". */
  contract: string
  user: { id: string; name: string }
  bus: ScopedBus<ShellEvents>
  /** Aborted when the shell unmounts the remote, or gives up waiting for it. */
  signal: AbortSignal
}

export type Unmount = () => void

export interface RemoteModule {
  mount(el: HTMLElement, ctx: RemoteContext): Unmount | Promise<Unmount>
}

export type Negotiation = { ok: true; contract: string } | { ok: false; reason: string }

const VERSION = /^(\d+)\.(\d+)$/

export function parseContract(version: string): { major: number; minor: number } | undefined {
  const m = VERSION.exec(version)
  return m ? { major: Number(m[1]), minor: Number(m[2]) } : undefined
}

/**
 * A remote built against 1.1 runs on a 1.2 host (the host has everything 1.1 promised).
 * A remote built against 1.3 does not: it may call something this host does not have yet.
 * With several mutual versions, the highest one wins.
 */
export function negotiate(remote: readonly string[], host: readonly string[] = HOST_CONTRACTS): Negotiation {
  const hostMinor = new Map<number, number>()
  for (const v of host) {
    const p = parseContract(v)
    if (p) hostMinor.set(p.major, Math.max(p.minor, hostMinor.get(p.major) ?? 0))
  }
  let best: { major: number; minor: number } | undefined
  for (const v of remote) {
    const p = parseContract(v)
    if (!p || p.minor > (hostMinor.get(p.major) ?? -1)) continue
    if (!best || p.major > best.major || (p.major === best.major && p.minor > best.minor)) best = p
  }
  return best
    ? { ok: true, contract: `${best.major}.${best.minor}` }
    : { ok: false, reason: `remote needs contract ${remote.join(' or ')}, shell speaks ${host.join(', ')}` }
}
