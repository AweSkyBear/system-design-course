# Lab: push, pull & hybrid feed fan-out

**Goal:** replay the same posts and feed reads against three fan-out strategies, measure who does the work, and find
out what really decides the hybrid threshold.

<LabLink lab="12-feed-fanout" />

There is no server and no UI. The simulator uses a seeded random generator, so your numbers will match the ones below.

## The model

| Piece | In the lab |
| --- | --- |
| Graph | 10,000 users who follow 50 accounts on average, with Zipf-like popularity |
| Events | 2,000 posts, feed reads, and some deletes, follows and unfollows, in one fixed list |
| Posting rate | Popular accounts post more, proportional to √(followers + 1) |
| Readers | 40% of users never open the app |
| Cost | 1 per inserted row, 1 per range read ("newest 20 ids under this key") |

One class, `FeedStore`, implements all strategies. Only `pushLimit` differs: accounts with more followers than the
limit are not copied into timelines but merged at read time. `Infinity` is pure push, `-1` is pure pull.

The most important test is *"all strategies return the same feeds for the same events"*. Strategies may differ in cost,
never in the answer. Run it first:

```bash
npm test
```

## Step 1: look at the graph

```bash
npm run dev      # about 10 seconds
```

```text
1. The graph: 10,000 users, 500,620 follows
   followers per account: mean 50.1, p50 23, p99 481, max 6,603
```

The mean is 50, the median 23 and the maximum 6,603. Any design argued from "the average user has 50 followers"
describes almost nobody. The largest account is followed by two thirds of the platform.

## Step 2: compare the strategies

```text
2. Three strategies, same events: 2,000 posts, 10 feed reads per post
  strategy       writes    reads      total   copies    post p50/p99/max  read p50/p99/max
  ────────────  ───────  ───────  ─────────  ───────  ──────────────────  ────────────────
  push          296,252   19,880    316,132  293,767  34 / 2,149 / 6,604         1 / 2 / 2
  pull            2,485  999,163  1,001,648        0           1 / 1 / 1    35 / 237 / 400
  hybrid ≤ 300   98,121  316,904    415,025   95,636      28 / 258 / 294      12 / 62 / 92
```

- **Push moves the tail to the writer.** The median post costs 34, the worst 6,604, a factor of almost 200. Reads are
  flat: 1, sometimes 2.
- **Pull moves the tail to the reader.** Every post costs 1. A median read costs 35, and the p99 read 237.
- **The hybrid cuts both tails.** The worst post costs 294 and the p99 read 62. It is *not* the cheapest in total.
- **Push reads 19,880 times for about 20,000 reads.** A few readers follow nobody who has posted yet, and have no
  timeline. A few need a second range read, because deleted or unfollowed posts were filtered from the first one.

## Step 3: find the best threshold

```text
3. Best push limit per read/write mix (budget: no post may cost more than 1,001)
  push limit   0.5 reads/post  2 reads/post  10 reads/post  30 reads/post  biggest post
  ───────────  ──────────────  ────────────  ─────────────  ─────────────  ────────────
  pull (none)        51,975 *     203,422      1,001,648      2,969,878               1
  push ≤ 30          58,523       174,852        786,865      2,299,640              31
  push ≤ 100         79,843       154,985 *      556,415      1,548,191             101
  push ≤ 300        114,610       162,547        415,025      1,043,486             301
  push ≤ 1000       176,775       189,506        328,931 b      668,581 b           944
  push ≤ 3000       219,483       237,761        302,760 *      450,576           2,743
  push (all)        273,662       269,962        316,132        356,354 *         6,603
  * least total work    b least total work within the budget (when it differs)

4. Predicted break-even, in followers (reads/post): 8 (0.5), 142 (2), 3,564 (10), 32,082 (30)
```

The best threshold moves with the mix: pull when reads are rare, 100 at 2 reads per post, 3,000 at 10, and push for
everyone at 30. No universal "celebrity" number exists.

### Why it moves: followers cancel

Take one author with F followers who posts *w* times while an average follower reads *r* times.

- Pushing the author costs F × *w* inserts.
- Pulling the author costs F × *r* extra range reads.

F is on both sides. **By total work, you push when the author posts less often than followers read**, whatever the
follower count. The threshold still depends on followers in the lab for one reason: popular accounts post more. The
function `breakEven` solves *w* = *r* for F under that rule, and section 4 prints its prediction. Compare it with the
stars: 8 lands between "none" and 30, 142 is close to 100, 3,564 is close to 3,000, and 32,082 is beyond the largest
account. The simulation and three lines of algebra agree.

Test the claim. Make everyone post at the same rate:

```bash
node src/main.ts --bias 0
```

Now no threshold in the middle wins for a good reason, because all authors have the same *w*. The answer flips from
pull to push as reads per post pass 1.

### Why real systems still pull celebrities

Look at the last column. At 10 reads per post, pushing up to 3,000 followers is cheapest in total, and its largest
post costs 2,743 inserts at once. If the delivery goal allows a budget of 1,001 per post, the best allowed limit is
1,000 (marked `b`), at 328,931 against 302,760: **about 9% more total work buys a worst case nearly three times
smaller.**

So the celebrity threshold is a **latency budget**, not a cost optimum. Say that in an interview and show the
arithmetic, as in [the news feed case](/modules/12-fullstack-cases/02-news-feed).

## Step 4: follow a delete and an unfollow

Read `remove`, `unfollow` and `follow` in `src/feed.ts`.

- A **delete** removes the source row: 1 write. Copies stay in timelines and are filtered on read.
- An **unfollow** removes the edge: 1 write. Old copies are filtered against the *current* follow set.
- A **follow** is the expensive one. The author's existing posts must be copied, or the feed misses them.

The price of lazy cleanup is over-reading: `read` continues with another range until the page is full. The test
*"a page stays full when many copies are filtered out"* deletes 40 of 60 posts to prove that it does.

Then look at the constructor. The pushed or pulled class of an account is decided once. Try comparing the live follower
count inside `publish` and `read` instead. As accounts cross the limit, some posts are neither copied nor merged, and
the "same feeds" test should catch you.

## Exercises

### 1. Skip inactive users

40% of accounts never read, yet push fills their timelines. Stop doing that.

::: details Solution
Keep a set of awake readers, push only to them, and rebuild a timeline on the first read:

```ts
private readonly awake = new Set<number>()

private wake(reader: number): Work {
  const ids: number[] = []
  let reads = 0
  for (const author of this.graph.following[reader]!) {
    if (this.pulled.has(author)) continue
    reads++
    ids.push(...(this.posts.get(author) ?? []))
  }
  this.timelines.set(reader, ids.sort((a, b) => a - b))
  this.awake.add(reader)
  return { writes: ids.length, reads }
}
```

`publish` skips followers that are not in `awake` and counts only real inserts. `read` calls `wake` first when needed
and adds its work. `follow` must not backfill a sleeping reader. The "same feeds" test still has to pass.

With `pushLimit` 1,000 and 10 reads per post:

| | Writes | Reads | Total | Copies |
| --- | --- | --- | --- | --- |
| Push to all | 157,354 | 171,577 | 328,931 | 154,869 |
| Awake only | 90,023 | 417,887 | 507,910 | 87,538 |

Storage falls by 43% and the total **rises** by 54%. The run is short: 5,795 users wake up once, at about 42 range reads
each, and there are only 2,000 posts to earn that back. Over months, waking is rare and the write savings repeat every
day. Optimizations with a one-time cost need the right time window in the measurement, and yours should not be a
benchmark that ends too early.
:::

### 2. Ranking

Return the best 20 of the newest 200 posts, and keep page 2 consistent.

::: details Solution
Collect candidates through the existing `read`, score them and store the order:

```ts
function rankedIds(store: FeedStore, reader: number, score: (id: number) => number): number[] {
  const candidates: number[] = []
  for (let before = Infinity; candidates.length < 200; ) {
    const { ids } = store.read(reader, before)
    if (ids.length === 0) break
    candidates.push(...ids)
    before = ids.at(-1)!
  }
  const scored = candidates.map((id) => ({ id, s: score(id) })) // score once, not inside sort
  return scored.sort((a, b) => b.s - a.s || b.id - a.id).map((x) => x.id)
}
```

Page through the *returned list* with an index, and keep it for a few minutes under a session id. If you rank again
for page 2, scores have changed, and items repeat or vanish. Fan-out did not change at all: ranking is a stage after
candidate retrieval. A read now needs up to 10 pages, so real systems fetch 200 ids in one range read.
:::

### 3. Cap timeline length

Keep only the newest N copies per reader. How small can N be?

::: details Solution
In `publish`, after appending for a reader:

```ts
const timeline = this.timelines.get(reader)!
if (timeline.length > this.cap) timeline.shift()
```

With pure push at 10 reads per post, comparing every first page with the uncapped run:

| Cap | Copies | Same first pages? |
| --- | --- | --- |
| none | 293,767 | yes |
| 60 | 263,907 | yes |
| 40 | 226,584 | yes |
| 20 | 148,600 | **no** |

A cap equal to the page size fails, because deleted and unfollowed posts still occupy places. You need headroom. The
paging test fails for any small cap, since page 3 is simply gone. The fix is a fallback: when the timeline is at its
cap and exhausted, answer older pages by pull. Slow, correct and rarely used.
:::

## Stretch goals

- Give inserts and range reads different prices. Batched inserts are often cheaper than separate reads. Which
  threshold wins when a read costs 3?
- Cache the lists of pulled accounts in the feed service for one second. How many of the hybrid's 316,904 reads
  disappear?
- Add fan-out time: 1,000 inserts per tick, first in, first out. How long do small posts wait behind the largest
  account, and what does a second queue change?

## What you practiced

- Comparing designs by the distribution of work, not by the average.
- Checking a simulation against a formula, and trusting both more afterwards.
- Separating a cost optimum from a latency budget.
- Treating copies as hints and the source as the truth, with one test that holds every variant to the same answer.
