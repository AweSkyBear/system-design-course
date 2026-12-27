# From components to systems

> After this lesson you can name what changes when you design a system instead of a feature, place every
> common building block on one map, and use five questions to start any design conversation.

## Why it matters

You are in a planning meeting. Someone says: "Let's make boards collaborative." You can already picture the
UI: cursors, avatars, notes moving on their own. Then the questions start. What happens when two people move
the same note? What if one of them is on a train? How many people can be on one board? What does it cost?
Who gets paged?

None of these are answered in a component. They are answered by the **system**: the browser, the network, the
services and the data, plus the rules by which they agree with each other. Somebody will make those decisions.
If you own the product surface, it should partly be you, because every one of them shows up in the UI.

## You have been doing this already

Frontend developers often feel they start from zero here. You do not. The browser is a node in a distributed
system, and you have fought its problems for years under other names.

| What you call it | What system designers call it |
| --- | --- |
| "The list still shows the old title" | Stale read from a replica |
| Optimistic update, then rollback | Speculative execution and compensation |
| The older search response arrived last | Out-of-order delivery |
| User double-clicked *Pay* | At-least-once delivery without idempotency |
| `staleTime`, refetch on focus | Cache TTL and revalidation |
| Two tabs overwrote each other | Lost update: a write-write conflict |
| Everyone's tab reconnected after the deploy | Thundering herd |
| Scroll handler freezes the page | A saturated single-server queue |

What you may lack is not intuition but **vocabulary, numbers and the other half of the picture**. That is what
this course adds.

## What changes

Four things are different when the unit of design is a system.

**1. Partial failure is normal.** A function call either returns or throws. A network call has a third outcome:
you do not know. The request may have been lost, or it may have succeeded while the response was lost. Much of
system design is deciding what to do about "I don't know".

**2. There is no single "now".** Two servers and four browsers each hold a copy of the board, and the copies are
always slightly different. You do not get to choose *whether* they diverge, only for how long, and who wins.

**3. Numbers decide, not taste.** Whether you need a cache, a queue or a shard is arithmetic. At 5 requests per
second almost any design works. At 50,000 most do not. Before you argue about a technology, find out which of
the two you have.

**4. You optimize for change.** The first version of a system is rarely wrong because it was too small. It hurts
because a decision that is expensive to reverse (the data model, the public API, the unit of ownership) was
made without noticing.

::: tip 🌉 Frontend bridge
You already know the difference between reversible and irreversible decisions. Swapping a date picker is an
afternoon. Changing the shape of your global store after 200 components read from it is a quarter. In systems,
the "store shape" is your database schema and your public API.
:::

## The map

Nearly every production web system is assembled from the same small set of boxes. Select each one to read what it
is for. The stages add them in the order that most systems need them.

<ArchDiagram
  title="The boxes you will meet in this course"
  :nodes="[
    { id: 'client', label: 'Client', icon: '🌐', col: 2, row: 1, kind: 'client', note: 'Browser or app. It renders, but it also caches, queues writes, retries and resolves conflicts. Modules 02, 03 and 04.' },
    { id: 'cdn', label: 'CDN / edge', icon: '🗺️', col: 3.4, row: 1.5, kind: 'edge', at: 2, note: 'Copies of static files and cacheable responses near users. Usually the cheapest performance win available. Modules 04 and 06.' },
    { id: 'lb', label: 'Load balancer', icon: '⚖️', col: 2, row: 2, kind: 'edge', at: 2, note: 'Spreads requests over identical servers and stops sending traffic to broken ones. Module 06.' },
    { id: 'api', label: 'API / BFF', icon: '🖥️', col: 2, row: 3, kind: 'service', note: 'Stateless request handlers. Often a backend-for-frontend owned by the UI team. Module 05.' },
    { id: 'rt', label: 'Realtime gateway', icon: '📡', col: 3.4, row: 3, kind: 'service', at: 3, note: 'Holds the open connections and pushes changes to clients. It scales by connections, not by requests. Module 05.' },
    { id: 'db', label: 'Database', icon: '🐘', col: 2, row: 4.2, kind: 'data', note: 'The source of truth. The hardest box to scale and the most expensive one to get wrong. Modules 07 and 08.' },
    { id: 'cache', label: 'Cache', icon: '⚡', col: 1, row: 4.2, kind: 'data', at: 2, note: 'Fast, disposable copies of expensive answers. You trade freshness for speed. Module 06.' },
    { id: 'queue', label: 'Queue / log', icon: '📬', col: 3.4, row: 4.2, kind: 'async', at: 3, note: 'Durable work to do later, and events that several consumers read. Modules 06 and 08.' },
    { id: 'worker', label: 'Workers', icon: '⚙️', col: 3.4, row: 5.4, kind: 'service', at: 3, note: 'Process slow or bursty work outside the request: thumbnails, emails, exports, search indexing. Module 06.' },
    { id: 'blob', label: 'Object storage', icon: '🪣', col: 2, row: 5.4, kind: 'data', at: 3, note: 'Images, video, exports. Cheap and practically unlimited, and usually served through the CDN. Module 06.' },
  ]"
  :edges="[
    { from: 'client', to: 'api', label: 'HTTPS', until: 1 },
    { from: 'client', to: 'cdn', label: 'assets', at: 2 },
    { from: 'client', to: 'lb', label: 'API calls', at: 2 },
    { from: 'lb', to: 'api', at: 2 },
    { from: 'api', to: 'db', label: 'read / write' },
    { from: 'api', to: 'cache', label: 'hot reads', at: 2 },
    { from: 'api', to: 'queue', label: 'events', kind: 'async', at: 3 },
    { from: 'queue', to: 'rt', label: 'changes', kind: 'async', at: 3 },
    { from: 'queue', to: 'worker', label: 'jobs', kind: 'async', at: 3 },
    { from: 'worker', to: 'blob', label: 'files', at: 3 },
  ]"
  :stages="[
    { title: 'Start', say: 'A client, one service and one database. This is a complete and respectable architecture, and the right first version of most products.' },
    { title: 'More readers', say: 'Traffic grows, and most of it is reads. Run several identical servers, put static files at the edge and cache repeated answers.' },
    { title: 'Live and slow work', say: 'Users expect live updates, and some work is too slow for a request. Events connect the parts without making anyone wait.' },
  ]"
/>

Two habits to build while looking at pictures like this one:

- **Every box is a cost.** It has to be deployed, monitored, secured, paid for and understood at 3 a.m. A box
  needs a reason you can state as a number or a requirement.
- **Every arrow is a question.** Is it synchronous? What if it is slow? What if it happens twice? What does the
  user see meanwhile? Interesting problems live on the arrows, not in the boxes.

## Five questions for any design

The next module teaches a complete seven-step method. Until then, these five questions will get you through most
conversations, including the meeting from the start of this lesson.

| Question | Why it matters | Asked about collaborative boards |
| --- | --- | --- |
| **Who does what, and how often?** | Sets the scale and shows whether reads or writes dominate | 5 people on a typical board, about 20 edits each per day |
| **What must never go wrong?** | Finds the few guarantees worth paying for | A saved note must not be lost. A cursor may be |
| **How stale can it be?** | The cheapest scalability lever there is | Remote edits within 300 ms. The board list may be a minute old |
| **What does the user see when it fails?** | Turns failures into designed states | Offline edits stay visible and marked as pending |
| **What would be hard to change later?** | Tells you where to spend design time | The operation format and the board as the unit of data |

Notice that all five can be asked by a frontend developer, and that three of them are UX questions.

::: info 📌 Corkboard
Asking "what must never go wrong?" splits Corkboard's data in two. **Operations** (add, move, edit) are durable:
stored, ordered and replayed after a disconnect. **Cursors** are ephemeral: never stored, and dropped without
regret when the system is busy. That one question removes most of the write load that a naive design would send to
the database.
:::

## Choosing how much design you need

Not every feature deserves a design document. Match the effort to the cost of being wrong.

| Situation | What to do | When it is not enough |
| --- | --- | --- |
| Reversible and local to one team | Build it, write a good pull request | It introduces a new data store or a public contract |
| Crosses a team or service boundary | One page: goal, contract, main trade-off, risks | The teams disagree about ownership |
| Hard to reverse, or handles money or personal data | A full design doc and a review | Never skip this one |
| Nobody knows whether it works | A time-boxed prototype with a question to answer | The prototype is quietly becoming the product |

## ▶ Walkthrough

One note moves on a shared board. Watch how many of the ideas above appear in less than a second.

<SequencePlayer
  title="One drag, seen as a system"
  :actors="[
    { id: 'ana', label: 'Ana', icon: '🧑‍💻' },
    { id: 'api', label: 'API', icon: '🖥️' },
    { id: 'db', label: 'Database', icon: '🐘' },
    { id: 'rt', label: 'Gateway', icon: '📡' },
    { id: 'ben', label: 'Ben', icon: '🧑' },
  ]"
  :steps="[
    { from: 'ana', to: 'ana', label: 'note moves at once', say: 'Ana drags a note. Her browser applies the change immediately, before any server knows about it. For a moment her copy of the board is different from everyone else\'s.' },
    { from: 'ana', to: 'api', label: 'POST op id=a1', say: 'The change is sent as a small operation with an id that her browser generated.' },
    { from: 'api', to: 'db', label: 'append, seq 42', say: 'The server stores the operation and gives it the next number on this board. That number decides who wins if two people move the same note.' },
    { from: 'api', to: 'ana', label: 'response lost', kind: 'error', say: 'The operation is saved, but Ana walks into a lift and the response never arrives. Her browser cannot tell a lost request from a lost response.' },
    { from: 'api', to: 'rt', label: 'op 42', kind: 'event', say: 'Meanwhile the API publishes the operation to the gateway that holds the open connections.' },
    { from: 'rt', to: 'ben', label: 'push op 42', kind: 'event', say: 'Ben sees the note move, a fraction of a second after Ana let go.' },
    { from: 'ana', to: 'api', label: 'retry POST id=a1', say: 'Ana is back online. Her browser retries, which is safe because the id is the same.' },
    { from: 'api', to: 'ana', label: 'already done: seq 42', kind: 'res', say: 'The server recognizes the id, does nothing twice, and answers with the original result.' },
    { label: 'all copies agree again', over: ['ana', 'ben'], say: 'Stale copies, ordering, an unknown outcome, a retry and idempotency, all in one drag. Every one of these has a module.' },
  ]"
/>

## 🎬 Watch

<VideoEmbed id="UZxLYv5RFyI" title="Lesson 18 - The Fallacies of Distributed Computing" author="Software Architecture Monday" />

## Common pitfalls

::: warning Starting with technologies
"We'll use Kafka and Redis" is an answer to a question nobody has asked yet. Start with who does what and how
often. The technology usually follows, and it is often more boring than you expected.
:::

::: warning Treating the client as a dumb terminal
If the design says "client calls API" and moves on, it has skipped caching, optimistic state, retries, offline and
version skew. Those decisions still get made. They just get made by accident.
:::

::: warning Designing for imaginary scale
Building for 100 million users when you have 10,000 costs you the speed you need to reach 100,000. Design for
about ten times today's load, and know what you would change for a hundred times.
:::

::: warning Drawing only the happy path
A design that shows only successful arrows is half a design. For each arrow, say what happens when it is slow,
fails or repeats.
:::

## Quiz

<Quiz :questions="[
  { q: 'A client sends a write and gets a timeout. What does it know about the write?', options: ['It failed, so it is safe to send again', 'It succeeded, because the server was reached', 'Nothing certain: it may or may not have happened', 'It will complete once the network recovers'], answer: 2, explain: 'A timeout means the outcome is unknown. That is why writes need an identity, so that sending again cannot apply them twice.' },
  { q: 'Which question most often reveals the cheapest way to scale?', options: ['How stale can this data be?', 'Which cloud provider do we use?', 'How many microservices do we need?', 'Which framework is fastest?'], answer: 0, explain: 'If data may be a minute old, caches and replicas can answer most requests. If it must be exact, every read goes to the source of truth.' },
  { q: 'Corkboard stores note operations durably but never stores cursor positions. Why?', options: ['Cursors are too large to store', 'Databases cannot store coordinates', 'Cursors contain personal data', 'Losing a cursor update costs nothing, and they are frequent'], answer: 3, explain: 'Cursor positions are high in volume and worthless a second later. Matching the guarantee to the value of the data removes most of the load.' },
  { q: 'Your product has 10,000 users and one database that is mostly idle. A colleague suggests sharding now, to be ready. What is the strongest reply?', options: ['Yes, because it is harder to do later', 'Not yet, but let us pick a data model that could be split by board later', 'No, sharding is always a mistake', 'Yes, if we also add a cache'], answer: 1, explain: 'Keep the option open where it is cheap (the data model) and avoid paying the cost of the mechanism before a number requires it.' },
]" />

## Key takeaways

- The browser is a node in a distributed system. You already know its problems under other names.
- Four things change at system level: failure is partial, there is no single "now", numbers decide, and reversibility matters.
- Every box is a cost and every arrow is a question.
- Start any design with five questions: who does what and how often, what must never go wrong, how stale, what the user sees on failure, and what is hard to change.
- Match the guarantee to the value of the data. Not everything deserves to be stored, ordered or exact.
