# Authorization & multi-tenancy

> After this lesson you can pick a permission model that survives new product requirements, enforce it for single objects and for lists, and separate tenants to the degree each one needs.

## Why it matters

Version one of Corkboard had `if (user.isAdmin)`. Then came board roles, then teams, then "contractors can see boards
in this folder but not export". Two years later the check exists in 60 handlers, each slightly different, plus a copy
in the frontend. Nobody can answer "Who can see this board, and why?" without reading code.

A tester changes a number in a URL and reads another company's data. Broken access control has been the top category
in recent editions of the OWASP Top 10, and object-level authorization leads its API list. The cause is usually one
missing check.

## Three models

| Model | A rule looks like | Good at | Breaks when |
| --- | --- | --- | --- |
| **RBAC**, role-based | "Admins can delete boards" | Few, stable, organization-wide roles | Access depends on *which* board: you invent `board-123-editor` roles |
| **ABAC**, attribute-based | "Allow if `doc.region == user.region` and the device is managed" | Context: time, region, classification | Someone asks "who can see this?": you must evaluate every user |
| **ReBAC**, relationship-based | "Allow if the user is a member of the board's parent workspace" | Sharing, folders, teams, nesting | Rules depend on context such as time or amount |

A typical product combines all three.

ReBAC stores **facts** as tuples and **rules** in a schema:

```txt
workspace:acme#member@user:cleo             # Cleo is a member of Acme
board:roadmap#parent@workspace:acme         # Roadmap lives in Acme
board:roadmap#editor@group:design#member    # members of Design can edit Roadmap
```

With the rule "a viewer is an editor, or a member of the parent workspace", Cleo can view Roadmap without an explicit
tuple. Google described this design in its Zanzibar paper, and open-source engines such as OpenFGA and SpiceDB follow
it. The [lab](/modules/10-security/lab) builds a small one.

For Corkboard's three per-board roles, one table is enough:

```sql
CREATE TABLE board_members (
  board_id uuid NOT NULL,
  user_id  uuid NOT NULL,
  role     text NOT NULL CHECK (role IN ('owner', 'editor', 'viewer')),
  PRIMARY KEY (board_id, user_id)
);
CREATE INDEX ON board_members (user_id);  -- which boards can this user see?
```

What you need on day one is **one function**, `can(user, action, resource)`, that every caller uses. Behind that
interface you can move from a table to an engine later.

## Where checks live

| Layer | Can decide | Cannot decide |
| --- | --- | --- |
| Client | What to show | Anything: it is a hint |
| Gateway or BFF | Is there a session? Is the tenant active? | Whether this note belongs to that board |
| Service, next to the data | Everything about the object | — |
| Database policy | "This row belongs to this tenant" as a safety net | Complex product rules, comfortably |

The service that owns the data decides, because only it knows that note 42 belongs to board 7.

**UI gating is not security, and it is still worth doing well.** Return capabilities with the resource instead of
re-implementing rules in the frontend:

```ts
interface BoardResponse {
  id: string
  title: string
  can: { edit: boolean; share: boolean; delete: boolean } // computed by the server's can()
}
```

`if (role === 'editor' || role === 'owner')` in a component is a copy of a rule, and it will drift. The server checks
again when the write arrives, because the answer may have changed and the request may not come from your UI.

## IDOR: the check that was forgotten

**Insecure direct object reference**, called BOLA (broken object-level authorization) in API security, means that the
server uses an id from the request without checking the caller's right to that object. The subtle form passes review:

```ts
app.patch('/boards/:boardId/notes/:noteId', async (req) => {
  await requireCan(req.user, 'edit', `board:${req.params.boardId}`) // checks the board in the URL
  return db.notes.update(req.params.noteId, req.body) // changes a note of any board
})
```

The fix is to make the object you change depend on the object you checked:

```sql
UPDATE notes SET text = $1 WHERE id = $2 AND board_id = $3
```

Zero rows changed means `404`. More defences, strongest first:

1. **Deny by default in the framework.** A route without a declared permission fails to start or returns `403`.
2. **Scope the data access.** A repository created with `forTenant(tenantId)` cannot express an unscoped query.
3. **Test the matrix.** Loop over the routes as owner, viewer, outsider and signed-out.
4. **Unguessable ids** (UUIDs) make guessing impractical. They are a second layer only, because ids leak through links
   and logs.

Return `404` rather than `403` when the caller may not know that the object exists.

## Filtering lists is a different problem

A list page asks: of 2 million boards, which 20 are the newest that I may see? There are three strategies:

| Strategy | How | Wins when | Loses when |
| --- | --- | --- | --- |
| **Join** | Permission rows sit in the same database, so `JOIN board_members` | Simple models. Start here | Rules involve nested groups or another service |
| **Pre-filter** | Ask for all visible ids, then `WHERE id = ANY($1)` | The user sees tens or hundreds of objects | The user sees 50,000 |
| **Post-filter** | Fetch candidates by date, check each, continue until the page is full | The user can see most of what is fetched | The hit rate is low |

The arithmetic of post-filtering: to fill a page of 20 when the user can see 5% of candidates, you check about 20 ÷
0.05 = 400 objects. At 80% visibility you check 25. An admin and a guest may need different strategies.

Two things leak even when the rows do not. **Counts**: "38 results, 3 shown" reveals 35 hidden objects. **Search**: a
snippet from a private board is a disclosure, so the index needs the same filter
([search](/modules/06-building-blocks/05-search)).

## Caching permissions and the price of revocation

Suppose each board open triggers 10 permission checks. At Corkboard's peak of 580 opens per second, that is 5,800
checks a second. With a cache at a 95% hit rate, the engine sees 290.

The cost is that a revoked permission keeps working until its entry expires. State it as a requirement: "removal takes
effect within 30 seconds, and immediately for content created after the removal". Three tools:

- **Short TTL**: the bound you can always state, 10 to 60 seconds.
- **Invalidation events**: faster on average. Events get lost, so keep the TTL.
- **Consistency tokens**: every permission change returns a version. Store it with the content written afterwards, and
  require checks for that content to be at least that fresh. This closes the worst case: you remove Bo, post something
  confidential, and Bo reads it through a stale cache.

Granting is the mirror problem: a cached "no" can outlive the share. Cache denials for a shorter time than approvals,
or not at all.

::: tip 🌉 Frontend bridge
Your client holds a permission cache too: a tab opened at 09:00 still shows an Edit button at 17:00. When a write
returns `403`, treat it as cache invalidation: refetch the board with its `can` block, roll back the optimistic change
and tell the user that access changed. Do not retry, and do not drop the edit silently: offer a way to copy the text.
:::

## Share links

"Anyone with the link" is a **capability**: possession is the permission. The token needs at least 128 random bits and
must not be the board id. Store its hash. Give it a role (viewer by default), an expiry, an owner, and a revoke button
that shows every active link. Set `Referrer-Policy: no-referrer`, and exchange the token for a session cookie on first
use, so the address bar no longer carries it. Administrators need a way to disable links for a workspace.

## Multi-tenancy: what separates customers

A **tenant** is a customer organization whose data must never mix with another's.

| | Pool: shared tables | Bridge: shared database, schema per tenant | Silo: own database or stack |
| --- | --- | --- | --- |
| Isolation | A `tenant_id` in every query | A schema boundary | Infrastructure |
| Cost for 5,000 small tenants | Lowest | Migrations run 5,000 times | Thousands of databases to operate |
| One missing `WHERE` | Leaks across tenants | Harder to hit | Not possible inside one database |
| Restore one tenant | Hard, row by row | Moderate | Easy |
| Noisy neighbour | Shared everything | Shared resources | Isolated |

The common answer is **pool by default and silo for a few**: large or regulated customers pay for their own stack.
Design for it early with a tenant directory (`tenant → placement`), so that moving a tenant is not a rewrite. It is
the routing idea of [partitioning](/modules/07-data/04-partitioning).

In a pool, **row-level security** in PostgreSQL adds a net under your code:

```sql
ALTER TABLE boards ENABLE ROW LEVEL SECURITY;
ALTER TABLE boards FORCE ROW LEVEL SECURITY;   -- applies to the table owner too
CREATE POLICY tenant_isolation ON boards
  USING (tenant_id = current_setting('app.tenant_id')::uuid);
```

Set the value per transaction with `SELECT set_config('app.tenant_id', $1, true)`. A session-level `SET` on a pooled
connection survives into another tenant's request. Superusers and roles with `BYPASSRLS` skip policies, so the app
must connect as neither. If the setting is missing, the query fails, as it should.

**Noisy neighbours.** Put limits on requests, concurrent jobs and query time *per tenant*, and give queues fair
scheduling. With 1,000 import jobs from tenant A ahead of 1 from tenant B, at 2 seconds each on 10 workers, B waits
1,000 × 2 ÷ 10 = 200 seconds in a single queue. With round-robin per tenant, B waits at most about 2 seconds.

**Every shared key needs the tenant in it**: cache keys, storage paths, search filters, idempotency keys, rate-limit
buckets, metrics. `cache.get('settings')` can leak across tenants just as SQL can. Per-tenant encryption keys add a
stronger boundary and make deletion easier, the topic of the [next lesson](/modules/10-security/04-privacy-abuse).

::: info 📌 Corkboard
Per-board roles owner, editor and viewer live in `board_members`, next to the boards, behind one `can()` function.
Tenancy is a pool with `tenant_id` and row-level security. Later partitioning is by `board_id`, and no board ever
spans tenants. The gateway checks a role when a stream opens and every 5 minutes. Writes are checked on every op,
uncached, which is cheap at a peak of 1,160 per second against a primary key. A permission engine enters the plan only
when nested teams do.
:::

## Choosing

| Option | Choose it when | Avoid it when |
| --- | --- | --- |
| Roles in a table plus `can()` | Fewer than about ten roles, one database | Customers need nested groups or folders |
| ReBAC engine | Sharing and hierarchy are the product; several services check | Three roles, small team: it is one more critical dependency |
| Attribute policies | Context rules, compliance conditions | "Who has access?" needs a quick answer |
| Pool with row-level security | Many small tenants | A contract demands physical isolation |
| Silo | Few large tenants, residency, custom keys | Thousands of free tenants |

## ▶ Walkthrough

<SequencePlayer
  title="Removing a member, without a stale window for new content"
  :actors="[
    { id: 'ana', label: 'Ana (owner)', icon: '👩‍💼' },
    { id: 'api', label: 'Boards API', icon: '🖥️' },
    { id: 'perm', label: 'Permissions', icon: '⚖️' },
    { id: 'bo', label: 'Bo', icon: '👤' },
  ]"
  :steps="[
    { from: 'bo', to: 'api', label: 'GET /boards/7', say: 'Bo opens the board as an editor through the design group.' },
    { from: 'api', to: 'perm', label: 'check(bo, view, 7)', say: 'The API caches the yes for thirty seconds.' },
    { from: 'ana', to: 'api', label: 'remove Bo', say: 'Ana removes Bo. The API checks that Ana may manage members.' },
    { from: 'perm', to: 'api', label: 'deleted, version 812', kind: 'res', say: 'The relationship is deleted. The version number is the consistency token.' },
    { from: 'ana', to: 'api', label: 'add confidential note', say: 'Two seconds later Ana adds a note. The API stores version 812 with it.' },
    { from: 'bo', to: 'api', label: 'GET /boards/7', say: 'Bo refreshes. The cached yes is five seconds old.' },
    { from: 'api', to: 'perm', label: 'check at least v812', say: 'The board now carries version 812, so the older cached answer is not acceptable.' },
    { from: 'api', to: 'bo', label: '404', kind: 'error', say: 'A fresh evaluation says no, so Bo gets not found. Without the token, Bo could have read the new note for another twenty five seconds.' },
  ]"
/>

## Common pitfalls

::: warning Checking the parent and changing the child
A valid check on board 7 says nothing about note 42. Tie them together in the query.
:::

::: warning Forgetting the side doors
Exports, webhooks, search, notifications, link previews and admin tools read the same data and need the same `can()`.
An email that quotes a note is a read.
:::

::: warning Letting users grant what they do not have
An editor who can call "invite" with `role: 'owner'` has just promoted a friend. Check the granted role against the
role of the person granting it.
:::

## Quiz

<Quiz :questions="[
  { q: 'Users share boards with people, teams and nested teams. Which model fits best?', options: ['Global roles such as admin and member', 'Attributes such as device and region', 'Relationships between users and groups', 'One role per board in the user record'], answer: 2, explain: 'Relationships express nesting directly.' },
  { q: 'A list endpoint post-filters by permission. A guest can see 2% of candidates. What happens for a page of 20?', options: ['About 1,000 candidates are checked', 'About 40 candidates are checked', 'Exactly 20 candidates are checked', 'The database filters at no cost'], answer: 0, explain: '20 / 0.02 = 1,000. At that ratio, pre-filter or join.' },
  { q: 'With row-level security and a connection pool, how should the tenant id be set?', options: ['Once, when the process starts', 'With a session-level SET', 'Only in the WHERE clause', 'Inside each transaction, local to it'], answer: 3, explain: 'A session-level value stays on the pooled connection for the next request.' },
  { q: 'Tenant A enqueues 5,000 exports and other tenants wait for an hour. What is the best first fix?', options: ['Move tenant A to its own database', 'Run the exports on larger machines', 'Schedule the queue fairly per tenant', 'Ask tenant A to export at night'], answer: 2, explain: 'The problem is ordering, not capacity.' },
]" />

## Key takeaways

- Put every decision behind one `can(user, action, resource)`.
- RBAC for organization-wide roles, ReBAC for sharing and hierarchy, attributes for context.
- Enforce where the data lives, deny by default, and tie the row you touch to the object you checked.
- For lists, pick join, pre-filter or post-filter by the share of visible objects.
- State your revocation delay as a number, with consistency tokens where zero is required.
- Pool tenants by default, put the tenant in every shared key, and keep a tenant directory.
