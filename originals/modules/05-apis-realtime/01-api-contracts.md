# API styles & contracts that evolve

> After this lesson you can pick an API style from its constraints, and write a contract that a client you shipped two years ago can still use.

## Why it matters

Your team ships a mobile app and a web app on the same API. Someone renames `assignee` to `assignees` because
tasks can now have several. The web app is updated in the same pull request. The app in the store is not, and
some of its users have auto-update switched off. Their task list is now empty, and no rollback of the web app fixes it.

The rename took ten minutes. What was missing was a rule about what may change. Choosing REST or GraphQL
gets most of the meeting time, but the parts that hurt later are the same in every style: how lists are paged,
how errors look, what a retry does, and how a field dies.

## Choose the style from the constraints

Ask four questions before you name a technology: **Who calls it?** (your own client, partners, other services)
**Who deploys both ends?** (one team or many) **What must be cached, and by whom?** **How different are the
screens that consume it?**

| Style | Its real advantage | Its real cost |
| --- | --- | --- |
| **REST over HTTP** | URLs are cache keys; every proxy, CDN and tool understands it; best for third parties | Screens rarely match resources, so you get waterfalls or ever-growing payloads |
| **GraphQL** | Each screen asks for its own shape in one round trip; the schema is a typed catalog across teams | `POST` to one URL defeats HTTP caching by default; you now own query cost limits, resolver N+1 and per-field authorization |
| **gRPC** | Compact binary contracts, code generation, streaming between services | Browsers cannot speak native gRPC: you need gRPC-Web and a proxy, and lose client-side and bidirectional streaming |
| **Typed RPC** (tRPC-style, server functions) | The compiler checks the whole call when client and server share a repository | It is a private protocol. Safe only if both ends deploy together, which they never quite do |

Two of these costs deserve a closer look.

**GraphQL moves complexity, it does not remove it.** A public endpoint accepts arbitrary queries, so a
deeply nested one is a denial-of-service tool. The usual answer for first-party clients is *persisted
operations*: the build registers each query, the client sends its hash, and the server runs nothing else. This
also gives you cacheable `GET` requests. At that point you have a set of named, screen-shaped endpoints with
excellent tooling, which is a fair description of what most product teams wanted.

**Typed RPC hides version skew.** Types are checked at build time, but a tab opened yesterday runs
yesterday's client against today's server. If you deploy ten times a day, *every* long-lived tab is an old client.

## Resource-shaped or screen-shaped

A resource-shaped API models the domain: `/boards/42`, `/boards/42/members`, `/users/7`. It is stable and
reusable. A screen-shaped API models a view: `/screens/board-list` returns exactly what that page paints. It is
fast and changes whenever the design does.

The cost of the wrong choice is measurable. A list of 50 boards, each needing its owner's name, on an 80 ms round trip:

| Approach | Requests | Network time (server time excluded) |
| --- | --- | --- |
| Fetch each owner over HTTP/1.1, 6 connections | 1 + 50 | 80 + ⌈50 ÷ 6⌉ × 80 = **800 ms** |
| Fetch each owner over HTTP/2 | 1 + 50 | 80 + 80 = **160 ms**, but 51 auth checks and 51 log lines |
| Batch: `GET /users?ids=…` | 1 + 1 | **160 ms** |
| Embed the name in the list | 1 | **80 ms** |

This is the N+1 problem you know from ORMs, moved onto the network, where each step costs far more. HTTP/2
hides it from the waterfall without removing the server work. Note also what batching does *not* fix: the list
must arrive before you know which ids to ask for. Only aggregation on the server removes that dependent round trip.

The usual resolution: **resource-shaped for other teams, screen-shaped for your own UI**, with the second one
owned by the frontend team. That is a BFF, and the subject of [the next lesson](/modules/05-apis-realtime/02-bff-gateway).

::: tip 🌉 Frontend bridge
A component's props are an API contract. You already know the rules: adding an optional prop is safe, renaming
one breaks callers, and a component with 40 props is trying to serve too many screens. The difference is that
the compiler shows you every caller of a component. For an HTTP API, some callers are in people's pockets.
:::

## Pagination: cursor or offset

`?page=5001&size=20` becomes `OFFSET 100000 LIMIT 20`. The database cannot jump there. It walks 100,020 rows and
throws 100,000 away, so the cost grows with depth. A **cursor** (keyset) query starts from an index position and reads about 20 entries at any depth:

```sql
SELECT id, title, updated_at FROM boards
WHERE owner_id = $1 AND (updated_at, id) < ($2, $3)   -- last row of the previous page
ORDER BY updated_at DESC, id DESC
LIMIT 21;                                             -- one extra row answers "is there more?"
```

Speed is the smaller reason. The bigger one is **correctness while data changes**. With offsets, one insert at
the top shifts everything down and the last row of page 1 appears again as the first row of page 2. A deletion
makes the user silently skip a row. In an infinite feed these are the duplicate-key warnings in your console.

Cursors have costs too: no "jump to page 37", and the sort key must be unique, which is why `id` is the tie-breaker. If
the sort key itself changes, as `updated_at` does here, a row edited mid-scroll moves to the top and is missed
until a refresh. Make the cursor **opaque** (an encoded string) so that clients cannot build one and you can change the sort later.

Keep offsets for small, admin-style tables where people really jump to page numbers. Avoid promising an exact
total count: counting millions of matching rows can cost more than the page itself. "1,000+" is usually enough.

## Errors are part of the contract

The UI has to decide between *fix your input*, *sign in again*, *retry* and *give up*. If the only thing it
gets is a status code and an English sentence, it will end up matching on the sentence. RFC 9457 (`application/problem+json`) gives errors a standard shape:

```ts
interface Problem {
  type: string      // stable identifier: 'https://corkboard.example/problems/board-full'
  title: string     // for developers, not for your UI copy
  status: number
  detail?: string
  // extension members: whatever the client needs in order to act
  retryable?: boolean
  errors?: { pointer: string; code: string }[]  // field errors: '/notes/3/text', 'too-long'
}
```

Clients switch on `type` and `code`, never on text. The UI owns the wording and the translation.

**Partial failure** needs a decision of its own. When a batch of 20 writes has one invalid item, do you reject all, or apply 19? All-or-nothing
is simpler to reason about and right for related changes. Independent items deserve per-item results, in order,
inside a `200`. GraphQL has this built in: `data` and `errors` arrive together, so checking the HTTP status is
not enough. Whichever you choose, write it down, because clients cannot guess it.

## Retries need idempotency keys

A `POST` times out. Did the server create the note? The client cannot know: the request, the work or the
response may have been lost, and all three look the same. Retrying might create two notes. Not retrying might create none.

Let the **client** generate an id for the intent, before the first attempt, and send it with each retry. The server stores the
id with the result in the same transaction as the write, and answers a repeat with the stored result.

```ts
async function createNote(note: NewNote): Promise<Note> {
  const key = crypto.randomUUID()                 // one key per user intent, not per attempt
  return retry(() => http.post('/notes', note, { headers: { 'Idempotency-Key': key } }))
}
```

The classic bug is generating the key inside the retry callback. It compiles, it passes review, and it
does nothing. The server side, including what to do when the first attempt is still running, is covered in
[Idempotency, outbox & sagas](/modules/08-distributed/04-idempotency-sagas).

## Evolution: rules that let you deploy on Friday

You cannot upgrade every client. Tabs stay open for days, app stores have a long tail, partners have a backlog. So design for skew:

1. **Additive changes only.** New optional fields, new endpoints and new optional parameters are safe. Removing, renaming, changing a type, or making an optional input required is not.
2. **Tolerant reader.** Clients ignore unknown fields and have a default branch for unknown enum values. This rule must be in the *first* version of the client. Adding `status: 'archived'` is only additive if old clients do not crash on it.
3. **Expand, migrate, contract.** To rename: add `assignees`, fill both fields, move the clients, watch the traffic, then remove `assignee`.
4. **Measure before removing.** Send a client version with each request, and log who still reads deprecated operations. A deprecation date without usage data is a guess. Per-field usage is something GraphQL gives you easily and REST does not.
5. **Keep a kill switch.** Let the server say "this version is too old", and make the client show an update screen. If you did not ship it in version 1, you do not have it when you need it.

Version the whole API (`/v2`) only when the model itself changes. Both versions then need support, tests and security
fixes until the last caller leaves, and that is often years.

::: info 📌 Corkboard
Writes go to `POST /boards/:id/ops` with a **client-generated op id**. This one decision gives retry safety, offline
edits for up to 7 days, and matching of your own echo on the event stream. Ops are small (≈ 200 bytes) and
batched, so a client that comes back online sends its outbox in a few requests, with a result per op.

The seven-day window is also a **compatibility promise**: an op created by last week's client must be accepted by today's
server. Ops therefore carry a schema version and evolve additively. The board list is screen-shaped (served through the BFF);
the op format is not, because it is stored for years.
:::

## Choosing

| Option | Choose it when | Avoid it when |
| --- | --- | --- |
| REST, resource-shaped | Third parties, public data, CDN caching, long life | One screen needs eight resources and you control both ends |
| Screen-shaped endpoints | One team owns the screen and its endpoint | Several clients with different needs share them |
| GraphQL | Many teams, many differing screens, one graph | A single client and a small team: the platform work will not pay off |
| gRPC | Service to service, high volume, streaming | The browser is the main client |
| Typed RPC | One repository, one team, web only | Native apps or partners will call it, now or soon |

My default for a product team: screen-shaped endpoints or typed RPC between the web app and its BFF, REST or gRPC behind it. I
would move to GraphQL when a third client team starts asking for "the same endpoint, but with…".

## ▶ Walkthrough

<SequencePlayer
  title="Renaming a field without breaking old clients"
  :actors="[
    { id: 'old', label: 'Old app', icon: '📱' },
    { id: 'web', label: 'Web app', icon: '🌐' },
    { id: 'api', label: 'API', icon: '🖥️' },
    { id: 'db', label: 'Database', icon: '🐘' },
  ]"
  :steps="[
    { from: 'old', to: 'api', label: 'GET /tasks/7  (v1.4)', say: 'An app installed a year ago reads a task. It expects one assignee.' },
    { label: 'Step 1: expand', over: ['api', 'db'], say: 'Tasks can now have several assignees. The team does not rename the field. It adds a second one next to it.' },
    { from: 'api', to: 'db', label: 'store assignees[]', say: 'The new list is the source of truth in the database.' },
    { from: 'api', to: 'old', label: 'assignee + assignees', kind: 'res', say: 'Responses carry both. The old app reads the field it knows and ignores the other one. That is the tolerant reader rule at work.' },
    { label: 'Step 2: migrate', over: ['web', 'api'], say: 'The web app moves to the new field at its own pace. No coordinated release is needed.' },
    { from: 'old', to: 'api', label: 'PATCH assignee=ann', say: 'The difficult part is writes. The old app sets a single assignee and does not know that others exist.' },
    { from: 'api', to: 'db', label: 'replace first only', say: 'The server must translate. Replacing the whole list would silently remove people the old app never saw.' },
    { from: 'old', to: 'api', label: 'usage: 0.2% of calls', kind: 'event', say: 'Requests carry a client version, so the team can watch the old field fade instead of guessing.' },
    { label: 'Step 3: contract', over: ['web', 'api'], say: 'When usage is low enough, someone makes a product decision: these users get an update screen, and the old field is removed.' },
    { from: 'api', to: 'old', label: 'error: client-too-old', kind: 'error', say: 'The kill switch shipped in version one, so the old app can show a helpful screen instead of an empty list.' },
  ]"
/>

## 🎬 Watch

<VideoEmbed id="eIQh02xuVw4" title="GraphQL Explained in 100 Seconds" author="Fireship" />

<VideoEmbed id="gnchfOojMk4" title="What is RPC? gRPC Introduction." author="ByteByteGo" />

## Common pitfalls

::: warning The closed enum
The client has `switch (status)` with no default branch, so a new status crashes it. The server team sees an additive change and
the client team sees an outage. Test every client with an unknown value.
:::

::: warning Generated types trusted at runtime
`as Task` on parsed JSON is a wish. With version skew, the data does not match the types of *your* build. Validate at the boundary
for writes and for anything persisted on the client, and tolerate missing fields when you render.
:::

::: warning 200 with an error inside
`{ "ok": false }` with status 200 hides failures from caches, monitoring and retry logic. Use it only for documented per-item results.
:::

::: warning The accidental public API
An internal endpoint that a partner "just uses for now" is a public contract with no version, no limits and no owner. Block it early or adopt it properly.
:::

## Quiz

<Quiz :questions="[
  { q: 'A five-person team builds a web app and its backend in one repository. No other clients are planned. Which API style is the best starting point?', options: ['GraphQL, so future clients are easy to add', 'gRPC-Web, for the smallest payloads', 'Typed RPC or screen-shaped endpoints', 'Resource-shaped REST with a v1 prefix'], answer: 2, explain: 'With one client and one team, the compiler can check the contract and screens map to calls. GraphQL pays off when many teams and clients differ; you can add it behind the same UI later.' },
  { q: 'Users of an infinite list sometimes see the same row twice. The API uses page numbers. What is the most likely cause?', options: ['New rows were inserted between page requests', 'The CDN cached one of the pages for too long', 'The client sent the same request twice', 'The database returned rows from a replica'], answer: 0, explain: 'An insert at the top shifts every offset by one, so the last row of one page returns as the first row of the next. A cursor anchors the next page to a row, not to a count.' },
  { q: 'Which of these is safe for clients you cannot upgrade?', options: ['Making an optional request field required', 'Returning a number as a string for precision', 'Renaming a field and updating the docs', 'Adding a response field that old clients ignore'], answer: 3, explain: 'Additive response fields are safe with tolerant readers. The other three break a client that was correct when it shipped.' },
  { q: 'Where should an idempotency key be generated?', options: ['In the server, when the request arrives', 'In the client, once per user intent, before the first attempt', 'In the client, inside each retry attempt', 'In the gateway, from a hash of the body'], answer: 1, explain: 'All attempts of one intent must share the key. A new key per attempt makes retries look like new requests, and a body hash would merge two deliberate identical actions.' },
  { q: 'You move 50 per-row requests from HTTP/1.1 to HTTP/2. The waterfall looks flat. What remains?', options: ['Head-of-line blocking at six connections', 'A new TLS handshake for each request', 'The server still does 50 lookups, auth checks and log lines', 'Nothing: multiplexing solves the N+1 problem'], answer: 2, explain: 'Multiplexing removes the connection limit, not the work. Batching or aggregating is what reduces server cost and the dependent round trip.' },
]" />

## Key takeaways

- Choose the style by asking who calls, who deploys, who caches and how much screens differ.
- Resource-shaped contracts serve other teams; screen-shaped contracts serve your own UI. Do not make one do both jobs.
- Cursor pagination is about **correctness under change** first and speed second.
- Give errors a stable machine-readable type, and decide on partial failure explicitly.
- One idempotency key per user intent, generated by the client before the first attempt.
- Every long-lived tab is an old client. Change additively, measure usage, and ship the kill switch in version 1.
