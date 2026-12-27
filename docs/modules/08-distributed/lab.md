# Lab: a quorum simulator

> Run a replicated store in virtual time, count its stale reads, and watch three common beliefs about
> quorums fail in front of you.

## Goal

By the end of this lab you will have seen, on your own machine:

- what each choice of R and W costs in staleness, latency and availability;
- a system with `R + W > N` that still lets a value go **backwards** between two reads;
- a write that reported a timeout and later won;
- an acknowledged edit disappear because a clock was slow, and the same edit survive with version vectors.

<LabLink lab="08-quorum" />

## The model

```
             ┌──────────────► n1 ─┐
 client ─────┼──────────────► n2 ─┼──► first R (or W) replies complete the operation
             └──────────────► n3 ─┘
```

The client sends every request to all N = 3 replicas and waits for the fastest R or W replies. Each one-way
message takes 1 ms plus an exponentially distributed extra with a mean of 5 ms. There is no real clock and
no `Math.random()`: time is a number, the network is a seeded generator, and a run always repeats exactly.

The lab judges each run from the outside, using two definitions worth keeping apart:

- A read is **stale** if it misses a write that had *completed* before the read started.
- A read goes **backwards** if it returns something older than an *earlier, finished* read returned.

A linearizable register allows neither.

## Step 1: price the R and W choices

```bash
cd labs/08-quorum
npm test
node src/main.ts quorums
```

```
=== quorums: N = 3, one writer, four readers, 4,000 reads ===

 R  W           R+W>N  stale  backwards  read p50/p99  write p50/p99  one replica down: reads / writes
 1  1            no       109         60     6 / 16 ms      6 / 17 ms                     100% / 100%
 1  2            no        41         60     6 / 16 ms     11 / 23 ms                     100% / 100%
 2  1            no         1          0    10 / 26 ms      6 / 16 ms                     100% / 100%
 2  2            yes        0          2    10 / 25 ms     10 / 24 ms                     100% / 100%
 2  2  + repair  yes        0          0    11 / 31 ms     11 / 28 ms                     100% / 100%
 1  3            yes        0         56     6 / 17 ms     17 / 38 ms                     100% / 0%
 3  1            yes        0          0    17 / 42 ms      6 / 18 ms                       0% / 100%
```

One writer updates a note 500 times while four readers read it 1,000 times each.

**Read the results.**

- **The stale column follows the formula.** Every row with `R + W > N` has zero stale reads. The rows
  without it have some.
- **`R = 2, W = 1` was stale once in 4,000.** That is the kind of bug a test suite never finds. "We have not
  seen it" is not a guarantee, only a rate.
- **Waiting for more replies costs latency.** The fastest of three takes about 6 ms at the median, the
  second fastest 10 to 11 ms, and all three 17 ms, with a p99 around 40 ms. You are waiting for a slower
  order statistic each time.
- **Waiting for all of them costs availability.** With one replica down, `W = 3` accepts no writes and
  `R = 3` serves no reads.
- **The backwards column does not follow the formula.** `R = 1, W = 3` has no stale reads, yet 56 reads
  went back in time. `R = 2, W = 2` did it twice. That is Step 2.

## Step 2: catch time running backwards

```bash
node src/main.ts inversion
```

```
=== inversion: R = 2, W = 2, N = 3, so R + W > N. Read repair off ===

   220.0 ms  writer write "2" starts (needs 2 acks)
   234.0 ms  ann    read returns "2"
   234.0 ms  ben    read starts, after Ann has her answer
   238.0 ms  ben    read returns "1"
   340.0 ms  writer write "2" acknowledged

  reads that went back in time: 1

=== inversion: the same timing with blocking read repair ===

   220.0 ms  writer write "2" starts (needs 2 acks)
   238.0 ms  ann    read returns "2"
   238.0 ms  ben    read starts, after Ann has her answer
   244.0 ms  ben    read returns "2"
   340.0 ms  writer write "2" acknowledged

  reads that went back in time: 0
```

The message delays here are pinned to stage one precise interleaving. The write of "2" has reached only
`n1`. Ann's quorum is `{n1, n2}`, so she sees it. Ben's quorum is `{n2, n3}`, so he does not, even though his
read began after Ann's ended. If Ann tells Ben "it says 2 now", Ben will not believe her.

No rule was broken: the write had not completed, so `R + W > N` promised nothing about it. That is why
overlapping quorums alone are **not** linearizable. The second run adds *blocking read repair*: before
returning "2", Ann's client makes sure W replicas hold it. Any later read quorum must then overlap with a
replica that has it. In Step 1, that row went from 2 backwards reads to 0 and paid with a slower p99.

## Step 3: cut the network

```bash
node src/main.ts partition
```

```
=== partition: R = 2, W = 2 (refuse rather than diverge) ===

    10.5 ms  ann    write "draft" OK
    60.5 ms  net    partition: {ann, n1} | {ben, n2, n3}
    74.1 ms  ben    write "from Ben" OK
   274.1 ms  ann    write "from Ann" TIMEOUT
   474.1 ms  ann    read returns TIMEOUT
   484.3 ms  ben    read returns "from Ben"
   484.3 ms  net    partition heals
   790.1 ms  ben    read returns "from Ann"

=== partition: R = 1, W = 1 (answer, and diverge) ===

     7.6 ms  ann    write "draft" OK
    57.6 ms  net    partition: {ann, n1} | {ben, n2, n3}
    67.7 ms  ben    write "from Ben" OK
    81.8 ms  ann    write "from Ann" OK
    92.5 ms  ann    read returns "from Ann"
   101.4 ms  ben    read returns "from Ben"
   101.4 ms  net    partition heals
   377.9 ms  ben    read returns "from Ann"
```

With `R = 2, W = 2`, Ann is alone with one replica and gets timeouts. Ben has a majority and carries on. With
`R = 1, W = 1`, both succeed and see different truths until the partition heals.

Now look at the last line of the **first** run. Ann's write timed out, and after the partition healed it won.
Her replica had stored it, and its timestamp was later than Ben's. A timeout means "unknown", not "it did not
happen". If your UI shows "save failed" and the user types the text again, you may get it twice. Retrying
with the same operation id is the way out ([Idempotency, outbox & sagas](/modules/08-distributed/04-idempotency-sagas)).

## Step 4: heal a replica that missed updates

```bash
node src/main.ts repair
```

```
=== repair: n3 missed one update of 100 keys. R = 1, W = 2, stale reads per 200 ===

  read repair off      62  59  65  57  69  73
  read repair async    38   3   1   0   0   0
```

`n3` was down while each of 100 notes was updated once. Without repair, about a third of reads stay stale
forever, because `n3` is the fastest to answer about a third of the time. With asynchronous read repair, the
first read of each note fixes it. Notes nobody reads stay broken, which is what exercise 2 is about.

## Step 5: lose an edit, then keep it

```bash
node src/main.ts conflict
```

```
=== conflict: last-writer-wins, Ben's clock is 5 s slow ===

 10070.9 ms  both   have read "Ship on Friday"
 10082.0 ms  ann    write "Ship on Monday" OK
 11088.8 ms  ben    write "Ship on Friday, after QA" OK, one second later
 11200.0 ms  ann    read returns "Ship on Monday"

=== conflict: version vectors, same edits ===

 10070.9 ms  both   have read "Ship on Friday"
 10082.0 ms  ann    write "Ship on Monday" OK
 11088.8 ms  ben    write "Ship on Friday, after QA" OK, one second later
 11200.0 ms  ann    read returns "Ship on Monday" and "Ship on Friday, after QA"
 11206.8 ms  ann    merges both and writes "Ship on Monday, after QA"
 11316.6 ms  ben    read returns "Ship on Monday, after QA"
```

Both people started from "Ship on Friday". Ben saved a full second **after** Ann and received an OK. With
last-writer-wins his edit is gone, with no error anywhere, because his clock is five seconds slow. With
version vectors, the store can prove that neither edit had seen the other, so it keeps both and lets the
application merge them.

## Exercises

### 1. Read your writes with a session token

Make a client always see its own writes at `R = 1, W = 1`, without raising R or W. How many extra reads does it
cost?

::: details Solution
The token already exists: it is the client's `context`, the version vector of everything it has seen for
that key. Retry until a reply covers it. Add to `Client` (and import `compareVectors`):

```ts
/** Read-your-writes and monotonic reads: retry until the reply covers all this client has seen. */
async readSession(key: string, tries = 20): Promise<Version[] | undefined> {
  const token = this.context.get(key) ?? {}
  for (let i = 0; i < tries; i++) {
    const versions = await this.read(key)
    const got = mergeVectors((versions ?? []).map((v) => v.vv))
    if (versions && ['equal', 'after'].includes(compareVectors(got, token))) return versions
    await this.cluster.sim.sleep(5)
  }
  return undefined
}
```

With `R = 1, W = 1`, one client that writes and immediately reads, 1,000 times:

```
plain   { missed: 162, reads: 1000 }
session { missed: 0, reads: 1163 }
```

16% of plain reads missed the client's own write. The token removes all of them for 163 extra reads, and
only the reads that needed it paid. Note the limits: other clients get no new guarantee, and with several
writers this needs `mode: 'vector'`, because under last-writer-wins the surviving version may never cover
your token.
:::

### 2. Hinted handoff

Heal a crashed replica without waiting for somebody to read each key. When is this not enough?

::: details Solution
Keep redelivering a write to the replicas that never acknowledged it. In `Client.write`, replace the
`store` call:

```ts
const acked = new Set<Replica>()
const targets = this.cluster.replicas
const ok = await this.quorum(targets, options.w, (r) => r.apply(key, [version]), (r) => acked.add(r))
void this.handOff(key, version, acked)
```

```ts
private async handOff(key: string, version: Version, acked: Set<Replica>): Promise<void> {
  const { sim, options, replicas } = this.cluster
  for (let i = 0; i < 50; i++) {
    await sim.sleep(options.timeoutMs)
    const missing = replicas.filter((r) => !acked.has(r))
    if (missing.length === 0) return
    void this.quorum(missing, missing.length, (r) => r.apply(key, [version]), (r) => acked.add(r))
  }
}
```

The `repair` scenario with read repair off then prints `7 0 0 0 0 0` instead of `62 59 65 57 69 73`. Hints
repair keys nobody reads, which read repair cannot do. But they live on the coordinator: if it dies, or
the outage outlasts the 50 tries, they are gone. That is why real systems also run a background comparison
of replicas (anti-entropy).
:::

### 3. Sloppy quorum

Let a write that cannot reach its home replicas use stand-ins, then find a read that misses a completed write
although `R + W > N`.

::: details Solution
Create five replicas, treat `n1` to `n3` as the key's home, and swap the target list around each operation:

```ts
const cluster = new Cluster(sim, net, { n: 5, r: 2, w: 2 })
const [home, spare] = [cluster.replicas.slice(0, 3), cluster.replicas.slice(3)]
cluster.replicas.splice(0, 5, ...home)          // normal operation: home replicas only
// write "1" as Ann, wait 50 ms, then:
net.partition(['ann', 'n1', 'n4', 'n5'], ['ben', 'n2', 'n3'])
if (sloppy) cluster.replicas.push(...spare)     // Ann's write may also land on n4 and n5
const ok = await ann.write('note', '2')
cluster.replicas.splice(0, 5, ...home)          // Ben reads from the home replicas
const seen = await ben.read('note')
```

```
strict write 2: TIMEOUT  ben reads: 1
sloppy write 2: OK  ben reads: 1
```

The sloppy write succeeded, Ben's read quorum succeeded, `R + W > N` holds on paper, and Ben still missed
a completed write. The formula only means something when both quorums are drawn from the **same** N
replicas. A sloppy quorum is a durability and availability feature, not a consistency one.
:::

### 4. Predict N = 5

Before running it, predict for N = 5 with `R = W = 3`: stale reads, how many crashed replicas it tolerates, and
whether the median read is faster or slower than `R = W = 2` with N = 3. Then check with `workload({ n: 5, r: 3, w: 3 })`.

::: details Solution
Zero stale reads, because 3 + 3 > 5. It tolerates two crashed replicas instead of one. The median read waits
for the third fastest of five, which is the median replica, just as the second fastest of three is. So expect
similar medians, not a big slowdown. Observed: 0 stale reads in both, median 10.4 ms (N = 3) against 10.5 ms
(N = 5), and p99 24.8 ms against 21.2 ms: the larger quorum is less exposed to one slow replica. What grows is the message count: 5 round trips per operation instead of 3.
:::

## Stretch goals

- Give the conflict scenario a hybrid logical clock instead of a wall clock. Does Ben's edit survive now?
  (No. He had read only "Ship on Friday", so his timestamp must exceed that one, not Ann's second edit, which
  he never saw. Better clocks order cause and effect; they cannot make last-writer-wins keep both edits.)
- Add a background process that compares replicas pairwise and repairs differences.
- Make replicas lose their data on a crash and find which guarantees fall.

## What you practiced

- Reading R, W and N as a price list: staleness, latency, availability.
- Telling "no stale reads" apart from "linearizable".
- Treating a timeout as an unknown outcome.
- Choosing between silent loss and visible conflicts.
