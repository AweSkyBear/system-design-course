# Choosing a real-time channel

> After this lesson you can choose between polling, SSE, WebSocket, WebTransport, WebRTC and web push, and defend the choice with arithmetic.

## Why it matters

"We need real-time, so we need WebSockets" is said in many design meetings, usually before anyone asks what has to be real-time. Six months later the team maintains a custom
protocol with its own acknowledgements, authentication, reconnect logic and monitoring, to deliver a notification badge that changes twice a day.

The opposite mistake is as common: polling every two seconds because it is simple, until most of the traffic consists of the answer "nothing new". The right channel follows from three questions.

1. **Direction.** Does the client also send often, or does it mostly listen?
2. **Freshness.** How late may an update be before a user notices or loses something?
3. **Loss.** If one message disappears, is that a bug (a chat message) or irrelevant (a cursor position)?

## The options

| | Direction | Typical delay | Reconnect and resume | What it costs you |
| --- | --- | --- | --- | --- |
| **Polling** | Client asks | Half the interval on average | Free: each request stands alone | Requests, mostly empty |
| **Long polling** | Client asks, server holds | One network trip | Client sends its last position | One request per message, held connections |
| **SSE** | Server → client, text | One network trip | **Built in**: `Last-Event-ID` | One open HTTP response per client |
| **WebSocket** | Both, text or binary | One network trip | You build it | A stateful protocol outside normal HTTP tooling |
| **WebTransport** | Both, streams and datagrams | One network trip, no head-of-line blocking | You build it | HTTP/3 end to end, a young ecosystem, in Safari only since 26.4 (March 2026) |
| **WebRTC** | Peer to peer, media and data | Lowest, when direct | Complex | Signaling, STUN and TURN servers, and a media server for groups |
| **Web push** | Server → device, even with no tab open | Seconds, not guaranteed | Handled by the push service | User permission, a service worker, small payloads |

The table hides one insight: SSE, WebSocket and long polling all deliver in about one network trip. **Between them, latency is not the deciding factor.** Direction, operations and the features you would have to rebuild are.

## Polling arithmetic: when "simple" gets expensive

Take [Corkboard's numbers](/modules/01-method/03-estimation): 100,000 clients online, ≈ 1,160 ops/s at peak, each delivered to 4 others, so ≈ 4,600 useful deliveries per second. One client therefore receives about 0.046 updates per second, or one every 22 seconds.

| Poll interval | Requests/s | Average delay | Polls that find something |
| --- | --- | --- | --- |
| 1 s | 100,000 | 0.5 s | ≈ 5% |
| 2 s | 50,000 | 1 s | ≈ 9% |
| 5 s | 20,000 | 2.5 s | ≈ 21% |
| 30 s | 3,333 | 15 s | ≈ 75% |

(The last column assumes that updates arrive independently: `1 − e^(−0.046 × interval)`.) To come near the 300 ms target you would poll more than once per second and throw away over 95% of the answers. With about 700 bytes of
headers and body per exchange, 50,000 requests/s is 35 MB/s of traffic that mostly says "no".

Now change the requirement. A build status page with 200 viewers, where 15 seconds of delay is fine: `200 ÷ 30 ≈ 7` requests/s. Polling wins easily. It is stateless, cacheable (one
`max-age=5` at the CDN can serve all 200), works through every proxy, and needs no new infrastructure. Use `ETag` and `304`, pause while the tab is hidden, and add jitter so that all clients do not fire together.

Long polling is the middle ground. Each delivered message ends a request and starts another, so at Corkboard's scale it means up to 4,600 requests/s for deliveries, plus `100,000 ÷ 30 ≈ 3,300` for 30-second timeouts. It works, and it is
a sound fallback, but you hold the same number of connections as SSE and pay more for each message.

## SSE: the default that is often skipped

Server-Sent Events is an HTTP response that does not end. The body is text frames:

```
id: 412
event: op
data: {"noteId":"n1","x":40,"y":12}

```

You get for free what WebSocket users build by hand: the browser reconnects by itself, sends the last `id` as the `Last-Event-ID` header, and the request passes through your existing auth, logging, compression and
load balancing. Uploads stay ordinary `POST`s, with status codes, retries and idempotency keys.

Its limits are real as well:

- **Six connections.** Over HTTP/1.1, browsers open at most six connections per origin, **across all tabs**. Six open tabs with one stream each, and the seventh cannot even load. Over HTTP/2 or 3, streams share one connection (servers commonly allow about 100). Verify that HTTP/2 reaches the browser in production *and* in local development. Otherwise share one stream between tabs with a `SharedWorker`, or with a leader tab and `BroadcastChannel`.
- **Buffering proxies.** Something between you and the user may collect the response before passing it on. Turn off buffering for that route and send a heartbeat every 15 to 30 seconds, which also prevents idle timeouts.
- **No custom headers.** `EventSource` cannot send `Authorization`. Cookies work. If you need a header, read the stream with `fetch` and lose the automatic reconnect. Never put a long-lived token into the query string, where logs will keep it.
- **Fixed-delay retries.** The built-in reconnect uses one delay that the server can set with `retry:`. There is no backoff and no jitter. At scale you will want your own loop, as in the lab.
- **Text only**, one direction.

## WebSocket: when both sides talk

WebSocket is right when the client sends *often*. The argument is overhead per message. A cursor position is about 30 bytes. As a WebSocket frame it costs a few bytes more. As a `POST` over HTTP/2 it needs headers (compressed, but still tens to hundreds of
bytes both ways), a request through your middleware, and a response. At 10 messages per second per user, that matters.

What you take on:

- **Auth.** Browsers cannot set headers on the handshake. Cookies are sent, and the same-origin policy does **not** apply, so check `Origin` yourself or any website can open a socket as your user. The session may also expire while the socket stays open: re-check it periodically and close the socket on logout.
- **Backpressure.** The browser API gives you no way to slow a fast sender. When sending, watch `bufferedAmount`. When receiving, make sure your handler keeps up, or messages pile up in memory.
- **Reliability.** TCP orders messages within one connection. Everything in flight when it drops is lost, without notice. You need sequence numbers and resume, exactly as with SSE, but nobody gives you `Last-Event-ID`.
- **Request and response.** You will rebuild ids, timeouts and error codes on top of messages.

::: tip 🌉 Frontend bridge
A dropped socket is a stale cache. You would not trust a query result after an hour offline without refetching, and a stream needs the same discipline: after each reconnect, state where you were and get what you missed. "Reconnected" is
not the same as "in sync".
:::

## The specialists

**WebTransport** gives you independent streams and unreliable datagrams over HTTP/3. A lost packet delays only its own stream, and a late cursor position can be dropped instead of delivered late. It suits games and media. Check current browser and
proxy support for *your* audience, and keep a fallback, because networks that block UDP need one.

**WebRTC** connects browsers directly and is the default for audio and video. "Peer to peer" does not mean "no servers": you need signaling to introduce the peers, STUN to find addresses, and TURN to relay when a direct path fails. In a full mesh each participant uploads `n − 1` streams, so
groups beyond a handful need a media server (SFU). Do not use it to avoid a fan-out tier for data.

**Web push** reaches users with no tab open. It goes through the browser vendor's push service, may be delayed or dropped, needs permission, and carries a small payload (plan for 4 KB at most). Treat it as a hint: "something happened, open the
app and sync". It complements the other channels and does not replace them. More in [Design a notification system](/modules/12-fullstack-cases/04-notifications).

::: info 📌 Corkboard
**Decision: SSE for updates, `POST` for writes.** Each user writes about 20 ops per day and mostly listens. A 0.05 updates/s downstream does not need a duplex channel. Resume by sequence number maps directly to
`Last-Event-ID`, and writes need HTTP semantics anyway because of the offline outbox.

**The weak spot is cursors.** Suppose 10% of the 100,000 users move their pointer at any moment. At 10 positions per second that is 100,000 `POST`s/s and 400,000 deliveries/s: about **86 times the op traffic**, for data nobody stores. So the client throttles
to 5 positions/s and sends only while other people are on the board, and the gateway combines cursors into one frame per interval.

**What would change my mind:** smooth pointers, live drag previews or keystroke-level text editing as a core feature. Then upstream traffic dominates and the event channel should become a WebSocket. The `seq` protocol above it stays the same, which is why it is worth designing the protocol separately from the transport.
:::

## Choosing

| Option | Choose it when | Avoid it when |
| --- | --- | --- |
| Polling | Seconds of delay are fine, few clients, or the answer is cacheable for all of them | You need sub-second freshness for many mostly idle clients |
| Long polling | Fallback where streaming is broken by proxies | Messages are frequent |
| SSE | Feeds, notifications, progress, AI output, collaborative state with low write rates | Clients send many small messages, or you need binary |
| WebSocket | Chat with typing indicators, live cursors, multiplayer, trading screens | You only push, or your team cannot run stateful connections yet |
| WebTransport | Loss-tolerant, latency-critical data and you control the server stack | You need to work everywhere today without a fallback |
| WebRTC | Audio, video, direct peer data | Ordinary application data |
| Web push | The user is away | The user is looking at the page |

A sensible order of escalation: poll until it hurts, then SSE, then WebSocket when the *upstream* message rate demands it. Each step adds state that you must operate.

## ▶ Walkthrough

<SequencePlayer
  title="SSE with POST: live, dropped, resumed"
  :actors="[
    { id: 'ann', label: 'Ann', icon: '👩' },
    { id: 'gw', label: 'Gateway', icon: '📡' },
    { id: 'api', label: 'API + log', icon: '🖥️' },
    { id: 'ben', label: 'Ben', icon: '👨' },
  ]"
  :steps="[
    { from: 'ann', to: 'gw', label: 'GET /events', say: 'Ann opens a board. This is a normal HTTP request with her session cookie, so ordinary authentication applies.' },
    { from: 'gw', to: 'ann', label: 'id 41: snapshot', kind: 'event', say: 'The response stays open. The first event is a snapshot, with sequence number 41 as its id.' },
    { from: 'ben', to: 'api', label: 'POST /ops', say: 'Ben moves a note. Writes are plain requests, so he gets a status code and can retry safely.' },
    { from: 'api', to: 'ben', label: '201, seq 42', kind: 'res', say: 'The server stores the op and gives it the next sequence number.' },
    { from: 'api', to: 'gw', label: 'op 42', kind: 'event', say: 'The gateway hears about it through pub/sub.' },
    { from: 'gw', to: 'ann', label: 'id 42: op', kind: 'event', say: 'Ann sees the move. Her browser remembers 42 as the last event id.' },
    { from: 'gw', to: 'ann', label: 'connection lost', kind: 'error', say: 'Ann\'s train enters a tunnel. She does not know yet that the connection is dead.' },
    { from: 'ben', to: 'api', label: 'POST /ops', say: 'Ben keeps working. Op 43 is stored and Ann misses it.' },
    { from: 'ann', to: 'gw', label: 'Last-Event-ID: 42', say: 'Back online, her browser reconnects by itself and says where it stopped.' },
    { from: 'gw', to: 'api', label: 'ops after 42?', say: 'The gateway reads what she missed from the log.' },
    { from: 'gw', to: 'ann', label: 'id 43: op', kind: 'event', say: 'She receives exactly the missing op, then live events continue. No refresh, no duplicates.' },
  ]"
/>

## 🎬 Watch

<VideoEmbed id="4HlNv1qpZFY" title="Server-Sent Events Crash Course" author="Hussein Nasser" />

<VideoEmbed id="2Nt-ZrNP22A" title="WebSockets Crash Course - Handshake, Use-cases, Pros & Cons and more" author="Hussein Nasser" />

## Common pitfalls

::: warning Believing in the "open" state
A connection whose network path has died can look open for minutes, because nothing tells TCP about it. Send a visible heartbeat **event**, and have the client reconnect when it has heard nothing for two or three intervals. SSE comment lines keep proxies happy but are invisible to `EventSource` code.
:::

::: warning It works on localhost
The dev server has no proxy, no idle timeout and one tab. Test the real path: a stream open for ten minutes with no events, seven tabs, and a laptop lid closed and opened.
:::

::: warning Invalidate-everything events
Pushing "something changed" and letting every client refetch turns one write into a request from each viewer, at the same moment. For 1,000 viewers that is a self-made stampede. Push the change itself, or add jitter to the refetch.
:::

::: warning Authorizing only at connect
A user removed from a board keeps receiving events until the connection ends. Publish permission changes to the gateway and close affected streams.
:::

## Quiz

<Quiz :questions="[
  { q: 'An admin page shows import progress to about 50 users. Five seconds of delay is fine. What would you choose?', options: ['WebSocket, so that progress can be pushed', 'Polling every few seconds, paused in hidden tabs', 'Web push, so users can leave the page', 'SSE through a dedicated connection tier'], answer: 1, explain: 'About 10 requests per second is nothing. Polling is stateless and has no reconnect logic. Escalate when freshness or client count makes it hurt.' },
  { q: 'Which requirement is the strongest argument for WebSocket over SSE?', options: ['Updates must arrive in under 300 ms', 'Clients must recover missed messages', 'There are 100,000 connected clients', 'Each client sends 10 small messages per second'], answer: 3, explain: 'Both deliver equally fast and both hold one connection per client. Resume is easier with SSE. A high upstream message rate is what makes per-request overhead matter.' },
  { q: 'Users who keep many tabs open report that new tabs of your app never load. You use SSE. What do you check first?', options: ['Whether the browser is using HTTP/1.1 for your origin', 'Whether the server ran out of memory', 'Whether the heartbeat interval is too long', 'Whether Last-Event-ID is being sent'], answer: 0, explain: 'HTTP/1.1 allows six connections per origin across tabs, and each stream holds one for good. HTTP/2 or sharing one stream between tabs fixes it.' },
  { q: 'A WebSocket reconnects after a 20-second outage and shows a green status dot. What is still unknown?', options: ['Whether the server supports the protocol', 'Whether the socket uses TLS', 'Whether messages sent during the outage were missed', 'Whether future messages arrive in order'], answer: 2, explain: 'A new connection knows nothing about the old one. Without a sequence number and a resume step, the client is connected but silently stale.' },
]" />

## Key takeaways

- Decide by direction, freshness and tolerance for loss. Latency hardly separates SSE from WebSocket.
- Polling costs `clients ÷ interval` requests per second. It is right for small audiences and cacheable answers.
- SSE plus `POST` covers most product features and includes reconnect and resume. Check that HTTP/2 is really in use.
- WebSocket earns its operating cost when clients *send* often.
- Design the protocol (ids, snapshot, resume) separately from the transport, and you can change transports later.
- Heartbeats must be visible to the client, because "open" does not mean "alive".
