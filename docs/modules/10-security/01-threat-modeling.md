# Threat modeling a web system

> After this lesson you can draw a feature's trust boundaries, find and rank its threats in under an hour, and turn the important ones into acceptance criteria.

## Why it matters

A teammate opens a pull request: a URL pasted into a Corkboard note becomes a preview with a title and an image. The
new endpoint, `POST /link-previews`, fetches the URL on the server because CORS blocks the browser.

That endpoint lets any signed-in user make your server request any address from inside your network. It can reach the
cloud metadata service, an internal admin tool, or a database console without a password. The page title it returns is
a stranger's text, which your UI will render.

No linter flags this, and code review may miss it, because every line is correct. A diagram shows it, as an arrow from
your private network to a URL chosen by a user. Threat modeling is the habit of drawing that arrow before the code
exists.

## Four questions and a diagram

A threat model answers four questions, popularized by Adam Shostack: what are we working on, what can go wrong, what
are we going to do about it, and did we do a good job?

For the first, draw a **data-flow diagram**: processes, data stores, external parties, and the flows between them.
Then mark the **trust boundaries**, where data passes from something you control less to something you control more.
Most threats live there.

<ArchDiagram
  title="Corkboard data flows and trust boundaries"
  :nodes="[
    { id: 'other', label: 'Third-party JS', icon: '🧩', col: 1, row: 1, kind: 'external', note: 'Analytics, support chat, tag manager. It runs in your origin with your users\' authority.' },
    { id: 'web', label: 'Browser SPA', icon: '🌐', col: 2.5, row: 1, kind: 'client', note: 'Runs on a machine the user controls. A check here is never a control.' },
    { id: 'bff', label: 'BFF + API', icon: '🖥️', col: 2.5, row: 2.5, kind: 'service', note: 'The main trust boundary. Authenticates, authorizes and validates every request.' },
    { id: 'db', label: 'PostgreSQL', icon: '🐘', col: 1, row: 4, kind: 'data', note: 'Trusts whoever holds the connection string, so the API is its only client.' },
    { id: 'blob', label: 'Object storage', icon: '🗄️', col: 2.5, row: 4, kind: 'data', note: 'User-uploaded files. Served from a separate domain, so a malicious HTML or SVG file does not run in your origin.' },
    { id: 'fetcher', label: 'Preview fetcher', icon: '🔗', col: 4, row: 2.5, kind: 'service', note: 'Requests URLs chosen by users, from a network segment with no route to internal services.' },
    { id: 'sites', label: 'Any website', icon: '🌍', col: 4, row: 4, kind: 'external', note: 'Hostile. Responses can be huge, slow, malicious, or a redirect to an internal address.' },
  ]"
  :edges="[
    { from: 'other', to: 'web', label: 'script' },
    { from: 'web', to: 'bff', label: 'ops, cookie' },
    { from: 'bff', to: 'db', label: 'SQL' },
    { from: 'bff', to: 'blob', label: 'signed URLs' },
    { from: 'bff', to: 'fetcher', label: 'user URL' },
    { from: 'fetcher', to: 'sites', label: 'GET' },
  ]"
/>

Three boundaries deserve most of your time: browser to API, third-party script to your page, and your network to
user-chosen URLs.

## STRIDE: a prompt list for what can go wrong

STRIDE is a mnemonic from Microsoft. Hold it against each arrow.

| Threat | Question to ask | On Corkboard | Main defence |
| --- | --- | --- | --- |
| **S**poofing | Can someone act as another user or service? | Stolen session cookie; forged `userId` in an op | `HttpOnly` session; take the author from the session, never from the body |
| **T**ampering | Can data be changed by the wrong party? | Editing a note on a board you can only view | Authorize each op against its board |
| **R**epudiation | Can someone deny doing it? | "I never deleted that board" | Ops log with actor, time and op id; audit log for admin actions |
| **I**nformation disclosure | Can data leak? | Guessing board ids; a private board's title in a link preview | Authorization on reads; `404` for hidden boards |
| **D**enial of service | Can one party exhaust something? | One client sends 1,000 ops a second; a 5 GB preview target | Per-user limits, size caps, timeouts |
| **E**levation of privilege | Can someone gain rights? | A viewer invites themselves as an owner | Check the right to *grant* a role, not only to call the endpoint |

Six arrows and six prompts give 36 questions. You are looking for the few that are not answered in seconds.

## Ranking: spend effort where it counts

Score impact and likelihood from 1 to 3 and multiply. The numbers are crude; the useful output is the argument about
why something is a 3.

| Threat | Impact | Likelihood | Score | Decision |
| --- | --- | --- | --- | --- |
| Preview fetcher reaches internal services | 3 | 3 | 9 | Block the launch until fixed |
| Stored XSS through a note or preview title | 3 | 2 | 6 | Fix now, add CSP as a second layer |
| Compromised analytics script | 3 | 1 | 3 | Reduce: keep it off the board view |

Each threat ends in one of four ways: **fix** it, **reduce** it, **transfer** it (a payment provider holds the card
numbers), or **accept** it in writing, with a name and a date.

## The browser is an untrusted client

The browser has two separate trust problems.

**You cannot trust the user's browser.** Anyone can replay a request with `curl`, so disabled buttons, client
validation and hidden routes protect nothing.

**The user cannot fully trust your page either.** With **XSS**, an attacker's script runs in your origin and can read
the screen, call any API the user can call, and change what the user sees. `HttpOnly` cookies stop it from *stealing*
the session, but not from *using* it while the tab is open. Treat XSS as total compromise of that client, and layer
the defences:

1. **Output encoding by default.** Your framework escapes text. The holes are `dangerouslySetInnerHTML`, `v-html`,
   `javascript:` URLs in `href`, and Markdown renderers that allow HTML. If you must render user HTML, sanitize it
   with a maintained library such as DOMPurify.
2. **Content Security Policy.** Assume an injection will happen, and stop it from executing:

```http
Content-Security-Policy:
  script-src 'nonce-R4nd0mPerResponse' 'strict-dynamic';
  object-src 'none'; base-uri 'none'; frame-ancestors 'none';
  require-trusted-types-for 'script'
```

The **nonce** is a fresh random value per response, and only script tags carrying it run. **`strict-dynamic`** lets
those trusted scripts load others, which bundlers need, and makes browsers ignore host allowlists, which attackers
often bypass through a permitted CDN. A per-response nonce requires dynamic HTML. For a static shell on a CDN, use
hashes of the inline scripts instead.

3. **Trusted Types.** The last directive makes sinks such as `innerHTML` throw on plain strings. Only values from a
   named policy are accepted, so the code to review shrinks to that policy. Treat it as a strong extra layer: all
   major engines support it since February 2026, but keep sanitizing for older browsers that ignore it.

Ship CSP with `Content-Security-Policy-Report-Only` first and read the reports for a week or two.

## Supply chain: code you run but did not write

Your bundle is mostly other people's code. It runs in the user's browser and in your CI, where the deploy credentials
are.

| Risk | Control | Limit of the control |
| --- | --- | --- |
| A dependency turns malicious | Lockfile with `npm ci`; delay updates by some days | You still install it eventually |
| Install scripts run in CI | `--ignore-scripts` with an allowlist; no deploy secrets in the install job | A few packages need them |
| A CDN-hosted script is changed | Subresource Integrity: `integrity="sha384-…" crossorigin` | Fails for scripts that change by design |
| A tag manager injects anything | Keep it off sensitive pages; sandboxed iframe on another origin | Marketing will need a process |

Ask first which pages need third-party scripts at all. A login page, a payment page and a private board need no A/B
testing script. Removing it is stronger than any policy.

## SSRF: when your server fetches a user's URL

Link previews, webhooks, "import from URL" and PDF renderers share one threat, **server-side request forgery**: the
attacker picks the URL and your server lends its network position.

A string check such as "reject `localhost`" fails. A public hostname can resolve to a private address, a harmless URL
can redirect to an internal one, and DNS can return a safe address for your check and a private one for the
connection. Design it in layers:

- **Isolate first.** Run the fetcher with no route to internal networks and no cloud role worth stealing. This holds
  even when the code has a bug.
- **Resolve, check, then connect to that same address.** Reject private, loopback and link-local ranges for IPv4 and
  IPv6, and repeat for every redirect.
- **Bound everything.** `http` and `https` only, about 5 seconds, about 1 MB, 3 redirects, no cookies.
- **Treat the result as hostile.** Store plain text, and proxy images, so that viewers' IP addresses do not leak to
  the site.

::: tip 🌉 Frontend bridge
CORS has trained you to expect the platform to guard cross-origin fetches. A server has no same-origin policy:
`fetch(userUrl)` is unrestricted and runs inside the firewall. Moving a request to the server "to avoid CORS" removes
a security control. Ask what replaces it.
:::

## From threats to acceptance criteria

Convert each decision into something a test or a reviewer can check, inside the ticket:

> - `POST /link-previews` for a hostname that resolves to `10.0.0.5` returns `422` and opens no connection.
> - The same holds when a public URL redirects there.
> - A page title containing `<img onerror=…>` appears as literal text.
> - A viewer who posts an op receives `403`, and the board's `seq` does not change.
> - A user can create at most 30 previews a minute.

**The lightweight process**, for one feature: 45 minutes with the author, one backend and one frontend developer.
Spend 10 minutes on the diagram, 20 on STRIDE across the new arrows only, 10 on ranking and 5 on criteria.

::: info 📌 Corkboard
Link previews get their own fetcher service in an isolated network segment, called by the API through a queue. A
2-second preview is fine, because the note was echoed locally in under 50 ms. The board view loads no third-party
scripts; analytics events go through the BFF. The marketing pages may use a tag manager, on a different origin from
the app.
:::

## Choosing

| Approach | Choose it when | Avoid it when |
| --- | --- | --- |
| 45-minute STRIDE per feature | A change adds an endpoint, an external party, a role or a kind of data | The change stays inside an already modeled boundary |
| Full-system model | New product, major re-architecture, external audit | As a gate for every release |
| Checklist in the PR template | Small recurring risks: authz test, no raw HTML | It is the only activity: checklists find no new threats |

## ▶ Walkthrough

<SequencePlayer
  title="A link preview that turns hostile, and is contained"
  :actors="[
    { id: 'user', label: 'Attacker', icon: '🕵️' },
    { id: 'api', label: 'API', icon: '🖥️' },
    { id: 'fetch', label: 'Fetcher', icon: '🔗' },
    { id: 'site', label: 'Public site', icon: '🌍' },
  ]"
  :steps="[
    { from: 'user', to: 'api', label: 'preview evil.example', say: 'A signed-in user pastes a public address.' },
    { from: 'api', to: 'api', label: 'session, role, rate limit', say: 'The API checks the session, edit rights and the limit of thirty previews a minute.' },
    { from: 'api', to: 'fetch', label: 'job: url', kind: 'event', say: 'It hands the address to a fetcher that has no route to internal systems.' },
    { from: 'fetch', to: 'site', label: 'GET /', say: 'The address is public, so the fetcher pins the connection to it and sends the request with no cookies, a five second timeout and a one megabyte cap.' },
    { from: 'site', to: 'fetch', label: '302 to 10.0.0.5', kind: 'res', say: 'The site redirects to a private address. This is the actual attack.' },
    { from: 'fetch', to: 'fetch', label: 'check again: private', kind: 'error', say: 'Every hop is checked. This address is private, so the fetcher stops. If the check had a bug, the network would still refuse.' },
    { from: 'api', to: 'user', label: 'note without preview', kind: 'res', say: 'The refusal is logged. The user sees a plain link, and nothing about the internal address.' },
  ]"
/>

## 🎬 Watch

<VideoEmbed id="4YOpILi9Oxs" title="7 Security risks you should never take as a developer" author="Fireship" />

## Common pitfalls

::: warning Modeling only your own boxes
Draw every party that runs code or sees data: the tag manager, the CI system, the email provider that receives
password reset links.
:::

::: warning A CSP with `unsafe-inline`
It allows the most common injection to run, so it offers very little. Move to nonces or hashes.
:::

::: warning Trusting identity fields from the request body
If the server stores an `authorId` from the op, anyone can write as anyone. Derive identity from the session.
:::

## Quiz

<Quiz :questions="[
  { q: 'Where do you look first when you model an import-from-URL feature?', options: ['The arrow from your server to a user-chosen address', 'The input form for the URL in the client', 'The hashing algorithm for stored passwords', 'The arrow between the API and its database'], answer: 0, explain: 'The database arrow already existed. New arrows across a trust boundary carry the new risk.' },
  { q: 'Session cookies are HttpOnly. What can an XSS payload still do?', options: ['Nothing, since it cannot read the cookie', 'Reuse the session id on another machine', 'Act as the user from the open tab', 'Only change how the page looks'], answer: 2, explain: 'HttpOnly prevents theft of the credential, not its use.' },
  { q: 'Which control best limits an SSRF bug that nobody has found yet?', options: ['A regular expression that rejects localhost', 'A fetcher that cannot reach internal networks', 'Asking users to confirm that the URL is safe', 'Fetching from the main API with a timeout'], answer: 1, explain: 'String checks fail against DNS and redirects. Isolation holds even then.' },
  { q: 'Your app shell is static HTML cached on a CDN for an hour. Which CSP approach fits?', options: ['A nonce written in at build time', 'No policy, since the page is static', 'An allowlist of public CDN hosts', 'Hashes of the inline scripts'], answer: 3, explain: 'A nonce must be fresh per response. Hashes work with static HTML.' },
]" />

## Key takeaways

- Draw the data flows and spend your time on arrows that cross a trust boundary.
- XSS means the client is lost. Encode by default, then add a nonce-based or hash-based CSP and Trusted Types.
- When a server fetches a user's URL, isolate it first and check addresses second.
- A threat model is finished when its decisions are tested acceptance criteria.
