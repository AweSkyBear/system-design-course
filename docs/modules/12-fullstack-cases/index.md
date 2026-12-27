# Module 12 · Case Studies: Full Stack

> Six classic systems, designed end to end with the same seven steps, including the part that runs in the browser.

## What you'll learn

- Turn a one-line prompt into numbers, and let the numbers pick the hard part of the design.
- Start from the simplest system that works, then justify every box you add by what broke.
- Reuse a small set of moves across very different products: idempotency, queues, derived data, partition keys, backpressure.
- State what the client must do. Many full-stack designs fail at the retry button.

## Why it matters for frontend developers

These prompts are common in senior interviews, but that is the smaller reason. Each one is a feature you will be asked
to integrate with or lead. If you can say *why* the feed API uses a cursor, why the booking endpoint needs an
idempotency key, or why an unread badge may lag by a second, you can negotiate the contract instead of receiving it.

You also start with an advantage. Many candidates design a backend and draw the client as a single box. You know what
happens in that box: reconnects, stale tabs, double clicks, offline queues and a player that runs out of buffer.

## Lessons

| Lesson | The hard part |
| --- | --- |
| [Design a URL shortener](/modules/12-fullstack-cases/01-url-shortener) | Key generation, and a redirect that must be fast while still being counted |
| [Design a news feed backend](/modules/12-fullstack-cases/02-news-feed) | Who does the work, the writer or the reader |
| [Design a chat backend](/modules/12-fullstack-cases/03-chat-backend) | Millions of stateful connections, and one agreed order |
| [Design a notification system](/modules/12-fullstack-cases/04-notifications) | Sending the right amount, once, through unreliable providers |
| [Design ticket booking](/modules/12-fullstack-cases/05-ticket-booking) | Extreme contention for a small number of rows |
| [Design video streaming](/modules/12-fullstack-cases/06-video-streaming) | Bandwidth economics and a player that never stalls |
| [Lab: push, pull & hybrid feed fan-out](/modules/12-fullstack-cases/lab) | Finding the threshold with measurements |

Work on each prompt for 20 minutes before you read the solution. Your own design does not need to match. Compare the
*reasons*, and note where a number of yours would change a decision here.

All traffic figures in these cases are **assumptions chosen for the exercise**, not facts about any company. Peak is
five times the average unless a case says otherwise, and a day has 86,400 seconds.

## Prerequisites

[The seven-step method](/modules/01-method/01-framework) and [estimation](/modules/01-method/03-estimation). The cases
use ideas from [Building Blocks](/modules/06-building-blocks/), [Data at Scale](/modules/07-data/),
[Distributed Systems Essentials](/modules/08-distributed/) and [Reliability](/modules/09-reliability/), and link to
them where they matter. The feed and chat cases are the server side of
[Design a news feed UI](/modules/11-frontend-cases/02-feed-ui) and
[Design a chat client](/modules/11-frontend-cases/03-chat-client).

## The lab

A deterministic simulator builds a follower graph with celebrities and replays the same posts and reads against
fan-out on write, fan-out on read and a hybrid. You will see what each one costs, find the best threshold for a
read/write mix, and learn that the usual explanation of the "celebrity problem" is only half right.
