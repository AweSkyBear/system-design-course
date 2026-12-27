# Auth architecture for web apps

> After this lesson you can decide where a web app keeps its credential, how login, renewal and logout work across several apps, and how quickly you can take access back.

## Why it matters

A laptop is stolen on Friday evening. The security team asks: "Can you log that person out now?"

If your SPA keeps a JWT in `localStorage`, valid for 24 hours and verified by signature alone, the honest answer is
"tomorrow evening", because nothing on the server can cancel it. With a server-side session, the answer is one
`DELETE` statement.

Choose by three properties: how you **revoke**, where the credential is **stored**, and what each request **costs**.

## Sessions and tokens, compared by what matters

A **session** is a reference: a random id that means nothing without a server-side lookup. A **self-contained token**
such as a JWT is a value: any service with the public key can verify its claims alone.

| | Server-side session | Self-contained access token |
| --- | --- | --- |
| Revocation | Immediate: delete the row | At expiry, unless you add a denylist |
| Cost per request | One lookup, typically about a millisecond from a cache | A signature check, no network |
| Claims go stale? | No, read at request time | Yes, a removed role lives until expiry |

Is the lookup a scaling problem? Corkboard at peak has 1,160 ops plus 580 board opens per second, so about 1,740
lookups. A single Redis node commonly handles tens of thousands of simple reads per second, so scaling is no reason to
give up revocation at this size.

The two combine well, with **sessions at the edge and short tokens inside**: the backend resolves the cookie once, and
internal calls carry a token that lives for a few minutes.

## Where a browser app should keep its credential

| Place | Script can read it? | Sent automatically? | Verdict |
| --- | --- | --- | --- |
| `localStorage` | Yes | No | One XSS or bad dependency exports it for use anywhere |
| In memory | Harder, not impossible | No | Better, but lost on reload: needs a renewal path. Avoid it for sensitive data |
| `HttpOnly; Secure; SameSite` cookie | No | Yes | Default for web apps, and it needs CSRF protection |

XSS can still act through an open tab in every row. With `localStorage` the attacker also keeps a credential that
works after the tab closes.

For an SPA this leads to the **backend for frontend** (BFF): a small server on your own origin that performs the login
as a confidential client, keeps the identity provider's tokens, and gives the browser only a session cookie. The
IETF's guidance on OAuth for browser-based apps (RFC 10017) describes this as the strongest of the common patterns.

```http
Set-Cookie: __Host-sid=<128+ random bits>; Path=/; Secure; HttpOnly; SameSite=Lax
```

The `__Host-` prefix makes the browser reject the cookie unless it is `Secure`, has `Path=/` and has no `Domain`, so a
compromised sibling subdomain cannot overwrite it. Store only a hash of the id, issue a new id at login (this prevents
session fixation), and set both an idle timeout and an absolute lifetime.

<ArchDiagram
  title="From tokens in the page to a BFF"
  :nodes="[
    { id: 'web', label: 'Browser SPA', icon: '🌐', col: 2, row: 1, kind: 'client', note: 'Stage 1: tokens that script can read. From stage 2: a cookie it cannot read.' },
    { id: 'idp', label: 'Identity provider', icon: '🪪', col: 4, row: 2, kind: 'external', note: 'Runs login and MFA. Issues the tokens.' },
    { id: 'bff', label: 'BFF', icon: '🛡️', col: 2, row: 2.3, at: 2, kind: 'service', note: 'Same site as the SPA. Turns a cookie into an internal token and checks CSRF.' },
    { id: 'sess', label: 'Session store', icon: '🧠', col: 1, row: 3.5, at: 2, kind: 'data', note: 'Deleting a row is an immediate logout.' },
    { id: 'api', label: 'Boards API', icon: '🖥️', col: 2.7, row: 4, kind: 'service', note: 'Verifies a token on every request. From stage 2, only internal callers.' },
    { id: 'wl', label: 'Search service', icon: '🔎', col: 4, row: 4, at: 3, kind: 'service', note: 'Knows the caller by workload identity, the user by the forwarded token.' },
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
    { title: 'Tokens in the page', say: 'Script can export the tokens, and revocation waits for expiry.' },
    { title: 'A BFF holds the tokens', say: 'Revocation is one delete, and the API is no longer exposed directly.' },
    { title: 'Services get identities too', say: 'Calls prove which service is calling, and for which user.' },
  ]"
/>

## Login: OIDC, code flow and PKCE

**OAuth** delegates access to an API. **OpenID Connect** adds an ID token that says who logged in. Use OIDC for
sign-in, and the **authorization code flow with PKCE** for every kind of client. OAuth 2.1, still an IETF draft the
last time we checked, consolidates that practice and drops the implicit and password grants.

What each piece prevents:

- **`code`** instead of a token in the redirect: URLs leak through history, logs and referrers, but a code works once
  and briefly.
- **PKCE**: the client sends a hash of a random secret first and the secret itself at the exchange, so a stolen code
  is useless to others.
- **`state`**, bound to the user's browser: stops an attacker from completing *their* login in a *victim's* browser.
- **`nonce`** in the ID token: ties the token to this login attempt.
- **Exact redirect URI matching**: a wildcard redirect leaks codes. Validate your own `returnTo` parameter too, and
  allow only relative paths on your origin.

**Refresh tokens** keep a user signed in past the access token's life. When a public client holds them, use **rotation
with reuse detection**: each refresh returns a new refresh token and invalidates the old one. If an old token appears
again, two parties hold it and you cannot tell which is the thief, so revoke the whole family.

This breaks honest multi-tab apps: two tabs refresh at once, the second presents a used token, and the user is logged
out. Refresh in one place: the BFF with a per-session lock, or the Web Locks API if tokens must live in the browser. A
provider's grace period of a few seconds also helps, but weakens detection slightly.

## CSRF: the price of cookies

Cookies are also sent on requests that another site triggers. Defend in layers:

1. **`SameSite=Lax`** keeps the cookie off cross-site POST, `fetch` and iframe requests. It is still sent on top-level
   GET navigation, so **GET must never change state**.
2. **Check `Origin`, or `Sec-Fetch-Site`**, on every state-changing request, and reject other origins.
3. **Require a custom header or a JSON content type.** A cross-site form cannot send either, and cross-origin `fetch`
   needs a preflight that you refuse.

`SameSite` works on the *site*, the registrable domain. A hacked `blog.example.com` is the same site as
`app.example.com`. Layer 2 covers that case.

## Real-time connections

`EventSource` and browser `WebSocket` cannot set an `Authorization` header, which pushes people towards `?token=…` in
the URL and in access logs. A same-site cookie avoids that.

- **SSE**: cookies work, and CORS prevents other origins from reading the stream.
- **WebSocket handshakes are not covered by CORS.** Another origin may open one, with the cookie if `SameSite` allows
  it. Check `Origin` during the handshake.
- **If you need a token in the URL**, use a ticket: single use, valid for about 30 seconds, exchanged at connect time.

**A connection outlives the check that opened it.** A stream authorized at 09:00 still delivers at 17:00 to someone
removed at 09:05. Publish revocation events that make the gateway close the connections, and re-check every few
minutes, because events get lost.

## SSO, logout, passkeys and step-up

**Single sign-on** falls out of the redirect: the identity provider has its own session, so a second app's redirect
returns without a prompt.

**Logout is where multi-app designs get hard**: this app, the other apps and the provider each have a session. Decide
what the button means:

| Meaning | How | Cost |
| --- | --- | --- |
| This app only | Delete the local session | The next "Sign in" may log straight back in |
| Everywhere | Local delete, the provider's logout, and **back-channel logout** calls to each app's server | Every app needs an endpoint and a session mapping |

Front-channel logout depends on third-party cookies, which browsers increasingly block, so prefer the back channel.

**Passkeys** (WebAuthn) replace the shared secret with a key pair. The browser signs only for the origin that
registered it, which resists phishing, unlike one-time codes. The design work is in **recovery**: if an email link can
reset a lost passkey, your real security is the mailbox.

**Step-up authentication** asks again before a dangerous action. Store `authenticatedAt` and the method in the
session, and require, for example, a passkey within the last 5 minutes to delete a workspace. On a `403` with a
`step_up_required` code, the client opens the prompt, then replays the request.

**Service-to-service.** A network location is not authentication. Give each workload an identity through mTLS or
short-lived signed tokens with an audience, and forward the *user's* identity separately. The receiver checks both.

::: tip 🌉 Frontend bridge
An access token is a cached authorization decision with a TTL, and there is no `invalidateQueries` for a value already
handed out. Choose token lifetimes the way you choose `staleTime`: how wrong may this be, and for how long?
:::

::: info 📌 Corkboard
Corkboard uses a server-side session in an `HttpOnly` cookie, issued by the BFF after an OIDC login. `POST /ops`
requires a JSON body and a matching `Origin`. The SSE stream authenticates with the same cookie. Removing a member
publishes a revocation event through Redis, gateways close that member's streams, and a re-check every 5 minutes
catches lost events.

Offline edits may arrive up to 7 days late, after the session has expired. The user logs in again, and each op is
authorized **at sync time**. The outbox is bound to a user id, so another person on that device cannot submit it.
:::

## Choosing

| Option | Choose it when | Avoid it when |
| --- | --- | --- |
| Session cookie, same-site backend | The default: you own client and backend | Third parties or native apps call the API directly |
| BFF in front of token-based APIs | An SPA uses an identity provider and several APIs | One monolith serves both: it is a BFF |
| Short-lived JWTs between services | Many internal services, no shared session store | You would send them to browsers as long-lived sessions |
| Hosted identity provider | MFA, SSO and recovery are not your product | Residency or cost rules it out; then self-host a mature one |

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
    { from: 'web', to: 'bff', label: 'GET /login', say: 'Login starts with a navigation.' },
    { from: 'bff', to: 'web', label: '302 + state, PKCE hash', kind: 'res', say: 'The BFF keeps a state value and a PKCE secret, and redirects with the secret\'s hash.' },
    { from: 'web', to: 'idp', label: 'passkey login', say: 'Corkboard never sees a credential.' },
    { from: 'idp', to: 'web', label: '302 with one-time code', kind: 'res', say: 'A short-lived code in a URL is acceptable, a token would not be.' },
    { from: 'web', to: 'bff', label: 'GET /callback', say: 'The BFF checks that the state belongs to this browser.' },
    { from: 'bff', to: 'idp', label: 'code + PKCE secret', say: 'The BFF proves it started this login. The tokens stay on the server.' },
    { from: 'bff', to: 'web', label: 'Set-Cookie: HttpOnly', kind: 'res', say: 'The BFF stores the tokens under a hash of a fresh session id. The browser gets the id in a cookie that script cannot read.' },
    { from: 'bff', to: 'store', label: 'delete all for user', say: 'The laptop is stolen. An administrator revokes every session of that user and closes open streams.' },
    { from: 'web', to: 'bff', label: 'GET /boards', say: 'The thief opens the app.' },
    { from: 'bff', to: 'web', label: '401', kind: 'error', say: 'The cookie now refers to nothing.' },
  ]"
/>

## 🎬 Watch

<VideoEmbed id="996OiexHze0" title="OAuth 2.0 and OpenID Connect (in plain English)" author="OktaDev" />

<VideoEmbed id="UBUNrFtufWo" title="Session vs Token Authentication in 100 Seconds" author="Fireship" />

## Common pitfalls

::: warning Using the ID token as an API credential
The ID token is meant for the *client*. APIs accept access tokens and must check issuer, audience, expiry and a pinned
set of algorithms.
:::

::: warning A denylist checked by nobody
If every service checks the list on every request, you have built a session store. If not, you have no revocation.
Choose short lifetimes or sessions instead.
:::

::: warning Refreshing from every tab
Rotation plus several tabs equals random logouts. Give the refresh one owner.
:::

## Quiz

<Quiz :questions="[
  { q: 'An SPA talks to three internal APIs that accept JWTs. Where should the browser credential live?', options: ['In localStorage, for 24 hours', 'In a readable cookie', 'In an HttpOnly BFF session cookie', 'In the URL fragment'], answer: 2, explain: 'Injected script then has nothing to export.' },
  { q: 'Used refresh token R1 appears again, long after R2 was issued. What should the server do?', options: ['Revoke the token family and require login', 'Issue R3 to both and log a warning', 'Ignore the request and keep R2 valid', 'Extend the lifetime of R1'], answer: 0, explain: 'You cannot tell which holder is legitimate.' },
  { q: 'SameSite=Lax is set. Which endpoint is still exposed to a cross-site attack?', options: ['POST /ops with a JSON body', 'DELETE /boards/1 called by fetch', 'POST /logout from a hidden form', 'GET /boards/1/archive, which archives'], answer: 3, explain: 'Lax cookies are sent on top-level GET navigation.' },
  { q: 'Which argument for JWTs is strongest?', options: ['Sessions cannot handle 2,000 requests a second', 'JWTs are encrypted, so claims stay private', 'Services verify callers without a shared store', 'JWTs can be revoked faster'], answer: 2, explain: 'Lookups are cheap at that rate, common JWTs are not encrypted, and revocation is their weak point.' },
]" />

## Key takeaways

- Choose by revocation first: a session can be deleted, a token must expire.
- For web apps, default to an opaque session in a `__Host-`, `HttpOnly`, `SameSite` cookie, with a BFF in front of token-based APIs.
- Use the code flow with PKCE, and protect cookies with `SameSite`, an `Origin` check, and no state changes on GET.
- Long-lived connections need their own revocation.
