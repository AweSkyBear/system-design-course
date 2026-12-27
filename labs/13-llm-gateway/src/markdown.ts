// A small Markdown subset, parsed to data. The browser turns it into DOM nodes with textContent, so model
// output can never become markup. No DOM in here: the tests run it in Node.

export type Inline =
  | { type: 'text' | 'strong' | 'code'; text: string }
  | { type: 'link'; text: string; href: string }

export type Block = { raw: string } & (
  | { type: 'paragraph' | 'heading'; inlines: Inline[] }
  | { type: 'list'; items: Inline[][] }
  | { type: 'code'; language: string; text: string }
)

/** `raw` lets the renderer skip blocks that did not change: only the last one grows while streaming. */
export function parseBlocks(markdown: string): Block[] {
  const blocks: Block[] = []
  const lines = markdown.split('\n')
  for (let i = 0; i < lines.length; ) {
    if (lines[i].trim() === '') {
      i++
      continue
    }
    const start = i
    const raw = () => lines.slice(start, i).join('\n')
    if (lines[i].startsWith('```')) {
      const language = lines[i++].slice(3).trim()
      const body = i
      while (i < lines.length && !lines[i].startsWith('```')) i++
      const text = lines.slice(body, i).join('\n')
      if (i < lines.length) i++ // the closing fence may not have arrived yet
      blocks.push({ type: 'code', language, text, raw: raw() })
    } else if (/^#{1,6} /.test(lines[i])) {
      const text = lines[i++].replace(/^#+ /, '')
      blocks.push({ type: 'heading', inlines: parseInline(text), raw: raw() })
    } else if (lines[i].startsWith('- ')) {
      while (i < lines.length && lines[i].startsWith('- ')) i++
      blocks.push({ type: 'list', items: lines.slice(start, i).map((l) => parseInline(l.slice(2))), raw: raw() })
    } else {
      while (i < lines.length && lines[i].trim() !== '' && !/^(```|#{1,6} |- )/.test(lines[i])) i++
      blocks.push({ type: 'paragraph', inlines: parseInline(raw()), raw: raw() })
    }
  }
  return blocks
}

const TOKEN = /`([^`]+)`|\*\*([^*]+)\*\*|(!?)\[([^\]]*)\]\(([^)\s]+)\)/g

export function parseInline(text: string): Inline[] {
  const out: Inline[] = []
  let last = 0
  for (const m of text.matchAll(TOKEN)) {
    if (m.index > last) out.push({ type: 'text', text: text.slice(last, m.index) })
    const [whole, code, strong, image, label, href] = m
    if (code !== undefined) out.push({ type: 'code', text: code })
    else if (strong !== undefined) out.push({ type: 'strong', text: strong })
    // Images load without a click, so a prompt injection could use the URL to send data out. Never load them.
    else if (image) out.push({ type: 'text', text: `[image: ${label}]` })
    else if (isSafeUrl(href)) out.push({ type: 'link', text: label, href })
    else out.push({ type: 'text', text: whole })
    last = m.index + whole.length
  }
  if (last < text.length) out.push({ type: 'text', text: text.slice(last) })
  return out
}

export const isSafeUrl = (href: string): boolean => /^https?:\/\//i.test(href)
