# SPEC — Module 12: Case Studies: Full Stack

Parent: [../../../SPEC.md](../../../SPEC.md) · Authoring rules: [../../SPEC.md](../../SPEC.md) · Labs: [../../../labs/SPEC.md](../../../labs/SPEC.md)

## Objectives
Apply the seven-step method end to end, including the client.

## Case format
Same headings and extras as module 11: *Why it matters*, `::: tip Try it first`, *1. Clarify scope*, *2. Set the numbers*, *3. Define the contract*,
*4. The simplest system that works*, *5. What breaks first*, *6. Deep dives*, *7. Trade-offs and next steps*, *▶ Walkthrough*, *What interviewers look
for* (table: signal | weak | strong), *Common pitfalls*, *Quiz*, *Key takeaways*. Show all arithmetic. Staged `<ArchDiagram>` (3–4 stages). Include a
paragraph on what the client must do.

| File | Deep dives |
| --- | --- |
| `01-url-shortener.md` | Key generation (counter+base62, random, hash) with collision arithmetic; 301 vs 302 vs analytics; caching and hot links; abuse; async click pipeline. |
| `02-news-feed.md` | Fan-out on write/read/hybrid with arithmetic; celebrity problem; feed storage; cursor; ranking; deletion and privacy changes after fan-out. |
| `03-chat-backend.md` | Connection gateways, routing table, per-conversation sequence, delivery/read receipts, group fan-out, offline push, history partitioning, multi-device sync. |
| `04-notifications.md` | Channels, preferences, dedupe, priority queues, digesting, provider failure and rate limits, idempotency, in-app inbox + unread counters, quiet hours and time zones. |
| `05-ticket-booking.md` | Holds with expiry, double-booking prevention (unique constraint, row lock, optimistic version), waiting room/virtual queue, payment saga, idempotency, seat-map freshness, bots. |
| `06-video-streaming.md` | Upload, transcode DAG, HLS/DASH segments + ABR, CDN economics with arithmetic, player buffering state machine and QoE metrics (startup time, rebuffer ratio), DRM/signed URLs, live vs VOD. |

## Lab `labs/12-feed-fanout`
Simulator with a seeded power-law follower graph: fan-out on write, on read, hybrid with a threshold; counts writes, reads, storage, p50/p99
work per operation; finds the best threshold for a read/write mix; handles unfollow and post deletion. Tables in the CLI. Tests that all
strategies return the same feed. Exercises: skip inactive users; ranking; cap timeline length.
