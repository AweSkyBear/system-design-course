# The seven-step method

> After this lesson you can take a vague request through seven steps, know what each step must produce, and
> notice when a design discussion has skipped one.

## Why it matters

A product manager asks for an image gallery: "People upload photos and browse albums. Nothing special." Within
ten minutes the thread has S3, Kafka, Next.js, a GraphQL schema and a debate about microservices. Nobody has
asked how many photos, how large, or whether albums are private.

That thread is a list of technologies. A list cannot be wrong, because it makes no claim. A **design** makes claims
that can be checked: this load, these guarantees, this simplest arrangement of parts, this first point of failure.

The method below puts the claims in a useful order. Every case study in modules [11](/modules/11-frontend-cases/) and
[12](/modules/12-fullstack-cases/) uses it, and so does the [capstone](/modules/15-capstone/).

## The seven steps

| Step | You produce | Minutes of 45 | You are done when |
| --- | --- | --- | --- |
| 1. **Clarify scope** | 3 to 5 user actions, what is out, the hard promises | 5 | You could reject a feature request by pointing at it |
| 2. **Set the numbers** | Rates, bytes, connections, client budgets | 4 | You know which resource is scarce |
| 3. **Define the contract** (API + data model) | Endpoints or events, entities, keys, who owns ids and order | 8 | Frontend and backend could start separately |
| 4. **Draw the simplest system that works** | 4 to 7 boxes and the path of one read and one write | 7 | Every box serves a requirement from step 1 or 2 |
| 5. **Find what breaks first** | An ordered list of limits and failures | 6 | You can name the first one and its symptom |
| 6. **Deepen one or two parts** | Mechanism, failure case, alternative | 11 | Someone could implement it from your description |
| 7. **State trade-offs and next steps** | What you gave up, what would change your mind | 4 | A sceptic has nothing obvious left to reveal |

The minutes are for an interview. In a real project the same proportions hold in days: more than a third
of the effort goes into steps 1 to 3 (17 of 45 minutes here), before any box exists.

### Why this order

The numbers need the user actions. The contract needs the numbers, because "return all notes" is fine for 50 and wrong
for 5,000. The diagram needs the contract, because an arrow without a known message is decoration. And you can only
say what breaks first once there is something simple to break.

**Step 3 before step 4.** Most expensive mistakes hide in the contract: ids generated in the wrong place, a list
without a cursor, no version on a record that two people edit. Boxes can be replaced behind a stable contract. The
contract is hard to change after clients depend on it.

**Step 4 before step 5.** Start with the design that is almost embarrassingly small. Then every later box has a reason
with a number in it.

### Loops are expected

The method is an order of first visits, not a waterfall. If step 5 shows that one requirement forces a distributed
lock, go back to step 1 and ask whether the requirement is worth it. Going back once and saying why is a sign of good
design; five times means step 1 was rushed.

::: tip 🌉 Frontend bridge
You already work this way on a component. You ask what it must do (scope), how many rows it must hold (numbers), write
the props and events (contract), build the plain version, find where it janks, fix that one part, and document the
limits.
:::

## Worked example: an image gallery

### Step 1: clarify scope

The answers: 200,000 daily users. Each uploads 1 photo and views 40 thumbnails a day. Originals average 3 MB. Albums
can be private. Uploads come from phones.

- **In:** upload a photo, browse an album, share an album with named people.
- **Out:** editing, comments, face recognition, video.
- **Promises:** an upload that says "done" is never lost; a private album stays private; a thumbnail may take a
  minute to appear.

The last promise is a gift: work can happen after the response.

### Step 2: set the numbers

| Quantity | Arithmetic | Average | Peak (×5) |
| --- | --- | --- | --- |
| Uploads | 200,000 ÷ 86,400 | 2.3/s | 12/s |
| Upload bytes | 2.3 × 3 MB | 6.9 MB/s | 35 MB/s |
| Thumbnail views | 8,000,000 ÷ 86,400 | 93/s | 463/s |
| Thumbnail bytes (30 KB each) | 93 × 30 KB | 2.8 MB/s | 14 MB/s |
| Originals stored | 200,000 × 3 MB | 600 GB/day | 219 TB/year |
| Metadata (500 bytes a photo) | 200,000 × 500 | 100 MB/day | 37 GB/year |

The conclusion: **requests are few, bytes are many**. One database holds the metadata for years. The photos must not
go in it, and should not flow through your servers either.

### Step 3: define the contract

```ts
type PhotoState = 'uploading' | 'processing' | 'ready' | 'failed'

interface Photo {
  id: string              // created by the client, so a retried request is the same photo
  albumId: string
  state: PhotoState
  width: number           // known before the image loads: no layout shift
  height: number
  thumbUrl: string | null // null until state is 'ready'
}

// PUT  /albums/:id/photos/:photoId           → 200 { uploadUrl, expiresAt }   safe to repeat
// POST /albums/:id/photos/:photoId/complete  → 202
// GET  /albums/:id/photos?cursor=…&limit=50  → { items: Photo[], nextCursor }
```

Three decisions are visible here. Metadata and bytes travel separately. The state is part of the contract, so the UI
can be honest about "processing". And `width` and `height` are there because the frontend needs them.

### Steps 4 and 5: simplest system, then what breaks

Each stage after the first answers one specific failure of the stage before it.

<ArchDiagram
  title="Image gallery: three stages, each with a reason"
  :nodes="[
    { id: 'web', label: 'Browser', icon: '🌐', col: 2, row: 1, kind: 'client', note: 'Creates the photo id, shows upload state, retries.' },
    { id: 'cdn', label: 'CDN', icon: '🗺️', col: 3.6, row: 1.6, kind: 'edge', at: 3, note: 'Serves thumbnails near the user. Private albums need signed, expiring URLs.' },
    { id: 'api', label: 'API', icon: '🖥️', col: 2, row: 2.6, kind: 'service', note: 'Checks album permissions and stores metadata. In stage 1 it also carries every byte and resizes images.' },
    { id: 'db', label: 'PostgreSQL', icon: '🐘', col: 1, row: 4, kind: 'data', note: 'Albums, members and photo metadata. One primary is enough for a long time.' },
    { id: 'blob', label: 'Object storage', icon: '🪣', col: 3.6, row: 3.4, kind: 'data', note: 'Originals and thumbnails.' },
    { id: 'q', label: 'Queue', icon: '📬', col: 2, row: 4.4, kind: 'async', at: 2, note: 'Remembers which photos still need thumbnails, even when a worker crashes.' },
    { id: 'w', label: 'Resize worker', icon: '⚙️', col: 3.6, row: 5, kind: 'service', at: 2, note: 'Reads an original, writes thumbnails, marks the photo ready.' },
  ]"
  :edges="[
    { from: 'web', to: 'api', label: 'HTTPS' },
    { from: 'api', to: 'db', label: 'metadata' },
    { from: 'api', to: 'blob', label: 'bytes', until: 1 },
    { from: 'web', to: 'blob', label: 'signed PUT', at: 2 },
    { from: 'api', to: 'q', label: 'enqueue', kind: 'async', at: 2 },
    { from: 'q', to: 'w', label: 'job', kind: 'async', at: 2 },
    { from: 'w', to: 'blob', label: 'thumbnails', at: 2 },
    { from: 'web', to: 'cdn', label: 'images', at: 3 },
    { from: 'cdn', to: 'blob', label: 'miss', at: 3 },
  ]"
  :stages="[
    { title: 'Simplest system that works', say: 'The API receives, resizes and stores the file. It breaks first on slow phone uploads and on CPU spent resizing inside requests.' },
    { title: 'Bytes and slow work leave the API', say: 'The browser uploads straight to object storage with a signed URL. A queue and a worker create thumbnails.' },
    { title: 'Reads move to the edge', say: 'Thumbnails never change, so a CDN can keep them for a long time. This cuts latency and egress from storage, and it raises a question: how do private images stay private?' },
  ]"
/>

Why does the upload path break first? On a phone with a 2 Mbit/s uplink, a 3 MB file (24 Mbit) takes 12 seconds. At 12
uploads per second, 12 × 12 = 144 uploads are in progress at any moment, each one holding a connection and buffers and
dying with every deploy. If resizing one image costs about a second of CPU (an assumption to measure), peak load also
needs 12 cores that do nothing but resize.

Note what did **not** break: the database, at 12 small inserts per second.

### Step 6: deepen one part

Choose the riskiest promise: "an upload that says done is never lost". The mechanism is the state machine from step 3.
The client creates the id, so repeating the request is safe. `complete` makes the API verify that the object exists,
set `processing` and enqueue a job. The worker writes the thumbnail under a fixed name, so running the job twice does
no harm.

One gap remains: the API could crash between the database update and the enqueue. A periodic sweep that
re-enqueues photos stuck in `processing` for 30 seconds closes it. The [outbox
pattern](/modules/08-distributed/04-idempotency-sagas) is the more general answer; the sweep is simpler and fits
a one-minute promise.

### Step 7: state trade-offs and next steps

- **Gave up:** immediate thumbnails. The uploader sees a local preview instead.
- **Accepted:** a signed image URL works for anyone who has it until it expires. For higher sensitivity, shorten
  the lifetime and accept a lower cache hit rate.
- **Would change my mind:** if most albums were public and viewed thousands of times, I would optimize delivery
  before uploads.
- **Next:** measure upload success rate by network type; delete abandoned `uploading` rows and objects daily.

## Fitting the method to the situation

| Situation | Spend more on | Spend less on |
| --- | --- | --- |
| New product, unknown demand | Steps 1, 3 and 7: scope and reversibility | Step 5: guesses about scale |
| Existing system under load | Steps 2 and 5, with measurements | Step 4: the system exists |
| Frontend-heavy feature | Step 3, plus client state in step 4 | Server estimates in step 2 |

The cost of the method is time. If a change is easy to undo and touches one team, build it. Use all seven steps when a
mistake would be expensive to reverse or when several teams must agree.

::: info 📌 Corkboard
The [Corkboard design](/modules/15-capstone/01-design) uses the same steps. Step 2 finds about 1,160 ops per second at
peak, which one PostgreSQL primary can take, and 100,000 open connections, which need their own tier. So the first box
to appear after the simplest system is a real-time gateway, not a second database.
:::

## ▶ Walkthrough

<SequencePlayer
  title="A design conversation in seven steps"
  :actors="[
    { id: 'pm', label: 'Product', icon: '🧭' },
    { id: 'you', label: 'You', icon: '🧑‍💻' },
    { id: 'doc', label: 'Design doc', icon: '📄' },
    { id: 'team', label: 'Reviewers', icon: '👥' },
  ]"
  :steps="[
    { from: 'pm', to: 'you', label: 'We need a gallery', say: 'The request arrives with no numbers and no promises.' },
    { from: 'you', to: 'pm', label: 'Who, how many?', say: 'Step one. You ask only questions whose answers could change the design.' },
    { from: 'pm', to: 'you', label: '200k a day, private', kind: 'res', say: 'Albums can be private, and a thumbnail may take a minute. That second answer makes the design easier.' },
    { from: 'you', to: 'doc', label: 'numbers', say: 'Step two. Twelve uploads a second at peak, but 600 gigabytes a day.' },
    { from: 'you', to: 'doc', label: 'contract', say: 'Step three. Photo states and endpoints come before any box.' },
    { from: 'you', to: 'doc', label: 'four boxes', say: 'Step four. Browser, API, database, object storage: enough for a pilot.' },
    { from: 'team', to: 'you', label: 'Slow phones?', kind: 'error', say: 'Step five. What breaks first? A twelve second upload holds a connection the whole time.' },
    { from: 'you', to: 'doc', label: 'signed upload + queue', say: 'Step six. You deepen the upload path until someone could implement it.' },
    { from: 'you', to: 'team', label: 'What I gave up', say: 'Step seven. You state the costs yourself before anyone else finds them.' },
  ]"
/>

## Common pitfalls

::: warning Naming tools instead of making claims
"We use Kafka" is not a design step. "Uploads must survive a worker crash, so we need durable jobs; a queue table in
PostgreSQL is enough at 12 jobs per second" is.
:::

::: warning Presenting the final picture first
A diagram with fifteen boxes invites fifteen arguments, and nobody can tell which boxes are needed. Show the simplest
version, break it, and add one box at a time.
:::

::: warning Treating step 7 as an apology
Stating a cost does not weaken the design. A reviewer who finds a cost you hid will doubt the rest.
:::

## Quiz

<Quiz :questions="[
  { q: 'A teammate opens the design meeting with a diagram containing a CDN, a queue, Redis and three services. What do you ask for first?', options: ['A sequence diagram for each of the services', 'The user actions and numbers the boxes serve', 'A comparison of Redis with the alternatives', 'A monthly cost figure for the whole diagram'], answer: 1, explain: 'Without scope and numbers nobody can say which boxes are needed.' },
  { q: 'In the gallery, which finding from step 2 shaped the design most?', options: ['Uploads are 12 per second at peak', 'Metadata grows by 37 GB per year', 'Originals add up to 600 GB per day', 'Thumbnail views are 463 per second'], answer: 2, explain: 'The volume of bytes is what pushes uploads out of the API.' },
  { q: 'Why define the contract before drawing the system?', options: ['Clients depend on it, so it is harder to change than boxes', 'Diagrams cannot be drawn without endpoint names', 'It lets the backend team start before scope is agreed', 'Interviewers score it higher than the diagram'], answer: 0, explain: 'A wrong id or a missing cursor spreads into every client.' },
  { q: 'Step 5 shows that one requirement forces a distributed lock. What is the best next move?', options: ['Deepen the lock in step 6, since it is the hard part', 'Leave the lock out and mention it in step 7', 'Return to step 1 and ask what the requirement is worth', 'Restart with a design that has no shared state'], answer: 2, explain: 'Going back once with a concrete price is what the method is for.' },
]" />

## Key takeaways

- The steps: **scope, numbers, contract, simplest system, what breaks first, one or two deep parts, trade-offs**.
- A design makes claims that can be checked. A list of technologies does not.
- Add one box per proven limit.
- Match the effort to how expensive the decision is to reverse.
