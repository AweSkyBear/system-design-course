# Threat modeling a web system

> After this lesson you can draw a feature's trust boundaries, find and rank its threats in under an hour, and turn the important ones into acceptance criteria.

## Why it matters

A teammate opens a pull request: paste a URL into a Corkboard note and it becomes a rich preview with a title and an
image. The diff is tidy. It adds one endpoint, `POST /link-previews`, which fetches the URL on the server because CORS
blocks the browser from doing it.

That endpoint lets any signed-in user make your server send a request to any address, from inside your network. It can
reach the cloud metadata service, an internal admin tool, or a database console that has no password because "it is
not on the internet". The page title it returns is text written by a stranger, which your UI will render.

No linter flags this. Code review may miss it, because every line is correct. The problem is visible in one place: a
diagram with an arrow going from your private network to a URL chosen by a user. Threat modeling is the habit of
drawing that arrow before the code exists.

## Four questions and a diagram

A threat model answers four questions, a framing popularized by Adam Shostack: what are we working on, what can go
wrong, what are we going to do about it, and did we do a good job?

For the first, draw a **data-flow diagram**: processes, data stores, external parties, and the flows between them.
Then mark the **trust boundaries**, the lines where data passes from something you control less to something you
control more. Most threats live on those lines.

<ArchDiagram
  title="Corkboard data flows and trust boundaries"
  :nodes="[
    { id: 'other', label: 'Third-party JS', icon: '🧩', col: 1, row: 1, kind: 'external', note: 'Analytics, support chat, tag manager. It runs in your origin with your users\' authority. Boundary: code you did not review.' },
    { id: 'web', label: 'Browser SPA', icon: '🌐', col: 2.5, row: 1, kind: 'client', note: 'Runs on a machine the user controls. Every check here is a courtesy to honest users, never a control.' },
    { id: 'bff', label: 'BFF + API', icon: '🖥️', col: 2.5, row: 2.5, kind: 'service', note: 'The main trust boundary. Authentication, authorization and validation all happen here, on every request.' },
    { id: 'db', label: 'PostgreSQL', icon: '🐘', col: 1, row: 4, kind: 'data', note: 'Boards, ops and sessions. Trusts whoever holds the connection string, so the API is its only client.' },
    { id: 'blob', label: 'Object storage', icon: '🗄️', col: 2.5, row: 4, kind: 'data', note: 'User-uploaded files. Serve them from a separate domain, so a malicious HTML or SVG file does not run in your origin.' },
    { id: 'fetcher', label: 'Preview fetcher', icon: '🔗', col: 4, row: 2.5, kind: 'service', note: 'Requests URLs chosen by users. It lives in its own network segment with no route to internal services.' },
    { id: 'sites', label: 'Any website', icon: '🌍', col: 4, row: 4, kind: 'external', note: 'Fully hostile. Its responses can be huge, slow, malicious, or a redirect to an internal address.' },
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
user-chosen URLs. The last two are the ones teams forget to draw.

## STRIDE: a prompt list for what can go wrong

STRIDE is a mnemonic from Microsoft. Use it as a checklist against each arrow, not as a form to fill in.

| Threat | Question to ask | On Corkboard | Main defence |
| --- | --- | --- | --- |
| **S**poofing | Can someone act as another user or service? | Stolen session cookie; forged `userId` in an op | `HttpOnly` session; take the author from the session, never from the body |
| **T**ampering | Can data be changed by the wrong party? | Editing a note on a board you can only view | Authorize each op against its board |
| **R**epudiation | Can someone deny doing it? | "I never deleted that board" | Ops log with actor, time and op id; audit log for admin actions |
| **I**nformation disclosure | Can data leak? | Guessing board ids; a private board's title in a link preview | Authorization on reads; `404` for hidden boards |
| **D**enial of service | Can one party exhaust something? | One client sends 1,000 ops a second; a 5 GB preview target | Per-user limits, size caps, timeouts |
| **E**levation of privilege | Can someone gain rights? | A viewer invites themselves as an owner | Check the right to *grant* a role, not only to call the endpoint |

One pass over six arrows with six prompts gives 36 questions. Most are answered in seconds ("SQL is parameterized,
next"). You are looking for the five that make the room go quiet.

## Ranking: spend effort where it counts

Score impact and likelihood from 1 to 3 and multiply. The numbers are crude on purpose, because the useful output is
the argument about why something is a 3.

| Threat | Impact | Likelihood | Score | Decision |
| --- | --- | --- | --- | --- |
| Preview fetcher reaches internal services | 3 | 3 | 9 | Block the launch until fixed |
| Stored XSS through a note or preview title | 3 | 2 | 6 | Fix now, add CSP as a second layer |
| Viewer edits through the ops endpoint | 2 | 3 | 6 | Fix now, add a test per role |
| Compromised analytics script | 3 | 1 | 3 | Reduce: remove it from the board view |

Each threat ends in one of four ways: **fix** it, **reduce** it, **transfer** it (a payment provider holds the card
numbers), or **accept** it with a name and a date. An accepted risk is a decision. An unwritten one is an accident.

## The browser is an untrusted client

The browser has two separate trust problems, and mixing them up causes bad designs.

**You cannot trust the user's browser.** Anyone can open DevTools or replay a request with `curl`. Disabled buttons,
client validation and hidden routes improve the experience and protect nothing.

**The user cannot fully trust your page either.** With **XSS**, an attacker's script runs in your origin with the
user's session. It can read everything on screen, call any API the user can call, and change what the user sees.
`HttpOnly` cookies stop it from *stealing* the session, but not from *using* it while the tab is open. Treat XSS as
total compromise of that client, and layer the defences:

1. **Output encoding by default.** Your framework escapes text. The holes are the escape hatches:
   `dangerouslySetInnerHTML`, `v-html`, `javascript:` URLs in `href`, and Markdown renderers that allow HTML. If you
   must render user HTML, sanitize it with a maintained library such as DOMPurify.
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
   named policy are accepted, so the code you must review shrinks from the whole app to that policy. Treat it as a
   strong extra layer: all major engines support it since February 2026, but keep sanitizing for older browsers that
   ignore it.

Ship CSP with `Content-Security-Policy-Report-Only` first and read the reports for a week or two. A policy that breaks
checkout gets removed and never comes back.

## Supply chain: code you run but did not write

Your bundle is mostly other people's code, and it executes in two valuable places: the user's browser and your CI,
where the deploy credentials are.

| Risk | Control | Limit of the control |
| --- | --- | --- |
| A dependency release turns malicious | Lockfile with `npm ci`; delay updates by some days | You still install it eventually, so review updates in small batches |
| Install scripts run in CI | `--ignore-scripts` with an allowlist; no deploy secrets in the install job | A few packages need their scripts |
| A CDN-hosted script is changed | Subresource Integrity: `integrity="sha384-…" crossorigin` | Fails for scripts that change by design, such as tag managers |
| A tag manager injects anything | Keep it off sensitive pages; sandboxed iframe on another origin | Marketing will need a process, not only a refusal |

The architectural question is which pages load third-party scripts at all. A login page, a payment page and a private
board have no reason to run an A/B testing script. Removing it is free and stronger than any policy.

## SSRF: when your server fetches a user's URL

Link previews, webhooks, "import from URL" and PDF renderers share one threat: **server-side request forgery**. The
attacker picks the URL and your server lends its network position.

A string check such as "reject `localhost`" fails. A public hostname can resolve to a private address. A harmless URL
can redirect to an internal one. DNS can return a safe address for your check and a private one for the connection.
Design it in layers:

- **Isolate first.** Run the fetcher with no route to internal networks and no cloud role worth stealing. This one
  holds even when the code has a bug.
- **Resolve, check, then connect to that same address.** Reject private, loopback and link-local ranges for IPv4 and
  IPv6, and repeat for every redirect.
- **Bound everything.** `http` and `https` only, about 5 seconds, about 1 MB, 3 redirects, no cookies.
- **Treat the result as hostile.** Store plain text, and proxy images through your own service, so that viewers' IP
  addresses do not leak to the site.

::: tip 🌉 Frontend bridge
CORS has trained you to see cross-origin fetches as something the platform guards. On a server there is no same-origin
policy: `fetch(userUrl)` is unrestricted and runs inside the firewall. Moving a request from browser to server "to
avoid CORS" removes a security control. Ask what replaces it.
:::

## From threats to acceptance criteria

A threat model that ends as a wiki page changes nothing. Convert each decision into something a test or a reviewer can
check, inside the ticket:

> - `POST /link-previews` for a hostname that resolves to `10.0.0.5` returns `422` and opens no connection.
> - The same holds when a public URL redirects there.
> - A page title containing `<img onerror=…>` appears as literal text.
> - A viewer who posts an op receives `403`, and the board's `seq` does not change.
> - A user can create at most 30 previews a minute.

These are ordinary requirements. They get estimates, tests and owners like any other.

**The lightweight process**, for a feature and not a whole product: 45 minutes with the author, one backend and one
frontend developer. Spend 10 minutes on the diagram, 20 on STRIDE across the new arrows only, 10 on ranking and 5 on
writing criteria. Do it when a feature adds an arrow: a new endpoint, a new external party, a new kind of data, or a
new role. A colour change needs no threat model.

::: info 📌 Corkboard
Link previews get their own fetcher service in an isolated network segment, called by the API through a queue. A
preview that takes 2 seconds is fine, because the note itself was echoed locally in under 50 ms. Uploaded images are
served from a separate domain. The board view loads no third-party scripts at all; analytics events go through the
BFF. The marketing pages may use a tag manager, and they live on a different origin from the app.
:::

## Choosing

| Approach | Choose it when | Avoid it when |
| --- | --- | --- |
| 45-minute STRIDE per feature | A change adds an arrow, a role or a data type | The change stays inside an already modeled boundary |
| Full-system model | New product, major re-architecture, before an external audit | As a gate for every release: it becomes theatre |
| Checklist in the PR template | Recurring small risks: authz test, no raw HTML, limits | It is the only activity; checklists do not find new threats |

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
    { from: 'user', to: 'api', label: 'preview evil.example', say: 'A signed-in user asks for a preview of a perfectly public address.' },
    { from: 'api', to: 'api', label: 'session, role, rate limit', say: 'The API checks who is asking, whether they can edit this board, and whether they are under thirty previews a minute.' },
    { from: 'api', to: 'fetch', label: 'job: url', kind: 'event', say: 'It does not fetch anything itself. It hands the address to a fetcher that has no route to internal systems.' },
    { from: 'fetch', to: 'fetch', label: 'resolve, check address', say: 'The fetcher resolves the name, sees a public address, and pins the connection to it.' },
    { from: 'fetch', to: 'site', label: 'GET /', say: 'So the first request goes out, with no cookies, a five second timeout and a one megabyte cap.' },
    { from: 'site', to: 'fetch', label: '302 to 10.0.0.5', kind: 'res', say: 'The site answers with a redirect to a private address. This is the actual attack.' },
    { from: 'fetch', to: 'fetch', label: 'check again: private', kind: 'error', say: 'Every hop is checked like the first one. This address is private, so the fetcher stops.' },
    { label: 'Even with a bug here, no route exists', over: ['api', 'fetch'], say: 'If that check had a bug, the network would still refuse. Two independent layers have to fail.' },
    { from: 'fetch', to: 'api', label: 'preview refused', kind: 'event', say: 'The result is a refusal, and it is logged with the user id.' },
    { from: 'api', to: 'user', label: 'note without preview', kind: 'res', say: 'The user sees a plain link. The message does not reveal what lives at the internal address.' },
  ]"
/>

## 🎬 Watch

<VideoEmbed id="4YOpILi9Oxs" title="7 Security risks you should never take as a developer" author="Fireship" />

## Common pitfalls

::: warning Modeling only your own boxes
The dangerous arrows often involve parties you did not draw: the tag manager, the CI system, the email provider that
receives password reset links. If it runs code or sees data, it belongs on the diagram.
:::

::: warning A CSP with `unsafe-inline`
`script-src 'self' 'unsafe-inline'` allows the most common injection to run. It looks like protection in a scanner and
offers very little. Move to nonces or hashes, in report-only mode first.
:::

::: warning Trusting identity fields from the request body
If an op contains `authorId` and the server stores it, anyone can write as anyone. The server derives identity from
the session. The body describes intent, never authority.
:::

## Quiz

<Quiz :questions="[
  { q: 'You have one hour to threat model a new import-from-URL feature. Where do you look first?', options: ['The arrow from your server to an address the user chooses', 'The styling and copy of the import form in the client', 'The hashing algorithm used for stored user passwords', 'The arrow between the API and its existing database'], answer: 0, explain: 'New arrows that cross a trust boundary carry the new risk. The database arrow already existed and was modeled before.' },
  { q: 'Session cookies are HttpOnly. What can an XSS payload still do?', options: ['Nothing useful, since it cannot read the cookie', 'Copy the session id and use it from another machine', 'Act as the user from inside the open tab', 'Only change how the current page looks'], answer: 2, explain: 'Requests from the page carry the cookie automatically. HttpOnly prevents theft of the credential, not its use.' },
  { q: 'Which control best limits an SSRF bug that nobody has found yet?', options: ['A regular expression that rejects the word localhost', 'Running the fetcher where internal networks are unreachable', 'Asking users to confirm that the URL is safe to open', 'Fetching the URL from the main API with a timeout'], answer: 1, explain: 'Network isolation holds even when the address check is wrong. String checks fail against DNS and redirects.' },
  { q: 'Your app shell is static HTML cached on a CDN for an hour. Which CSP approach fits?', options: ['A nonce written into the file at build time', 'No policy, since static pages cannot be injected', 'An allowlist that contains every public CDN host', 'Hashes of the inline scripts that the build produces'], answer: 3, explain: 'A nonce must be fresh per response, so a cached one is predictable. Hashes work with static HTML.' },
]" />

## Key takeaways

- Draw the data flows, mark the trust boundaries, and spend your time on the arrows that cross them.
- STRIDE is a prompt list. The value is in ranking and in the decisions, including the written "we accept this".
- XSS means the client is lost. Encode by default, add a nonce-based or hash-based CSP, and shrink the reviewable surface with Trusted Types.
- Third-party scripts run with your users' authority. The strongest control is not loading them on sensitive pages.
- When a server fetches a user's URL, isolate it on the network first and check addresses second.
- A threat model is finished when its decisions are acceptance criteria with tests.
