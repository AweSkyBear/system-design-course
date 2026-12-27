// The shell, running in the browser. It owns the layout, the session, the bus and the fallbacks.
// It knows nothing about boards or activity.
import { EventBus } from './bus.ts'
import type { ShellEvents } from './contract.ts'
import { mountRemote } from './loader.ts'
import type { MountResult } from './loader.ts'
import { parseManifest } from './manifest.ts'
import type { RemoteEntry } from './manifest.ts'

const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!

function log(message: string, level: 'info' | 'error' = 'info') {
  const li = document.createElement('li')
  li.className = level
  li.textContent = `${(performance.now() / 1000).toFixed(2)}s  ${message}`
  $('#log').prepend(li)
}

const bus = new EventBus<ShellEvents>({
  onEmit: (type, payload, source) => log(`${source} emitted ${type} ${JSON.stringify(payload)}`),
  onError: (e, { type, subscriber }) => log(`${subscriber} threw while handling ${type}: ${e}`, 'error'),
})
const user = { id: 'u1', name: 'Ada' }

// Errors thrown later, in a remote's own event handlers, never reach the loader's try/catch.
// The script URL tells us whose they are, so they can be routed to the owning team.
const owners = new Map<string, string>()
window.addEventListener('error', (e) => {
  const owner = e.filename && URL.canParse(e.filename) ? owners.get(new URL(e.filename).origin) : undefined
  log(`uncaught in ${owner ?? 'shell'}: ${e.message}`, 'error')
})

function card(name: string, title: string) {
  const section = document.createElement('section')
  section.className = 'card'
  section.dataset.remote = name
  const h2 = document.createElement('h2')
  h2.textContent = title
  const badge = document.createElement('span')
  badge.className = 'badge'
  badge.textContent = 'loading…'
  const slot = document.createElement('div')
  slot.className = 'slot'
  slot.setAttribute('aria-busy', 'true')
  const toggle = document.createElement('button')
  toggle.type = 'button'
  toggle.textContent = 'Unmount'
  toggle.hidden = true
  h2.append(' ', badge)
  section.append(h2, slot, toggle)
  $('#remotes').append(section)
  return { section, badge, slot, toggle }
}

async function start(remote: RemoteEntry) {
  const { section, badge, slot, toggle } = card(remote.name, remote.title)
  owners.set(new URL(remote.entry).origin, remote.name)
  let result: MountResult | undefined
  let scope: ReturnType<typeof bus.scope> | undefined

  const mount = async () => {
    toggle.disabled = true
    scope = bus.scope(remote.name)
    result = await mountRemote(remote, slot, { user, bus: scope }, { importer: (url) => import(url) })
    slot.setAttribute('aria-busy', 'false')
    toggle.disabled = false
    section.dataset.state = result.ok ? 'ready' : result.kind
    if (result.ok) {
      badge.textContent = `v${remote.version} · contract ${result.contract} · ${result.ms} ms`
      toggle.hidden = false
      toggle.textContent = 'Unmount'
      log(`${remote.name} mounted in ${result.ms} ms`)
    } else {
      scope.close()
      badge.textContent = `v${remote.version} · ${result.kind}`
      slot.replaceChildren(fallback(remote.title))
      log(`${remote.name} failed after ${result.ms} ms (${result.kind}): ${result.message}`, 'error')
    }
  }

  toggle.addEventListener('click', () => {
    if (result?.ok) {
      result.unmount()
      scope?.close()
      result = undefined
      section.dataset.state = 'unmounted'
      toggle.textContent = 'Mount'
      log(`${remote.name} unmounted, board:selected has ${bus.subscriberCount('board:selected')} subscriber(s)`)
    } else void mount()
  })
  await mount()
}

function fallback(title: string) {
  const p = document.createElement('p')
  p.className = 'fallback'
  p.setAttribute('role', 'status')
  p.textContent = `${title} is unavailable right now. The rest of the page still works.`
  return p
}

interface ShellConfig {
  allowedOrigins: string[]
  modes: string[]
  remotes: Record<string, string>
}

function controls(config: ShellConfig) {
  for (const [name, current] of Object.entries(config.remotes)) {
    const label = document.createElement('label')
    const select = document.createElement('select')
    for (const mode of config.modes) select.add(new Option(mode, mode, mode === current, mode === current))
    select.addEventListener('change', async () => {
      await fetch(`/dev/remotes/${name}/${select.value}`, { method: 'POST' })
      log(`${name} is now "${select.value}" (reload the page to see a new visitor's view)`)
    })
    label.append(`${name} `, select)
    $('#controls').append(label)
  }
  $('#reload').addEventListener('click', () => location.reload())
}

const json = (url: string) => fetch(url, { cache: 'no-store' }).then((r) => r.json())
const [config, raw] = (await Promise.all([json('/dev/config'), json('/manifest.json')])) as [ShellConfig, unknown]
controls(config)
const { remotes, problems } = parseManifest(raw, config.allowedOrigins)
for (const p of problems) log(`manifest: ${p}`, 'error')
// In parallel, and each with its own budget: one slow remote never delays another.
await Promise.all(remotes.map(start))
document.documentElement.dataset.ready = 'true'
