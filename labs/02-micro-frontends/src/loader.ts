// Loads and mounts one remote. Everything that can go wrong with someone else's code is turned
// into a value, so the shell always has something to render.
import { negotiate, HOST_CONTRACTS } from './contract.ts'
import type { RemoteContext, RemoteModule, Unmount } from './contract.ts'
import type { RemoteEntry } from './manifest.ts'

export type FailureKind = 'incompatible' | 'load' | 'timeout' | 'invalid' | 'mount'

export type MountResult =
  | { ok: true; contract: string; ms: number; unmount: Unmount }
  | { ok: false; kind: FailureKind; message: string; ms: number }

export interface MountOptions {
  /** Injected so tests need neither a network nor a browser. In the shell: (url) => import(url). */
  importer: (url: string) => Promise<unknown>
  /** One budget for download + mount: the user does not care which half was slow. */
  timeoutMs?: number
  hostContracts?: readonly string[]
  now?: () => number
  onCleanupError?: (error: unknown) => void
}

class RemoteFailure extends Error {
  kind: FailureKind
  constructor(kind: FailureKind, message: string) {
    super(message)
    this.kind = kind
  }
}

const text = (e: unknown) => (e instanceof Error ? e.message : String(e))

export async function mountRemote(
  remote: RemoteEntry,
  el: HTMLElement,
  ctx: Omit<RemoteContext, 'contract' | 'signal'>,
  opts: MountOptions,
): Promise<MountResult> {
  const { importer, timeoutMs = 3000, hostContracts = HOST_CONTRACTS, now = () => performance.now() } = opts
  const started = now()
  const ms = () => Math.round(now() - started)

  // Check compatibility first: an incompatible remote costs zero bytes.
  const agreed = negotiate(remote.contracts, hostContracts)
  if (!agreed.ok) return { ok: false, kind: 'incompatible', message: agreed.reason, ms: ms() }

  const abort = new AbortController()
  const cleanup = (fn: Unmount) => {
    try {
      fn()
    } catch (e) {
      opts.onCleanupError?.(e)
    }
  }

  const work = async (): Promise<Unmount> => {
    const mod = await importer(remote.entry).catch((e: unknown) => {
      throw new RemoteFailure('load', text(e))
    })
    if (typeof (mod as Partial<RemoteModule> | null)?.mount !== 'function')
      throw new RemoteFailure('invalid', 'module does not export mount()')
    if (abort.signal.aborted) return () => {} // arrived after the deadline: do not touch the DOM
    try {
      const unmount = await (mod as RemoteModule).mount(el, { ...ctx, contract: agreed.contract, signal: abort.signal })
      if (typeof unmount !== 'function') throw new Error('mount() did not return an unmount function')
      // mount() finished after we showed the fallback: undo it, or it leaks.
      if (abort.signal.aborted) cleanup(unmount)
      return unmount
    } catch (e) {
      throw new RemoteFailure('mount', text(e))
    }
  }

  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new RemoteFailure('timeout', `no answer within ${timeoutMs} ms`)), timeoutMs)
  })

  try {
    const unmount = await Promise.race([work(), deadline])
    let done = false
    return {
      ok: true,
      contract: agreed.contract,
      ms: ms(),
      unmount: () => {
        if (done) return
        done = true
        abort.abort()
        cleanup(unmount)
      },
    }
  } catch (e) {
    abort.abort()
    const kind = e instanceof RemoteFailure ? e.kind : 'mount'
    return { ok: false, kind, message: text(e), ms: ms() }
  } finally {
    clearTimeout(timer)
  }
}
