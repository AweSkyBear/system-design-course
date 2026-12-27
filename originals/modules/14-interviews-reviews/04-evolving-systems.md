# Evolving a live system

> After this lesson you can replace a part of a running system in small, reversible steps, prove that the new part is
> correct before users depend on it, and know when a rewrite is justified.

## Why it matters

Most design exercises start with an empty board. Your work does not. The feed is served by a nine-year-old endpoint,
three apps depend on it, and one of them has been in the app store since before you joined. The new design is ready.
The question that decides about success is not on the diagram: **how do we get from here to there while people are using
it?**

The answer is nearly always the same in form. Run old and new side by side, move over gradually, compare, and make
every step reversible. Only then remove the old part.

## Principle: every step can be undone

A big cutover puts all risk into one night. The alternative is a sequence of steps, each of which

- can be deployed on its own;
- keeps the system correct, also while old and new versions run together;
- has a check that says whether it worked;
- has a way back that takes minutes.

Find the **point of no return** in the plan: the first step after which going back loses data. Often it is the first
write that only the new system stores. Push it as late as possible, and do not pass it on a Friday.

## Strangler fig: replace from the outside

Martin Fowler named this pattern after a plant that grows around a tree until it can stand alone. You put a **facade**
in front of the old system. All traffic passes through it. Then you move one route at a time behind it.

<ArchDiagram
  title="Strangler migration of a feed endpoint"
  :nodes="[
    { id: 'web', label: 'Clients', icon: '🌐', col: 2, row: 1, kind: 'client', note: 'Web and mobile apps. They never learn which system answers, so old app versions keep working.' },
    { id: 'gw', label: 'Facade / BFF', icon: '🚦', col: 2, row: 2.3, kind: 'edge', note: 'Routes each request to old or new, by path and by a percentage from a flag. Rolling back means changing a number.' },
    { id: 'old', label: 'Legacy feed', icon: '🏚️', col: 1, row: 3.7, kind: 'service', until: 3, note: 'Answers everything at first. Its behavior, including the odd parts, is the real specification.' },
    { id: 'new', label: 'New feed', icon: '✨', col: 3, row: 3.7, kind: 'service', at: 2, note: 'Takes copies of real traffic first, then a growing share of users.' },
    { id: 'odb', label: 'Old database', icon: '🗄️', col: 1, row: 5.1, kind: 'data', until: 3, note: 'The source of truth until the final switch.' },
    { id: 'ndb', label: 'New database', icon: '🐘', col: 3, row: 5.1, kind: 'data', at: 2, note: 'Filled by a backfill plus continuous synchronization, and compared with the old one.' },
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
    { title: 'Insert the facade', say: 'Nothing changes for users. All traffic now passes a point that you control. Watch latency: you have added a hop.' },
    { title: 'Build and shadow', say: 'The new service receives copies of real requests. Its answers are compared and thrown away. Users still get the old answer.' },
    { title: 'Shift traffic', say: 'One percent, then ten, then fifty, with a check at every step. Going back is a flag change.' },
    { title: 'Remove the old system', say: 'The step that gets forgotten. Without it, you now operate two systems instead of one.' },
  ]"
/>

The cost is real: two systems to run, a synchronization to maintain, and a facade that can become a dumping ground.
The pattern pays when the system is large and routes can be separated. For a small service with one client, switching
over a weekend may be simpler.

## Expand and contract: changing contracts and schemas

You want to rename `name` to `displayName`. You cannot change server and clients in the same instant. For columns the
same is true: during a deploy, old and new code read the same table. So you go through a phase in which **both** forms
are valid.

1. **Expand.** Add the new form next to the old one. Nothing breaks, because nothing was removed.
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

The counter is the important line. Without it, step 3 is a guess and is therefore postponed for years. Order matters
too: readers must understand the new form **before** any writer uses it alone.

::: tip 🌉 Frontend bridge
You have done this with component props: accept both `isOpen` and `open`, log a warning for the old one, run a codemod,
and remove it in the next major version. A database column is a prop with several million call sites and no compiler.
:::

## Changing the data store: dual write, verified read

Moving to another database is the hardest case, because data keeps changing while you copy it.

1. **Capture changes.** From now on, each write also reaches the new store.
2. **Backfill** the history, in batches, with a limit on speed. It must not overwrite newer data: insert only if the
   row is missing or has a lower version.
3. **Verify.** Read both, compare, count the differences, return the old answer.
4. **Switch reads** behind a flag, in percentages.
5. **Switch the source of truth.** Keep synchronizing backwards, so that you can still return.
6. **Stop** the reverse synchronization. This is the point of no return. Then delete.

A naive dual write has a gap. If the application writes to A and then crashes, B misses the change and nobody notices.
A safer form writes once and derives the second write: from the [outbox](/modules/08-distributed/04-idempotency-sagas)
or from the change log of the database. If you do write twice, keep one store authoritative and run a repair job.

The verified read is a small function with great value:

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

Two details need care. `sameFeed` must ignore differences that do not matter, such as timestamps of the response, or
the report will be all noise. And shadow traffic is **real load**: at 100% it doubles the reads that reach shared
dependencies. Begin with 1%. Never shadow a request with side effects unless they are switched off, or people will
receive two emails.

How long do you verify? Think in rare cases. If 1 request in 100,000 is wrong, 10,000 matching requests prove little:
you would see no error about 90% of the time. With 300,000 matches and no difference, the error rate is probably below
1 in 100,000 (at 95% confidence, by the "rule of three": 3 ÷ n).

## Flags and gradual rollout

A flag separates **deploying** code from **releasing** behavior. For migrations:

- **Assign by user id**, not per request, or people will jump between two behaviors.
- **Grow in steps** such as 1, 5, 25, 50 and 100 percent, and wait at each long enough for the slow problems: a daily
  job, the evening peak, a full cache lifetime.
- **Decide the stop rule in advance.** "If the error rate rises by more than 0.1 points or p95 by 20%, go back." In the
  moment, everyone finds reasons to wait a little longer.
- **Test both sides**, and also going back.
- **Give each flag an owner and an end date.** Ten forgotten flags are 1,024 possible combinations.

## Migrating a frontend step by step

The same ideas apply when an old single-page app has to become something else.

| Technique | Works for | Watch out for |
| --- | --- | --- |
| Route by route, at the proxy or CDN | Separate pages; the cleanest cut | Full page load between old and new; shared session |
| Component by component, inside the old app | Large screens you cannot move at once | Two frameworks in the bundle, for a limited time |
| New shell around the old app | Navigation and login change first | An iframe or mount API that stays forever |

Route by route is the default. Share the session cookie, the design tokens and the analytics, and nothing else. Set a
**budget for the double phase**, such as "at most 60 KB of additional JavaScript until March". Otherwise the
performance costs are permanent and the migration is not.

Freeze new features on old pages early. A migration loses when the old part grows faster than it is replaced.

## Retiring an API

Clients you do not control need time and signals:

1. Publish the replacement and a guide. Announce an end date.
2. Mark responses. HTTP has a [`Sunset`](https://www.rfc-editor.org/rfc/rfc8594) header for the end date and a
   [`Deprecation`](https://www.rfc-editor.org/rfc/rfc9745) header.
3. Measure **by client and version**. Contact the ones who remain.
4. Rehearse with short announced outages (a "brownout"), so that forgotten clients show up while help is available.
5. Switch off, answer with `410 Gone` and a link, and later delete.

For your own web app the "client" is an open tab. Send the build version with requests, and let the server ask very
old ones to reload, at a moment when no input is lost.

## Rollback planning

For each step, write down four things: **trigger, action, duration, data.** The last is often missing: what happens to
data that was written in the new form after the switch?

| Step | Way back | What about the data |
| --- | --- | --- |
| Shadow traffic | Flag to 0% | None written |
| 10% of reads | Flag to 0% | None written |
| New store is authoritative, reverse sync on | Switch back | Old store is up to date, minus the sync delay |
| Reverse sync off | None: only forward | New writes exist in one place |

A rollback that has never been tried is a hope. Do it once at 1%.

## When is a rewrite justified?

Rarely. The old code contains hundreds of answers to questions nobody remembers asking, and during a rewrite users
receive nothing. A full rewrite can be right when **several** of these hold:

- The platform is at its end: no security updates, nobody can be hired for it.
- The basic model is wrong, such as single-user data where collaboration is needed, and no step leads there.
- It is small enough to finish in about a quarter.
- Nobody uses it yet, or users can move by choice.

"The code is ugly" is not on the list. Even then, prefer to rewrite **behind a facade**, one capability at a time. That
is a strangler migration, and you can stop halfway with a benefit.

## Killing the old system

The value of a migration arrives at the end: one system fewer. Plan the end like a feature, with an owner and a date.
Turn it off before you delete it. First stop the traffic, then stop the processes but keep the data for a few weeks, and
then delete data, jobs, alerts, flags, dashboards and access rights. The week in which it was only off tells you who
was still using it.

::: info 📌 Corkboard
Collaborative text (CRDT) replaces last-writer-wins for one field, the note's text:

- **Expand:** clients learn to read a new op type, `text.update`, a full release before any client sends it. Old ops
  stay valid.
- **Migrate:** new clients send `text.update` for 1% of boards. The rollout is **per board**, not per user, because all
  editors of a board must use the same rule.
- **Contract:** edits can be up to 7 days old when they arrive from an offline client. So the server must accept the old
  form for at least 7 days after the last old client was seen.

The offline promise from the requirements sets the length of the migration.
:::

## Choosing

| Technique | Choose it when | Avoid it when |
| --- | --- | --- |
| Strangler facade | Large system, separable routes | One client and one weekend are enough |
| Expand and contract | A contract or schema with independent deploys | Nothing is in production yet |
| Shadow traffic | Read-heavy logic with comparable results | Requests have side effects you cannot switch off |
| Percentage rollout | Errors are visible in metrics quickly | An error would be irreversible for each affected user |
| Planned downtime | Low traffic, users accept it, much simpler | You promised availability, or it cannot be rehearsed |
| Rewrite | End of platform, wrong model, small scope | The motive is taste |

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
    { from: 'u', to: 'f', label: 'GET /feed', say: 'All traffic goes through the facade. Users do not know that a migration has begun.' },
    { from: 'f', to: 'o', label: 'real request', say: 'The old system still gives the answer that users see.' },
    { from: 'f', to: 'n', label: 'copy, 1%', kind: 'event', say: 'One percent of requests are also sent to the new system. Nobody waits for them.' },
    { from: 'n', to: 'f', label: 'differs in 0.4%', kind: 'error', say: 'The comparison finds differences. The old feed hides posts from muted users, a rule that no document mentioned.' },
    { label: 'fix, shadow again: 0 diffs in 300,000', over: ['f', 'n'], say: 'After the fix, three hundred thousand comparisons match. Any remaining error is probably rarer than one in a hundred thousand.' },
    { from: 'f', to: 'n', label: 'flag: 5% of users', say: 'Now real users get the new answer, chosen by user id so that each person sees one stable behavior.' },
    { from: 'n', to: 'f', label: 'p95 up 30%', kind: 'error', say: 'Latency crosses the limit that was agreed in advance. There is no debate.' },
    { from: 'f', to: 'o', label: 'flag: 0%', say: 'Back to the old system within a minute. Nothing was written, so nothing has to be repaired.' },
    { from: 'f', to: 'n', label: '5 → 25 → 100%', say: 'With a missing index added, the rollout continues, with a wait at each step.' },
    { from: 'f', to: 'o', label: 'off for 2 weeks', kind: 'event', say: 'The old service is stopped but not deleted. One forgotten report breaks and is moved.' },
    { label: 'delete code, data, alerts, flag', over: ['f', 'o'], say: 'Now the migration is finished, and the team runs one system again.' },
  ]"
/>

## 🎬 Watch

<VideoEmbed id="wgdBVIX9ifA" title="Microservices • Martin Fowler • GOTO 2014" author="GOTO Conferences" />

## Common pitfalls

::: warning Stopping at 90%
The last clients are the difficult ones, and enthusiasm has moved on. You now pay for two systems with no date in
sight. Reserve time for the last 10% before you start.
:::

::: warning Improving while migrating
Change behavior or change the implementation, not both at once. If results differ on purpose, the comparison can no
longer find accidents. Copy first, even the odd parts. Improve later.
:::

::: warning No measurement before the start
If you did not record latency, errors and cost of the old system, you cannot show that the new one is better, and you
cannot set a stop rule.
:::

## Quiz

<Quiz :questions="[
  { q: 'You rename an API field. Web clients can stay open for two weeks. What is the safest order?', options: ['Change server and client in the same deployment', 'Serve both, move clients, remove at zero use', 'Change the clients first, and the server after', 'Create a v2 of the API and switch off v1'], answer: 1, explain: 'Expand, migrate, contract. A counter for the old field tells you when two-week-old tabs are gone.' },
  { q: 'Shadow reads of the new service match in 10,000 out of 10,000 cases. What can you conclude?', options: ['The new service is correct for every request', 'Nothing, since shadow reads are not real users', 'The error rate is probably below about 1 in 3,300', 'The error rate is certainly below 1 in 10,000'], answer: 2, explain: 'By the rule of three, 3 ÷ 10,000 is the 95% upper bound, or about 1 in 3,300. Rarer errors need more comparisons.' },
  { q: 'Which step in a database move is the point of no return?', options: ['Starting the backfill of the old rows', 'Sending 10% of the reads to the new store', 'Making the new store authoritative with reverse sync', 'Switching off the sync back to the old store'], answer: 3, explain: 'As long as the old store receives all writes, you can return. After that, going back loses data.' },
  { q: 'A team wants to rewrite a large, stable app because the code is hard to read. What do you propose?', options: ['Move one route at a time behind a facade', 'Approve it, since quality has a value', 'Freeze all features until it is finished', 'Refuse it, since rewrites always fail'], answer: 0, explain: 'Step by step you deliver value early and can stop at any time. Readability alone does not justify a full rewrite.' },
  { q: 'Why roll out collaborative text per board and not per user?', options: ['Boards are fewer, so the rollout is faster', 'All editors of a board need the same merge rule', 'Flags cannot be evaluated for a single user', 'It makes the shadow comparison unnecessary'], answer: 1, explain: 'If two people edit one note under different rules, their copies can diverge. The rollout unit must match the unit of consistency.' },
]" />

## Key takeaways

- Small, reversible steps beat a cutover. Know the **point of no return** and move it to the end.
- **Strangler facade** for systems, **expand and contract** for contracts and schemas.
- Prove the new part with **shadow traffic** and comparisons, and use enough of them for the errors you fear.
- Roll out by the unit that must be consistent, with a stop rule agreed in advance.
- Rewrites need more than ugly code as a reason.
- The benefit comes when the old system is **deleted**. Plan that day first.
