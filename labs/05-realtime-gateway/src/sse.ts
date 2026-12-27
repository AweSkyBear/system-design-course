export interface SseEvent {
  event: string
  id?: string
  data: string
}

/** One SSE frame. JSON.stringify never emits raw newlines, so a single data line is enough. */
export function frame(event: string, data: unknown, id?: number): string {
  return `${id === undefined ? '' : `id: ${id}\n`}event: ${event}\ndata: ${JSON.stringify(data)}\n\n`
}

/** Incremental parser for the tests and the load generator. Browsers have EventSource. */
export class SseParser {
  #buffer = ''

  push(chunk: string): SseEvent[] {
    this.#buffer += chunk
    const events: SseEvent[] = []
    let end: number
    while ((end = this.#buffer.indexOf('\n\n')) >= 0) {
      const block = this.#buffer.slice(0, end)
      this.#buffer = this.#buffer.slice(end + 2)
      const parsed: SseEvent = { event: 'message', data: '' }
      for (const line of block.split('\n')) {
        if (line.startsWith('event: ')) parsed.event = line.slice(7)
        else if (line.startsWith('id: ')) parsed.id = line.slice(4)
        else if (line.startsWith('data: ')) parsed.data += line.slice(6)
      }
      if (parsed.data) events.push(parsed)
    }
    return events
  }
}
