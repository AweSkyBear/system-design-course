# Lab 12: Push, pull and hybrid feed fan-out

**Goal:** replay the same posts and feed reads against three fan-out strategies, count the storage work each one
does, and find out what really decides the hybrid threshold.

No server and no UI: a deterministic simulator that prints tables. Full guide:
[docs/modules/12-fullstack-cases/lab.md](../../docs/modules/12-fullstack-cases/lab.md).

## Run it

```bash
npm install            # once, in the course root
cd labs/12-feed-fanout
npm test
npm run dev            # about 10 seconds
```

```text
1. The graph: 10,000 users, 500,620 follows
   followers per account: mean 50.1, p50 23, p99 481, max 6,603

2. Three strategies, same events: 2,000 posts, 10 feed reads per post
  strategy       writes    reads      total   copies    post p50/p99/max  read p50/p99/max
  ────────────  ───────  ───────  ─────────  ───────  ──────────────────  ────────────────
  push          296,252   19,880    316,132  293,767  34 / 2,149 / 6,604         1 / 2 / 2
  pull            2,485  999,163  1,001,648        0           1 / 1 / 1    35 / 237 / 400
  hybrid ≤ 300   98,121  316,904    415,025   95,636      28 / 258 / 294      12 / 62 / 92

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

One unit of work is one inserted row or one range read. Options (defaults in brackets): `--users` [10000],
`--following` average [50], `--skew` Zipf exponent [0.8], `--posts` [2000], `--reads` per post in section 2 [10],
`--inactive` share of users who never read [0.4], `--bias` how strongly popularity raises posting rate [0.5],
`--hybrid` push limit in section 2 [300], `--budget` [1001], `--seed` [7]. Example: `node src/main.ts --skew 0.4`.

## Code tour

| File | What it does |
| --- | --- |
| `src/random.ts` | Seeded generator and weighted picker |
| `src/graph.ts` | Power-law follower graph; user 0 is the most popular |
| `src/feed.ts` | `FeedStore`: one implementation, where `pushLimit` selects push, pull or hybrid |
| `src/simulate.ts` | Builds one event list, replays it, summarizes the work, sweeps thresholds |
| `src/main.ts` | The tables |

The key test is "all strategies return the same feeds for the same events": the strategies may differ in cost,
never in the answer.

## Exercises

1. **Skip inactive users.** Do not push to accounts that never read. Rebuild a timeline on the first read.
2. **Ranking.** Return the best 20 of the newest 200 instead of the newest 20, and keep paging stable.
3. **Cap timeline length.** Keep only the newest N copies per reader. How small can N be?

<details><summary>Solution notes</summary>

1. Add an `awake` set of readers. `publish` appends only for awake followers. On the first `read`, fetch each pushed
   followee's posts once, store them as the timeline and add the reader to `awake`. `follow` must not backfill a
   sleeping reader. With `pushLimit` 1000 copies fall from 154,869 to 87,538, but total work *rises* from 328,931 to
   507,910, because this short run pays 5,795 first-time rebuilds and has little time to earn them back.
2. Collect up to 200 candidates by paging `read`, score them, sort by score then id, and page through that saved
   list. A time cursor over a ranked list skips and repeats posts.
3. After each append, drop the oldest copy when the list is longer than N. With `pushLimit` Infinity, N = 40 keeps
   every first page identical and cuts copies from 293,767 to 226,584. N = 20 (the page size) is too small: deleted
   posts leave pages short. Reads past the cap must fall back to pull.

Code for each: see the lab page.

</details>

## Troubleshooting

- `Unknown file extension ".ts"` or a syntax error on `import type`: you need Node 24 or newer.
- It feels slow: pull at 30 reads per post does about 3 million range reads. Try `--posts 500`.
- Your numbers differ: check that you did not change `--seed`. The output is identical on every machine.
