# Privacy, deletion & abuse

> After this lesson you can decide what data to keep and for how long, design a deletion that reaches every copy, and plan limits for people who use the product to cause harm.

## Why it matters

A support ticket says: "I closed my account in March. Why did I get your newsletter today?" The account row is gone.
The address survived in the email provider's list, which an export job filled in 2024. An engineer starts looking and
finds the same address in the search index, the analytics warehouse, 90 days of request logs, an error tracker that
captured form state, and 30 nightly backups.

Nobody decided to keep that data. It was copied by a series of reasonable features. Deletion is a design property,
like latency: cheap when you plan for it, miserable to add afterwards.

This lesson is general engineering guidance, not legal advice. Laws differ by country and change over time, so involve
your privacy or legal team in the actual obligations.

## Collect less, for a reason, for a while

Attach three facts to every personal field, in the schema or a data catalogue:

| Field | Purpose | Retention |
| --- | --- | --- |
| Email | Login, security notices | Life of the account |
| Newsletter opt-in | Marketing email | Until withdrawn; keep proof of consent |
| IP address in access logs | Security and debugging | 30 days |
| Cursor position | Live collaboration | Never stored |
| Support attachments | Solving the ticket | 12 months after closing |

The **purpose** column is the powerful one. When a team wants to use support emails to train a classifier, that is a new
purpose and a new decision, not a query that happens to be possible.

**Retention** must be executed by a machine. A policy document deletes nothing. Partition time-based tables by month
and drop old partitions, set lifecycle rules on buckets, and set TTLs on caches.

The cheapest data to protect is data you never received. Three questions for each field in a form or event: does a
feature read it? Would a coarser value do (country instead of IP address, age range instead of birth date)? Could it
stay on the device?

## Deletion: follow the copies

List every place a note's text can be. For each one, decide how it disappears and how long that may take.

| Copy | How it disappears | Typical delay |
| --- | --- | --- |
| Primary database | Soft delete for an undo window, then a hard delete | 0 to 30 days |
| Replicas | Replication | Seconds |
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
    { id: 'user', label: 'User', icon: '👤', col: 2, row: 1, kind: 'client', note: 'Confirms the request with step-up authentication. Sees a status page, not just a toast.' },
    { id: 'orch', label: 'Deletion workflow', icon: '🧹', col: 2, row: 2.2, kind: 'service', note: 'Durable workflow with one step per system. Retries each step and records confirmation. Alerts when a step is late.' },
    { id: 'db', label: 'Primary, replicas', icon: '🐘', col: 1, row: 3.6, kind: 'data', note: 'Hard delete after the undo window. Replicas follow in seconds.' },
    { id: 'log', label: 'Deletion events', icon: '📬', col: 3, row: 3.6, kind: 'async', note: 'Each derived system consumes the event and acknowledges it. Deletion is idempotent, so redelivery is safe.' },
    { id: 'search', label: 'Search + caches', icon: '🔎', col: 2, row: 5, kind: 'data', note: 'Derived data. It must accept deletes, not only upserts, and a full rebuild must not resurrect rows.' },
    { id: 'dwh', label: 'Warehouse', icon: '📊', col: 3, row: 5.4, kind: 'data', note: 'Holds a pseudonymous id. Deleting the mapping breaks the link to the person.' },
    { id: 'third', label: 'Email provider', icon: '📨', col: 4, row: 5, kind: 'external', note: 'Call its deletion API and store the confirmation. This is the copy people forget.' },
    { id: 'kms', label: 'Key service', icon: '🔑', col: 3.6, row: 2.2, kind: 'data', note: 'Per-user or per-tenant data keys. Destroying a key makes every encrypted copy unreadable, including those in backups.' },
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
keep the keys in one small, mutable store. To delete, destroy the key. Backups and immutable logs still contain bytes,
but unreadable ones.

Its costs are real. The key store becomes as critical as the data, because losing a key by accident is losing the
customer. Anything derived from plaintext, such as the search index, falls outside the scheme. And key backups need a
*shorter* retention than data backups, or the key comes back with a restore.

**Restores resurrect the dead.** If you restore Tuesday's backup on Friday, everyone deleted on Wednesday returns. Keep
a list of deletion ids (not names) for longer than your backups live, and replay it before the restored system takes
traffic.

**Shared content needs a product decision, not an engineering one.** When Bo deletes an account, do Bo's notes vanish
from the team's board? A common approach keeps the content, which belongs to the workspace, and replaces the author
with "Former member".

## Analytics and consent in the client

Client analytics is where frontend developers make privacy decisions every week.

- **Send named events with a typed schema.** `board_opened { noteCountBucket: '10-50' }` is reviewable.
  Autocaptured DOM text is not, and it will eventually capture a password hint.
- **Gate by consent before loading.** Where consent is needed, a script that loads first and then asks has already
  sent an IP address and probably a cookie. Hold events in memory until there is an answer, and drop them on "no".
- **Route events through your own endpoint.** You can strip fields, enforce the schema and change vendors in one
  place. Proxying a third party to dodge a refusal of consent is not a feature of this design.
- **Keep identifiers out of URLs.** `/reset?email=…` ends up in history, logs, referrers and every analytics tool.
- **Scrub errors and session replays.** Mask all inputs by default and allow specific ones, never the other way round.

::: tip 🌉 Frontend bridge
Deletion across systems is cache invalidation with legal consequences. You know the failure from TanStack Query:
delete an item, forget one query key, and the ghost row returns on the next screen. The remedy is the same, too:
derive copies from one source, tag them, and invalidate by event, with a TTL as the safety net.
:::

## Residency and encryption

**Residency** means that certain data stays in a region. Make it a property of the tenant, stored in the tenant
directory, and route on it at the edge. The database is the easy part. The leaks are in what surrounds it: central
logging, a US-hosted error tracker, support tools, and backups replicated "for safety" to another region.
[Multi-region](/modules/09-reliability/03-multi-region) covers the topology.

**Encryption** has three levels, and each protects against something different:

| Level | Protects against | Does not protect against |
| --- | --- | --- |
| In transit (TLS), including internal hops | Someone reading the network | Either endpoint |
| At rest (disk or database) | A stolen disk or a leaked raw backup | Anyone who can query, including an attacker with app access |
| End-to-end (only users' devices hold keys) | Your servers, your staff, and whoever compromises them | A compromised device, or malicious JavaScript that you serve |

E2EE is a product decision with a feature bill. The server cannot search, generate previews, filter spam, run AI
features, render email digests or merge conflicts, because it sees only ciphertext. A user who loses every device loses
the data, unless you add recovery, which is a carefully designed exception. Metadata such as who talks to whom and when
stays visible. On the web there is an extra weakness: the server delivers the code that performs the encryption on
every load.

Choose E2EE when "we cannot read it" is the promise the product sells. Otherwise, encryption at rest with strict access
control and audited staff access is the honest middle ground.

## Abuse: users who are not on your side

Security asks who may do this. Abuse asks what happens when someone who *may* does it 100,000 times.

Rate-limit by what is scarce, and by several keys at once, because each key has a blind spot:

| Key | Catches | Misses |
| --- | --- | --- |
| IP address | Crude scripts | Botnets; punishes offices and mobile carriers behind one address |
| Account | One noisy user | 1,000 fresh accounts |
| Account age or trust | Fresh spam accounts | Patient attackers, stolen accounts |
| Target, such as login attempts per *victim* | Password guessing spread over many addresses | Attacks spread over many victims |
| Global budget for an expensive action | Everything, as a last resort | Who is responsible |

Do the arithmetic on cost. An SMS code at an assumed $0.05 and a bot doing 10 signups a second is
0.05 × 10 × 86,400 = **$43,200 a day**. That feature needs a hard daily cap before it needs a clever detector.

**Raise the price step by step instead of building a wall.** Let most people sign up with an email check. Give new
accounts small limits: 5 invitations a day, no public boards for 24 hours. Add a challenge only when signals look bad.
Every hurdle costs honest users too, and challenges are often hardest for people with disabilities, so never make a
visual puzzle the only way through.

**Content abuse** needs a pipeline, not a filter: a report button, automated scoring, a review queue ordered by reach
and severity, reversible actions (hide before delete), an explanation to the author, and an appeal. Launch public
sharing without this and your moderators will be your on-call engineers.

**Say little, log a lot.** "If that address exists, we sent an email" avoids confirming accounts. Equalize timing too,
since a fast "no" answers the same question.

## Audit logs

An audit log answers who did what, to which object, when, from where, and on whose behalf. It is a product feature with
different rules from application logs:

- Written in the **same transaction** as the change, or through an [outbox](/modules/08-distributed/04-idempotency-sagas),
  so that it is never sampled or lost.
- **Append-only**, with write access separated from the people being audited.
- Records **reads by staff**, not only writes. "Support viewed board 7, ticket 4411" protects everyone.
- Stores ids, not content. Otherwise your deletion plan has one more row.

::: info 📌 Corkboard
Cursors are never stored. Notes are soft-deleted with a 30-day undo window. The append-only `ops` log is the hard part:
old text survives in ops after a note is deleted. Corkboard compacts deleted notes out of ops older than 30 days once
a snapshot covers them, and backups expire after 35 days. The worst case is therefore about 65 days, stated in the
privacy documentation. Offline devices receive a tombstone at sync. Edits are accepted for up to 7 days, so tombstones
must be kept for longer than that. New workspaces can send 20 invitations a day.
:::

## Choosing

| Technique | Choose it when | Avoid it when |
| --- | --- | --- |
| Hard delete | Few copies, clear ownership | Users need undo; combine with a short soft delete |
| Soft delete | Undo and recovery windows | It is the final state: that is hiding, not deleting |
| Crypto-shredding | Immutable logs, long backups, per-tenant offboarding | You cannot run a highly durable key service |
| Pseudonymization | Analytics needs counts, not people | You call it anonymous: with a mapping or rare values it can be reversed |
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
    { from: 'user', to: 'wf', label: 'delete account', say: 'The user confirms with a passkey, because this cannot be undone later.' },
    { from: 'wf', to: 'db', label: 'disable, end sessions', say: 'The account is disabled and every session ends at once. The data still exists for the undo window.' },
    { label: 'undo window: 14 days', over: ['user', 'db'], say: 'For fourteen days a mistake or a hijacked account can be reversed. The status page shows the date.' },
    { from: 'wf', to: 'db', label: 'hard delete rows', say: 'Then the workflow deletes the personal rows and replaces the author of shared notes with former member.' },
    { from: 'wf', to: 'der', label: 'user.deleted', kind: 'event', say: 'An event tells search, caches and the warehouse to delete their copies.' },
    { from: 'der', to: 'wf', label: 'confirmed', kind: 'res', say: 'Each system confirms. The workflow retries the ones that stay silent.' },
    { from: 'wf', to: 'ext', label: 'delete contact', say: 'The email provider gets a deletion call. This is the step that was missing in the opening story.' },
    { from: 'ext', to: 'wf', label: '503', kind: 'error', say: 'The provider is down. A plain loop in a request handler would have lost this step.' },
    { from: 'wf', to: 'ext', label: 'retry, 1 h later', say: 'The workflow is durable, so it tries again an hour later and succeeds.' },
    { from: 'wf', to: 'db', label: 'record deletion id', say: 'It stores the id in the list that is replayed after any backup restore.' },
    { from: 'wf', to: 'user', label: 'done, backups by date', kind: 'event', say: 'The final message is honest: live systems are clean, and backups expire on a given date.' },
  ]"
/>

## Common pitfalls

::: warning Personal data in logs
One `logger.info(req.body)` copies personal data into a system with wide access and slow deletion. Log ids, use an
allowlist of fields, and scan samples automatically.
:::

::: warning Rebuilds that resurrect
A nightly rebuild from an old export brings deleted people back. Every pipeline should read from current state or apply
the deletion list last.
:::

::: warning Consent as decoration
A banner that changes nothing when the user declines is worse than none, because you now have a record of ignoring the
answer. Test the "no" path end to end, with an assertion on network requests.
:::

## Quiz

<Quiz :questions="[
  { q: 'Backups are immutable and kept for 60 days. A tenant leaves and wants their data unreadable today. What design allows it?', options: ['Soft-deleting all rows that belong to the tenant', 'Encrypting each tenant with its own key and destroying it', 'Restoring each backup, deleting rows and saving it again', 'Replicating the backups to a second region first'], answer: 1, explain: 'Destroying the key makes every encrypted copy unreadable at once, including the ones you cannot edit.' },
  { q: 'After restoring a three-day-old backup, what must happen before traffic returns?', options: ['Replay the deletions made since the backup', 'Clear the CDN cache in every region', 'Rotate the TLS certificates of all services', 'Ask affected users to delete their data again'], answer: 0, explain: 'The backup predates those deletions, so the data is back. Keep a deletion list that outlives the backups.' },
  { q: 'Product wants end-to-end encryption and AI summaries generated by the server. What is the honest answer?', options: ['Both work if TLS is used on all internal hops', 'Both work once encryption at rest is enabled', 'They work together if summaries are cached', 'They conflict: the server cannot read the content'], answer: 3, explain: 'With E2EE only devices hold keys. Summaries would have to run on the device, or the promise has to change.' },
  { q: 'Bots trigger SMS codes at your expense. What do you add first?', options: ['A machine learning model that scores each signup', 'A visual puzzle for all users at every login', 'A hard daily cap plus limits per account and target', 'A longer code, so that it is harder to guess'], answer: 2, explain: 'A cap bounds the loss today. Detection can then improve without a financial emergency.' },
]" />

## Key takeaways

- Give every personal field a purpose and a retention period, and let machines enforce the second.
- Deletion is a durable workflow over every copy, including vendors, offline devices and backups after a restore.
- Crypto-shredding reaches copies you cannot edit, at the price of a key store you must never lose.
- Client analytics needs a schema and a consent gate that runs before anything loads.
- E2EE protects against your own servers, and removes search, previews, AI and server-side merging.
- Bound the cost of abuse with caps first, then add friction in steps, so that honest users rarely notice.
