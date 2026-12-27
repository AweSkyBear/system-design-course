# Evolving a live system

> After this lesson you can replace a part of a running system in small, reversible steps, prove that the new part is
> correct before users depend on it, and know when a rewrite is justified.

## Why it matters

Most design exercises start with an empty board. Your work does not. The feed is served by a nine-year-old endpoint
that three apps depend on. The new design is ready. **How do we get from here to there while people are using it?**

The answer is nearly always to run old and new side by side, compare, move over gradually, and only then remove the
old part.

## Principle: every step can be undone

A big cutover puts all risk into one night. The alternative is a sequence of steps, each of which

- can be deployed on its own, and stays correct while old and new run together;
- has a check, and a way back that takes minutes.

Find the **point of no return** in the plan: the first step after which going back loses data. Often it is the first
write that only the new system stores. Push it as late as possible.

## Strangler fig: replace from the outside

Martin Fowler named this pattern after a plant that grows around a tree. You put a **facade** in front of the old
system, and move one route at a time behind it.

<ArchDiagram
  title="Strangler migration of a feed endpoint"
  :nodes="[
    { id: 'web', label: 'Clients', icon: '🌐', col: 2, row: 1, kind: 'client', note: 'They never learn which system answers, so old app versions keep working.' },
    { id: 'gw', label: 'Facade / BFF', icon: '🚦', col: 2, row: 2.3, kind: 'edge', note: 'Routes each request to old or new, by path and by a percentage from a flag.' },
    { id: 'old', label: 'Legacy feed', icon: '🏚️', col: 1, row: 3.7, kind: 'service', until: 3, note: 'Its behavior, including the odd parts, is the real specification.' },
    { id: 'new', label: 'New feed', icon: '✨', col: 3, row: 3.7, kind: 'service', at: 2, note: 'Takes shadow traffic first, then real users.' },
    { id: 'odb', label: 'Old database', icon: '🗄️', col: 1, row: 5.1, kind: 'data', until: 3, note: 'The source of truth until the final switch.' },
    { id: 'ndb', label: 'New database', icon: '🐘', col: 3, row: 5.1, kind: 'data', at: 2, note: 'Filled by a backfill plus continuous synchronization.' },
  ]"
  :edges="[
    { from: 'web', to: 'gw', label: 'HTTPS' },
    { from: 'gw', to: 'old', label: '100% → 0%', until: 3 },
    { from: 'gw', to: 'new', label: 'shadow copy', kind: 'async', at: 2, until: 2 },
    { from: 'gw', to: 'new', label: '1% → 100%', at: 3 },
    { from: 'old', to: 'odb', label: 'SQL', until: 3 },
    { from: 'new', to: 'ndb', label: 'SQL', at: 2 },
    { from: 'odb', to: 'ndb', label: 'sync', kind: 'async', at: 2, until: 3 },
  ]"
  :stages="[
    { title: 'Insert the facade', say: 'All traffic now passes a point that you control. Watch latency: you have added a hop.' },
    { title: 'Build and shadow', say: 'The new service receives copies of real requests. Its answers are compared and thrown away.' },
    { title: 'Shift traffic', say: 'One percent, then ten, then fifty. Going back is a flag change.' },
    { title: 'Remove the old system', say: 'Without this step, you operate two systems.' },
  ]"
/>

The cost: two systems to run, a synchronization to maintain, and a facade that can become a dumping ground.

## Expand and contract: changing contracts and schemas

You want to rename `name` to `displayName`. You cannot change server and clients in the same instant, and during a
deploy, old and new code read the same table. So **both** forms must be valid for a while.

1. **Expand.** Add the new form next to the old one.
2. **Migrate.** Write both. Backfill old rows. Move readers one after another.
3. **Contract.** When measurement shows that nobody uses the old form, remove it.

```ts
// Expand: the server returns both; it accepts either and stores both.
function toResponse(user: UserRow) {
  return { id: user.id, name: user.display_name, displayName: user.display_name }
}
function readName(body: { name?: string; displayName?: string }) {
  if (body.displayName === undefined && body.name !== undefined) metrics.increment('user.legacy_name')
  return body.displayName ?? body.name
}
```

Without the counter, step 3 is a guess. Order matters too: readers must understand the new form **before** any writer
uses it alone.

::: tip 🌉 Frontend bridge
You have done this with component props: accept both `isOpen` and `open`, warn about the old one, and remove it in the
next major version. A database column is a prop with several million call sites and no compiler.
:::

## Changing the data store: dual write, verified read

This is the hardest case, because data keeps changing while you copy it.

1. **Capture changes.** Each write also reaches the new store.
2. **Backfill** the history in batches, with a limit on speed. Insert only if the row is missing or has a lower
   version, to protect newer data.
3. **Verify.** Read both, compare, count the differences, return the old answer.
4. **Switch reads** behind a flag, in percentages.
5. **Switch the source of truth**, but keep synchronizing backwards.
6. **Stop** the reverse synchronization. This is the point of no return. Then delete.

A naive dual write has a gap: if the application writes to A and then crashes, B misses the change. A safer form
derives the second write from the [outbox](/modules/08-distributed/04-idempotency-sagas) or from the change log of the
database. If you do write twice, keep one store authoritative and run a repair job.

The verified read:

```ts
export async function readFeed(userId: string, flags: Flags): Promise<Feed> {
  const useNew = inRollout(userId, flags.newFeedPercent) // stable per user, not random per request
  const current = useNew ? await newFeed(userId) : await oldFeed(userId)

  if (!useNew && inRollout(userId, flags.shadowPercent)) {
    // Not awaited: a slow or failing shadow read must never affect the user.
    void withTimeout(newFeed(userId), 500)
      .then((candidate) => metrics.increment(sameFeed(current, candidate) ? 'shadow.match' : 'shadow.diff'))
      .catch(() => metrics.increment('shadow.error'))
  }
  return current
}
```

`sameFeed` must ignore differences that do not matter, such as response timestamps. Shadow traffic is **real load**:
at 100% it doubles the reads that reach shared dependencies. Begin with 1%. Never shadow a request with side effects
unless they are switched off, or people will receive two emails.

If 1 request in 100,000 is wrong, 10,000 requests show no error about 90% of the time. With 300,000 matches and no
difference, the error rate is probably below 1 in 100,000 (at 95% confidence, by the "rule of three": 3 ÷ n).

## Flags and gradual rollout

A flag separates **deploying** code from **releasing** behavior. For migrations:

- **Assign by user id**, not per request, or people jump between two behaviors.
- **Grow in steps** such as 1, 5, 25, 50 and 100 percent, each long enough to include a daily job, the evening peak
  and a full cache lifetime.
- **Decide the stop rule in advance.** "If the error rate rises by more than 0.1 points or p95 by 20%, go back."
- **Test both sides.**
- **Give each flag an owner and an end date.** Ten forgotten flags are 1,024 possible combinations.

## Migrating a frontend step by step

| Technique | Works for | Watch out for |
| --- | --- | --- |
| Route by route, at the proxy or CDN | Separate pages | Full page load between old and new; shared session |
| Component by component, inside the old app | Large screens you cannot move at once | Two frameworks in the bundle, for a limited time |

Route by route is the default. Share only the session cookie, the design tokens and the analytics. Set a **budget for
the double phase**, such as "at most 60 KB of additional JavaScript until March". Freeze new features on old pages
early.

## Retiring an API

1. Publish the replacement, a guide and an end date.
2. Mark responses with the HTTP headers [`Sunset`](https://www.rfc-editor.org/rfc/rfc8594) (the end date) and
   [`Deprecation`](https://www.rfc-editor.org/rfc/rfc9745).
3. Measure **by client and version**, and contact those who remain.
4. Rehearse with short announced outages ("brownouts"), so that forgotten clients show up.
5. Switch off, answer with `410 Gone` and a link, and later delete.

For your own web app the "client" is an open tab. Let the server ask old builds to reload when no input is lost.

## Rollback planning

For each step, write down **trigger, action, duration and data**: what happens to data written after the switch?

| Step | Way back | What about the data |
| --- | --- | --- |
| Shadow traffic, or 10% of reads | Flag to 0% | None written |
| New store is authoritative, reverse sync on | Switch back | Old store is up to date, minus the sync delay |
| Reverse sync off | None: only forward | New writes exist in one place |

Try the rollback once, at 1%.

## When is a rewrite justified?

Rarely. The old code contains hundreds of answers to questions nobody remembers asking, and users receive nothing
until the rewrite is done. A full rewrite can be right when **several** of these hold:

- The platform is at its end: no security updates, nobody can be hired for it.
- The basic model is wrong, such as single-user data where collaboration is needed, and no step leads there.
- It is small enough to finish in about a quarter.

"The code is ugly" is not on the list. Even then, rewrite **behind a facade**, one capability at a time, so that you
can stop halfway.

## Killing the old system

Plan the end like a feature, with an owner and a date. First stop the traffic, then the processes, but keep the data
for a few weeks to learn who was still using it. Then delete data, jobs, alerts, flags, dashboards and access rights.

::: info 📌 Corkboard
Collaborative text (CRDT) replaces last-writer-wins for the note's text:

- **Expand:** clients learn to read a new op type, `text.update`, a full release before any client sends it.
- **Migrate:** new clients send `text.update` for 1% of boards. The rollout is **per board**, not per user, because all
  editors of a board must use the same rule.
- **Contract:** offline edits can arrive up to 7 days late, so the server must accept the old form for at least 7 days
  after the last old client was seen.
:::

## Choosing

| Technique | Choose it when | Avoid it when |
| --- | --- | --- |
| Strangler facade | Large system, separable routes | One client and one weekend are enough |
| Expand and contract | A contract or schema with independent deploys | Nothing is in production yet |
| Shadow traffic | Read-heavy logic with comparable results | Requests have side effects you cannot switch off |
| Percentage rollout | Errors are visible in metrics quickly | An error would be irreversible for each affected user |
| Planned downtime | Low traffic, and users accept it | You promised availability, or it cannot be rehearsed |

## ▶ Walkthrough

<SequencePlayer
  title="Shadow, shift, switch off"
  :actors="[
    { id: 'u', label: 'Users', icon: '🌐' },
    { id: 'f', label: 'Facade', icon: '🚦' },
    { id: 'o', label: 'Old feed', icon: '🏚️' },
    { id: 'n', label: 'New feed', icon: '✨' },
  ]"
  :steps="[
    { from: 'u', to: 'f', label: 'GET /feed', say: 'All traffic goes through the facade. The old system still answers.' },
    { from: 'f', to: 'n', label: 'copy, 1%', kind: 'event', say: 'One percent of requests also go to the new system, and nobody waits.' },
    { from: 'n', to: 'f', label: 'differs in 0.4%', kind: 'error', say: 'The old feed hides posts from muted users, a rule that no document mentioned.' },
    { label: 'fix, shadow again: 0 diffs in 300,000', over: ['f', 'n'], say: 'Any remaining error is probably rarer than 1 in 100,000.' },
    { from: 'f', to: 'n', label: 'flag: 5% of users', say: 'Real users get the new answer, chosen by user id.' },
    { from: 'n', to: 'f', label: 'p95 up 30%', kind: 'error', say: 'Latency crosses the agreed limit.' },
    { from: 'f', to: 'o', label: 'flag: 0%', say: 'Back to the old system within a minute.' },
    { from: 'f', to: 'n', label: '5 → 25 → 100%', say: 'With a missing index added, the rollout continues.' },
    { label: 'off for 2 weeks, then delete', over: ['f', 'o'], say: 'While the old service is stopped, one forgotten report breaks and is moved. Then code, data, alerts and flag go.' },
  ]"
/>

## 🎬 Watch

<VideoEmbed id="wgdBVIX9ifA" title="Microservices • Martin Fowler • GOTO 2014" author="GOTO Conferences" />

## Common pitfalls

::: warning Stopping at 90%
The last clients are the difficult ones, and until they move you pay for two systems. Reserve time for them before you
start.
:::

::: warning Improving while migrating
If results differ on purpose, the comparison can no longer find accidents. Copy first, improve later.
:::

::: warning No measurement before the start
Record latency, errors and cost of the old system first. Otherwise you can neither prove an improvement nor set a stop
rule.
:::

## Quiz

<Quiz :questions="[
  { q: 'You rename an API field. Web clients can stay open for two weeks. What is the safest order?', options: ['Change server and client in the same deployment', 'Serve both, move clients, remove at zero use', 'Change the clients first, and the server after', 'Create a v2 of the API and switch off v1'], answer: 1, explain: 'A counter for the old field tells you when two-week-old tabs are gone.' },
  { q: 'Shadow reads of the new service match in 10,000 out of 10,000 cases. What can you conclude?', options: ['The new service is always correct', 'Nothing, since these are not real users', 'The error rate is probably below about 1 in 3,300', 'The error rate is certainly below 1 in 10,000'], answer: 2, explain: 'By the rule of three, 3 ÷ 10,000 is the 95% upper bound, or about 1 in 3,300.' },
  { q: 'Which step in a database move is the point of no return?', options: ['Starting the backfill of the old rows', 'Sending 10% of the reads to the new store', 'Making the new store authoritative with reverse sync', 'Switching off the sync back to the old store'], answer: 3, explain: 'After that, the old store misses writes, so going back loses data.' },
  { q: 'A team wants to rewrite a large, stable app because the code is hard to read. What do you propose?', options: ['Move one route at a time behind a facade', 'Approve it, since quality has a value', 'Freeze all features until it is finished', 'Refuse it, since rewrites always fail'], answer: 0, explain: 'Readability alone does not justify a full rewrite.' },
]" />

## Key takeaways

- Small, reversible steps beat a cutover, with the **point of no return** at the end.
- **Strangler facade** for systems, **expand and contract** for contracts and schemas.
- Prove the new part with enough **shadow traffic** for the errors you fear.
- Roll out by the unit that must be consistent, with a stop rule agreed in advance.
- The benefit comes when the old system is **deleted**.
