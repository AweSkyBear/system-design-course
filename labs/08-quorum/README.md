# Lab 08: a quorum simulator

## Goal

Watch N replicas disagree, and learn exactly what `R + W > N` does and does not promise. Everything runs in
virtual time with a seeded network, so your output will match this file.

## Run it

```bash
npm test
npm run typecheck
npm run dev                      # all scenarios
node src/main.ts quorums         # one of: quorums, inversion, partition, repair, conflict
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
=== repair: n3 missed one update of 100 keys. R = 1, W = 2, stale reads per 200 ===

  read repair off      62  59  65  57  69  73
  read repair async    38   3   1   0   0   0
```

* **stale**: the read missed a write that had *completed* before the read began.
* **backwards**: the read returned something older than an earlier, finished read did.

## Code tour

| File | What it holds |
| --- | --- |
| `src/sim.ts` | Virtual clock, event heap, seeded PRNG, timeline |
| `src/network.ts` | Random delay, partitions, crashes, pinned delays |
| `src/versions.ts` | Version vectors and `reconcile` (LWW or siblings) |
| `src/cluster.ts` | Replicas, and the client that coordinates reads, writes and read repair |
| `src/analysis.ts` | Judges a history: stale reads, inversions, percentiles |
| `src/scenarios.ts`, `src/main.ts` | The five experiments and their printing |

Simplifications: the client is the coordinator, replicas never lose data, and every request goes to all N
replicas and waits for the fastest R or W.

## Exercises

### 1. Read your writes with a session token

Make a client always see its own writes at `R = 1, W = 1`, without raising R or W.

<details><summary>Solution</summary>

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

</details>

### 2. Hinted handoff

Heal a crashed replica without waiting for somebody to read each key.

<details><summary>Solution</summary>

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

</details>

### 3. Sloppy quorum

Let a write that cannot reach its home replicas use stand-ins. Show that `R + W > N` stops guaranteeing overlap.

<details><summary>Solution</summary>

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

</details>

## Troubleshooting

* `Unknown file extension ".ts"` or a syntax error on `import type`: you need Node 24 or later.
* `tsc` not found: run `npm install` once in the course root.
* Different numbers: any change to the order of random draws shifts the whole run. Compare trends, or
  revert and use the same `SEED`.
