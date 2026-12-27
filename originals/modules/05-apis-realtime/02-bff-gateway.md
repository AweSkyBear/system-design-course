# BFFs, gateways & aggregation

> After this lesson you can decide what belongs in a gateway, in a BFF and in neither, and predict what fan-out does to latency and availability.

## Why it matters

The dashboard needs data from ten services. Each has a p99 of 200 ms, which every team is proud of. Your page shows a
spinner for far more than 1% of users, and no team can find the slow service, because there isn't one. The slowness comes from the number ten.

Meanwhile the browser makes ten calls through a gateway that somebody else owns. Adding a field needs a ticket. So your team
considers its own server layer. That can be the best decision of the year or the start of a second monolith. The difference is what you put into it.

## Three jobs that get mixed up

| | API gateway | Backend for frontend (BFF) | Aggregation layer |
| --- | --- | --- | --- |
| Job | Cross-cutting policy for **all** traffic | One client's view of the system | One graph or composed API for **many** clients |
| Typical content | TLS, routing, coarse rate limits, request ids, bot filtering | Session handling, screen-shaped endpoints, SSR data | Federated GraphQL, shared composition |
| Knows your screens? | Never | Yes, that is its purpose | Only through queries |
| Owner | Platform team | The frontend team that ships the client | A platform team, with contributions from domains |
| Changes | Rarely, by configuration | With each feature | With the schema |
| If it is down | Everything is down | One client is down | Every client that uses it is down |

The test for a piece of logic: **who should be paged when it breaks, and whose release should it ship with?** Rate limiting per IP
belongs to the platform. "Combine the board with its last five editors" belongs to the team that draws those avatars. "A viewer may not edit" belongs to neither: it is a domain rule, and it lives in
the service that owns the data, because the BFF is not the only way in.

<ArchDiagram
  title="From direct calls to a BFF per client"
  :nodes="[
    { id: 'web', label: 'Web app', icon: '🌐', col: 1.5, row: 1, kind: 'client', note: 'Wants one request per screen and no tokens in JavaScript.' },
    { id: 'app', label: 'Mobile app', icon: '📱', col: 3.5, row: 1, kind: 'client', note: 'Different screens, slower networks, and versions you cannot upgrade.' },
    { id: 'gw', label: 'API gateway', icon: '🚪', col: 2.5, row: 2, kind: 'edge', note: 'Policy for all traffic: TLS, routing, coarse limits, request ids. No product logic, so it rarely changes.' },
    { id: 'wbff', label: 'Web BFF', icon: '🧩', col: 1.5, row: 3, kind: 'service', at: 2, note: 'Owned by the web team. Holds the session, calls services in parallel, returns what one screen needs.' },
    { id: 'mbff', label: 'Mobile BFF', icon: '🧩', col: 3.5, row: 3, kind: 'service', at: 3, note: 'Added only when mobile needs really differ. It absorbs old app versions so that services do not have to.' },
    { id: 'boards', label: 'Boards', icon: '📋', col: 1, row: 4.4, kind: 'service', note: 'Owns boards and decides who may read or edit them. Authorization stays here.' },
    { id: 'users', label: 'Users', icon: '👤', col: 2.5, row: 4.4, kind: 'service', note: 'Names and avatars. Optional for most screens: a missing avatar is not an error page.' },
    { id: 'activity', label: 'Activity', icon: '📈', col: 4, row: 4.4, kind: 'service', note: 'Recent edits. Slowest dependency and least important, so it gets the shortest timeout.' },
  ]"
  :edges="[
    { from: 'web', to: 'gw' },
    { from: 'app', to: 'gw' },
    { from: 'gw', to: 'boards', until: 1 },
    { from: 'gw', to: 'users', until: 1 },
    { from: 'gw', to: 'activity', until: 2 },
    { from: 'gw', to: 'wbff', at: 2 },
    { from: 'gw', to: 'mbff', at: 3 },
    { from: 'wbff', to: 'boards', at: 2 },
    { from: 'wbff', to: 'users', at: 2 },
    { from: 'wbff', to: 'activity', at: 3 },
    { from: 'mbff', to: 'boards', at: 3 },
    { from: 'mbff', to: 'users', at: 3 },
    { from: 'mbff', to: 'activity', at: 3 },
  ]"
  :stages="[
    { title: 'Clients call services', say: 'The gateway only routes. Each client combines the answers itself, across the slow public network. Good enough for a few calls per screen.' },
    { title: 'A BFF for the web app', say: 'Aggregation moves next to the services, where a round trip costs about a millisecond. The web team owns it and releases it together with the UI.' },
    { title: 'A second BFF, if needed', say: 'Mobile gets its own only when its screens and release cycle differ enough. Two BFFs that return the same data are one BFF with double the work.' },
  ]"
/>

## Fan-out arithmetic: why ten fast services make a slow page

If each call is slow with probability *p*, and a response needs *n* calls in parallel, the response is slow when **any** of them is: `1 − (1 − p)ⁿ`.

| Parallel calls | Chance that at least one exceeds its p99 | Combined availability at 99.9% each |
| --- | --- | --- |
| 1 | 1% | 99.9% |
| 5 | 4.9% | 99.5% |
| 10 | 9.6% | 99.0% |
| 50 | 39.5% | 95.1% |
| 100 | 63.4% | 90.5% |

With ten calls, what was a 1-in-100 experience for a service is about a 1-in-10 experience for your user. Turned around: if you want 99% of
pages to be fast with ten calls, each service must be fast 99.9% of the time (0.99^(1/10) ≈ 0.999). **Your p99 is their p99.9.** This formula assumes
independence. Shared databases and networks make slowness correlated, which is kinder to the average and worse on a bad day.

Four levers, in the order I would try them:

1. **Call fewer things.** Cache, embed, or copy slow-changing data such as names.
2. **Make calls optional.** An optional call with a timeout leaves the availability product entirely.
3. **Cut the tail.** Send a hedged second request to another replica after, say, the p95 delay. Roughly 5% more load for a much shorter tail. Only for idempotent reads.
4. **Stream.** Send the required part at once and the slow part later, with streaming SSR or a second request.

Sequential calls are a different problem: their latencies *add*. Three dependent 100 ms calls are 300 ms on a good day. No timeout fixes that, only a different API.

::: tip 🌉 Frontend bridge
This is `Promise.all` in reality. One slow promise holds up the whole group, and one rejection loses nine good answers. `Promise.allSettled` plus a timeout per promise is a
partial response. A Suspense boundary per widget is the same idea in the UI: decide what may arrive late *without* blocking the rest.
:::

## Partial responses and timeouts

First, classify each dependency of a screen. *Required*: without it there is no page (the board). *Optional*: without it the page is poorer (avatars, activity).
This is a product decision, so make it with your designer rather than in a `catch` block.

```ts
const optional = async <T>(name: string, call: (s: AbortSignal) => Promise<T>, ms: number, parent: AbortSignal) => {
  try {
    return { data: await call(AbortSignal.any([parent, AbortSignal.timeout(ms)])) }
  } catch (error) {
    metrics.increment('bff.degraded', { name })   // invisible degradation is an outage nobody reports
    return { data: null, unavailable: true as const }
  }
}

export async function boardScreen(id: string, session: Session, signal: AbortSignal) {
  const [board, members, activity] = await Promise.all([
    boards.get(id, session, AbortSignal.any([signal, AbortSignal.timeout(800)])), // required: may throw
    optional('members', (s) => users.forBoard(id, session, s), 300, signal),
    optional('activity', (s) => feed.recent(id, session, s), 200, signal),
  ])
  return { board, members, activity }
}
```

Three details matter. The parent `signal` aborts when the browser goes away, so abandoned pages stop costing you work. The response says `unavailable` instead of returning an empty list, because
"no recent activity" and "we could not load activity" are different sentences to a user. And the timeouts **nest**: if the browser gives up at 3 s, the BFF must give up earlier (here 800 ms), and services earlier still. An
outer timeout shorter than the inner one means that people retry work that is still running. More in [Failure, retries & overload](/modules/09-reliability/02-failure-overload).

## Tokens and sessions

A strong reason to run a BFF is security. Without one, a single-page app that calls APIs with OAuth tokens has to keep them somewhere JavaScript can read, so
one XSS bug can leak them. With a BFF, tokens stay on the server, and the browser holds only an `HttpOnly`, `Secure`, `SameSite` session cookie. The BFF swaps the session for a short-lived token on each call.

The costs: cookies bring back CSRF, so check the `Origin` header and use `SameSite`. The BFF also needs a session store and becomes an attractive target. XSS remains serious, since the attacker's script can still
*act* through the user's session, but it can no longer steal a token and use it from elsewhere. Details are in [Auth architecture](/modules/10-security/02-auth-architecture).

## Caching in a BFF

The BFF can cache what the browser cannot share: data common to many users (templates, feature flags, public profiles). Two rules keep it safe:

- **Cache the ingredients, not the plate.** A composed response is personal, so its hit rate is close to zero and a wrong key shows one user's data to another. Cache the upstream calls that are not personal.
- **Key by everything that changes the answer**, including tenant, locale and permission level.

Also **coalesce**: if 200 requests want the same template at the same moment, share one upstream call. See [Caching across the whole stack](/modules/06-building-blocks/02-caching).

## When a BFF becomes a monolith

It starts with formatting. Then a discount rule goes in "because it was quicker". Then mobile calls the web BFF. Then a nightly job. Two years later nobody can change it safely. Warning signs:

- It has its own database with business data (a session store is fine).
- A business rule exists only there.
- A second client depends on it, so you cannot change a screen endpoint with its screen.
- Services call *it*.

The healthy BFF is boring: fetch, combine, trim, return. If you deleted it and rewrote it in two weeks, no business knowledge would be lost.

## Edge functions as a BFF

Running the BFF at the edge, near the user, sounds like free speed. Do the sums. A user is 10 ms from the edge and 80 ms from the region (round trips), and the services live in the region:

| Screen needs | BFF in the region | BFF at the edge |
| --- | --- | --- |
| 1 call | 80 + 1 ≈ 81 ms | 10 + 70 ≈ 80 ms |
| 3 sequential calls | 80 + 3 × 1 ≈ 83 ms | 10 + 3 × 70 ≈ 220 ms |
| 0 calls (cached at the edge) | ≈ 80 ms | **≈ 10 ms** |

(Assuming about 1 ms between services in the region and 70 ms from edge to region.) The edge wins when the answer is *already there*: redirects, session checks with signed cookies, experiments, cached fragments. It loses as soon as the work is chatty with a
regional database. **Put compute next to the data it talks to most.**

::: info 📌 Corkboard
Corkboard runs one web BFF. It holds the server-side session behind an `HttpOnly` cookie and serves the SSR board list. At ≈ 580 board opens per second at
peak, with 3 upstream calls each, that is ≈ 1,740 internal calls per second, which is modest. The board snapshot is required. Presence and "recently edited" are optional.

The live event stream does **not** pass through the BFF's request code: 100,000 long-lived connections have a different scaling and deploy profile, so they get
their [own tier](/modules/05-apis-realtime/04-realtime-fanout). Only the session check is shared.
:::

## Choosing

| Option | Choose it when | Avoid it when |
| --- | --- | --- |
| Clients call services through a gateway | Few calls per screen, services already fit the UI | Screens cause waterfalls or tokens end up in the browser |
| One BFF | One team, one client with rich screens, sessions needed | Nobody on the frontend team will be on call for it |
| BFF per client | Clients differ in screens, network and release cycle | The BFFs would be nearly identical |
| Shared aggregation (federated graph) | Many clients and many domain teams | Fewer than about three of each: coordination costs more than it saves |
| BFF at the edge | Answers are cacheable or need no regional data | Several dependent calls to a regional database |

The ownership question decides more than the technical one. A BFF that the frontend team cannot deploy or debug at night is just another backend with a misleading name.

## ▶ Walkthrough

<SequencePlayer
  title="One screen, three services, one of them slow"
  :actors="[
    { id: 'web', label: 'Browser', icon: '🌐' },
    { id: 'bff', label: 'Web BFF', icon: '🧩' },
    { id: 'boards', label: 'Boards', icon: '📋' },
    { id: 'users', label: 'Users', icon: '👤' },
    { id: 'act', label: 'Activity', icon: '📈' },
  ]"
  :steps="[
    { from: 'web', to: 'bff', label: 'GET board 42', say: 'The browser asks for one screen, with a session cookie and no tokens.' },
    { from: 'bff', to: 'bff', label: 'session to token', say: 'The BFF looks up the session and takes a short-lived access token that the browser never sees.' },
    { from: 'bff', to: 'boards', label: 'board (800 ms)', say: 'Three calls start in parallel. The board is required and gets the longest timeout.' },
    { from: 'bff', to: 'users', label: 'members (300 ms)', say: 'Members are optional.' },
    { from: 'bff', to: 'act', label: 'activity (200 ms)', say: 'Recent activity is optional, and it is the first thing we are willing to lose.' },
    { from: 'boards', to: 'bff', label: 'board, 40 ms', kind: 'res', say: 'The board arrives. The boards service has checked that this user may read it. That rule is not duplicated in the BFF.' },
    { from: 'users', to: 'bff', label: 'members, 60 ms', kind: 'res', say: 'Members arrive as well.' },
    { from: 'act', to: 'bff', label: 'timeout', kind: 'error', say: 'Activity is having a bad day. After 200 milliseconds the BFF stops waiting, cancels the call and counts a degraded response.' },
    { from: 'bff', to: 'web', label: '200, activity: n/a', kind: 'res', say: 'The user gets the board after about 200 milliseconds, with activity marked as unavailable.' },
    { from: 'web', to: 'web', label: 'render, offer retry', say: 'The UI shows the board and a small message in the activity panel. One slow service cost one panel, not one page.' },
  ]"
/>

## 🎬 Watch

<VideoEmbed id="6ULyxuHKxg8" title="What is API Gateway?" author="ByteByteGo" />

<VideoEmbed id="2GAQVXGT_Zw" title="Frontend and Backends Timeouts" author="Hussein Nasser" />

## Common pitfalls

::: warning Business logic in the gateway
Gateway plugins are tempting because they apply everywhere. They are also hard to test, owned by another team, and in the path of every request. Keep product rules out.
:::

::: warning Authorization only in the BFF
The BFF hides the button and filters the list, and the service trusts it. Then a second path to the service appears and the check is gone. Services check permissions themselves, always.
:::

::: warning Silent degradation
Everything is optional, everything has a fallback, and the activity panel has been empty for three weeks. Count degraded responses per dependency and alert on the rate.
:::

::: warning Retries at every layer
Browser, gateway and BFF each try up to 3 times: one click becomes 3 × 3 × 3 = 27 calls to a service that is already struggling. Retry in one layer only, normally the one closest to the failure.
:::

## Quiz

<Quiz :questions="[
  { q: 'A page needs 10 parallel calls, each with a p99 of 200 ms. Roughly what share of page loads waits longer than 200 ms?', options: ['About 1%, since the calls are parallel', 'About 10%, since any one of them can be slow', 'About 0.1%, since slow calls average out', 'About 50%, since ten calls compete'], answer: 1, explain: '1 minus 0.99 to the power of 10 is 9.6%. Parallel calls take as long as the slowest one, so tails accumulate.' },
  { q: 'Where should the rule that viewers cannot edit a board be enforced?', options: ['In the API gateway, so it covers all traffic', 'In the BFF, which knows the session and role', 'In the UI, by disabling the edit controls', 'In the service that owns boards'], answer: 3, explain: 'The owner of the data is the only place every path goes through. UI and BFF may repeat the rule for a better experience, but not as the control.' },
  { q: 'The mobile team asks to use your web BFF because it is nearly what they need. What is the best response?', options: ['Work out what truly differs, then share a service or start their own BFF', 'Agree, and add a platform parameter to every endpoint', 'Agree, and freeze the endpoints so nothing breaks', 'Refuse, and let the app call the services directly'], answer: 0, explain: 'A shared BFF loses its main benefit: changing with one screen. Common composition can move into a service, while differences stay with each client.' },
  { q: 'A screen makes three dependent calls to a database in one region. Would moving its BFF to the edge help?', options: ['Yes, the edge is always closer to the user', 'Yes, as long as cold starts are short', 'No, each call would now cross the long distance', 'No, edge functions cannot keep sessions'], answer: 2, explain: 'Compute should sit next to the data it talks to most. Three sequential long round trips cost more than one long round trip and three short ones.' },
  { q: 'An optional call times out. What should the BFF return for that part?', options: ['An empty list, so that the UI needs no special case', 'An explicit unavailable marker, and a metric', 'A 504 for the whole screen, to be honest', 'The last cached value of any user'], answer: 1, explain: 'Empty and unavailable are different facts, so the UI must be able to tell them apart. The metric keeps the degradation visible to you.' },
]" />

## Key takeaways

- Gateway: policy for all traffic. BFF: one client's view, owned by that client's team. Domain rules belong in neither.
- With n parallel calls the tail grows as `1 − (1 − p)ⁿ`: ten calls turn 1% slow into about 10%.
- Classify dependencies as required or optional, give each a timeout, and report "unavailable" honestly.
- A BFF keeps tokens out of the browser. That alone can justify it.
- Cache shared ingredients rather than personal, composed responses.
- Compute belongs near the data it talks to most, so an edge BFF pays off only when the answer is already at the edge.
