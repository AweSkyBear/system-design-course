# Design a URL shortener

> After this lesson you can choose a key scheme using collision arithmetic, keep a redirect fast while counting clicks, and explain what a 301 costs you.

## Why it matters

The URL shortener is the "hello world" of system design prompts, which makes it easy to answer badly. The happy path
fits in twenty lines. The interesting questions sit next to it: how long must a key be, what happens on a collision,
why would you give up browser caching on purpose, and how do you stop your domain from becoming a phishing tool?

The same questions appear in invitation links, share links and QR codes on printed material, where a wrong decision
cannot be recalled.

::: tip Try it first
**Prompt:** design a service that turns long URLs into short ones, redirects visitors, and shows click statistics to
the link's owner. Set a timer for 20 minutes. Get to numbers, a key scheme and a redirect path. Then read on.
:::

## 1. Clarify scope

| Question | Assumption here |
| --- | --- |
| Who creates links? | Signed-in users and API clients |
| Custom aliases? | Yes, `sho.rt/spring-sale` |
| Can a destination change? | Yes, by the owner. Printed QR codes make this valuable |
| Do links expire? | Optional expiry. Links never move to another owner |
| How fresh are statistics? | Within a minute. Approximate is fine, not for billing |
| What matters most? | Redirect availability, then redirect latency |

Out of scope: link-in-bio pages, A/B routing and billing.

The third row already decides something large. If destinations can change, browsers must not remember redirects
forever.

## 2. Set the numbers

Assume 100 million new links a month, and 100 redirects for each link created.

| Quantity | Arithmetic | Result |
| --- | --- | --- |
| Creates, average | 100 M ÷ (30 × 86,400 = 2.59 M s) | ≈ 39/s |
| Creates, peak | × 5 | ≈ 190/s |
| Redirects, average | 39 × 100 | ≈ 3,900/s |
| Redirects, peak | × 5 | ≈ 19,300/s |
| Links after 5 years | 100 M × 60 | 6 billion |
| Link storage | 6 B × 500 bytes | 3 TB, or 9 TB with 3 copies |
| Click events | 10 B a month × 100 bytes | 1 TB a month |

Three conclusions. Writes are trivial. Reads are a simple key lookup at a moderate rate. And the click data outgrows
the links: in 5 years, 60 TB of raw events against 3 TB of links. This is a small lookup service with an analytics
pipeline attached.

Latency goal: under 50 ms at the server for p99, because a redirect delays another site's page load.

## 3. Define the contract

```http
POST /links
Idempotency-Key: 6f0c…
{ "url": "https://example.com/very/long", "alias": "spring-sale", "expiresAt": null }

201 Created
{ "code": "spring-sale", "shortUrl": "https://sho.rt/spring-sale" }

409 Conflict   { "error": "alias_taken" }
422            { "error": "url_not_allowed" }

GET /spring-sale        → 302 Location: https://example.com/very/long
GET /links/:code/stats?from=…&to=…&interval=hour
```

The idempotency key matters even here: a retry after a timeout must not create a second link that the user never sees.

```sql
CREATE TABLE links (
  code       text PRIMARY KEY,           -- the only lookup that must be fast
  url        text NOT NULL,
  owner_id   bigint NOT NULL,
  status     text NOT NULL DEFAULT 'active',   -- active | disabled | blocked
  expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
```

## 4. The simplest system that works

One API, one PostgreSQL, and an index lookup per redirect. It handles 3,900 primary-key reads a second on ordinary
hardware, so for the first year this may be the whole system. Generate a random code, insert it, and retry on a unique
violation.

The diagram grows from there. Each stage exists because something in the next section broke.

<ArchDiagram
  title="URL shortener, stage by stage"
  :nodes="[
    { id: 'v', label: 'Visitor', icon: '🌐', col: 2, row: 1, kind: 'client', note: 'Follows a link once and never sees our UI. Latency here is latency on the destination page.' },
    { id: 'edge', label: 'Edge redirect', icon: '🌍', col: 2, row: 2.2, at: 4, kind: 'edge', note: 'Runs the lookup near the visitor with a 60 second cache, and still emits a click event for every hit.' },
    { id: 'api', label: 'Redirect service', icon: '🖥️', col: 2, row: 3.4, kind: 'service', note: 'Stateless. Looks up a code and answers 302. Deployed separately from the dashboard, so it can stay up alone.' },
    { id: 'cache', label: 'Redis', icon: '🧠', col: 3.5, row: 3.4, at: 2, kind: 'data', note: 'Cache-aside for hot links, including short-lived entries for codes that do not exist.' },
    { id: 'db', label: 'Links DB', icon: '🐘', col: 1, row: 4.8, kind: 'data', note: 'Source of truth. One row per link, read by primary key. Read replicas later.' },
    { id: 'log', label: 'Click log', icon: '📬', col: 2.3, row: 4.8, at: 3, kind: 'async', note: 'Append-only log. Redirects do not wait for it.' },
    { id: 'agg', label: 'Aggregator', icon: '⚙️', col: 3.6, row: 4.8, at: 3, kind: 'service', note: 'Counts clicks per link and minute in memory, writes one row per link and window.' },
    { id: 'olap', label: 'Stats store', icon: '📊', col: 3.6, row: 6, at: 3, kind: 'data', note: 'Per-minute rollups kept for years. Raw events expire after 30 days.' },
  ]"
  :edges="[
    { from: 'v', to: 'api', label: 'GET /code', until: 3 },
    { from: 'v', to: 'edge', label: 'GET /code', at: 4 },
    { from: 'edge', to: 'api', label: 'on a miss', at: 4 },
    { from: 'api', to: 'db', label: 'by code' },
    { from: 'api', to: 'cache', label: 'GET', at: 2 },
    { from: 'api', to: 'log', label: 'click', kind: 'async', at: 3 },
    { from: 'log', to: 'agg', kind: 'async', at: 3 },
    { from: 'agg', to: 'olap', label: 'upsert', at: 3 },
  ]"
  :stages="[
    { title: 'One service, one table', say: 'Enough for thousands of redirects per second. A click counter column would be the first thing to hurt.' },
    { title: 'Cache the hot links', say: 'Traffic is heavily skewed, so a small cache takes most reads and absorbs a viral link.' },
    { title: 'Count clicks asynchronously', say: 'The redirect emits an event and returns. Counting happens later, in batches.' },
    { title: 'Answer from the edge', say: 'Lookups move close to visitors. The price is a delay of up to 60 seconds when an owner changes a destination.' },
  ]"
/>

## 5. What breaks first

1. **The click counter.** `UPDATE links SET clicks = clicks + 1` turns every read into a write. A viral link at 5,000
   clicks a second means 5,000 transactions a second queueing for one row lock. This fails long before storage does.
2. **One hot link.** A single code can take most of the traffic. Partitioning does not help, because one key lives on
   one node. Caching does: the value is tiny and rarely changes.
3. **Peak reads on the primary.** At 19,300/s, a 90% hit rate leaves about 1,900 reads a second.
4. **Abuse.** This breaks on day one, at any scale.

## 6. Deep dives

### Generating keys

A code of length *n* in base 62 (`0-9A-Za-z`) has 62ⁿ values:

| Length | Values | Share used by 6 billion links |
| --- | --- | --- |
| 6 | 56.8 billion | 10.6% |
| 7 | 3.52 trillion | 0.17% |
| 8 | 218 trillion | 0.003% |

**Random codes.** With 6 billion codes in use at length 7, the chance that a new one is taken is
6 × 10⁹ ÷ 3.52 × 10¹² = 0.17%, about 1 in 590. So collisions *will* happen: over the five years, roughly
n² ÷ 2N = 36 × 10¹⁸ ÷ 7.04 × 10¹² ≈ 5.1 million times. That is harmless if the primary key rejects duplicates and you
retry. Two failures in a row have a chance of 0.17%², about 3 in a million. A check with `SELECT` before `INSERT`
is not a substitute, because two requests can both see "free".

**Counter plus base 62.** Take the next number and encode it. No collisions, no retries. To avoid a round trip per
link, each instance leases a block of 10,000 ids. With 4 instances at 190/s, each uses about 48 a second and refills
every 3.5 minutes. A crash wastes at most 10,000 numbers out of trillions. The cost is that codes are **sequential**:
anyone can walk through every link and measure your growth. A keyed permutation of the number (a small block cipher)
hides the order.

**Hash of the URL**, cut to 7 characters. It has the same collision odds as random, with a more awkward retry. It also
gives the same URL the same code for everyone, so two owners would share one link and its statistics.

```ts
const ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'

export function randomCode(length = 7): string {
  let code = ''
  while (code.length < length) {
    for (const byte of crypto.getRandomValues(new Uint8Array(length * 2))) {
      // 248 = 4 × 62. Skipping 248–255 keeps every character equally likely.
      if (byte < 248 && code.length < length) code += ALPHABET[byte % 62]
    }
  }
  return code
}
```

**Decision:** random codes with a unique constraint. They need no coordination and reveal no order.

Do not oversell them, though. At 1 in 590, a scanner finds a live link after about 590 guesses. A 7-character code is
**not a secret**. For links to private content use a longer token: 10 characters give 62¹⁰ ≈ 8.4 × 10¹⁷ values, or one
hit in 140 million guesses at the same volume. Better still, let the destination check permissions.

### 301, 302 and the value of a click

| Response | Browser behaviour | Consequence |
| --- | --- | --- |
| `301` or `308` | May be cached with no time limit | Fastest repeat visits. You lose those clicks, and you cannot change or block the link for that browser |
| `302` or `307` | Not cached unless headers allow it | Every click reaches you. Destination changes work |

Choose `302` with `Cache-Control: private, no-store`. The product sells statistics, edits and the ability to disable a
malicious link, and each of those needs the next click to reach you. The price is one round trip per visit, which the
edge stage makes small. A middle ground such as `max-age=60` loses repeat clicks for a minute. Use it only when the
owner turned statistics off.

`307` and `308` preserve the request method. For links followed with GET there is no difference.

### Caching and hot links

A cached entry of about 500 bytes means 10 million hot links fit in 5 GB. Use cache-aside with a TTL of 5 minutes and
delete on write. Two details matter:

- **Cache misses too.** Scanners request random codes. Store "not found" for 30 seconds, and rate-limit clients that
  produce mostly `404`s.
- **Protect against a stampede.** When a hot entry expires, let one request refill it
  ([caching](/modules/06-building-blocks/02-caching)). A small in-process cache of a few seconds absorbs the hottest
  codes before they reach Redis.

Blocking a phishing link has to be fast everywhere. Purge on block, and keep the edge TTL at 60 seconds, so that the
worst case is a number you can state.

### Counting clicks without slowing the redirect

The redirect puts an event `{ id, code, at, country, device }` in a memory buffer, and a background task ships batches
to a log. At peak that is 19,300 × 100 bytes ≈ 1.9 MB/s, a small stream.

The aggregator keeps counts per link and minute in memory, then upserts. A link with 5,000 clicks a second becomes
**one** row per minute instead of 300,000 updates.

What can go wrong, and what you accept:

- An instance crashes with a full buffer: you lose up to a second of its clicks. This is acceptable for statistics and
  not for billing. Say so in the documentation.
- The aggregator crashes after writing and before committing its position: the batch is replayed and counted twice.
  Store the log offset in the same transaction as the counts, and skip batches that were already applied.
- Bots and link previews inflate counts. Classify them in the pipeline and keep raw events for 30 days, so you can
  recount with a better rule. Do not store full IP addresses when a country is all you show.

### Abuse

A shortener hides destinations, which is exactly what phishing needs. Check URLs against a threat list at creation,
**and again later**, because pages turn malicious after they pass. Refuse links to your own domain, or loops become
possible. Limit creation per account, with lower limits for new ones. Offer a preview page and a report link. If you
fetch the destination for a title, you have built an SSRF risk
([threat modeling](/modules/10-security/01-threat-modeling)).

If you skip this, browsers and mail filters block your *domain*, and every honest customer's link breaks at once.

### What the client must do

The dashboard creates links with an idempotency key generated once per form submission and reused on retry. It checks
aliases as the user types but treats the `409` on submit as the truth. It labels statistics "updated about a minute
ago", so nobody refreshes to see their own click. It shows the full destination next to the short link, and it renders
that URL as text, since it is user input.

## 7. Trade-offs and next steps

| Decision | Gained | Paid | I would change it if |
| --- | --- | --- | --- |
| Random codes | No coordination, no visible order | A rare retry | Creation reached tens of thousands per second |
| `302` | Statistics, edits, blocking | A round trip per visit | The product were a static, permanent redirect service |
| Async clicks | Fast, isolated redirects | Small losses, a minute of lag | Clicks were billed: then write durably first |
| 60 s edge TTL | Low latency worldwide | Slow propagation of edits | Owners needed instant changes: then purge on edit |

At 10 times the traffic (193,000 redirects a second at peak) the edge takes most of the load, and the links table is
partitioned by a hash of `code`, which is safe because every read has the code. Next features to discuss: multi-region
writes, custom domains with certificates, and deleting click data when an account closes.

## ▶ Walkthrough

<SequencePlayer
  title="Create a link, survive a collision, count a click"
  :actors="[
    { id: 'ui', label: 'Browser', icon: '🌐' },
    { id: 'api', label: 'Service', icon: '🖥️' },
    { id: 'db', label: 'Links DB', icon: '🐘' },
    { id: 'log', label: 'Click log', icon: '📬' },
  ]"
  :steps="[
    { from: 'ui', to: 'api', label: 'POST /links + key', say: 'The owner submits a long address. The request carries an idempotency key, so a retry cannot create a second link.' },
    { from: 'api', to: 'api', label: 'check URL, make code', say: 'The service checks the address against a threat list and draws seven random characters.' },
    { from: 'api', to: 'db', label: 'INSERT aZ3kP9q', say: 'It simply tries to insert. It does not ask first whether the code is free.' },
    { from: 'db', to: 'api', label: 'unique violation', kind: 'error', say: 'Once in about 590 inserts at full size, the code is taken. The primary key catches it.' },
    { from: 'api', to: 'db', label: 'INSERT 7mQx02L', say: 'A new random code. Two failures in a row are a three in a million event.' },
    { from: 'api', to: 'ui', label: '201 sho.rt/7mQx02L', kind: 'res', say: 'The owner gets the short link and prints it on a poster.' },
    { from: 'ui', to: 'api', label: 'GET /7mQx02L', say: 'Later a visitor scans the poster.' },
    { from: 'api', to: 'log', label: 'click event', kind: 'event', say: 'The service buffers a click event and does not wait for it.' },
    { from: 'api', to: 'ui', label: '302 Location', kind: 'res', say: 'The visitor is redirected within milliseconds. The browser does not remember the redirect.' },
    { label: 'a minute later: one row, many clicks', over: ['db', 'log'], say: 'The aggregator writes a single row for this link and this minute, however many clicks there were.' },
  ]"
/>

## What interviewers look for

| Signal | Weak | Strong |
| --- | --- | --- |
| Numbers | Computes storage, never uses it | "Reads are easy, clicks are the big data. I will spend my time there" |
| Keys | "Use a hash" | Compares schemes with collision odds and enumeration, and lets the constraint decide |
| Redirect code | Does not mention it, or "301 because it is permanent" | Connects 302 to statistics, edits and blocking |
| Failure | "Add replicas" | Redirects survive when the dashboard, the log or Redis is down |
| Abuse | Not raised | Raised unprompted, with re-checking after creation |

## Common pitfalls

::: warning Checking before inserting
`SELECT` then `INSERT` has a race between the two. Let the unique constraint decide, and handle its error.
:::

::: warning Sharding at 39 writes a second
The numbers do not ask for it. Mention the partition key (`code`) as a later step and move on.
:::

::: warning Reusing expired codes
A recycled code sends visitors of an old poster to a stranger's site. With 99.8% of the space unused, there is no
reason to recycle.
:::

::: warning Making the redirect depend on analytics
If a full click buffer blocks the response, a statistics outage becomes a redirect outage. Drop events and count the
drops.
:::

## Quiz

<Quiz :questions="[
  { q: 'Six billion links use random 7-character base-62 codes. How should you handle collisions?', options: ['Ignore them, they are too rare to matter', 'Rely on the unique key and retry with a new code', 'Query for the code first, then insert it', 'Move to 20-character codes to be safe'], answer: 1, explain: 'About 1 in 590 inserts collides at that size, so they do occur. The constraint is the only race-free check.' },
  { q: 'The product promises editable destinations and click counts. Which response fits?', options: ['301 with a long max-age', '308 without cache headers', '200 with a meta refresh tag', '302 with no-store'], answer: 3, explain: 'Permanent redirects may be cached without limit, which hides clicks and makes edits invisible to returning visitors.' },
  { q: 'One link receives 5,000 clicks a second and the counter column locks up. What is the right fix?', options: ['Emit events and aggregate per minute', 'Partition the links table by code', 'Add three read replicas', 'Use a larger database machine'], answer: 0, explain: 'All the updates target one row, so partitioning and replicas do not help. Batching turns 300,000 updates into one.' },
  { q: 'Users shorten links to private documents. Why is a 7-character code not protection?', options: ['Base 62 can be decoded back to the URL', 'Search engines index every short link', 'A scanner hits a live code in about 590 tries', 'Codes expire before the documents do'], answer: 2, explain: '6 billion of 3.52 trillion codes are in use. Use longer tokens, and let the destination check permissions.' },
  { q: 'What should a redirect do when Redis is unavailable?', options: ['Return 503 until Redis recovers', 'Read the database, with a cap on concurrency', 'Redirect visitors to the dashboard', 'Return 404 for uncached links'], answer: 1, explain: 'The cache is an optimization. Fall through to the source of truth, and cap concurrency so that it is not overwhelmed.' },
]" />

## Key takeaways

- The lookup is easy. The numbers point at click data, hot keys and abuse.
- Pick keys with arithmetic: 62⁷ is 3.52 trillion, so 6 billion links mean a collision once in about 590 inserts.
- Let a unique constraint detect collisions, never a prior read.
- `302` is a product decision: it buys statistics, edits and a kill switch for one round trip per visit.
- Move counting out of the request, aggregate in windows, and write down what you may lose.
- A short code is an address, not a secret.
