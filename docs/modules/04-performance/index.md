# Module 04 · Performance as Architecture

> Make performance a property of the design: derive a budget from users, shape delivery and runtime to fit it, and
> measure the result on real devices.

## What you'll learn

- To **derive** a budget for JavaScript, CSS and images from a device, a network and a goal, instead of copying one.
- To read the **delivery path** from DNS to first paint as a chain of round trips, and to remove links from it.
- To treat the **main thread as a queue** with one server, and predict when interactions will start to lag.
- To design a **real-user monitoring** pipeline, including its own load, its statistics and its privacy.

## Why it matters for frontend developers

You can already optimize a slow page. This module is about the step before that. Most performance problems are decided in
a design meeting: a route that needs three sequential requests, an editor whose state lives in one store with 5,000
subscribers, a tag manager that anyone in marketing can edit. Afterwards, tuning recovers a part of what the structure
gave away.

It is also the best place to practise system design with instruments you know. Round trips, queueing, percentiles, sampling
and capacity all appear here first, on your own turf. Modules 06 to 09 apply the same ideas to servers.

## Lessons

| # | Lesson | In one line |
| --- | --- | --- |
| 1 | [Budgets & Core Web Vitals](/modules/04-performance/01-budgets-vitals) | From "2.5 seconds at p75" to a number of kilobytes, enforced in CI |
| 2 | [The delivery path: from origin to first paint](/modules/04-performance/02-delivery) | Round trips, priorities, splitting, caching and version skew |
| 3 | [Runtime: main thread, workers & virtualization](/modules/04-performance/03-runtime) | Queueing, yielding, workers, frames and memory |
| 4 | [Real-user monitoring at scale](/modules/04-performance/04-rum) | Collect, aggregate and alert without averaging percentiles |
| Lab | [Virtualize 100,000 rows](/modules/04-performance/lab) | An engine, a comparison page and a benchmark |

## Prerequisites

- [Back-of-the-envelope estimation](/modules/01-method/03-estimation).
- [Rendering: CSR, SSR, SSG, streaming & islands](/modules/02-frontend-architecture/01-rendering-strategies), which decides
  where the first paint comes from.

## The lab

You will run a **virtual list engine** written as pure functions, compare it with a naive list on the same page, and
benchmark three ways to find "the row at this pixel" when row heights are unknown. One of the results is probably not what
you expect. About 75 minutes, no dependencies.
