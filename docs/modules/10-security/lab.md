# Lab: relationship-based authorization

**Goal:** answer "may this user do this?" from stored relationships, explain every answer, watch a cache serve a
permission that was already revoked, and close an IDOR hole in a small local API.

<LabLink lab="10-authorization" />

## The model

The engine stores **relation tuples**: `board:roadmap#editor@user:ana` reads "ana is an editor of the roadmap board".
The part after `@` can also be a whole set of users (`group:design#member`), everyone (`user:*`, a public link) or
another object (`board:roadmap#parent@workspace:acme`).

Tuples are data and change all day. The **schema** in `src/schema.ts` is code and changes in a pull request:

```ts
board: {
  parent: [],
  owner: [],
  editor: [computed('owner'), inherited('parent', 'admin')],
  viewer: [computed('editor'), inherited('parent', 'member')],
}
```

An editor is anyone with an editor tuple, or an owner, or an admin of the parent workspace. A viewer is anyone with a
viewer tuple, or an editor, or a member of the parent workspace. Nothing else about permissions exists in the code.

<ArchDiagram
  title="What the lab builds"
  :nodes="[
    { id: 'client', label: 'Client', icon: '🌐', col: 2, row: 1, kind: 'client', note: 'Sends a session cookie and a board id. Both can be anything an attacker likes.' },
    { id: 'api', label: 'Notes API', icon: '🖥️', col: 2, row: 2, kind: 'service', note: 'src/api.ts. Three routes, in a vulnerable and a fixed version.' },
    { id: 'cache', label: 'Cached checker', icon: '⚡', col: 1, row: 3, kind: 'service', note: 'src/cache.ts. Remembers answers for 30 seconds unless a consistency token asks for newer data. The CLI scenario uses it, the API calls the engine directly.' },
    { id: 'engine', label: 'Engine', icon: '⚖️', col: 2.5, row: 4, kind: 'service', note: 'src/engine.ts. Walks tuples and schema rules, breadth first, and returns the chain that granted access.' },
    { id: 'tuples', label: 'Tuple store', icon: '🗂️', col: 2.5, row: 5, kind: 'data', note: 'src/store.ts. Relation tuples plus a revision number that grows with every change.' },
    { id: 'schema', label: 'Schema', icon: '📜', col: 4, row: 4, kind: 'data', note: 'src/schema.ts. Which relations imply which others. Reviewed like code.' },
  ]"
  :edges="[
    { from: 'client', to: 'api', label: 'cookie + id' },
    { from: 'api', to: 'engine', label: 'check' },
    { from: 'cache', to: 'engine', label: 'on a miss' },
    { from: 'engine', to: 'tuples', label: 'range reads' },
    { from: 'engine', to: 'schema', label: 'rules' },
  ]"
/>

## Step 1: ask questions

Run `npm run dev`. The first section asks six questions:

```text
1. check: may this user do this?
────────────────────────────────
ALLOW user:cleo editor board:roadmap  (4 tuple reads)
ALLOW user:dan viewer board:roadmap  (9 tuple reads)
ALLOW user:ana editor board:roadmap  (5 tuple reads)
DENY  user:cleo viewer board:salaries  (5 tuple reads)
ALLOW user:stranger viewer board:welcome  (2 tuple reads)
DENY  user:stranger editor board:welcome  (4 tuple reads)
```

Read `src/fixture.ts` and predict each answer before you look for it in the code.

- **Cost follows the shape of the data.** Dan sits in a group inside a group, so his check takes 9 reads. Deep
  nesting is a latency decision that customers make for you.
- **"No" is expensive.** A yes can stop at the first match. A no must exhaust every path. Denied checks are common
  in list filtering, which is why step 3 matters.
- **Cleo is denied on `salaries`** although Cleo belongs to the workspace. That board has no `parent` tuple, so
  nothing is inherited. Private boards need no special flag.

## Step 2: ask why

```text
2. why was dan allowed to view the roadmap?
───────────────────────────────────────────
user:dan viewer board:roadmap?
  every editor is a viewer
    tuple board:roadmap#editor@group:design#member
      tuple group:design#member@group:contractors#member
        tuple group:contractors#member@user:dan

3. expand: everyone who can edit the roadmap
────────────────────────────────────────────
board:roadmap#editor
  group:design#member = user:bo
    group:contractors#member = user:dan
  board:roadmap#owner = user:cleo
  workspace:acme#admin = user:ana
→ user:ana, user:bo, user:cleo, user:dan
```

Somebody added the contractors group to the design group, and contractors can now edit the roadmap. Nobody decided
that explicitly. This is the most common real authorization surprise: every tuple is correct, and the sum is wrong.
`check` with a reason answers the support ticket. `expand` answers the audit.

The search is breadth first, so the explanation is also the shortest one. Each userset is visited once, which is what
makes a group cycle harmless (section 5 of the output). A chain deeper than 8 is denied and flagged `truncated`: the
engine fails closed, and tells you that it did.

## Step 3: list objects

```text
4. listObjects: which boards can bo view?
─────────────────────────────────────────
board:roadmap, board:welcome  (13 tuple reads for 3 boards)
```

Thirteen reads for three boards, because the shipped version checks every board that exists. That is correct and it
does not scale: cost grows with the size of the company, not with what Bo can see. Exercise 3 fixes it.

## Step 4: revoke a cached permission

```text
6. revocation meets a 30-second permission cache
────────────────────────────────────────────────
t= 0s  bo viewer roadmap → ALLOW from engine  first check fills the cache
t=10s  bo is removed from group:design (revision 14)
t=15s  bo viewer roadmap → ALLOW from cache   no token: stale answer
t=15s  bo viewer roadmap → DENY  from engine  token 14: cache entry is too old, recomputed
t=15s  bo viewer roadmap → DENY  from cache   the recomputed answer replaced the stale one
```

At 15 seconds Bo is out of the group and still gets in. The bug is not the cache. The bug would be not knowing the
bound: with a 30-second TTL, revocation takes up to 30 seconds.

The **consistency token** makes the bound zero where it matters. Every tuple change returns a revision. A caller that
passes `atLeast: 14` refuses answers computed before revision 14. In a real system you store the token next to the
content: when Cleo writes a note after removing Bo, the note carries the revision, and any later check for that note
must be at least that new. Old content may be served with a slightly old permission. New content never is.

## Step 5: exploit and fix the IDOR

The last section sends the same three requests, as Bo, to two versions of the API:

```text
7. the same requests against a vulnerable and a fixed API (as bo)
─────────────────────────────────────────────────────────────────
vulnerable
  GET   /boards                    200 {"boards":["roadmap","salaries","welcome"]}
  GET   /boards/salaries           200 {"id":"salaries","notes":[{"id":"n2","boardId":"salaries","text":"Raise Bo by 5%"}]}
  PATCH /boards/roadmap/notes/n2   200 {"id":"n2","boardId":"salaries","text":"Raise Bo by 50%"}
fixed
  GET   /boards                    200 {"boards":["roadmap","welcome"]}
  GET   /boards/salaries           404 {"error":"Board not found"}
  PATCH /boards/roadmap/notes/n2   404 {"error":"Note not found"}
```

The vulnerable version authenticates every request. It knows exactly who Bo is and never asks whether Bo may.

The third request is the one that survives code review. Bo **is** an editor of `roadmap`, so a check on the board in
the URL passes. The note belongs to `salaries`. To see it, run `npm run api`, and in `src/api.ts` temporarily change
`(authorize && note.boardId !== boardId)` to `false`. The board check still runs, and the salary note is editable.
The fix is one condition: the row you change must belong to the object you checked, in SQL
`WHERE id = $1 AND board_id = $2`.

Note the two different refusals. A viewer who tries to edit gets `403`, because the board's existence is no secret to
them. Everyone else gets the same `404` as for a board that never existed.

## Exercises

### 1. Ban a user

A banned user must be denied even when a group or a public link would let them in.

::: details Solution
Add the relation to the board schema, `banned: []`, and combine two checks in one function:

```ts
function may(user: string, relation: string, board: string): boolean {
  return !engine.check(user, 'banned', board).allowed && engine.check(user, relation, board).allowed
}

store.write('board:roadmap#banned@group:contractors#member')
may('user:dan', 'viewer', 'board:roadmap') // false: dan is a contractor
may('user:bo', 'viewer', 'board:roadmap') // true
```

Three things to notice. Bans work for groups at no extra cost, because `banned` is an ordinary relation. If the banned
check is `truncated`, treat the user as banned, or a deep group chain becomes a way around it. And a ban on a public
board stops the account, not the person: signed out, they are a stranger again.

Until now, adding a tuple could only grant access. With a ban, adding one can remove it, so a stale cached "allow" is
now possible after a *write* as well as after a delete.
:::

### 2. Expiring share links

"Anyone with this link can view until Friday." The holder may have no account.

::: details Solution
Make the link a subject of its own, and store when the grant ends:

```ts
class ExpiringStore extends TupleStore {
  private readonly expires = new Map<string, number>()
  private readonly now: () => number
  constructor(now: () => number) {
    super()
    this.now = now
  }
  writeUntil(text: string, at: number): number {
    this.expires.set(text, at)
    return this.write(text)
  }
  override subjects(object: string, relation: string): string[] {
    return super
      .subjects(object, relation)
      .filter((s) => (this.expires.get(`${object}#${relation}@${s}`) ?? Infinity) > this.now())
  }
}

store.writeUntil('board:roadmap#viewer@link:3f9a', friday)
engine.check('link:3f9a', 'viewer', 'board:roadmap')
```

The token in the URL should be at least 128 random bits, and the tuple should hold its **hash**, so a leaked database
does not leak working links. A request can then carry two subjects, the session user and the link: allow if either
passes. Cap the cache: an "allow" cached for 30 seconds must expire no later than the link does.
:::

### 3. List without N checks

Make `listObjects` cost depend on what the user can reach.

::: details Solution
Keep a second index, from subject to the usersets it was granted, and walk it upwards from the user:

```ts
// In TupleStore: `reverse` maps a subject to `object#relation` strings. Update it in write and delete.
grantedTo(subject: string): string[] {
  this.reads++
  return [...(this.reverse.get(subject) ?? [])]
}
```

```ts
function listReverse(store: TupleStore, user: string, relation: string, type: string): string[] {
  const seen = new Set([...store.grantedTo(user), ...store.grantedTo('user:*')])
  for (const userset of seen) { // a Set iterates over items added during the loop
    const [object, held] = userset.split('#') as [string, string]
    for (const next of store.grantedTo(userset)) seen.add(next) // usersets nested in others
    for (const [target, rules] of Object.entries(corkboard[object.split(':')[0]!] ?? {})) {
      if (rules.some((r) => r.kind === 'computed' && r.relation === held)) seen.add(`${object}#${target}`)
    }
    for (const link of store.grantedTo(object)) { // children that name this object as parent
      const [child, through] = link.split('#') as [string, string]
      for (const [target, rules] of Object.entries(corkboard[child.split(':')[0]!] ?? {})) {
        if (rules.some((r) => r.kind === 'inherited' && r.through === through && r.relation === held)) {
          seen.add(`${child}#${target}`)
        }
      }
    }
  }
  const suffix = `#${relation}`
  return [...seen]
    .filter((s) => s.startsWith(`${type}:`) && s.endsWith(suffix))
    .map((s) => s.slice(0, -suffix.length))
    .sort()
}
```

Add 1,000 boards that Bo cannot see. The shipped version now needs **5,013** tuple reads for Bo's list. This one needs
**10**, the same as before. Test it by comparing both versions on random tuples: they must agree.

This wins when users can reach few objects. For an admin who can reach everything, it is no cheaper, and you page
through boards and check each candidate instead.
:::

## Stretch goals

- Put `CachedChecker` in front of the API and return the revision from a new "remove member" route. Which requests
  should send it back?
- Add a `workspace:…#suspended` relation that blocks a whole tenant. Where does the check belong?
- Cache intermediate usersets such as `group:design#member` instead of final answers. What happens to the hit rate,
  and what does one group change invalidate?

## What you practiced

- Modeling permissions as relationships, with rules as reviewed code and grants as data.
- Explaining a decision, not only making it.
- Stating the revocation delay of a cache, and removing it with a consistency token where it matters.
- Checking the object you actually touch, and answering `404` when existence itself is a secret.
