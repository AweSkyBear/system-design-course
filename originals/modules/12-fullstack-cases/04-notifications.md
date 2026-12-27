# Design a notification system

> After this lesson you can design a pipeline that sends each notification once, through providers that fail, at a time and frequency the recipient accepts.

## Why it matters

Every product team eventually writes `await sendEmail(...)` inside a request handler. Then the provider is slow and
checkout times out. The retry sends two emails. Marketing schedules a campaign, and password reset codes wait behind
two million newsletters. Someone in Tokyo gets a "good morning" at 3 a.m. and turns notifications off for good.

That last one is the real cost. Push permission is hard to win back once a user has revoked it. A notification system
is a **filter and a scheduler** that happens to send messages. The sending is the easy part.

::: tip Try it first
**Prompt:** design a system that lets any internal service notify users by push, email, SMS and an in-app inbox, with
user preferences. Set a timer for 20 minutes. Focus on what must *not* be sent, and on what happens when a provider
times out.
:::

## 1. Clarify scope

| Question | Assumption here |
| --- | --- |
| Producers | About 30 internal services, plus a campaign tool |
| Channels | Push, email, SMS, in-app inbox |
| Urgency | One-time codes within 10 seconds, social within a minute, campaigns within hours |
| Preferences | Per category and channel, with quiet hours |
| Guarantee | Never lose a security message. Avoid duplicates, and accept a very rare one |
| Inbox history | 90 days |

Out of scope: building an email server, and audience selection for campaigns.

## 2. Set the numbers

Assume 20 million daily users and 5 notification *events* per user and day.

| Quantity | Arithmetic | Result |
| --- | --- | --- |
| Events | 20 M × 5 = 100 M a day ÷ 86,400 | ≈ 1,160/s, peak ≈ 5,800/s |
| Inbox storage | 100 M × 300 bytes | 30 GB a day, 2.7 TB for 90 days |
| Campaign | 10 M pushes in 10 minutes | ≈ 16,700/s, three times the normal peak |
| Email limit | 10 M emails at an assumed 500/s | 20,000 s ≈ 5.6 hours |
| SMS | 200,000 codes a day at an assumed $0.05 | $10,000 a day |

Three design facts follow. **Campaigns, not users, set the peak**, so they need a separate lane. **The provider's rate
limit is the bottleneck**, so queues will be long, and that must be normal rather than an incident. And SMS costs real
money, so it is a last resort with a budget.

## 3. Define the contract

Producers describe **what happened**, never which channel to use:

```http
POST /notifications
Idempotency-Key: order-8812-shipped

{ "type": "order.shipped",
  "recipients": ["user_42"],
  "data": { "orderId": "8812", "carrier": "DHL" },
  "groupKey": "order-8812",
  "expiresAt": "2026-03-02T18:00:00Z" }

202 Accepted
```

The type is registered in a catalogue with an owner, a category (`security`, `transactional`, `social`, `marketing`),
allowed channels, templates and a priority. `expiresAt` is underrated: "your driver is 2 minutes away" is worse than
nothing an hour later.

For the client:

```http
GET  /inbox?cursor=…            → { items, nextCursor, unread: 12 }
POST /inbox/seen   { "upTo": "n_991" }      → clears the badge
POST /inbox/:id/read                        → marks one item
GET  /preferences   PUT /preferences
```

## 4. The simplest system that works

One table and one worker. The producer inserts a row in the same transaction as its business change, and a worker picks
up rows with `FOR UPDATE SKIP LOCKED`, applies preferences and calls the provider. That is already durable, already
asynchronous, and good for hundreds of notifications a second.

<ArchDiagram
  title="Notification system, stage by stage"
  :nodes="[
    { id: 'svc', label: 'Producers', icon: '🏭', col: 1, row: 1, kind: 'service', note: 'Orders, comments, auth. They report an event through an outbox and know nothing about channels.' },
    { id: 'camp', label: 'Campaign tool', icon: '📣', col: 3.5, row: 1, at: 3, kind: 'service', note: 'Expands an audience slowly into the bulk lane, at a chosen rate.' },
    { id: 'dec', label: 'Decision service', icon: '🧠', col: 2, row: 2.4, kind: 'service', note: 'Dedupes, checks preferences and caps, picks channels, delays for quiet hours and digests. Most of the value is here.' },
    { id: 'db', label: 'Prefs + inbox', icon: '🐘', col: 3.7, row: 2.8, kind: 'data', note: 'Preferences, inbox items, sent log. Inbox partitioned by user id.' },
    { id: 'hi', label: 'Urgent queue', icon: '🚨', col: 1, row: 4, at: 2, kind: 'async', note: 'Security and transactional. Own workers, own share of the provider limit. Nearly always empty.' },
    { id: 'lo', label: 'Bulk queue', icon: '📬', col: 2.8, row: 4, at: 2, kind: 'async', note: 'Social and campaigns. Allowed to be hours deep.' },
    { id: 'send', label: 'Senders', icon: '📤', col: 2, row: 5.2, kind: 'service', note: 'One pool per channel. Render the template, respect the rate limit, retry with backoff, record the result.' },
    { id: 'prov', label: 'Providers', icon: '🌍', col: 3.7, row: 5.2, kind: 'external', note: 'Push services, email and SMS vendors. Slow, limited and sometimes down. They report bounces by webhook.' },
  ]"
  :edges="[
    { from: 'svc', to: 'dec', label: 'event' },
    { from: 'camp', to: 'dec', label: 'audience', at: 3 },
    { from: 'dec', to: 'db', label: 'prefs' },
    { from: 'dec', to: 'send', label: 'send', until: 1 },
    { from: 'dec', to: 'hi', kind: 'async', at: 2 },
    { from: 'dec', to: 'lo', kind: 'async', at: 2 },
    { from: 'hi', to: 'send', kind: 'async', at: 2 },
    { from: 'lo', to: 'send', kind: 'async', at: 2 },
    { from: 'send', to: 'prov', label: 'API' },
  ]"
  :stages="[
    { title: 'One worker', say: 'Durable and asynchronous. A slow provider delays messages, not requests.' },
    { title: 'Lanes by urgency', say: 'A login code never waits behind a newsletter, because it uses different queues, workers and quota.' },
    { title: 'Campaigns as a paced source', say: 'The campaign tool releases its audience at a chosen rate, so 10 million messages arrive as a stream and not as a wall.' },
  ]"
/>

## 5. What breaks first

1. **One queue.** A campaign puts 10 million emails ahead of a login code. At 500 a second, the code arrives in 5.6
   hours.
2. **Volume per person.** A popular post gets 200 likes and causes 200 pushes.
3. **The provider.** It returns `429`, times out or goes down for an hour.
4. **Duplicates.** Every retry in the chain can send again.

## 6. Deep dives

### The decision: should this be sent at all?

For each recipient the decision service runs a fixed order of checks. Cheap and final ones come first:

1. **Duplicate?** The key `(event id, user, channel)` already exists. Stop.
2. **Expired?** Stop.
3. **Allowed?** Preferences by category and channel. `security` cannot be turned off, `marketing` needs opt-in.
4. **Suppressed?** The address bounced, the push token is dead, the account is deleted.
5. **Already seen?** The user has that conversation open right now. Write to the inbox only.
6. **Too many?** A cap per user, for example 5 social pushes a day. The rest go to the inbox.
7. **Now or later?** Quiet hours or a digest window.

Record the outcome *and the reason*. "Why did I not get an email?" is the most frequent support question for this
system, and `suppressed: bounced 2026-01-14` answers it in one lookup.

**Check preferences again at send time** for anything delayed. A digest scheduled at 22:00 for 08:00 must respect an
unsubscribe at 07:00.

### Priority lanes and rate limits

A priority field inside a single queue helps less than expected, because workers already busy with slow bulk calls
cannot react. Use **separate queues with separate workers**, and split the provider quota: of 500 emails a second,
reserve 100 for urgent. Bulk may borrow what urgent does not use, and must give it back within a second.

Campaign arithmetic is worth saying aloud. With 400 a second for bulk, 10 million emails take 25,000 s, which is about
7 hours. If marketing wants everyone reached by 9 a.m., the campaign starts at 2 a.m. or the contract with the
provider changes. No architecture avoids that division.

### Idempotency with an uncertain provider

The dangerous case is a timeout: did the provider send it or not?

```ts
async function deliver(job: Job): Promise<void> {
  const key = `${job.eventId}:${job.userId}:${job.channel}`
  // INSERT … ON CONFLICT: 'claimed' once, or the status left by an earlier attempt
  const state = await sentLog.claim(key)
  if (state === 'sent') return
  if (state === 'unknown' && !job.resendWhenUnsure) return
  try {
    const id = await provider.send(job, { idempotencyKey: key, timeoutMs: 5_000 })
    await sentLog.mark(key, 'sent', id)
  } catch (err) {
    await sentLog.mark(key, isTimeout(err) ? 'unknown' : 'failed')
    throw err // the queue retries with backoff
  }
}
```

If the provider supports idempotency keys, pass yours and retry freely. If not, `unknown` forces a **product
decision per type**: resend a login code, because a duplicate is harmless and a missing one locks the user out. Do not
resend a marketing SMS. You cannot get exactly-once delivery from a remote system without its cooperation, so decide
which error you prefer. A worker that crashes in the middle leaves the key `claimed`. After a lease of a minute, treat
that as `unknown` too.

### Provider failure

Retry `429` and `5xx` with exponential backoff and jitter, and honour `Retry-After`. Do not retry a permanent error such
as an invalid address: suppress it. Continuing to mail dead addresses damages your sender reputation, which then hurts
delivery for everyone.

After repeated failures, open a circuit breaker for that provider. For urgent types, fail over to a second provider or
another channel. Fail over *between channels* only when content and consent allow it: an SMS fallback for a like is
expensive and annoying.

After an hour of outage at peak rates, 5,800 × 3,600 ≈ 21 million jobs may be waiting. Do not send them all. `expiresAt`
drops stale ones, and the rest are combined into digests.

### Digesting

A digest turns 200 likes into "Ana, Bo and 198 others liked your post". Group by `(user, type, groupKey)` and choose a
window:

- **Fixed window:** send at 08:00. Predictable, and right for summaries.
- **Debounce:** wait until 5 minutes pass without a new event. During a busy hour it may never fire, so add a maximum
  wait of, say, 30 minutes.
- **First now, then batch:** send the first immediately and collect the rest for 30 minutes. This suits social
  activity, because the first like is news and the 57th is not.

Store the group as one row with a count and the first few actors, updated in place, and schedule *one* job when the row
is created. Push providers also support a collapse key, so a newer notification replaces the older one on the lock
screen.

### Quiet hours and time zones

Store an **IANA zone** such as `Europe/Sofia`, not an offset, because offsets change twice a year in many places.
Compute the next allowed instant from local wall-clock time at scheduling, and check it again when the job fires, since
users travel.

Two edge cases belong in tests. When clocks go forward, 02:30 does not exist on that day, so take the next valid
instant. When they go back, 01:30 happens twice, so dedupe by local date. And "8 a.m. local" for a worldwide campaign
spreads itself over about 24 hours, which your rate limit appreciates.

Security messages ignore quiet hours.

### Inbox and unread counters

The in-app inbox is the only channel you fully control, so write **every** notification there, including those
suppressed elsewhere.

For the badge, avoid a counter that is increased and decreased by many code paths: one missed event and it is wrong
forever. Two better options:

- **Derive it:** `count(*)` of items newer than `last_seen_id`, limited to 100. The UI shows "99+", so counting further
  is waste. With an index on `(user_id, id)` this reads at most 100 entries.
- **Cache it** for busy pages, with the derived value as a repair on every inbox open.

Separate **seen** (opened the panel, clears the badge) from **read** (clicked this item, removes the highlight).
Mixing them is the usual reason why badges feel broken.

### What the client must do

Ask for push permission after the user does something that makes the benefit clear, never on page load. A denied browser
prompt can rarely be shown again. Register the push token at login and **delete it at logout**, or the next person on
that device receives the previous user's messages. Dedupe a push and an in-app event by notification id. Sync the seen
state across tabs with `BroadcastChannel`, and across devices through the live channel. When a push opens the app, fetch
the target fresh, because the notification may be hours old. Announce new items politely through an `aria-live` region
and do not steal focus.

## 7. Trade-offs and next steps

| Decision | Gained | Paid | I would change it if |
| --- | --- | --- | --- |
| Producers send events, not messages | Central preferences, caps, digests | A shared service that everyone depends on | There were two notification types in total |
| Separate lanes | Predictable latency for codes | Some idle capacity | Never |
| At-least-once, with a rule per type | No lost security messages | A rare duplicate | All providers accepted idempotency keys |
| Derived unread count | It cannot drift | A small query per page load | The inbox became the busiest query |

Next steps: a delivery dashboard per type (sent, delivered, opened, turned off), a holdout group that shows whether a
notification helps at all, and an automatic alert when a type causes unusually many opt-outs. That last metric is the
best protection the product has.

## ▶ Walkthrough

<SequencePlayer
  title="A login code overtakes a campaign, and a timeout is handled"
  :actors="[
    { id: 'auth', label: 'Auth service', icon: '🔐' },
    { id: 'dec', label: 'Decision', icon: '🧠' },
    { id: 'q', label: 'Queues', icon: '📬' },
    { id: 'send', label: 'Sender', icon: '📤' },
    { id: 'prov', label: 'Provider', icon: '🌍' },
  ]"
  :steps="[
    { label: 'bulk queue: 2 million emails waiting', over: ['q', 'send'], say: 'A campaign is running. Two million emails are waiting in the bulk queue, and that is normal.' },
    { from: 'auth', to: 'dec', label: 'login.code', say: 'A user asks for a login code. The auth service reports the event with an expiry of ten minutes.' },
    { from: 'dec', to: 'dec', label: 'dedupe, prefs, caps', say: 'Security messages skip caps and quiet hours, but duplicates and dead addresses are still checked.' },
    { from: 'dec', to: 'q', label: 'urgent lane', kind: 'event', say: 'The job enters the urgent queue, which is almost empty.' },
    { from: 'q', to: 'send', label: 'job', kind: 'event', say: 'A dedicated worker picks it up immediately.' },
    { from: 'send', to: 'prov', label: 'send + key', say: 'It calls the provider with an idempotency key, using the quota reserved for urgent mail.' },
    { from: 'prov', to: 'send', label: 'timeout', kind: 'error', say: 'No answer within five seconds. The email may or may not have been sent.' },
    { from: 'send', to: 'q', label: 'unknown, retry', kind: 'event', say: 'The attempt is recorded as unknown. For a login code, a duplicate is better than nothing, so it is retried.' },
    { from: 'q', to: 'send', label: 'job, attempt 2', kind: 'event', say: 'A second later it runs again.' },
    { from: 'send', to: 'prov', label: 'send + same key', say: 'It uses the same key. A provider that supports keys recognizes the repeat.' },
    { from: 'prov', to: 'send', label: '202 accepted', kind: 'res', say: 'Accepted. The user has the code in a few seconds, while the campaign continues undisturbed.' },
  ]"
/>

## 🎬 Watch

<VideoEmbed id="oUJbuFMyBDk" title="What is a MESSAGE QUEUE and Where is it used?" author="Gaurav Sen" />

## What interviewers look for

| Signal | Weak | Strong |
| --- | --- | --- |
| Framing | "A queue and four senders" | A decision pipeline that often says no, and records why |
| Bottleneck | Scales the workers | Notices the provider limit and computes how long a campaign takes |
| Priority | A priority field | Separate lanes, workers and quota |
| Duplicates | "Exactly once" | Keys, an unknown state, and a policy per type |
| Time | "Send at 8" | IANA zones, clock changes, re-checking before sending |

## Common pitfalls

::: warning Sending inside the business transaction
If the transaction rolls back, the user already has the email. If the email fails, the order fails. Write an outbox row
in the transaction and send afterwards.
:::

::: warning Checking preferences only at enqueue time
Hours can pass before delivery. Someone who has unsubscribed and still gets a message will report it as spam.
:::

::: warning Clearing a backlog by sending it
After an outage, 21 million stale messages do more damage than the outage did. Expire and digest them.
:::

::: warning Tokens that outlive the session
Push tokens belong to a device and a user together. Remove them at logout and when the provider reports them invalid.
:::

## Quiz

<Quiz :questions="[
  { q: 'A provider times out on a login code and does not support idempotency keys. What is the right policy?', options: ['Mark it as sent, since most timeouts succeed', 'Resend it, since a duplicate code is harmless', 'Never resend, since duplicates are always wrong', 'Ask the user which channel to use next'], answer: 1, explain: 'The outcome is unknown, so choose the better error for this type. A missing code locks the user out.' },
  { q: 'The bulk lane may use 400 emails a second. How long does a campaign of 6 million take?', options: ['About 25 minutes', 'About 1 hour', 'About 10 hours', 'About 4 hours'], answer: 3, explain: '6,000,000 / 400 = 15,000 seconds, a little over 4 hours. Adding workers does not change it.' },
  { q: 'A post is getting likes all evening. Which digest policy notifies promptly without spamming?', options: ['Send the first now, then batch every 30 minutes', 'Debounce for 5 minutes with no maximum wait', 'Send each like, with a collapse key', 'Send one summary on the next morning'], answer: 0, explain: 'The first like is news. A debounce without a maximum may never fire while likes keep coming.' },
  { q: 'The badge shows 3, but the inbox has no unread items. What is the most durable fix?', options: ['Reset all counters every night', 'Add more events that decrease the counter', 'Derive the count from items after last_seen', 'Hide the badge when it is below 5'], answer: 2, explain: 'Counters maintained by many code paths drift. A derived, capped count is cheap and always consistent with the list.' },
  { q: 'How should a user\'s quiet hours be stored?', options: ['As UTC times, computed once at signup', 'As local times plus an IANA time zone', 'As local times plus a numeric offset', 'As the country code of the user'], answer: 1, explain: 'The rule is in wall-clock time, and offsets change with daylight saving. The zone name keeps it correct.' },
]" />

## Key takeaways

- The valuable part is deciding: dedupe, preferences, caps, timing. Log the reason for every "no".
- Producers report events. One place chooses channels.
- Separate lanes with their own workers and quota. A priority field in a shared queue does not protect urgent messages.
- The provider limit sets campaign duration. Divide before you promise a time.
- A timeout means unknown, and the right reaction depends on the message type.
- Write everything to the inbox, derive the unread count, and keep seen and read apart.
