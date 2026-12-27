# Privacy, deletion & abuse

> After this lesson you can decide what data to keep and for how long, design a deletion that reaches every copy, and plan limits for people who use the product to cause harm.

## Why it matters

A support ticket says: "I closed my account in March. Why did I get your newsletter today?" The account row is gone,
but the address survived in the email provider's list. The same address is in the search index, the analytics
warehouse, 90 days of request logs, an error tracker and 30 nightly backups.

Nobody decided to keep that data. A series of reasonable features copied it. Deletion is cheap when you plan for it
and miserable to add afterwards.

This is engineering guidance, not legal advice. Laws differ by country and change over time, so involve your privacy
or legal team.

## Collect less, for a reason, for a while

Attach three facts to every personal field, in the schema or a data catalogue:

| Field | Purpose | Retention |
| --- | --- | --- |
| Email | Login, security notices | Life of the account |
| Newsletter opt-in | Marketing email | Until withdrawn; keep proof of consent |
| IP address in access logs | Security and debugging | 30 days |
| Cursor position | Live collaboration | Never stored |

When a team wants to use support emails to train a classifier, that is a new **purpose** and a new decision.

**Retention** must be executed by a machine. Drop old monthly partitions, and set lifecycle rules on buckets and TTLs
on caches.

The cheapest data to protect is data you never received. Ask of each field in a form or event: does a feature read it?
Would a coarser value do (country instead of IP address)? Could it stay on the device?

## Deletion: follow the copies

List every place a note's text can be, how it disappears there, and how long that may take.

| Copy | How it disappears | Typical delay |
| --- | --- | --- |
| Primary database | Soft delete for an undo window, then a hard delete. Replicas follow in seconds | 0 to 30 days |
| Caches, CDN | Explicit purge, with a TTL as backstop | Seconds to hours |
| Search index | Deletion event | Seconds to minutes |
| Append-only ops log | Compaction, or crypto-shredding | Days |
| Data warehouse | Join on a pseudonymous id, then delete the mapping | Days |
| Logs, error tracker | Should not contain it; otherwise expiry | 30 days |
| Third parties | Their deletion API, tracked until confirmed | Days |
| Users' devices, offline | Tombstone at the next sync | Until they reconnect |
| Backups | Expiry, plus replaying deletions after a restore | 30 to 90 days |

<ArchDiagram
  title="One deletion, many copies"
  :nodes="[
    { id: 'user', label: 'User', icon: '👤', col: 2, row: 1, kind: 'client', note: 'Confirms with step-up authentication.' },
    { id: 'orch', label: 'Deletion workflow', icon: '🧹', col: 2, row: 2.2, kind: 'service', note: 'Durable, with one step per system. Retries, and alerts when a step is late.' },
    { id: 'db', label: 'Primary, replicas', icon: '🐘', col: 1, row: 3.6, kind: 'data', note: 'Hard delete after the undo window.' },
    { id: 'log', label: 'Deletion events', icon: '📬', col: 3, row: 3.6, kind: 'async', note: 'Deletion is idempotent, so redelivery is safe.' },
    { id: 'search', label: 'Search + caches', icon: '🔎', col: 2, row: 5, kind: 'data', note: 'Must accept deletes, and a full rebuild must not resurrect rows.' },
    { id: 'dwh', label: 'Warehouse', icon: '📊', col: 3, row: 5.4, kind: 'data', note: 'Deleting the mapping of the pseudonymous id breaks the link to the person.' },
    { id: 'third', label: 'Email provider', icon: '📨', col: 4, row: 5, kind: 'external', note: 'Call its deletion API and store the confirmation.' },
    { id: 'kms', label: 'Key service', icon: '🔑', col: 3.6, row: 2.2, kind: 'data', note: 'Destroying a data key makes every encrypted copy unreadable, including those in backups.' },
  ]"
  :edges="[
    { from: 'user', to: 'orch', label: 'delete me' },
    { from: 'orch', to: 'db', label: 'hard delete' },
    { from: 'orch', to: 'log', label: 'publish', kind: 'async' },
    { from: 'orch', to: 'kms', label: 'destroy key' },
    { from: 'log', to: 'search', kind: 'async' },
    { from: 'log', to: 'dwh', kind: 'async' },
    { from: 'log', to: 'third', kind: 'async' },
  ]"
/>

**Crypto-shredding** handles copies you cannot edit. Encrypt each user's or tenant's content with its own data key and
keep the keys in one small, mutable store. To delete, destroy the key. The bytes in backups and immutable logs become
unreadable.

The costs: the key store becomes as critical as the data, because losing a key is losing the customer's data. Anything
derived from plaintext, such as the search index, falls outside the scheme. Key backups need a *shorter* retention
than data backups, or the key comes back with a restore.

**Restores resurrect the dead.** Restore Tuesday's backup on Friday, and everyone deleted on Wednesday returns. Keep a
list of deletion ids (not names) for longer than your backups live, and replay it before traffic returns.

**Shared content needs a product decision.** When Bo deletes an account, do Bo's notes vanish from the team's board? A
common approach keeps the content, which belongs to the workspace, and replaces the author with "Former member".

## Analytics and consent in the client

- **Send named events with a typed schema.** `board_opened { noteCountBucket: '10-50' }` is reviewable. Autocaptured
  DOM text is not.
- **Gate by consent before loading.** Where consent is needed, a script that loads before asking has already sent an
  IP address and probably a cookie. Hold events in memory until there is an answer, and drop them on "no".
- **Route events through your own endpoint.** You can strip fields, enforce the schema and change vendors in one
  place. Never use it to dodge a refusal of consent.
- **Keep identifiers out of URLs.** `/reset?email=…` ends up in history, logs, referrers and analytics.
- **Scrub errors and session replays.** Mask all inputs by default and allow specific ones.

::: tip 🌉 Frontend bridge
Deletion across systems is cache invalidation with legal consequences. In TanStack Query, you delete an item, forget
one query key, and the ghost row returns. The remedy is the same: derive copies from one source, tag them, and
invalidate by event, with a TTL as the safety net.
:::

## Residency and encryption

**Residency** means that certain data stays in a region. Store the region in the tenant directory, and route on it at
the edge. The leaks are in what surrounds the database: central logging, a US-hosted error tracker, support tools, and
backups replicated "for safety" to another region. [Multi-region](/modules/09-reliability/03-multi-region) covers the
topology.

**Encryption** has three levels:

| Level | Protects against | Does not protect against |
| --- | --- | --- |
| In transit (TLS), including internal hops | Someone reading the network | Either endpoint |
| At rest (disk or database) | A stolen disk or a leaked raw backup | Anyone who can query, including an attacker with app access |
| End-to-end (only users' devices hold keys) | Your servers, your staff, and whoever compromises them | A compromised device, or malicious JavaScript that you serve |

E2EE has a feature bill. The server cannot search, generate previews, filter spam, run AI features, render email
digests or merge conflicts, because it sees only ciphertext. A user who loses every device loses the data, unless you
design a recovery exception. Metadata such as who talks to whom and when stays visible. On the web, the server also
delivers the encryption code on every load.

Unless "we cannot read it" is the promise the product sells, use encryption at rest with strict access control and
audited staff access.

## Abuse: users who are not on your side

Abuse asks what happens when someone who *may* do something does it 100,000 times.

Rate-limit by several keys at once, because each has a blind spot:

| Key | Catches | Misses |
| --- | --- | --- |
| IP address | Crude scripts | Botnets; punishes offices behind one address |
| Account | One noisy user | 1,000 fresh accounts |
| Account age or trust | Fresh spam accounts | Patient attackers |
| Target, such as login attempts per *victim* | Password guessing spread over many addresses | Attacks on many victims |
| Global budget for an expensive action | Everything, as a last resort | Who is responsible |

An SMS code at an assumed $0.05 and a bot doing 10 signups a second is 0.05 × 10 × 86,400 = **$43,200 a day**. That
feature needs a hard daily cap before a clever detector.

**Raise the price step by step.** Start with an email check. Give new accounts small limits: 5 invitations a day, no
public boards for 24 hours. Add a challenge only when signals look bad. Challenges cost honest users too and are often
hardest for people with disabilities, so never make a visual puzzle the only way through.

**Content abuse** needs a pipeline, not a filter: a report button, automated scoring, a review queue ordered by reach
and severity, reversible actions (hide before delete), an explanation to the author, and an appeal. Build it before
launching public sharing.

**Say little, log a lot.** "If that address exists, we sent an email" avoids confirming accounts. Equalize timing too.

## Audit logs

An audit log answers who did what, to which object, when, from where, and on whose behalf. Its rules differ from
application logs:

- Written in the **same transaction** as the change, or through an
  [outbox](/modules/08-distributed/04-idempotency-sagas), so that it is never sampled or lost.
- **Append-only**, with write access separated from the people being audited.
- Records **reads by staff**, not only writes: "Support viewed board 7, ticket 4411".
- Stores ids, not content, or your deletion plan has one more row.

::: info 📌 Corkboard
Cursors are never stored. Notes are soft-deleted with a 30-day undo window. Old text survives in the append-only `ops`
log after a note is deleted. Corkboard compacts deleted notes out of ops older than 30 days once a snapshot covers
them, and backups expire after 35 days. The worst case is therefore about 65 days, stated in the privacy
documentation. Offline devices receive a tombstone at sync. Edits are accepted for up to 7 days, so tombstones must be
kept for longer. New workspaces can send 20 invitations a day.
:::

## Choosing

| Technique | Choose it when | Avoid it when |
| --- | --- | --- |
| Hard delete | Few copies, clear ownership | Users need undo; add a short soft delete |
| Soft delete | Undo and recovery windows | It is the final state: that only hides |
| Crypto-shredding | Immutable logs, long backups, per-tenant offboarding | You cannot run a highly durable key service |
| Pseudonymization | Analytics needs counts, not people | You call it anonymous: a mapping or rare values can reverse it |
| E2EE | "We cannot read it" is the promise | The roadmap has search, AI or server-side rendering |

## ▶ Walkthrough

<SequencePlayer
  title="Account deletion that reaches every copy"
  :actors="[
    { id: 'user', label: 'User', icon: '👤' },
    { id: 'wf', label: 'Workflow', icon: '🧹' },
    { id: 'db', label: 'Database', icon: '🐘' },
    { id: 'der', label: 'Derived data', icon: '🔎' },
    { id: 'ext', label: 'Vendors', icon: '📨' },
  ]"
  :steps="[
    { from: 'user', to: 'wf', label: 'delete account', say: 'The user confirms with a passkey.' },
    { from: 'wf', to: 'db', label: 'disable, end sessions', say: 'Every session ends at once.' },
    { label: 'undo window: 14 days', over: ['user', 'db'], say: 'A mistake or a hijacked account can still be reversed.' },
    { from: 'wf', to: 'db', label: 'hard delete rows', say: 'Personal rows go, and the author of shared notes becomes former member.' },
    { from: 'wf', to: 'der', label: 'user.deleted', kind: 'event', say: 'An event tells search, caches and the warehouse to delete their copies. Each one must confirm.' },
    { from: 'wf', to: 'ext', label: 'delete contact', say: 'This step was missing in the opening story.' },
    { from: 'ext', to: 'wf', label: '503', kind: 'error', say: 'The provider is down. A loop in a request handler would lose this step.' },
    { from: 'wf', to: 'ext', label: 'retry, 1 h later', say: 'The durable workflow tries again and succeeds.' },
    { from: 'wf', to: 'db', label: 'record deletion id', say: 'The list of ids is replayed after any backup restore.' },
    { from: 'wf', to: 'user', label: 'done, backups by date', kind: 'event', say: 'Live systems are clean, and backups have an expiry date.' },
  ]"
/>

## Common pitfalls

::: warning Personal data in logs
One `logger.info(req.body)` copies personal data into a system with wide access and slow deletion. Log ids and use an
allowlist of fields.
:::

::: warning Rebuilds that resurrect
A nightly rebuild from an old export brings deleted people back. Read from current state or apply the deletion list
last.
:::

::: warning Consent as decoration
A banner that changes nothing when the user declines is worse than none: it records that you ignored the answer. Test
the "no" path with an assertion on network requests.
:::

## Quiz

<Quiz :questions="[
  { q: 'Backups are immutable. A tenant leaves and wants their data unreadable today. What design allows it?', options: ['Soft-deleting all rows of the tenant', 'Destroying a per-tenant encryption key', 'Editing and re-saving each backup', 'Replicating backups to a second region'], answer: 1, explain: 'Without the key, every encrypted copy is unreadable at once.' },
  { q: 'After restoring a three-day-old backup, what must happen before traffic returns?', options: ['Replay the deletions made since the backup', 'Clear the CDN cache in every region', 'Rotate the TLS certificates of all services', 'Ask affected users to delete their data again'], answer: 0, explain: 'The backup predates those deletions.' },
  { q: 'Product wants end-to-end encryption and AI summaries generated by the server. What is the honest answer?', options: ['Both work with TLS on internal hops', 'Both work with encryption at rest', 'Both work if summaries are cached', 'They conflict: the server cannot read content'], answer: 3, explain: 'With E2EE only devices hold keys. Summaries would have to run on the device.' },
  { q: 'Bots trigger SMS codes. What do you add first?', options: ['A model that scores each signup', 'A visual puzzle for all users', 'A hard daily cap plus limits per account', 'A longer code that is harder to guess'], answer: 2, explain: 'A cap bounds the loss.' },
]" />

## Key takeaways

- Give every personal field a purpose and a retention period that machines enforce.
- Deletion is a durable workflow over every copy, including vendors, offline devices and restored backups.
- Crypto-shredding reaches copies you cannot edit, but you must never lose the key store.
- Client analytics needs a schema and a consent gate that runs before anything loads.
- E2EE protects against your own servers, and removes server-side search, previews, AI and merging.
- Bound the cost of abuse with caps first, then add friction in steps.
