# Object storage, uploads & CDNs

> After this lesson you can design the path of a file from a user's device to every viewer, keep the bytes away from your
> application servers, and estimate what serving them costs.

## Why it matters

Corkboard gets a new request: "let people drop photos on the board". The first version takes a day. A form posts to your API, the API writes to disk, and an
`<img>` points at the API.

Then a user on hotel Wi-Fi uploads an 8 MB photo. At 5 Mbit/s that is 64 ÷ 5 ≈ 13 seconds, during which one of your API's requests does nothing but copy
bytes. Fifty people open the board and each downloads 8 MB for a picture shown 200 pixels wide. A deploy replaces the instance, and the photo is gone. Finally someone uploads an SVG
with a script in it.

## Where bytes live

| | Object storage | Database (`bytea`, BLOB) | Local or attached disk |
| --- | --- | --- | --- |
| Good at | Large immutable files, any number | Small values that must commit with a row | Temporary work files |
| Access | HTTP, whole object or byte range | SQL | File system |
| Cost per GB | Lowest | Highest: fast disk, replicas, every backup | Middle |
| You give up | Transactions, partial updates | Cheap growth, fast restores | Sharing and statelessness |

The rule: **bytes in object storage, facts in the database.** The row holds the key, owner, size, type, dimensions and status. Keep the storage key opaque (`img/7f3c…`), and never use the
user's file name as the key.

Two systems mean they can disagree, because no transaction covers both. Choose the harmless failure: create the row as `pending`, upload, then mark it
`ready`. A crash leaves an orphan that a cleanup job removes after a day. The opposite order leaves rows that point to nothing, and users see those.

Treat objects as **immutable**. A new version of a picture is a new key. This makes caching trivial, undo possible, and removes the question of which version a viewer has.

## Uploading without touching your servers

Your API should decide *whether* an upload may happen, not carry it. It signs a short-lived permission, the **presigned URL**, and the browser sends the bytes directly to storage.

```ts
async function uploadImage(boardId: string, file: File, onProgress: (share: number) => void) {
  const res = await fetch(`/api/boards/${boardId}/images`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: file.type, size: file.size }),
  })
  if (!res.ok) throw new Error(`Upload refused: ${res.status}`)
  const { imageId, uploadUrl } = (await res.json()) as { imageId: string; uploadUrl: string }

  await new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest() // still the most widely supported way to observe upload progress
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total)
    xhr.onload = () => (xhr.status < 300 ? resolve() : reject(new Error(`Storage: ${xhr.status}`)))
    xhr.onerror = () => reject(new Error('Network error'))
    xhr.open('PUT', uploadUrl)
    xhr.setRequestHeader('Content-Type', file.type)
    xhr.send(file)
  })
  return imageId
}
```

A presigned URL is a **bearer token**: whoever has it can use it. Bind it to one key, one method, a size limit and a content type, and let it expire in minutes. The
size and type from the client are claims, so check the real object after the upload.

For large files use **multipart** uploads. The client splits the file into parts (S3 requires at least 5 MiB for all but the last), uploads several in parallel, retries only
the parts that fail, and finishes with a "complete" call. A dropped connection at 95% then costs one part and not the whole file. Configure storage to delete abandoned parts, because they are billed and invisible. For files under about 20 MB a single request with a
retry is enough.

## Processing is a pipeline

Never serve the original. After the upload, a job validates and transforms it:

1. **Verify**: read the first bytes to find the real type, and check size and dimensions. A small file can decode to a gigapixel image.
2. **Sanitize**: re-encode the image. This removes GPS metadata and most hidden payloads.
3. **Derive**: produce the sizes you need, such as 200, 800 and 1,600 px, in a modern format.
4. **Mark ready**, and tell the clients.

This is a [queue](/modules/06-building-blocks/03-queues-streams), so the UI needs a state in between. The uploader sees a local preview from `URL.createObjectURL(file)`
immediately. Everyone else sees a placeholder with the right aspect ratio until the image is ready.

Resizing **at upload** costs storage for sizes nobody requests. Resizing **on demand** at the edge costs time for the first viewer and needs an allowlist of sizes, or an
attacker requests `?w=1`, `?w=2`, `?w=3` and you pay for each. A few fixed sizes at upload is the simple default.

## The CDN is a cache with a bill

Everything in [the caching lesson](/modules/06-building-blocks/02-caching) applies. Four things are specific to a CDN.

**The cache key** decides both hit rate and safety. By default it is roughly host + path + query string. Too much in it (tracking parameters, all cookies) and nothing hits. Too little, and one
variant is served to everyone. Strip what does not change the response, and include everything that does.

**Purge or versioned URLs.** A purge is quick on most CDNs, but it does not reach browsers and is one more call that can fail. A versioned URL never needs one:

| Content | Header | How it changes |
| --- | --- | --- |
| Hashed assets, images by id | `public, max-age=31536000, immutable` | New URL |
| HTML shell | `no-cache` | Revalidated each time |
| Public page or API | `public, s-maxage=60, stale-while-revalidate=300` | TTL, or purge by tag |
| Personal data | `private, no-store` | Never on the CDN |

**Origin shield.** A CDN has hundreds of locations, and each starts with an empty cache. Without a shield, one new file can cause a miss per location. A shield is one
designated location that all others ask first, so the origin sees about one request.

**Private content.** "Only board members may see this photo" does not rule out a CDN. Let the API check membership and issue a **signed URL or signed cookie** that the edge verifies. The signature expires, but it cannot
be revoked early, so its lifetime is how long a removed member can still open the link. Leave the signature out of the cache key, or the hit rate drops to zero.

::: tip 🌉 Frontend bridge
You already use the main idea: content-hashed file names plus one uncached HTML file that points to them. User uploads work the same way. The image URL is immutable, and the board's data is the small
fresh pointer. `srcset` then does its usual job, choosing among the sizes the pipeline made.
:::

## What egress costs

Storage is cheap, and bytes leaving the cloud are not. Take $0.08 per GB as an illustrative list price, 10 million board opens a day, and assume three images per board:

| Design | Per open | Per month (30 days) | Cost |
| --- | --- | --- | --- |
| 8 MB originals | 24 MB | 7,200 TB | $576,000 |
| 200 KB resized | 600 KB | 180 TB | $14,400 |
| Resized, 70% from browser cache | 180 KB | 54 TB | $4,320 |

The largest saving came from an image pipeline and a `Cache-Control` header, both of which are frontend concerns. Note what the CDN does and does not do here: it removes load from the origin, but the last hop to the user is
billed either way. Only smaller files and the browser cache reduce that.

## User content is hostile

- **Serve uploads from a separate site**, such as `corkboard-usercontent.example`, not a path on your app's origin. If something executable slips through, it has no access to your cookies or your DOM.
- Send `X-Content-Type-Options: nosniff` and the content type *you* determined.
- Treat **SVG and HTML as code**. Convert them to a bitmap, or force a download with `Content-Disposition: attachment`.

<ArchDiagram
  title="The life of a photo"
  :nodes="[
    { id: 'up', label: 'Uploader', icon: '📱', col: 1, row: 1, kind: 'client', note: 'Asks for permission, uploads directly to storage and shows a local preview meanwhile.' },
    { id: 'view', label: 'Viewers', icon: '👥', col: 4, row: 1, kind: 'client', note: 'Load images from a separate origin. The board data tells them which URL to use.' },
    { id: 'api', label: 'API', icon: '🖥️', col: 2, row: 2.2, kind: 'service', note: 'Checks the role and quota, creates a pending row and signs a short-lived upload URL. It never handles the bytes.' },
    { id: 'cdn', label: 'CDN + shield', icon: '🌍', col: 4, row: 2.4, kind: 'edge', note: 'Serves immutable derivatives and verifies signed cookies. The shield turns many edge misses into one.' },
    { id: 'raw', label: 'Raw bucket', icon: '📥', col: 1, row: 3.6, kind: 'data', note: 'Private originals. Nothing here is ever served to a viewer. Abandoned uploads expire after a day.' },
    { id: 'q', label: 'Queue', icon: '📬', col: 2, row: 4.8, kind: 'async', note: 'Storage announces each finished upload. Retries and a dead-letter queue handle broken files.' },
    { id: 'w', label: 'Image worker', icon: '⚙️', col: 3, row: 3.6, kind: 'service', note: 'Verifies the real type, re-encodes, makes three sizes and marks the row ready.' },
    { id: 'pub', label: 'Public bucket', icon: '🖼️', col: 4, row: 4.8, kind: 'data', note: 'Derived images under opaque, immutable keys. Can be rebuilt from the raw bucket.' },
  ]"
  :edges="[
    { from: 'up', to: 'api', label: 'may I?' },
    { from: 'up', to: 'raw', label: 'PUT bytes' },
    { from: 'raw', to: 'q', label: 'uploaded', kind: 'async' },
    { from: 'q', to: 'w', label: 'job', kind: 'async' },
    { from: 'w', to: 'pub', label: 'sizes' },
    { from: 'w', to: 'api', label: 'ready' },
    { from: 'cdn', to: 'pub', label: 'on a miss' },
    { from: 'view', to: 'cdn', label: 'GET image' },
  ]"
/>

::: info 📌 Corkboard
Images live in object storage. The op that adds one carries only an image id and its dimensions, so ops stay near 200 bytes and the log is unaffected. When the worker finishes, viewers learn it
through the same event stream as everything else. Offline, the file waits in IndexedDB, and the upload must succeed *before* its op leaves the outbox, or others would see a note
pointing at nothing.
:::

## Choosing

| Option | Choose it when | Avoid it when |
| --- | --- | --- |
| Upload through the API | Small files, internal tools | Large files or slow networks |
| Presigned single PUT | Most images and documents | Files of hundreds of MB |
| Multipart, resumable | Video, mobile networks | Small files: more moving parts for nothing |
| Fixed sizes at upload | You control the layouts | Layouts and formats change often |
| Transform at the edge | Many sizes, long tail of images | The parameters cannot be restricted |

## ▶ Walkthrough

<SequencePlayer
  title="Dropping a photo on a board"
  :actors="[
    { id: 'ui', label: 'Browser', icon: '🌐' },
    { id: 'api', label: 'API', icon: '🖥️' },
    { id: 's3', label: 'Storage', icon: '🪣' },
    { id: 'w', label: 'Worker', icon: '⚙️' },
  ]"
  :steps="[
    { from: 'ui', to: 'ui', label: 'local preview', kind: 'self', say: 'The photo appears on the board at once, from a local object URL.' },
    { from: 'ui', to: 'api', label: 'POST /images', say: 'The browser asks for permission, stating type and size.' },
    { from: 'api', to: 'ui', label: 'id + signed URL', kind: 'res', say: 'The API checks the role and the quota, stores a pending row and returns a URL that is valid for five minutes.' },
    { from: 'ui', to: 's3', label: 'PUT 8 MB', say: 'The bytes go straight to storage. The API is free to serve other users.' },
    { from: 'ui', to: 'api', label: 'op: add image', say: 'Once the upload has succeeded, the op with the image id goes through the normal write path.' },
    { from: 's3', to: 'w', label: 'object created', kind: 'event', say: 'Storage announces the new file through a queue.' },
    { from: 'w', to: 's3', label: 'write 3 sizes', say: 'The worker checks what the file really is, strips the location data and stores small versions.' },
    { from: 'api', to: 'ui', label: 'image ready', kind: 'event', say: 'Every open board receives the event and swaps the placeholder for the real image, served by the CDN.' },
  ]"
/>

## 🎬 Watch

<VideoEmbed id="RI9np1LWzqw" title="What Is A CDN? How Does It Work?" author="ByteByteGo" />

## Common pitfalls

::: warning Overwriting an object in place
`avatar/42.jpg` with a one-year cache lifetime cannot be updated. Users "fix" it by renaming files. Put a version or a hash in the key.
:::

::: warning Forgetting deletion
Deleting the row leaves the original, three sizes and the CDN copies. Deletion is a job with its own retries, and [privacy rules](/modules/10-security/04-privacy-abuse) may set its deadline.
:::

## Quiz

<Quiz :questions="[
  { q: 'Your API proxies uploads and p99 of all other endpoints rises whenever users upload video. What is the best fix?', options: ['A larger body limit and longer timeouts', 'Direct uploads to storage with signed URLs', 'A queue between the browser and the API', 'Compressing the files in the browser first'], answer: 1, explain: 'The API should authorize the upload and not carry it. Longer timeouts keep the instances busy for even longer.' },
  { q: 'A removed board member can still open an image link for a while. Which setting decides how long?', options: ['The lifetime of the signed URL', 'The TTL of the session cookie', 'The replication lag of the database', 'The max-age of the HTML shell'], answer: 0, explain: 'The edge verifies a signature and an expiry time. It does not ask your API, so the signature is valid until it expires.' },
  { q: 'Egress is the largest line on the bill. The CDN hit rate is already 97%. What reduces cost most?', options: ['An origin shield in front of storage', 'Longer TTLs at the CDN edge', 'Smaller images and long browser caching', 'Moving the originals to colder storage'], answer: 2, explain: 'With 97% hits, the bytes from edge to user dominate. Only sending fewer bytes, or not sending them again, changes that.' },
  { q: 'Users may upload SVG logos, shown to other customers. What is the safest design?', options: ['Check that the file extension is .svg', 'Store the SVG in the database as text', 'Serve it from your app domain with nosniff', 'Convert it to a bitmap on a separate origin'], answer: 3, explain: 'An SVG can contain scripts. Converting it removes the code, and the separate origin limits the damage if something gets through.' },
]" />

## Key takeaways

- Bytes go to object storage under **opaque, immutable keys**, and facts about them go in the database.
- The API **authorizes** uploads and never carries them. A presigned URL is a short-lived bearer token.
- Treat processing as a queue, with a pending state in the UI and a cleanup job for orphans.
- Prefer **versioned URLs** to purges. Keep buckets private, and put exactly what changes the response in the cache key.
- Egress dominates the bill. Resizing and browser caching beat every infrastructure trick.
- User files are hostile input: re-encode them and serve them from another site.
