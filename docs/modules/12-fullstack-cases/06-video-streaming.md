# Design video streaming

> After this lesson you can design an upload-to-playback pipeline, calculate what delivery costs, and explain how the player decides which quality to fetch next.

## Why it matters

Video is the case where the browser does the most interesting work. The backend prepares files. The **player** measures
the network, chooses a quality every few seconds, and manages a buffer.

Money also shapes the architecture. Here you design for **bytes**, not for requests per second, and a 10% change in bitrate is a line in the company's budget.

::: tip Try it first
**Prompt:** design a platform where creators upload videos and viewers watch them on any device and network. Set a
timer for 20 minutes. Calculate the monthly delivery cost before you draw the second box.
:::

## 1. Clarify scope

| Question | Assumption here |
| --- | --- |
| Live or on demand? | On demand first. Live is a deep dive |
| Upload size | Up to 5 GB, from browsers on unstable networks |
| Time to publish | A 10-minute video is watchable within about 5 minutes |
| Protection | Some videos are for paying members only |
| What matters most? | Playback starts fast and does not stop. Resolution comes second |

Out of scope: recommendations, comments and ads.

## 2. Set the numbers

Assume 5 million daily viewers who watch 40 minutes each, at an average of 3 Mbps, with a peak of 3 times the average.
Creators upload 20,000 videos a day of 10 minutes each.

| Quantity | Arithmetic | Result |
| --- | --- | --- |
| Watch time | 5 M × 40 min = 200 M min | 3.33 M hours a day |
| One hour at 3 Mbps | 3 × 3,600 ÷ 8 | 1.35 GB |
| Delivered | 3.33 M × 1.35 GB | **4.5 PB a day** |
| Average bandwidth | 4.5 PB × 8 ÷ 86,400 s | ≈ 417 Gbps, peak ≈ 1.25 Tbps |
| One video, 4 qualities | 600 s × (0.8 + 1.4 + 2.8 + 5 = 10 Mbps) ÷ 8 | 750 MB |
| Stored | 20,000 × 750 MB | 15 TB a day, ≈ 5.5 PB a year |

At an *assumed* CDN price of $0.01 per GB, delivery costs 4.5 M GB × $0.01 = **$45,000 a day**, about $1.35 million a
month. Storage at an assumed $0.02 per GB-month reaches 5.5 M GB × $0.02 ≈ $110,000 a month at the end of year one.

So delivery dominates, and viewers together
download 300 times more bytes than the pipeline stores each day (4.5 PB against 15 TB).

## 3. Define the contract

```http
POST /videos            { "title": "…", "size": 734003200 }
→ 201 { "videoId": "v_9", "uploadId": "u_4", "partSize": 8388608 }
GET  /uploads/:id       → which parts have arrived (to resume)
POST /uploads/:id/parts → signed URLs to PUT parts directly to object storage
POST /uploads/:id/complete

GET /videos/:id         → { status: "processing" | "ready" | "failed", progress, posterUrl }
GET /videos/:id/playback → { manifestUrl, expiresAt, captions: […] }
```

Bytes never pass through the API, neither up nor down.

The real contract with the player is the **manifest**. In HLS it is a playlist of playlists:

```txt
#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360,CODECS="avc1.4d401e,mp4a.40.2"
360p/index.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=1400000,RESOLUTION=842x480,CODECS="avc1.4d401f,mp4a.40.2"
480p/index.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=2800000,RESOLUTION=1280x720,CODECS="avc1.64001f,mp4a.40.2"
720p/index.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=5000000,RESOLUTION=1920x1080,CODECS="avc1.640028,mp4a.40.2"
1080p/index.m3u8
```

Each quality is cut into **segments** of a few seconds, and all qualities are cut at the same moments, so the player
can switch at any boundary. DASH is the same idea with an XML manifest. With the CMAF format, both can share the same
segment files, so you store the video once.

## 4. The simplest system that works

Upload an MP4 to object storage, put a CDN in front and use `<video src>`. Range requests give you seeking. For 50
product tutorials this is the right answer, and it costs an afternoon.

It has one quality for everyone. At 5 Mbps, a phone on a 2 Mbps connection stalls more than half of the time.

<ArchDiagram
  title="Video platform, stage by stage"
  :nodes="[
    { id: 'cr', label: 'Creator', icon: '🎥', col: 1, row: 1, kind: 'client', note: 'Uploads 8 MB parts in parallel and resumes after a failure.' },
    { id: 'vw', label: 'Player', icon: '▶️', col: 4, row: 1, kind: 'client', note: 'Picks a quality for each segment and reports quality metrics.' },
    { id: 'api', label: 'Video API', icon: '🖥️', col: 2.5, row: 1.6, kind: 'service', note: 'Metadata, permissions, signed URLs.' },
    { id: 'raw', label: 'Originals', icon: '🗄️', col: 1, row: 3, kind: 'data', note: 'Moved to cold storage after processing, and kept for encoding again with a better codec.' },
    { id: 'dag', label: 'Transcode DAG', icon: '🧩', col: 1, row: 4.6, at: 2, kind: 'async', note: 'Probe, split, encode in parallel, package, publish. Every task can be retried.' },
    { id: 'seg', label: 'Segments', icon: '🎞️', col: 2.5, row: 4.6, at: 2, kind: 'data', note: 'Immutable segment files for every quality, plus manifests.' },
    { id: 'shield', label: 'Origin shield', icon: '🛡️', col: 3.5, row: 3.6, at: 3, kind: 'edge', note: 'Hundreds of edge locations ask the shield, and the origin sees one request per segment.' },
    { id: 'cdn', label: 'CDN edge', icon: '🌍', col: 4, row: 2.4, kind: 'edge', note: 'Delivers nearly all bytes and is the largest cost.' },
  ]"
  :edges="[
    { from: 'cr', to: 'api', label: 'create' },
    { from: 'cr', to: 'raw', label: 'parts' },
    { from: 'vw', to: 'api', label: 'playback' },
    { from: 'cdn', to: 'vw', label: 'video' },
    { from: 'raw', to: 'cdn', label: 'one MP4', until: 1 },
    { from: 'raw', to: 'dag', label: 'uploaded', kind: 'async', at: 2 },
    { from: 'dag', to: 'seg', label: 'write', at: 2 },
    { from: 'seg', to: 'cdn', label: 'on a miss', at: 2, until: 2 },
    { from: 'seg', to: 'shield', label: 'on a miss', at: 3 },
    { from: 'shield', to: 'cdn', label: 'fill', at: 3 },
  ]"
  :stages="[
    { title: 'One file and a CDN', say: 'Right for a few videos, at one bitrate.' },
    { title: 'Segments and qualities', say: 'A workflow encodes several qualities, and the player chooses among them.' },
    { title: 'Protect the origin', say: 'A shield merges misses from all edge locations, which cuts origin traffic.' },
  ]"
/>

## 5. What breaks first

1. **One bitrate.** Rebuffering on slow networks, waste on small screens.
2. **Uploads.** A single 3 GB `PUT` over a home connection at 10 Mbps takes 40 minutes, and an error at 95% starts it
   again.
3. **Encoding time.** One machine working through all qualities needs over an hour for a 10-minute video.
4. **The bill**, mostly for delivery.

## 6. Deep dives

### Resumable upload

Split the file into 8 MB parts with `Blob.slice`, upload 3 or 4 at a time directly to storage with signed URLs, and keep
`uploadId` in IndexedDB. After a crash, ask the server which parts arrived and send the rest. A failed part costs 8 MB
instead of 3 GB ([uploads](/modules/06-building-blocks/04-blobs-cdn)).

Treat the file as hostile. Media decoders read attacker-controlled bytes, so run them in a sandbox
without network access, with limits on CPU, memory and duration.

### The transcode DAG

Encoding needs a workflow engine, because the steps form a graph, not a queue: probe the file, **split** it into chunks at keyframes, encode each chunk in each
quality, then package, create thumbnails and captions, and publish.

Assume encoding all 4 qualities costs 8 CPU-minutes per minute of video:

- 10 minutes of video need 80 CPU-minutes. One core takes 80 minutes.
- As 4-second chunks: 150 chunks × 4 qualities = 600 tasks of about 8 seconds each.
- On 100 cores that is 600 × 8 ÷ 100 = 48 seconds, plus splitting and packaging.

For the whole platform: 200,000 minutes a day × 8 = 1.6 M CPU-minutes, or about 1,100 cores on average. Interruptible machines suit this work, because losing one costs an 8-second retry.

Each task writes to a deterministic path, such as `v_9/720p/0042.m4s`, so a retry overwrites its own output. Publish the
**low qualities first**: the video becomes watchable in 360p and 480p while 1080p is still encoding.

Encode by popularity. A newer codec such as AV1 may save around 30% of the bytes at equal quality, for much more
compute. Most videos are watched a few times, so spend that compute only on those that pass a view threshold.

### Adaptive bitrate: the player decides

Two signals are available for each segment. **Throughput** says what the network just did,
and is noisy. **Buffer level** says how much time you have to be wrong.

```ts
interface Rendition { bitrate: number } // bits per second, sorted ascending

export function pickRendition(r: Rendition[], throughput: number, bufferSec: number, current: number): number {
  const safe = throughput * (bufferSec > 20 ? 0.95 : 0.7) // more buffer, more courage
  let best = 0
  for (let i = 0; i < r.length; i++) if (r[i]!.bitrate <= safe) best = i
  if (bufferSec < 5) return Math.min(best, current) // nearly empty: never go up
  return best > current ? current + 1 : best // climb one step at a time, drop at once
}
```

At 4 Mbps with a 10-second buffer, `safe` is 2.8 Mbps, so 720p at 2.8 Mbps is allowed. A
4-second segment is 11.2 megabits and arrives in 2.8 seconds, so the buffer **grows** by 1.2 seconds per segment. If the
network drops to 1 Mbps during a segment, that download takes 11.2 seconds. The buffer of 10 seconds is empty before it
ends, and playback stalls. This is why a good player also *abandons* a slow download and requests a smaller quality.

**Segment length** is a trade-off. Short segments (2 s) start faster and adapt sooner. Long ones (6 to 10 s) compress
better, cache better and need fewer requests. Four seconds is a reasonable default for on-demand video.

### The player as a state machine

```txt
idle → loading → playing ⇄ paused
                  ↕
               buffering → (enough data) → playing
any state → error → retry or fatal            playing → ended
```

First, keep **intent** ("the user wants to play") apart from **state** ("it is
playing"). During `buffering` the intent is still *play*, so the button must show pause. Second, use thresholds with a
gap: stall at 0 seconds of buffer, resume at 2.

`play()` returns a promise that rejects when autoplay is blocked. Handle that by starting muted or showing a play
button.

**Measure the experience, not the servers:**

| Metric | Definition | A reasonable goal |
| --- | --- | --- |
| Startup time | Press play until the first frame | p75 under 2 s |
| Rebuffer ratio | Stalled time ÷ (stalled + playing time) | Under 0.5% |
| Average bitrate | Weighted by watch time | As high as the first two allow |
| Playback failure | Attempts that never show a frame | Under 1% |

Send them with a beacon every 30 seconds and at the end, tagged by network provider, CDN and device.

Startup is a chain: playback call, manifest, playlist, first segment, decode. Fetch the playback info with the page,
start at a moderate quality and use a short first segment. A 4-second segment at 1.4 Mbps is 5.6 megabits, which is
1.1 seconds at 5 Mbps. At 5 Mbps quality it would be 4 seconds.

### Delivery economics

The bill is **hours × bitrate × price**, so there are three levers:

- **Bitrate.** If a better codec saves 30% and serves half of the watch time, the total falls by 15%: $6,750 a day at
  our assumed price. Encoding each title at the bitrate it needs helps too. Do not send 1080p to a 400-pixel-wide player.
- **Cache hit rate.** At 95%, the origin sends 225 TB a day, about 21 Gbps on average. At 99% it is 45 TB. Segments are
  immutable, so cache them for a year, and use a shield to merge misses.
- **Price.** Large volumes are negotiated, and several CDNs give leverage and a fallback.

Prefetch announced premieres into the edge, or every location asks your origin in the first minute.

### Protecting paid content

- **Signed URLs or cookies** let the CDN check permission without calling you. Prefer a **signed cookie** or a token in
  the path prefix, because a video has hundreds of segment URLs. Keep the signature out of the cache key, or every viewer
  gets a private cache and the hit rate falls to zero. Expiry should exceed the video's length, or playback breaks in the
  middle.
- **DRM** encrypts the segments and releases keys through a license server to a protected decoder, using the browser's
  Encrypted Media Extensions. Platforms support different systems (Widevine, PlayReady, FairPlay), so this means more
  packaging, license infrastructure and test devices.

Use DRM when contracts demand it. Signed cookies are enough for a paid course.

### Live is a different system

| | On demand | Live |
| --- | --- | --- |
| Manifest | Static, cached for long | Changes every segment, cached for about a second |
| Buffer | 30 s or more | Buffer *is* delay |
| Load | Spread over the day | Everyone at the same second |

With 4-second segments and a player that buffers 3 of them, a viewer is at least 12 seconds behind, plus encoding and
delivery. Low-latency variants of HLS and DASH publish *parts* of segments and reach a few seconds. Conversation needs
under half a second, which means WebRTC, with servers that keep state per viewer and much less help from a CDN.

### What the client must do

Captions are part of the product, not an option, and the custom controls must work by keyboard with
labels and visible focus. Respect a data-saver preference. Pause downloads when the tab is hidden and playback is
paused. Save the position every 10 seconds and
on `visibilitychange`, not on each `timeupdate`. In most teams, use a maintained player such as hls.js or Shaka Player.

## 7. Trade-offs and next steps

| Decision | Gained | Paid | I would change it if |
| --- | --- | --- | --- |
| Segmented adaptive streaming | Smooth playback everywhere | A pipeline and more files | There were a few short clips: then use MP4 |
| Signed cookies, no DRM | Simple, cacheable | Determined users can copy | Licensors required DRM |

Next steps: a second CDN steered by the quality metrics, and deletion that also purges edge caches.

## ▶ Walkthrough

<SequencePlayer
  title="From upload to adaptive playback"
  :actors="[
    { id: 'c', label: 'Creator', icon: '🎥' },
    { id: 's', label: 'Storage', icon: '🗄️' },
    { id: 'w', label: 'Pipeline', icon: '🧩' },
    { id: 'cdn', label: 'CDN', icon: '🌍' },
    { id: 'p', label: 'Player', icon: '▶️' },
  ]"
  :steps="[
    { from: 'c', to: 's', label: 'PUT 8 MB parts', say: 'The browser uploads eight megabyte parts straight to object storage, four at a time.' },
    { from: 's', to: 'c', label: 'part 57 fails', kind: 'error', say: 'The connection drops. Only that part is sent again.' },
    { from: 's', to: 'w', label: 'upload complete', kind: 'event', say: 'The video is split into chunks, and six hundred small tasks run in parallel. Low qualities finish first, so the video is watchable while 1080p is still encoding.' },
    { from: 'p', to: 'cdn', label: 'segment 1, 480p', say: 'A viewer presses play. The player reads the manifest and starts at a moderate quality, because a fast start matters more than a sharp first second.' },
    { from: 'cdn', to: 's', label: 'miss, fetch once', say: 'The first viewer here causes a miss.' },
    { from: 'p', to: 'cdn', label: 'segment 2, 720p', say: 'Segment 1 arrived at 8 Mbps. The player climbs one quality at a time.' },
    { from: 'p', to: 'cdn', label: 'abandon, get 360p', say: 'The network collapses to 1 Mbps mid-segment. The player abandons the slow download for a much smaller one, living from its buffer.' },
  ]"
/>

## 🎬 Watch

<VideoEmbed id="RI9np1LWzqw" title="What Is A CDN? How Does It Work?" author="ByteByteGo" />

## What interviewers look for

| Signal | Weak | Strong |
| --- | --- | --- |
| Numbers | Requests per second | Petabytes and money, with stated price assumptions |
| Pipeline | "A worker transcodes it" | A DAG of small idempotent tasks, low qualities first |
| Playback | "Use HLS" | Explains throughput and buffer, abandonment, segment length |
| Quality | Server uptime | Startup time and rebuffer ratio per network and region |

## Common pitfalls

::: warning Per-user tokens in the cache key
One unique query parameter for each viewer makes every request a miss, and the origin pays.
:::

::: warning Sending uploads through the API
A 3 GB upload would occupy an application server for 40 minutes. Sign a URL and let storage receive it.
:::

::: warning Qualities with different cut points
If 480p and 1080p are not cut at the same keyframes, switching causes jumps or black frames. Fix the keyframe interval
for all qualities.
:::

## Quiz

<Quiz :questions="[
  { q: 'Viewers watch 1 million hours a day at an average of 4 Mbps. How much data is delivered daily?', options: ['About 180 TB', 'About 1.8 PB', 'About 14.4 PB', 'About 4 PB'], answer: 1, explain: 'One hour is 4 x 3,600 / 8 = 1,800 MB, or 1.8 GB. A million of them is 1.8 PB.' },
  { q: 'The buffer holds 4 seconds and one segment has just arrived very fast. What should the player do?', options: ['Jump to the highest quality', 'Pause until 30 seconds are buffered', 'Reload the manifest from another CDN', 'Keep the current quality and fill the buffer'], answer: 3, explain: 'A small buffer leaves no room for error.' },
  { q: 'Which change is likely to save the most money for this platform?', options: ['Rewriting the API in a faster language', 'Moving metadata to a cheaper database', 'A more efficient codec for popular videos', 'Deleting thumbnails after 90 days'], answer: 2, explain: 'Delivery dominates the cost, and popular videos dominate delivery.' },
  { q: 'Members-only videos need protection with a good cache hit rate. What fits?', options: ['A signed cookie, left out of the cache key', 'A unique query token on every segment URL', 'A permission call to the API per segment', 'No caching for members-only content'], answer: 0, explain: 'The edge verifies the cookie, and all members share one cached object.' },
]" />

## Key takeaways

- Design for bytes and money: hours × bitrate × price decides the architecture.
- The API grants permission. Storage and CDN move the bytes, in both directions.
- Splitting work into small, idempotent chunks turns 80 minutes of encoding into about one.
- The player owns the experience: throughput and buffer decide the quality.
