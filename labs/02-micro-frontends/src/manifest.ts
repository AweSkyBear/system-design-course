// The manifest decides which code runs inside the shell's origin, so treat it as untrusted input:
// one bad entry must not take down the others, and an entry may only point at an allowed origin.
import { parseContract } from './contract.ts'

export interface RemoteEntry {
  name: string
  title: string
  version: string
  /** Contract versions this build can run against. */
  contracts: string[]
  /** Absolute URL of an ES module that exports `mount`. */
  entry: string
}

export interface ManifestResult {
  remotes: RemoteEntry[]
  problems: string[]
}

const NAME = /^[a-z][a-z0-9-]{0,30}$/

export function parseManifest(input: unknown, allowedOrigins: readonly string[]): ManifestResult {
  const problems: string[] = []
  const remotes: RemoteEntry[] = []
  const list = (input as { remotes?: unknown } | null)?.remotes
  if (!Array.isArray(list)) return { remotes, problems: ['manifest: "remotes" must be an array'] }

  list.forEach((raw: unknown, i) => {
    const r = (raw ?? {}) as Record<string, unknown>
    const at = typeof r.name === 'string' ? r.name : `#${i}`
    const why = validate(r, allowedOrigins, remotes)
    if (why) problems.push(`${at}: ${why}`)
    else {
      const { name, title, version, contracts, entry } = r as unknown as RemoteEntry
      remotes.push({ name, title, version, contracts: [...contracts], entry })
    }
  })
  return { remotes, problems }
}

function validate(r: Record<string, unknown>, allowed: readonly string[], seen: RemoteEntry[]): string | undefined {
  if (typeof r.name !== 'string' || !NAME.test(r.name)) return 'invalid name'
  if (seen.some((s) => s.name === r.name)) return 'duplicate name'
  if (typeof r.title !== 'string' || !r.title) return 'missing title'
  if (typeof r.version !== 'string' || !/^\d+\.\d+\.\d+$/.test(r.version)) return 'version must look like 1.2.3'
  const ok = (v: unknown) => typeof v === 'string' && parseContract(v) !== undefined
  if (!Array.isArray(r.contracts) || !r.contracts.length || !r.contracts.every(ok))
    return 'contracts must be a list like ["1.2"]'
  if (typeof r.entry !== 'string' || !URL.canParse(r.entry)) return 'entry must be an absolute URL'
  const { origin } = new URL(r.entry)
  if (!allowed.includes(origin)) return `origin ${origin} is not allowed`
  return undefined
}
