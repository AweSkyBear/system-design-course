// Server-Sent Events: the few lines of the format we need, in both directions.
export interface SseMessage {
  event: string
  data: string
  id?: string
}

export function formatSse(event: string, data: unknown, id?: number): string {
  // JSON.stringify never emits a raw newline, so one `data:` line is always enough.
  return `${id === undefined ? '' : `id: ${id}\n`}event: ${event}\ndata: ${JSON.stringify(data)}\n\n`
}

/** Feed it text chunks in any split; it calls back once per complete message. */
export function createSseParser(onMessage: (m: SseMessage) => void) {
  let buffer = ''
  let event = ''
  let data: string[] = []
  let id: string | undefined
  return (chunk: string) => {
    buffer += chunk
    const lines = buffer.split('\n')
    buffer = lines.pop()! // possibly incomplete last line
    for (const raw of lines) {
      const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw
      if (line === '') {
        if (data.length) onMessage({ event: event || 'message', data: data.join('\n'), ...(id !== undefined && { id }) })
        event = ''
        data = []
        id = undefined
        continue
      }
      const colon = line.indexOf(':')
      if (colon === 0) continue // comment
      const field = colon < 0 ? line : line.slice(0, colon)
      const value = colon < 0 ? '' : line.slice(colon + 1).replace(/^ /, '')
      if (field === 'event') event = value
      else if (field === 'data') data.push(value)
      else if (field === 'id') id = value
    }
  }
}
