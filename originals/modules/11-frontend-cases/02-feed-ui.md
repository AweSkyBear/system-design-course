# Design a news feed UI

> After this lesson you can design an endless, changing list that stays smooth after 500 posts, restores its position on Back, and
> knows what the user has actually seen.

## Why it matters

A feed is a list, and lists are easy. Then posts have unknown heights, new ones arrive at the top while the user reads, an image loads and pushes the text away, and Back
returns to the top of a list that took five minutes to scroll. Feeds combine data, layout and performance problems, and each fix disturbs another.

::: tip Try it first
**Prompt:** "Design the home feed of a social network: text, images and video, likes and comments, new posts while you read."
Take **20 minutes**. Decide on pagination, the shape of the client state, and what happens to the scroll position in four situations: loading more, new posts, an image that loads late, and Back.
:::

## 1. Clarify scope

| Question | Assumed answer | What it changes |
| --- | --- | --- |
| Ranked or chronological? | Ranked by the server | The client never sorts |
| New posts while reading? | Offer them, do not insert them | A banner instead of a live list |
| Content? | Text, up to 10 images, video | Media dominates bytes and layout |
| Actions? | Like, comment, hide | Optimistic writes on shared entities |
| Is viewing measured? | Yes, ranking needs impressions | A tracking pipeline |
| Platforms? | Web, mobile first | Memory and main thread are the limits |

Out of scope: composing a post, stories, ads delivery. The backend is [a case of its own](/modules/12-fullstack-cases/02-news-feed).

## 2. Set the numbers

Assume a session views 100 posts, a post is about 500 px high, the viewport is 800 px, and a page holds 20 posts.

- **DOM**: at 60 elements a post, 100 posts are 6,000 elements and a long session of 500 posts is **30,000**. Style and layout get noticeably slower well before that.
- **Requests**: 100 / 20 = 5 pages a session.
- **Media**: if 100 posts carry one 150 KB image each, that is 15 MB. The JSON, at about 2 KB a post, is 0.2 MB. **Performance work here means media work.**
- **Prefetch distance**: at a scroll speed of 1,500 px/s and a page p95 of 600 ms, the user covers 900 px while waiting. Start loading when less than two viewports (1,600 px) are left.

## 3. Define the contract

```ts
// GET /feed?cursor=…&limit=20
interface FeedPage { items: PostDto[]; nextCursor: string | null; feedId: string }

interface PostDto {
  id: string; version: number; author: UserDto; text: string; createdAt: string
  media: Array<{ url: string; width: number; height: number; preview: string; alt: string }>
  likeCount: number; likedByMe: boolean; commentCount: number
}

interface FeedState {
  entities: { posts: Record<string, Post>; users: Record<string, User> }
  feed: { ids: string[]; nextCursor: string | null; status: 'idle' | 'loading' | 'error' | 'end' }
  waiting: string[]                               // new posts behind the banner
  pendingOps: Op[]                                // likes and hides not yet confirmed
  view: { heights: Map<string, number>; anchor: { id: string; offset: number } | null }
}
```

Three details carry weight. `width` and `height` of each medium let the client reserve space before anything loads. `feedId` names one ranking run, so page 2 continues *that* ranking. And
`alt` is in the contract, because a client cannot invent it.

## 4. The simplest system that works

<ArchDiagram
  title="Feed client, in three steps"
  :nodes="[
    { id: 'view', label: 'Feed view', icon: '📰', col: 2, row: 1, kind: 'client', note: 'Renders posts by id. In stage 2 only those near the viewport.' },
    { id: 'virt', label: 'Virtualizer', icon: '📏', col: 3.7, row: 1, kind: 'client', at: 2, note: 'Estimates heights, measures them after rendering, and corrects the scroll position.' },
    { id: 'store', label: 'Entity store', icon: '🧠', col: 2, row: 2.2, kind: 'data', note: 'Posts and users once each, and the feed as a list of ids.' },
    { id: 'track', label: 'Impressions', icon: '👁️', col: 3.7, row: 2.2, kind: 'client', at: 3, note: 'IntersectionObserver plus a timer. Batches events and sends them with sendBeacon.' },
    { id: 'api', label: 'Feed API', icon: '🖥️', col: 2, row: 3.4, kind: 'service', note: 'Returns ranked pages by cursor.' },
    { id: 'cdn', label: 'Media CDN', icon: '🌍', col: 1, row: 2.2, kind: 'edge', note: 'Resized images in modern formats, and video segments.' },
    { id: 'ev', label: 'Event intake', icon: '📥', col: 3.7, row: 3.4, kind: 'async', at: 3, note: 'Accepts batches and may lose a few. It must never slow down the feed.' },
  ]"
  :edges="[
    { from: 'view', to: 'store', label: 'ids, posts' },
    { from: 'view', to: 'cdn', label: 'images' },
    { from: 'store', to: 'api', label: 'cursor' },
    { from: 'view', to: 'virt', label: 'range', both: true, at: 2 },
    { from: 'view', to: 'track', label: 'visible', at: 3 },
    { from: 'track', to: 'ev', label: 'batches', kind: 'async', at: 3 },
  ]"
  :stages="[
    { title: 'Cursor list', say: 'Pages by cursor, normalized posts, images with reserved space. Fine for the first 50 to 100 posts.' },
    { title: 'Bounded DOM', say: 'Only posts near the viewport are mounted. Long sessions stay smooth, and scroll handling becomes your job.' },
    { title: 'Measured', say: 'Impressions are collected and sent in batches, so ranking learns what was seen and not just what was loaded.' },
  ]"
/>

Render the first page on the server, since the first post is probably the LCP element. A sentinel element with an `IntersectionObserver` and a `rootMargin` of 1,600 px loads the next page. Keep a real
"Load more" button as the fallback: it also serves keyboard users who want to reach the footer.

## 5. What breaks first

1. **Layout shift** from media without dimensions, on day one.
2. **Memory and DOM size** on mid-range phones, after a few hundred posts.
3. **Duplicates and gaps**, as soon as posts are added between two page requests.

## 6. Deep dives

### Pagination while the list changes

With offsets, a new post shifts everything. The feed is `9 8 7 6 5 4`, and page 1 is `9 8 7`. Post 10 is added. `offset=3` now returns `7 6 5`, and post 7 appears twice. If a post is removed, one is skipped.

A **cursor** says "after post 7" and does not care what happened above. For a chronological feed it encodes the sort key plus a tie breaker, `(createdAt, id)`. For a **ranked** feed that is not enough, because scores
change between requests. The server keeps the ranked ids of one run for a while (`feedId`), and the cursor is a position in that run. When it has expired, the server starts a new run, and the client drops ids it already
shows. Deduplicate by id in any case.

### Virtualization with unknown heights

Rendering only what is near the viewport needs the position of every item, and here the heights are unknown until rendered. The usual approach:

1. Assume an estimate for each item, better by type (text, image, video) than one for all.
2. Measure mounted items with a `ResizeObserver`, and remember the height by post id.
3. Compute offsets as a running sum, and mount the visible range plus some overscan.
4. **Correct the scroll position.** If an item *above* the viewport turns out to be 620 px instead of the estimated 500, everything below moves down by 120 px. Add 120 to `scrollTop` in the same frame, before paint.

Step 4 is where home-made versions fail, above all when scrolling up. Costs to mention: find-in-page no longer finds unmounted posts, printing breaks, and state inside a post (an open comment box, video
position) must live outside of it.

There is a cheaper step in between. `content-visibility: auto` with `contain-intrinsic-size: auto 500px` lets the browser skip layout and paint for off-screen posts and keeps them in the DOM, so
find-in-page works. It does not reduce memory. Try it first, and virtualize when measurements on a real phone ask for it.

### Media

- Reserve space with `aspect-ratio` from the contract. Clamp extreme ratios, so that one tall image does not fill three screens.
- `srcset` and `sizes` with a resizing CDN. Of all changes on this page, sending a 400 px image instead of a 1,600 px one saves the most.
- The first image: `fetchpriority=high`, not lazy. All others: `loading=lazy`.
- Video: a poster only, attach the source near the viewport, play **one** at a time, muted, and pause when it leaves. Respect `prefers-reduced-motion` and data saver.

### New posts

Never insert above what somebody is reading. Put the ids into `waiting` and show "5 new posts". On click, prepend them and scroll to the top. If the user is already at the top and idle, inserting is fine.

Poll for this. A count every 60 seconds with some jitter is enough for a feed, and it avoids a permanent connection for each reader.

### Optimistic like, shared entities

The same post can appear in the feed, in a detail view and as a quote. Normalization makes the like one write. Send the **target state** (`PUT /posts/7/like`, `DELETE`) and not "toggle", so that a retry cannot
flip it back. Collapse fast double taps into the last intent.

The count is derived for display: server count, plus one if a like is pending. When the response arrives, take the *server's* number. It may jump by 40, because other people like things too. A comment needs more:
it gets a client-generated id, shows a pending state, and on refusal keeps its text. Both follow [the overlay model](/modules/03-client-data/03-optimistic-ui).

### Scroll restoration

Browser restoration sets a pixel position on a page that is not yet that high. Save instead: the loaded ids, the measured heights, and an **anchor** `{ id, offset }`, the first visible post and its distance to the top. On Back, render around the
anchor and place it at the same offset. Pixels would be wrong after a rotation or a font size change; an anchor is not.

Keep this in memory for in-app navigation, where the entity store is still filled. After a reload, `sessionStorage` with ids and anchor is enough. Leave the back/forward cache enabled (no `unload` handlers), and external round trips
restore themselves.

### Impressions

"Loaded" is not "seen". A common definition is: at least half visible for one second. For a post higher than the viewport, half can never be visible, so use *half of the post or half of the viewport*. An
`IntersectionObserver` starts a timer per post, and leaving stops it.

Batch the events: every 10 seconds, at 20 events, or on `visibilitychange` through `sendBeacon`. 100 impressions a session become 5 to 10 requests instead of 100. Give each event an id for deduplication,
count each post once per `feedId`, and accept some loss. Pause the timers when the tab is hidden.

### Accessibility

The `feed` role was made for this. The container has `role=feed` and `aria-busy` while loading. Each post is an `article` with `tabindex=0`, `aria-labelledby` for its author, `aria-posinset`, and `aria-setsize=-1` for an unknown
total. Page Down and Page Up move between articles. When virtualizing, **never unmount the article that has focus**, or the focus falls back to `body`. Announce the new-posts banner politely, and do not announce loaded pages.

For other languages, use logical CSS properties, `dir=auto` on user text, `Intl.RelativeTimeFormat` for "2 hours ago" and compact notation for counts.

### Failure

A failed page load shows a retry row at the end of the list, and everything loaded stays. If the first page fails, show the last cached feed with its age. A post that cannot be rendered (an unknown type from a newer server) is
skipped by an error boundary, so one bad post does not take down the page.

## 7. Trade-offs and next steps

| Decision | Alternative | I would change my mind if |
| --- | --- | --- |
| Banner for new posts | Live insertion | It were a live ticker, where the newest is the point |
| Virtualize after measuring | From the start | Sessions of several hundred posts were normal |
| Server-side ranking session | Stateless cursor | The feed were chronological: then `(createdAt, id)` needs no state |
| Infinite scroll | Pages | People searched for things they had seen, as in a catalog or an inbox |

Watch INP during scrolling, CLS, LCP of the first post, memory after 200 posts, and the share of page loads finished before the user reached the end. Next: offline reading of the last feed, and prefetching the detail
view when a post has been visible for some time.

## ▶ Walkthrough

<SequencePlayer
  title="Load, scroll, new posts, and Back"
  :actors="[
    { id: 'u', label: 'Reader', icon: '🧑' },
    { id: 'v', label: 'Feed view', icon: '📰' },
    { id: 's', label: 'Store', icon: '🧠' },
    { id: 'a', label: 'Feed API', icon: '🖥️' },
  ]"
  :steps="[
    { from: 'a', to: 'v', label: 'HTML with page 1', kind: 'res', say: 'The first page is rendered on the server. Space for every image is reserved, because the contract contains its dimensions.' },
    { from: 'u', to: 'v', label: 'scrolls', say: 'The reader scrolls. Two viewports before the end, the sentinel becomes visible.' },
    { from: 's', to: 'a', label: 'cursor after 7', say: 'The store asks for posts after post seven of this ranking run. It does not ask for page two.' },
    { from: 'a', to: 's', label: '20 posts', kind: 'res', say: 'Posts and authors are normalized, and ids that are already in the list are dropped.' },
    { from: 'v', to: 'v', label: 'measured 620, expected 500', say: 'A post above the viewport turns out higher than estimated. The view adds the difference to the scroll position before paint, so the text does not jump.' },
    { from: 's', to: 'a', label: 'anything new?', say: 'A slow poll asks for the number of newer posts.' },
    { from: 's', to: 'v', label: 'banner: 5 new', kind: 'event', say: 'The new posts wait behind a banner. Nothing moves under the eyes of the reader.' },
    { from: 'u', to: 'v', label: 'likes post 31', say: 'The like is shown at once, as a pending op on top of the confirmed post.' },
    { from: 's', to: 'a', label: 'PUT like', say: 'The request states the target, liked, and not toggle. A retry can do no harm.' },
    { from: 'u', to: 'v', label: 'opens post, Back', say: 'The view remembers the first visible post and its offset before leaving.' },
    { from: 's', to: 'v', label: 'ids, heights, anchor', kind: 'res', say: 'On return, the list is rendered around that anchor from memory. The reader continues exactly where they left off.' },
  ]"
/>

## What interviewers look for

| Signal | Weak | Strong |
| --- | --- | --- |
| Pagination | "Infinite scroll with page numbers" | Shows the duplicate, then a cursor, then the ranked case |
| Performance | "Virtualize it" | Finds media first; knows what virtualization costs |
| Scroll position | Not mentioned | Anchors by item, corrects for measured heights |
| State | Array of posts in a component | Entities plus ids, pending ops on top |
| Tracking | "Send an event on render" | Defines "seen", batches, accepts loss |
| Accessibility | "Semantic HTML" | `role=feed`, focus with virtualization, a way to the footer |

## Common pitfalls

::: warning One height estimate for everything
If text posts are 180 px and image posts 700 px, a common estimate of 500 is always wrong, and the scrollbar jumps at every measurement. Estimate by type. For images, you can compute the height from the aspect ratio.
:::

::: warning Refetching the whole feed on focus
A query library that revalidates on window focus requests all loaded pages again, and a new ranking replaces the list in front of the reader. Turn this off for the feed and use the banner.
:::

::: warning Handlers and observers per post
Three hundred posts with their own observer, timer and five listeners leak when they unmount. Use one shared observer and event delegation on the list.
:::

## Quiz

<Quiz :questions="[
  { q: 'A ranked feed shows duplicates on page 2, although it uses a cursor of <code>(score, id)</code>. Why?', options: ['The page size is too small', 'Scores changed between the requests, so the cursor points into a different order', 'The ids are not unique', 'The client does not virtualize'], answer: 1, explain: 'A cursor needs a stable order. For ranked feeds the server keeps the order of one run, and the cursor is a position in it.' },
  { q: 'Which change is likely to save the most on a mid-range phone, given the numbers above?', options: ['Compressing the JSON with Brotli', 'Replacing the state library', 'Virtualizing after 20 posts', 'Serving images in the size in which they are shown'], answer: 3, explain: 'Images account for about 15 MB per session, against 0.2 MB of JSON. Twenty posts are only 1,200 elements.' },
  { q: 'While scrolling up in a virtualized list, the content jumps. What is missing?', options: ['More overscan', 'A faster scroll handler', 'Adding the height difference of newly measured items to the scroll position', 'Smooth scrolling in CSS'], answer: 2, explain: 'Items above the viewport replace their estimate with a measured height and push everything down. The scroll position must move by the same amount before paint.' },
  { q: 'How should the like endpoint be designed?', options: ['It sets a target state: PUT to like, DELETE to unlike', 'POST /toggle-like, with a debounce', 'POST with the new like count', 'PATCH on the post with likedByMe'], answer: 0, explain: 'Setting a state is idempotent, so a retry is harmless. A toggle flips back, and a count sent by the client overwrites the likes of others.' },
  { q: 'New posts arrive while the user reads in the middle of the feed. What do you do?', options: ['Insert them and rely on scroll anchoring', 'Insert them and play a short animation', 'Ignore them until the next visit', 'Hold them back and offer them in a banner'], answer: 3, explain: 'The reader decides when the list changes. Browser scroll anchoring helps, but not in Safari before 27 and not in a virtualized list.' },
]" />

## Key takeaways

- Media is most of the bytes and most of the layout shift: dimensions in the contract, resized images, one video at a time.
- Use **cursors**, and for ranked feeds a cursor into a stored ranking run. Deduplicate by id anyway.
- Bound the DOM when measurements ask for it, and correct the scroll position when estimates turn out wrong.
- Remember an **anchor item and offset**, never pixels.
- Define what "seen" means, batch the events and accept some loss.
- Readers own their position. New content waits behind a banner.
