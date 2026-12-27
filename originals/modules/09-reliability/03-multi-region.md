# Multi-region & disaster recovery

> After this lesson you can choose the cheapest topology that meets your recovery and latency goals, and explain what you gave up.

## Why it matters

A customer in Singapore says your app is slow. A security questionnaire asks about your disaster recovery plan. A prospect in Germany asks where data is
stored. Someone proposes "going multi-region" as the answer to all three.

They are three different problems: **latency**, **survival** and **residency**. Each has cheaper solutions than running everything everywhere, and one topology
rarely solves all of them.

## Two numbers first

- **RTO**, recovery time objective: how long you may be down.
- **RPO**, recovery point objective: how much recent data you may lose, measured in time.

They are independent. A nightly backup restored in 30 minutes has an RTO of 30 minutes and an RPO of up to 24 hours. Ask the business for both **per kind of data**. Losing five minutes of analytics is nothing; losing five minutes of payments is an audit.

| Strategy | What runs in the second region | RTO | RPO | Relative cost |
| --- | --- | --- | --- | --- |
| **Backup and restore** | Copies of the data only | Hours to a day | Time since the last backup | Lowest |
| **Pilot light / warm standby** | A replicating database; few or no servers | Tens of minutes | Replication lag: often seconds | Low to medium |
| **Active-passive** (hot standby) | A full copy, without traffic | Minutes | Replication lag | Nearly double |
| **Active-active** | Full copies, all serving | Seconds, if there is spare capacity | Lag, or zero if synchronous | Double or more, plus complexity |

The times are orders of magnitude. Yours are whatever you measured in your last exercise.

Two clarifications. **A replica is not a backup**: a bad `DELETE` replicates in milliseconds, so you need point-in-time recovery whatever the topology. And **RPO zero across regions requires synchronous replication**: every write waits for a round trip to
another region, every day, to protect against an event that may never come.

## Latency is physics

Light in fibre covers about 200,000 km per second, two thirds of its speed in a vacuum. That is 1 ms per 100 km for a **round trip**.

| Path | Distance | Best possible round trip | In practice |
| --- | --- | --- | --- |
| Between zones in one region | Tens of km | Under 1 ms | About 1 ms |
| Frankfurt to Virginia | ≈ 6,500 km | 65 ms | About 90 ms |
| Frankfurt to Singapore | ≈ 10,300 km | 103 ms | 150 ms or more |
| London to Sydney | ≈ 17,000 km | 170 ms | 250 ms or more |

Cables are not straight, and routers add time, so expect 1.3 to 2 times the ideal. No budget buys less than the third column.

**Round trips multiply distance.** A new HTTPS connection needs one round trip for TCP, one for TLS 1.3 and one for the request. At 150 ms that is 450 ms before the first byte. If the page then makes three dependent API calls, add another 450 ms. So before moving a database, remove round trips:

1. Serve static assets from a CDN. Terminate TLS at the edge, which reuses warm connections to the origin.
2. Replace waterfalls with one aggregated request.
3. Use optimistic UI, so that write latency is hidden from the person writing.

For many products this makes Singapore fast enough with a single region in Europe.

::: tip 🌉 Frontend bridge
You are already multi-region. The CDN is one, and so is the client cache: a replica at zero milliseconds from the user. The question for the backend is the same one you ask about a cache. Who may write to this copy, and how stale may it be?
:::

## Data placement is the hard part

Stateless servers in two regions are easy. The question is **where writes go**.

| Model | How it works | Cost |
| --- | --- | --- |
| **One write region, read replicas elsewhere** | Local reads; writes are forwarded to the primary | Remote writes are slow. Local reads are stale, so you need read-your-writes handling |
| **Home region per entity** | Each tenant or board lives in one region, and its writes are ordered there | Users far from the home region wait. You need a directory and a way to move entities |
| **Multi-leader** | Every region accepts writes to everything and exchanges them later | Conflicts: LWW loses data, or you need CRDTs or merging |
| **Consensus across regions** | A distributed SQL database commits by majority | Strong consistency, and each write pays a cross-region round trip |

**A home region per entity** is the best default for collaborative and B2B products. People who work together tend to be near each other, so most requests are local. There is one place that orders writes, so there are no conflicts. It also solves residency, and limits an outage to one region's customers.

The directory (`board → region`) is read on every request and changes rarely, so replicate it everywhere and cache it. If a request reaches the wrong region, forward it there:

```ts
async function handleOp(req: Request, boardId: string) {
  const home = await directory.regionOf(boardId)                 // cached; rarely changes
  if (home !== THIS_REGION) return forward(req, home)            // private network between regions
  return appendOp(boardId, req)
}
```

Moving an entity is a small state machine: copy, pause its writes, copy the rest, switch the directory, resume. The old region must reject late writes, for the same reason as a [fencing token](/modules/08-distributed/03-coordination).

<ArchDiagram
  title="From one region to home regions"
  :nodes="[
    { id: 'eu', label: 'Users in Europe', icon: '🧑', col: 1, row: 1, kind: 'client', note: 'Near the original region.' },
    { id: 'ap', label: 'Users in Asia', icon: '🧑', col: 4, row: 1, kind: 'client', note: 'About 150 ms from Frankfurt or more. They gain most from fewer round trips.' },
    { id: 'edge', label: 'CDN and routing', icon: '🌍', col: 2.5, row: 2, kind: 'edge', note: 'Static assets and TLS close to everyone. Later it also chooses the region.' },
    { id: 'api1', label: 'API Frankfurt', icon: '🖥️', col: 1, row: 3.3, kind: 'service', note: 'Runs in three zones, so losing a data center is not a disaster.' },
    { id: 'db1', label: 'DB Frankfurt', icon: '🐘', col: 1, row: 5, kind: 'data', note: 'A primary with a synchronous standby in another zone. From stage 3 it holds only European boards.' },
    { id: 'api2', label: 'API Singapore', icon: '🖥️', col: 4, row: 3.3, kind: 'service', at: 3, note: 'Serves boards whose home is Singapore, and forwards the others.' },
    { id: 'db2', label: 'DB Singapore', icon: '🐘', col: 4, row: 5, kind: 'data', at: 2, note: 'Stage 2: a standby for disasters. Stage 3: the primary for Asian boards.' },
  ]"
  :edges="[
    { from: 'eu', to: 'edge', label: 'near' },
    { from: 'ap', to: 'edge', label: 'near' },
    { from: 'edge', to: 'api1' },
    { from: 'api1', to: 'db1', label: 'read, write' },
    { from: 'db1', to: 'db2', label: 'async copy', kind: 'async', at: 2 },
    { from: 'edge', to: 'api2', at: 3 },
    { from: 'api2', to: 'db2', label: 'read, write', at: 3 },
    { from: 'api1', to: 'api2', label: 'wrong region', at: 3, both: true },
  ]"
  :stages="[
    { title: 'One region, three zones, a CDN', say: 'Survives the loss of a data center and serves assets quickly everywhere. This is enough for most products.' },
    { title: 'Add a warm standby', say: 'An asynchronous copy far away. A regional disaster now costs minutes of downtime and seconds of data. Latency does not improve.' },
    { title: 'Home region per board', say: 'Each board has one region that orders its writes. Local teams get local latency, and an outage affects only some boards. Each region still needs its own standby copy.' },
  ]"
/>

## Getting users to the right region

- **DNS routing** answers with a nearby region. It is simple, but clients and resolvers cache answers, sometimes beyond the TTL. Some users will take minutes to move, whatever your TTL says.
- **Anycast** announces one IP address from many places and lets the network choose the nearest. Moving traffic does not depend on DNS caches. CDNs and cloud load balancers work this way.
- **The application** decides: the edge or the client looks up the home region. It is needed for home regions, because "nearest" and "correct" differ.

## Failover is a feature you must exercise

An untested failover is a second outage. What usually goes wrong:

- **Nobody dares to decide.** Failing over with asynchronous replication discards the last seconds of writes. Agree in advance who decides and on what evidence.
- **Split brain.** The old primary returns and accepts writes. It must be fenced off *before* the new one opens.
- **Missing capacity.** The survivor needs room for everyone. Two active regions must each run below 50%. Three can run at about 66%, since two must absorb the load of the third.
- **Forgotten dependencies.** The identity provider, the feature-flag service or the deployment pipeline runs only in the lost region.
- **Failing back** is a second migration, and usually less practised than the first.

Do it on purpose: restore a backup every month and time it, and move real traffic at least twice a year.

::: info 📌 Corkboard
Corkboard's target of 99.9% (43 minutes a month) does **not** require a second region. The design is one region with three zones, a synchronous standby in another zone, continuous backups, and an asynchronous copy in a second region with an RTO of one hour and an RPO of a minute.
Suppose a failover loses the last 5 seconds at peak: 1,160 × 5 = 5,800 acknowledged ops. The clients that sent them still know them, if they keep acknowledged ops for a few minutes and can resend them. One trap: the new primary would hand out `seq` numbers that some clients have already seen for other ops. So the board carries an **epoch** that rises at
failover, and a client that sees a new epoch reloads the snapshot and replays its outbox. Later, partitioning by `board_id` makes home regions natural.
:::

## Residency and cost

**Residency** ("our data stays in the EU") concerns where data is stored and processed, and that includes backups, logs, analytics, support tools and subprocessors. A home region per tenant handles the main database. The copies you forgot are where promises break. Get the exact requirement from legal or the customer; it is often narrower than the first request.

**Cost** is more than twice the servers: cross-region traffic is billed per gigabyte, every deployment and migration must work in two places, and on-call has to understand partial states. A small team pays for this mainly in delivery speed.

## Choosing

| Option | Choose it when | Avoid it when |
| --- | --- | --- |
| One region, several zones, tested backups | 99.9–99.95%, users mostly on one continent. **The default** | A regional outage of hours would end the business |
| Plus a warm standby region | You need a credible plan for regional loss | You expect it to improve latency |
| Read replicas near users | Reads dominate and may be stale | The slow part is writes or a waterfall |
| Home region per tenant | Residency, distant customer groups, limited blast radius | Everyone shares the same data |
| Active-active with multi-leader | Writes must work locally even when regions are cut off, and data merges | You need uniqueness or balances |

## ▶ Walkthrough

<SequencePlayer
  title="Losing a region, and coming back"
  :actors="[
    { id: 'ui', label: 'Browser', icon: '🌐' },
    { id: 'edge', label: 'Edge', icon: '🌍' },
    { id: 'a', label: 'Region A', icon: '🏢' },
    { id: 'b', label: 'Region B', icon: '🏝️' },
  ]"
  :steps="[
    { from: 'ui', to: 'a', label: 'op, gets seq 90', say: 'Normal operation. Region A orders all ops for this board.' },
    { from: 'a', to: 'b', label: 'async copy to 88', kind: 'event', say: 'Region B receives a copy about a second later. It is currently at 88.' },
    { over: 'a', label: 'region A is lost', say: 'Region A disappears. Ops 89 and 90 were acknowledged and exist nowhere else on the servers.' },
    { from: 'ui', to: 'edge', label: 'op fails', kind: 'error', say: 'New edits fail to send. They stay in the outbox, and the interface says that it is offline.' },
    { over: ['a', 'b'], label: 'decide, then fence A', say: 'A person confirms the failover. First, region A is cut off, so that it cannot accept writes if it returns.' },
    { over: 'b', label: 'now primary, epoch 2', say: 'Region B becomes primary and raises the epoch.' },
    { from: 'edge', to: 'b', label: 'route here', say: 'The edge sends traffic to region B. This does not wait for DNS caches.' },
    { from: 'ui', to: 'b', label: 'resume at 90, epoch 1', say: 'The browser reconnects and asks for everything after 90.' },
    { from: 'b', to: 'ui', label: 'epoch 2, starts at 88', kind: 'error', say: 'The epoch differs, so the numbers the client knows after 88 are no longer valid.' },
    { from: 'ui', to: 'b', label: 'resend recent ops', say: 'The client reloads the snapshot and resends its recent ops. Their IDs prevent duplicates, and they receive new numbers.' },
    { over: ['ui', 'b'], label: 'edits recovered', say: 'The servers lost two ops, and the client still had them. Without that design they would have vanished silently.' },
  ]"
/>

## Common pitfalls

::: warning Multi-region to fix slow pages
Measure round trips first. A waterfall of six requests is slow from everywhere, and a second region hides it only for some users.
:::

::: warning Assuming zones are regions
Zones protect against losing a building. A regional control-plane failure or a bad global configuration change affects all of them. Multi-region does not help with the second kind either.
:::

::: warning An RPO nobody calculated
"Asynchronous, so nearly zero" is true on quiet days. Lag grows under heavy load, which is when failures happen. Monitor the lag and alert when it exceeds the RPO.
:::

::: warning Active-active on paper
If both regions use one database in region A, you have two places that can fail and one that must not. Follow the writes.
:::

## Quiz

<Quiz :questions="[
  { q: 'Users in Australia find a dashboard hosted in Europe slow. It makes five dependent API calls. What do you try first?', options: ['Combine the calls into one request, and use a CDN', 'Deploy the API servers to Sydney', 'Set up active-active databases', 'Move the whole system to a central region'], answer: 0, explain: 'Five dependent calls at about 250 ms are 1.25 seconds of waiting. One call costs a fifth of that. API servers in Sydney would still make five trips to a European database.' },
  { q: 'The business says: at most one hour down, at most five minutes of lost data, lowest cost. What fits?', options: ['Nightly backups to another region', 'Active-active with synchronous replication', 'A warm standby with asynchronous replication', 'Three zones in one region'], answer: 2, explain: 'Replication lag of seconds meets the RPO, and a prepared standby can meet an hour. Nightly backups miss the RPO, and zones do not survive the region.' },
  { q: 'Two active regions each run at 70% load. What happens if one fails?', options: ['Traffic moves over and latency rises a little', 'Nothing, since active-active covers this', 'Only the failed region has errors', 'The survivor gets 140% of its capacity and fails too'], answer: 3, explain: 'Without spare capacity, a second region turns a partial outage into a total one. Two regions must each stay below 50%, or shed load.' },
  { q: 'A B2B collaboration tool needs EU residency for some customers and low latency for teams in the US and the EU. Which model?', options: ['Multi-leader replication of all data everywhere', 'A home region per tenant, with a replicated directory', 'One primary in the US with EU read replicas', 'Consensus across both regions for each write'], answer: 1, explain: 'Teams work mostly within one tenant, so its home can be near them and hold its data. Read replicas and multi-leader both copy EU data elsewhere.' },
  { q: 'Why does an asynchronous replica in another region not replace backups?', options: ['It copies mistakes and corruption as well', 'It is always out of date', 'It cannot be promoted', 'It costs more to store'], answer: 0, explain: 'A mistaken delete reaches the replica in moments. Point-in-time recovery is the only way back to the state before the mistake.' },
]" />

## Key takeaways

- Separate the three problems: latency, survival and residency.
- Get **RTO** and **RPO** per kind of data. RPO zero across regions costs a cross-region round trip on every write.
- Fibre gives about 1 ms of round trip per 100 km. Remove round trips before you move data.
- The hard question is where writes go. A **home region per entity** avoids conflicts and helps with residency.
- One region with several zones and tested restores is right for most products.
- An untested failover does not count. Fence the old primary, keep spare capacity and practise.
