# Auth architecture for web apps

> After this lesson you can decide where a web app keeps its credential, how login, renewal and logout work across several apps, and how quickly you can take access back.

## Why it matters

A laptop is stolen on Friday evening. The security team asks one question: "Can you log that person out now?"

If your SPA keeps a JWT in `localStorage`, valid for 24 hours and verified by signature alone, the honest answer is
"tomorrow evening". Nothing on the server knows the token exists, so nothing can cancel it. If your app uses a
server-side session, the answer is one `DELETE` statement.

Teams usually choose between these by habit or by tutorial. This lesson chooses by three properties: how you
**revoke**, where the credential is **stored**, and what each request **costs**.

## Sessions and tokens, compared by what matters

A **session** is a reference: a random id that means nothing without a server-side lookup. A **self-contained token**
such as a JWT is a value: it carries claims and a signature, and any service with the public key can verify it alone.

| | Server-side session | Self-contained access token |
| --- | --- | --- |
| Revocation | Immediate: delete the row | At expiry, unless you add a denylist, which is a session store again |
| Cost per request | One lookup, typically about a millisecond from a cache | A signature check, no network |
| Claims go stale? | No, read at request time | Yes, a removed role lives until expiry |
| Natural home | One web app and its backend | Service to service, many APIs, third-party clients |
| If it leaks | Useful until revoked or timed out | Useful until expiry |

Is the lookup a scaling problem? Do the arithmetic for Corkboard at peak: 1,160 ops plus 580 board opens per second,
so about 1,740 lookups a second. A single Redis node commonly handles tens of thousands of simple reads per second.
The lookup is not the bottleneck, and "stateless scales better" is no reason to give up revocation at this size.

The two combine well. **Sessions at the edge, short tokens inside**: the browser holds an opaque cookie, the backend
resolves it once, and internal calls carry a token that lives for a few minutes.

## Where a browser app should keep its credential

| Place | Script can read it? | Sent automatically? | Verdict |
| --- | --- | --- | --- |
| `localStorage` | Yes, any script in the origin | No | One XSS or one bad dependency exports it for use anywhere |
| In memory | Harder, not impossible | No | Better, but lost on reload, so you need a renewal path |
| `HttpOnly; Secure; SameSite` cookie | No | Yes | Default for web apps, and it needs CSRF protection |

XSS can still act through an open tab in every row. The difference is the blast radius: with `localStorage` the
attacker leaves with a credential that works from their own machine after the tab closes.

For an SPA this leads to the **backend for frontend** (BFF): a small server on your own origin that performs the login
as a confidential client, keeps the identity provider's tokens on the server, and gives the browser only a session
cookie. The IETF's guidance on OAuth for browser-based apps (RFC 10017) describes this as the strongest of the common patterns.

```http
Set-Cookie: __Host-sid=<128+ random bits>; Path=/; Secure; HttpOnly; SameSite=Lax
```

The `__Host-` prefix makes the browser reject the cookie unless it is `Secure`, has `Path=/` and has no `Domain`, so a
compromised sibling subdomain cannot overwrite it. Store only a hash of the id in the database, issue a new id at login
(this prevents session fixation), and give it both an idle timeout and an absolute lifetime.

<ArchDiagram
  title="From tokens in the page to a BFF"
  :nodes="[
    { id: 'web', label: 'Browser SPA', icon: '🌐', col: 2, row: 1, kind: 'client', note: 'Stage 1: holds access and refresh tokens where script can read them. From stage 2: holds a cookie it cannot read.' },
    { id: 'idp', label: 'Identity provider', icon: '🪪', col: 4, row: 2, kind: 'external', note: 'Runs login, MFA and passkeys. Issues tokens after an authorization code exchange.' },
    { id: 'bff', label: 'BFF', icon: '🛡️', col: 2, row: 2.3, at: 2, kind: 'service', note: 'Same site as the SPA. Exchanges the code, stores the tokens, turns a cookie into an internal token, and checks CSRF.' },
    { id: 'sess', label: 'Session store', icon: '🧠', col: 1, row: 3.5, at: 2, kind: 'data', note: 'Session id hash, user, tokens, expiry. Deleting a row is an immediate logout.' },
    { id: 'api', label: 'Boards API', icon: '🖥️', col: 2.7, row: 4, kind: 'service', note: 'Verifies a token on every request. In stage 1 it faces the internet; later it accepts only internal callers.' },
    { id: 'wl', label: 'Search service', icon: '🔎', col: 4, row: 4, at: 3, kind: 'service', note: 'Knows its caller by workload identity (mTLS or a signed service token) and the user by the forwarded token.' },
  ]"
  :edges="[
    { from: 'web', to: 'idp', label: 'login redirect' },
    { from: 'web', to: 'api', label: 'Bearer token', until: 1 },
    { from: 'web', to: 'bff', label: 'cookie', at: 2 },
    { from: 'bff', to: 'idp', label: 'code + PKCE', at: 2 },
    { from: 'bff', to: 'sess', label: 'lookup', at: 2 },
    { from: 'bff', to: 'api', label: 'short token', at: 2 },
    { from: 'api', to: 'wl', label: 'mTLS', at: 3 },
  ]"
  :stages="[
    { title: 'Tokens in the page', say: 'Easy to start. Any injected script can export the tokens, and revocation waits for expiry.' },
    { title: 'A BFF holds the tokens', say: 'The browser holds an opaque HttpOnly cookie. Revocation is one delete, and the API is no longer exposed directly.' },
    { title: 'Services get identities too', say: 'Internal calls prove which service is calling and on behalf of which user. Being inside the network is not an identity.' },
  ]"
/>

## Login: OIDC, code flow and PKCE

**OAuth** delegates access to an API. **OpenID Connect** adds an ID token that says who logged in. For "sign in with",
you want OIDC. Use the **authorization code flow with PKCE** for every kind of client. OAuth 2.1, still an IETF draft
the last time we checked, consolidates that practice and drops the implicit and password grants.

What each piece prevents:

- **`code`** instead of a token in the redirect: URLs leak through history, logs and referrers. A code works once and
  briefly.
- **PKCE**: the client sends a hash of a random secret at the start and the secret itself at the exchange, so a stolen
  code is useless to anyone else.
- **`state`**, bound to the user's browser: stops an attacker from completing *their* login in a *victim's* browser.
- **`nonce`** in the ID token: ties the token to this login attempt.
- **Exact redirect URI matching**: a wildcard redirect is an open door for codes. Validate your own `returnTo`
  parameter too, and allow only relative paths on your origin.

**Refresh tokens** keep a user signed in past the access token's life. When a public client holds them, use
**rotation with reuse detection**: each refresh returns a new refresh token and invalidates the old one. If an old
token appears again, two parties hold it, and you cannot tell which is the thief, so revoke the whole family.

This breaks honest multi-tab apps. Two tabs refresh at the same moment, the second presents a used token, and the user
is logged out. Do the refresh in one place: the BFF with a per-session lock, or the Web Locks API if tokens really
must live in the browser. Some providers also allow a grace period of a few seconds, which weakens detection slightly.

## CSRF: the price of cookies

Cookies are sent automatically, including on requests that another site triggers. Defend in layers:

1. **`SameSite=Lax`** keeps the cookie off cross-site POST, `fetch` and iframe requests. It is still sent on top-level
   GET navigation, so **GET must never change state**.
2. **Check `Origin`, or `Sec-Fetch-Site`**, on every state-changing request, and reject other origins.
3. **Require a custom header or a JSON content type.** A cross-site form cannot send either, and cross-origin `fetch`
   needs a CORS preflight that you refuse.

`SameSite` works on the *site*, which is the registrable domain. `blog.example.com` and `app.example.com` are the same
site, so a hacked blog is inside that boundary. Layer 2 covers that case.

## Real-time connections

`EventSource` and browser `WebSocket` cannot set an `Authorization` header, which pushes people towards
`?token=…` in the URL, where it lands in access logs. With a same-site cookie the problem disappears.

- **SSE** is a GET that returns data. Cookies work, and CORS prevents other origins from reading the stream.
- **WebSocket handshakes are not covered by CORS.** Another origin may open one, and the cookie goes along if
  `SameSite` allows it. Check `Origin` during the handshake.
- **If you need a token in the URL**, use a ticket: single use, valid for about 30 seconds, exchanged at connect time.

Then the part most designs miss: **a connection outlives the check that opened it**. A stream authorized at 09:00 still
delivers at 17:00 to someone removed at 09:05. Either re-check every few minutes, or publish revocation events that
make the gateway close the affected connections. Use both, because events get lost.

## SSO, logout, passkeys and step-up

**Single sign-on** falls out of the redirect: the identity provider has its own session, so a second app's redirect
returns at once without a prompt.

**Logout is where multi-app designs get hard**, because there are now at least three sessions: this app's, the other
apps' and the identity provider's. Decide what the button means:

| Meaning | How | Cost |
| --- | --- | --- |
| This app only | Delete the local session | The next click on "Sign in" may log straight back in, which surprises people on shared machines |
| Everywhere | Local delete, plus the provider's logout, plus **back-channel logout** calls to each app's server | Every app needs an endpoint and a mapping from provider session to local session |

Front-channel logout, which loads hidden iframes of each app, depends on third-party cookies. Browsers increasingly
block those, so prefer the back channel.

**Passkeys** (WebAuthn) replace the shared secret with a key pair. The server stores a public key, and the browser signs
only for the origin that registered it. That makes them resistant to phishing, which one-time codes are not. The
design work is in **recovery**: if a lost passkey can be reset with an email link, your real security is the mailbox.

**Step-up authentication** asks again before a dangerous action. Store `authenticatedAt` and the method in the session,
and require, for example, a passkey within the last 5 minutes to delete a workspace or export all data. In the client,
treat it as a normal response (`403` with a `step_up_required` code): open the prompt, then replay the request.

**Service-to-service.** "It came from inside the network" is not authentication. Give each workload an identity through
mTLS or short-lived signed tokens with an audience, and forward the *user's* identity separately. The receiving service
needs both: may this service call me, and may this user see this?

::: tip 🌉 Frontend bridge
An access token is a cached authorization decision with a TTL. Everything you know about stale caches applies: a longer
lifetime means fewer refreshes and staler data, and there is no `invalidateQueries` for a value that has already been
handed out. Choose token lifetimes the way you choose `staleTime`: how wrong may this be, and for how long?
:::

::: info 📌 Corkboard
Corkboard uses a server-side session in an `HttpOnly` cookie, issued by the BFF after an OIDC login. `POST /ops`
requires a JSON body and a matching `Origin`. The SSE stream authenticates with the same cookie. When a member is
removed, the API publishes a revocation event through Redis, gateways close that member's streams for the board, and a
re-check every 5 minutes catches lost events.

Offline adds a twist: edits may arrive up to 7 days late, after the session has expired. The outbox stays on the
device, the user logs in again, and each op is authorized **at sync time**, not at the time it was typed. Bind the
outbox to a user id, so a different person logging in on that device cannot submit it.
:::

## Choosing

| Option | Choose it when | Avoid it when |
| --- | --- | --- |
| Session cookie, same-site backend | You own the web client and its backend: the default | Third parties or native apps call the same API directly |
| BFF in front of token-based APIs | An SPA uses an identity provider and several APIs | One monolith already serves both, because it is a BFF |
| Tokens in browser memory | You truly cannot run a server component | You handle sensitive data |
| Short-lived JWTs between services | Many internal services, no shared session store | You would send them to browsers as long-lived sessions |
| Hosted identity provider | MFA, SSO, passkeys and recovery are not your product | Residency or cost rules it out; then use a mature self-hosted one |

## ▶ Walkthrough

<SequencePlayer
  title="Login through a BFF, then an instant revocation"
  :actors="[
    { id: 'web', label: 'Browser', icon: '🌐' },
    { id: 'bff', label: 'BFF', icon: '🛡️' },
    { id: 'idp', label: 'Identity', icon: '🪪' },
    { id: 'store', label: 'Sessions', icon: '🧠' },
  ]"
  :steps="[
    { from: 'web', to: 'bff', label: 'GET /login', say: 'The user clicks sign in. This is a normal navigation, not a fetch.' },
    { from: 'bff', to: 'web', label: '302 + state, PKCE hash', kind: 'res', say: 'The BFF creates a state value and a PKCE secret, keeps them for this browser, and redirects with the hash of the secret.' },
    { from: 'web', to: 'idp', label: 'passkey login', say: 'The user authenticates at the identity provider. Corkboard never sees a credential.' },
    { from: 'idp', to: 'web', label: '302 with one-time code', kind: 'res', say: 'The provider redirects back with a short-lived code. A code in a URL is acceptable, a token would not be.' },
    { from: 'web', to: 'bff', label: 'GET /callback', say: 'The browser delivers the code and the state. The BFF checks that the state belongs to this browser.' },
    { from: 'bff', to: 'idp', label: 'code + PKCE secret', say: 'Server to server, the BFF exchanges the code and proves it started this login.' },
    { from: 'idp', to: 'bff', label: 'tokens', kind: 'res', say: 'The tokens arrive on the server and stay there.' },
    { from: 'bff', to: 'store', label: 'create session', say: 'The BFF stores the tokens under a fresh random session id, keeping only a hash of that id.' },
    { from: 'bff', to: 'web', label: 'Set-Cookie: HttpOnly', kind: 'res', say: 'The browser receives an opaque cookie that no script can read.' },
    { label: 'Later: laptop reported stolen', over: ['web', 'store'], say: 'On Friday evening the laptop is reported stolen.' },
    { from: 'bff', to: 'store', label: 'delete all for user', say: 'An administrator revokes every session of that user. Open streams are closed as well.' },
    { from: 'web', to: 'bff', label: 'GET /boards', say: 'The thief opens the app.' },
    { from: 'bff', to: 'web', label: '401', kind: 'error', say: 'The cookie now refers to nothing. Revocation took effect on the very next request.' },
  ]"
/>

## 🎬 Watch

<VideoEmbed id="996OiexHze0" title="OAuth 2.0 and OpenID Connect (in plain English)" author="OktaDev" />

<VideoEmbed id="UBUNrFtufWo" title="Session vs Token Authentication in 100 Seconds" author="Fireship" />

## Common pitfalls

::: warning Using the ID token as an API credential
The ID token tells the *client* who logged in. Its audience is the client, not your API. APIs accept access tokens and
must check issuer, audience, expiry and a pinned set of algorithms.
:::

::: warning A denylist checked by nobody
"We use JWTs, but we have a revocation list." If every service checks the list on every request, you have built a
session store with extra steps. If they do not, you have no revocation. Choose short lifetimes or sessions on purpose.
:::

::: warning Refreshing from every tab
Rotation plus several tabs equals random logouts that nobody can reproduce. One owner refreshes, everyone else waits.
:::

## Quiz

<Quiz :questions="[
  { q: 'An SPA talks to three internal APIs that accept JWTs. Where should the browser credential live?', options: ['In localStorage, with a 24 hour access token', 'In a readable cookie, so the SPA can decode claims', 'In a BFF session, with an HttpOnly cookie in the browser', 'In the URL fragment, so that servers never log it'], answer: 2, explain: 'The BFF keeps the tokens on the server and translates the cookie into short-lived internal tokens. Injected script has nothing to export.' },
  { q: 'Used refresh token R1 is presented a second time, long after R2 was issued. What should the server do?', options: ['Revoke the whole token family and require login', 'Issue R3 to both parties and write a warning', 'Ignore the request and keep R2 valid', 'Extend the lifetime of R1 by one hour'], answer: 0, explain: 'Two parties hold tokens from the same chain and you cannot tell which is legitimate. Ending the family stops both.' },
  { q: 'SameSite=Lax is set. Which endpoint is still exposed to a cross-site attack?', options: ['POST /ops with a JSON body', 'DELETE /boards/1 called by fetch', 'POST /logout from a hidden form', 'GET /boards/1/archive, which archives'], answer: 3, explain: 'Lax cookies are sent on top-level GET navigation, so a simple link triggers it. GET must not change state.' },
  { q: 'Which argument for JWTs over sessions is strongest?', options: ['Session lookups cannot handle 2,000 requests a second', 'JWTs are encrypted, so claims stay private', 'Many services can verify a caller without a shared store', 'JWTs can be revoked faster than sessions'], answer: 2, explain: 'Independent verification is the real benefit. Lookups at that rate are cheap, common JWTs are signed and not encrypted, and revocation is their weak point.' },
]" />

## Key takeaways

- Choose credentials by revocation first. A session is a reference you can delete, a token is a value you must wait out.
- For web apps, default to an opaque session in a `__Host-`, `HttpOnly`, `SameSite` cookie, with a BFF when an identity provider and several APIs are involved.
- Use the code flow with PKCE, bind `state` to the browser, and match redirect URIs exactly.
- Cookies need CSRF layers: `SameSite`, an `Origin` check, and no state changes on GET.
- Long-lived connections need their own revocation path.
