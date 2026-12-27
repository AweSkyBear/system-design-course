# Design a news feed backend

> After this lesson you can choose between fan-out on write, on read and hybrid with arithmetic, and handle the deletes, follows and privacy changes that happen after the copies are made.

## Why it matters

The feed is the clearest example of a question that appears in every read-heavy product: **do the work when data is
written, or when it is read?** A dashboard with precomputed aggregates, a search index and a memoized selector are the
same decision at different sizes.

It also exposes shallow answers quickly. "Push for normal users, pull for celebrities" is well known. Few people can
say where the line should be, why, or what happens to 30 million copies when the author deletes the post.

::: tip Try it first
**Prompt:** design the backend for a home feed. Users follow accounts and see their recent posts. Set a timer for 20
minutes. Compute the cost of both fan-out directions before you choose. The client half of this problem is in
[Design a news feed UI](/modules/11-frontend-cases/02-feed-ui).
:::

## 1. Clarify scope

| Question | Assumption here |
| --- | --- |
| Follow model | One-directional, like a microblog. Follower counts are very uneven |
| Order | Newest first at launch, ranking later |
| Freshness | A post appears for most followers within 5 seconds |
| How far back? | Heavy use of the first pages. Older pages may be slower |
| Deletes and privacy | A deleted post must not be shown again, from the next request on |
| Media | Stored elsewhere. The feed carries references |

Out of scope: ads, stories, comments and recommendations from accounts you do not follow.

The delete row is worth asking about. It decides that a copy in a timeline can never be the final word.

## 2. Set the numbers

Assume 50 million daily users who follow 200 accounts on average, open the feed 10 times a day and post once every five
days.

| Quantity | Arithmetic | Result |
| --- | --- | --- |
| Posts | 50 M × 0.2 = 10 M a day ÷ 86,400 | ≈ 116/s, peak ≈ 580/s |
| Feed reads | 50 M × 10 = 500 M a day ÷ 86,400 | ≈ 5,800/s, peak ≈ 29,000/s |
| Reads per post | 500 M ÷ 10 M | 50 |
| **Push**: timeline inserts | 116 × 200 followers | ≈ 23,000/s, peak ≈ 116,000/s |
| **Pull**: author reads | 5,800 × 200 followed | ≈ 1.16 M/s, peak ≈ 5.8 M/s |
| Post storage | 10 M × 1 KB | 10 GB a day, ≈ 3.7 TB a year |

The average number of followers equals the average number followed, because both count the same edges. So push does
200 operations per post, pull does 200 per read, and there are 50 reads per post. **Push is 50 times cheaper on
average.**

The average hides the problem. An account with 30 million followers needs 30 million inserts for one post. At 100,000
inserts a second that takes 300 seconds, 60 times over the 5-second goal, and it delays everyone else's posts too.

## 3. Define the contract

```http
GET /feed?limit=20&cursor=eyJ0IjoxNzY2…

200 OK
{ "items": [ { "post": { "id": "p_91", … }, "author": { … }, "viewer": { "liked": false } } ],
  "nextCursor": "eyJ0IjoxNzY1…" }

POST /posts            Idempotency-Key: …    → 201
DELETE /posts/:id                            → 204
PUT|DELETE /following/:userId                → 204
```

The **cursor** encodes the position of the last item, `(created_at, post_id)`, and is opaque and signed. An offset
would break: when 3 posts arrive between two page loads, `offset=20` returns 3 items the reader has already seen.

`viewer` holds data specific to this user. Keeping it apart from `post` lets the post itself be cached once and shared.

## 4. The simplest system that works

```sql
SELECT p.* FROM posts p
JOIN follows f ON f.followee_id = p.author_id
WHERE f.follower_id = $1
ORDER BY p.created_at DESC, p.id DESC
LIMIT 20;
```

This is fan-out on read inside one database. With an index on `posts (author_id, created_at DESC, id DESC)` it works
well for tens of thousands of users. It is always correct: deletes, unfollows and privacy changes apply at once,
because there are no copies. Keep it as long as it lasts, and keep it later as the definition of the right answer that
faster versions are tested against.

<ArchDiagram
  title="Feed backend, stage by stage"
  :nodes="[
    { id: 'app', label: 'Client', icon: '📱', col: 2.5, row: 1, kind: 'client', note: 'Loads pages by cursor, shows a new-posts banner instead of inserting above the reader, and dedupes by post id.' },
    { id: 'post', label: 'Post service', icon: '✍️', col: 1.3, row: 2.3, kind: 'service', note: 'Validates and stores a post, then records an event in the same transaction (outbox).' },
    { id: 'feed', label: 'Feed service', icon: '📰', col: 3.5, row: 2.3, kind: 'service', note: 'Collects candidate ids, filters by current follows and privacy, loads posts, and returns a page.' },
    { id: 'db', label: 'Posts + follows', icon: '🐘', col: 2.4, row: 3.6, kind: 'data', note: 'Source of truth. Partitioned by author id when one database is no longer enough.' },
    { id: 'q', label: 'Post events', icon: '📬', col: 1, row: 3.8, at: 2, kind: 'async', note: 'Decouples posting from fan-out. A slow fan-out delays delivery, not the author.' },
    { id: 'fan', label: 'Fan-out workers', icon: '⚙️', col: 1, row: 5.2, at: 2, kind: 'service', note: 'Split followers into batches of about 1,000 and insert ids. Batches are idempotent, so retries are safe.' },
    { id: 'tl', label: 'Timelines', icon: '🧠', col: 3.5, row: 5.2, at: 2, kind: 'data', note: 'One list of post ids per active user, capped at 800. Derived data: it can be rebuilt from posts and follows.' },
    { id: 'hot', label: 'Celebrity cache', icon: '⭐', col: 4, row: 3.8, at: 3, kind: 'data', note: 'Recent post ids of the few accounts that are not pushed. Small, replicated, and read by almost every feed request.' },
  ]"
  :edges="[
    { from: 'app', to: 'post', label: 'POST /posts' },
    { from: 'app', to: 'feed', label: 'GET /feed' },
    { from: 'post', to: 'db', label: 'INSERT' },
    { from: 'feed', to: 'db', label: 'read, filter' },
    { from: 'post', to: 'q', label: 'outbox', kind: 'async', at: 2 },
    { from: 'q', to: 'fan', kind: 'async', at: 2 },
    { from: 'fan', to: 'tl', label: 'insert ids', at: 2 },
    { from: 'feed', to: 'tl', label: 'ids', at: 2 },
    { from: 'feed', to: 'hot', label: 'merge', at: 3 },
  ]"
  :stages="[
    { title: 'Pull with one query', say: 'Correct by construction. Each read touches every followed account, so it breaks on read volume.' },
    { title: 'Push to timelines', say: 'Reads become one lookup. Writes multiply by the follower count, and copies can now be wrong.' },
    { title: 'Hybrid', say: 'Large accounts are merged at read time from a small cache. The worst post stays bounded.' },
  ]"
/>

## 5. What breaks first

1. **Read amplification.** At peak, 29,000 reads × 200 accounts is 5.8 million index range scans a second. Read
   replicas divide the pain and do not remove it.
2. **After switching to push, the celebrity.** One post occupies the workers for minutes, and ordinary posts wait
   behind it.
3. **Then memory.** Timelines for every registered user, forever, cost far more than they return.
4. **Then correctness.** Copies outlive the facts that created them.

## 6. Deep dives

### Where to draw the hybrid line

First, the **total work** for one author. Let F be the followers, *p* the author's posts a day and *r* the feed reads a
day of an average follower.

- Push costs F × *p* inserts.
- Pull costs F × *r* extra lookups, because each follower must check this author on each read.

**F cancels.** By total work alone you push whenever *p* &lt; *r*, that is, when the author posts less often than
followers read. Here *r* = 10. An account with 30 million followers that posts twice a day is still *cheaper* to push.

So the celebrity problem is not about total work. It is about **burst and latency**: 30 million inserts arrive at once,
with a 5-second promise. The line follows from a budget. With 100,000 inserts a second of fan-out capacity, if no
single post may take more than 1 second of it, the limit is 100,000 followers. The second reason to pull is an author
who posts far more than people read, such as a bot with 300 posts a day.

The [lab](/modules/12-fullstack-cases/lab) measures both effects.

Now check the read side. Suppose a user follows 200 accounts and 5 are above the line. A read costs 1 timeline lookup
plus 5 celebrity lookups. At peak that is 29,000 × 6 = 174,000 lookups a second, against 5.8 million for pure pull. The
celebrity lists are few, tiny and identical for everyone, so each feed instance can hold them in memory for a second
or two. In practice most of those 5 lookups never leave the process.

**Make the classification sticky.** Store "pushed" or "pulled" as a field on the account and change it in a planned
migration. If the code compares the live follower count on each post, an account that hovers around 100,000 gets some
posts pushed and others not, and readers lose posts.

### Feed storage

Store **ids, not posts**. An entry of post id, author id and time takes about 24 bytes, and roughly 50 in memory with
overhead. Cap each timeline at 800 entries, which is 40 pages:

50 M daily users × 800 × 50 bytes = 2 TB of memory. That is a cluster of a few dozen nodes with replicas, not one
machine.

Reduce it by skipping dormant accounts. Do not push to users who have not opened the app for 30 days, and rebuild on
return with the pull query. That costs 200 range reads once, perhaps 100 to 200 ms, which is acceptable for a
welcome-back moment. Past the cap, fall back to the pull query as well. Few people scroll that far.

A timeline store may lose data, because it is derived. Decide that explicitly: no backups, rebuild on demand, and a
limit on concurrent rebuilds, or a lost node becomes a stampede on the posts database.

### Cursors and a moving list

The cursor points at *(time, id)*. The next page asks for entries strictly older, in the timeline **and** in every
celebrity list, then merges and takes 20. Sort by the pair, since times tie.

Filtering can leave a page short. If 6 of 20 ids were deleted, fetch more until the page is full or the data ends.
`nextCursor: null` must mean "no more", never "this page came out empty".

### Ranking

Ranking adds a stage rather than replacing the design: collect about 500 candidate ids as before, load features, score,
return the best. Scoring 500 candidates at 29,000 requests a second is 14.5 million scores a second at peak, so use a
cheap first pass to cut 500 to 100, and the expensive model only for those.

It breaks the time cursor. Scores change between requests, so page 2 would repeat and skip. Rank once, store the
ordered ids as a short-lived **feed session**, and page through that. Fan-out has not changed. It now feeds the ranker.

### Deletes, unfollows and privacy after fan-out

Copies are hints. **The read path decides.** Before returning a page, the feed service:

1. loads posts by id and drops the ones that are deleted;
2. drops authors the reader no longer follows, using the current follow set;
3. applies blocks and the author's *current* audience setting.

With that in place, a delete is one write and takes effect at the next read. Cleaning up 30 million copies is
unnecessary, because entries fall off the end of the capped list. An unfollow is one write too. A new **follow** does
need work: copy the author's recent posts into the timeline, or the feed looks empty.

The common mistake is to copy the post *body* into timelines. Then every edit, delete and privacy change needs a second
fan-out, and the one that fails is a privacy incident.

### What the client must do

Dedupe by post id, because a merged feed can legitimately return a post twice around a page boundary. Show "12 new
posts" instead of inserting above the reader. Insert the user's own new post locally, because it may take seconds to
come back through fan-out: this is
[read-your-writes](/modules/07-data/03-replication) solved in the client. When a post was deleted while on screen, any
interaction returns `404`, so collapse the card and move on.

## 7. Trade-offs and next steps

| Decision | Gained | Paid | I would change it if |
| --- | --- | --- | --- |
| Push for most accounts | Cheap reads | 200 inserts per post, derived data to operate | Reads per post fell towards 1 |
| Pull above 100,000 followers | A bounded burst | A merge in every read | Fan-out capacity grew |
| Ids only, filter on read | Instant deletes and privacy | A batched load per page | Never: this one is about trust |
| Skip dormant users | Memory and writes | A slower first load on return | Most users returned daily |

Next steps: partition posts by author and timelines by reader. Watch **fan-out lag** (time from post to the last
insert) as the service level indicator, with an alert when p99 passes 5 seconds. Put large fan-outs on a separate queue
so they cannot delay small ones.

## ▶ Walkthrough

<SequencePlayer
  title="A post is fanned out, read, then deleted"
  :actors="[
    { id: 'a', label: 'Author', icon: '✍️' },
    { id: 'svc', label: 'Services', icon: '🖥️' },
    { id: 'w', label: 'Fan-out', icon: '⚙️' },
    { id: 'tl', label: 'Timelines', icon: '🧠' },
    { id: 'r', label: 'Reader', icon: '📱' },
  ]"
  :steps="[
    { from: 'a', to: 'svc', label: 'POST /posts', say: 'An author with 200 followers posts. The post and an outbox event are saved in one transaction.' },
    { from: 'svc', to: 'a', label: '201', kind: 'res', say: 'The author gets an answer now. Fan-out has not started yet.' },
    { from: 'svc', to: 'w', label: 'post.created', kind: 'event', say: 'The event reaches the fan-out workers.' },
    { from: 'w', to: 'tl', label: 'insert 200 ids', say: 'They insert the post id into each active follower\'s timeline. Only the id, never the text.' },
    { from: 'r', to: 'svc', label: 'GET /feed', say: 'A follower opens the feed.' },
    { from: 'svc', to: 'tl', label: 'newest 20 ids', say: 'One lookup returns the candidates. Followed celebrities are merged from a small shared cache.' },
    { from: 'svc', to: 'svc', label: 'filter, load posts', say: 'The service loads the posts and checks deletes, follows and privacy as they are at this moment.' },
    { from: 'svc', to: 'r', label: '20 items + cursor', kind: 'res', say: 'The reader gets a page and an opaque cursor.' },
    { from: 'a', to: 'svc', label: 'DELETE /posts/p91', say: 'The author regrets the post and deletes it. That is one write.' },
    { label: 'copies still exist, and that is fine', over: ['w', 'tl'], say: 'Two hundred timelines still hold the id. Nobody cleans them up.' },
    { from: 'r', to: 'svc', label: 'GET /feed', say: 'The reader refreshes.' },
    { from: 'svc', to: 'r', label: 'page without p91', kind: 'res', say: 'The id was a candidate, the post is gone, so it is filtered and the page is topped up with the next one.' },
  ]"
/>

## What interviewers look for

| Signal | Weak | Strong |
| --- | --- | --- |
| Choosing fan-out | "Push is faster" | Computes 23,000/s against 1.16 M/s, then examines the tail |
| Threshold | "Celebrities, say 1 million" | Derives it from fan-out capacity and a latency goal |
| Correctness | Forgets deletes | Treats timelines as hints and decides at read time |
| Failure | "Redis has replicas" | Timelines are derived, with a rate-limited rebuild |
| Client | "It calls the API" | Cursor semantics, dedupe, own-post echo |

## Common pitfalls

::: warning Fan-out inside the request
Inserting 200 rows before answering `201` ties the author's latency to the follower count. Use an outbox and workers.
:::

::: warning Offset pagination
New posts shift every offset, so readers see duplicates. Use a cursor on `(time, id)`.
:::

::: warning Treating the timeline as the truth
If a bug writes a wrong id, or a privacy setting changes, the timeline is wrong. The read path must be able to say no.
:::

::: warning One queue for all fan-outs
A 100,000-follower post ahead of 1,000 small ones delays all of them. Split by size, or process in interleaved
batches.
:::

## Quiz

<Quiz :questions="[
  { q: 'An account has 5 million followers and posts once a day. Followers read 10 times a day. By total work alone, what is cheaper?', options: ['Pull, because of the follower count', 'Push, because posts are rarer than reads', 'Both cost exactly the same', 'Neither can be computed from this'], answer: 1, explain: 'Push costs 5 M inserts a day, pull costs 50 M lookups. The case against pushing is the burst, not the total.' },
  { q: 'Why store only ids in timelines?', options: ['Ids sort faster than text', 'Databases cannot store long text in lists', 'Clients prefer to load posts one by one', 'Edits, deletes and privacy apply without another fan-out'], answer: 3, explain: 'The body stays in one place, so its current state is checked on every read.' },
  { q: 'Fan-out capacity is 200,000 inserts a second and no post may use more than half a second of it. Where is the push limit?', options: ['100,000 followers', '200,000 followers', '400,000 followers', '1,000,000 followers'], answer: 0, explain: '200,000 x 0.5 = 100,000 inserts per post at most, so accounts above that are merged at read time.' },
  { q: 'You add ranking. Page 2 now repeats items from page 1. What is the best fix?', options: ['Return to offset pagination', 'Let the client hide the duplicates only', 'Rank once and page through the stored order', 'Lower the page size to 10'], answer: 2, explain: 'Scores move between requests. A short-lived ranked list gives a stable sequence to page through.' },
  { q: 'A timeline node is lost with no backup. What should happen?', options: ['Users see an empty feed until they are followed again', 'Rebuild on demand by pull, with limited concurrency', 'Restore yesterday\'s snapshot before serving', 'Replay every post since launch'], answer: 1, explain: 'Timelines are derived data. The limit matters, because millions of rebuilds at once would take down the posts database.' },
]" />

## Key takeaways

- Push multiplies writes by followers, pull multiplies reads by follows. Compute both before you choose.
- By total work the follower count cancels. Celebrities are pulled because of the burst and the delivery goal.
- Derive the hybrid limit from fan-out capacity, and store the classification on the account.
- Timelines hold ids and are hints. Deletes, follows and privacy are decided at read time.
- Cap timelines, skip dormant users, and keep the pull query as fallback and as the definition of correct.
- Ranking needs a stored order, or paging falls apart.
