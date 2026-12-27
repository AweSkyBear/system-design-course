// The Transport over real HTTP, shared by the browser, the integration tests and the load script.
// It reads the event stream with fetch instead of EventSource for two reasons: EventSource hides the HTTP
// status (a 403 looks like a network blip), and it keeps its own resume position next to the store's.
import type { Op, Pos } from './ops.ts'
import { TransportError } from './protocol.ts'
import type { OpResult, Snapshot, StreamEvent, Transport } from './protocol.ts'
import { createSseParser } from './sse.ts'

export interface HttpTransportOptions {
  boardId: string
  clientId: string
  baseUrl?: string
  headers?: Record<string, string> // Node clients pass their cookie here; browsers send it themselves
  timeoutMs?: number
}

export function createHttpTransport(options: HttpTransportOptions): Transport & { cursor(pos: Pos | null): Promise<void> } {
  const { boardId, clientId, baseUrl = '', headers = {}, timeoutMs = 10_000 } = options
  const url = `${baseUrl}/api/boards/${boardId}`

  async function request(path: string, init: RequestInit = {}): Promise<Response> {
    let response: Response
    try {
      response = await fetch(url + path, { ...init, headers: { ...headers, ...init.headers } })
    } catch {
      throw new TransportError(0)
    }
    if (response.ok) return response
    const problem = await response.json().catch(() => ({}))
    throw new TransportError(response.status, problem.code)
  }
  const post = (path: string, body: unknown) =>
    request(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    })
  const json = async (response: Response) =>
    response.json().catch(() => {
      throw new TransportError(0) // the connection died in the middle of the body
    })

  return {
    async snapshot(): Promise<Snapshot> {
      return json(await request('', { signal: AbortSignal.timeout(timeoutMs) }))
    },
    async send(ops: Op[]): Promise<OpResult[]> {
      return (await json(await post('/ops', { ops }))).results
    },
    async cursor(pos) {
      await post('/presence', { clientId, cursor: pos })
    },
    open(after, handlers) {
      const abort = new AbortController()
      void (async () => {
        let failure: TransportError | undefined
        try {
          const response = await request(`/events?client=${clientId}`, {
            headers: { accept: 'text/event-stream', 'last-event-id': String(after) },
            signal: abort.signal,
          })
          const parse = createSseParser((m) => {
            if (!abort.signal.aborted) handlers.onEvent({ type: m.event, ...JSON.parse(m.data) } as StreamEvent)
          })
          const decoder = new TextDecoder()
          const reader = response.body!.getReader()
          for (;;) {
            const { done, value } = await reader.read()
            if (done) break
            parse(decoder.decode(value, { stream: true }))
          }
        } catch (error) {
          failure = error instanceof TransportError ? error : new TransportError(0)
        }
        if (!abort.signal.aborted) handlers.onClose(failure)
      })()
      return () => abort.abort()
    },
  }
}
