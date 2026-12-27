# Module 13 · Designing AI Features

> Build product features on top of a language model as what they are: distributed systems with a slow, expensive and sometimes wrong dependency.

## What you'll learn

- Stream answers through your own server, and make cancel, reload and retry behave.
- Design retrieval that respects permissions, stays fresh and can be measured.
- Give a model tools without giving it your users' authority.
- Calculate what a feature costs, cut that cost without cutting quality, and notice when quality drops.

## Why it matters for frontend developers

A model call breaks assumptions that most UI code rests on. It takes ten seconds instead of 100 ms. It fails halfway through
with useful text already on screen. It gives two answers to the same question. Its output is untrusted input. Most of what users perceive as "a good AI feature" is how the interface handles these
facts, and most of that needs a server designed for it.

The good news is that you know nearly all the parts: streaming, resume by sequence number, idempotency, queues, caches, budgets and least privilege come from earlier modules. This module puts them together.

::: info Provider-neutral
Model names, prices and limits change every few months, so this module contains none. Where a calculation needs a price, it uses an invented one, labelled as an example. Put in your provider's current numbers.
:::

## Lessons

| Lesson | The question it answers |
| --- | --- |
| [Streaming AI into the UI](/modules/13-ai-systems/01-streaming-chat) | How does a ten-second answer become a good experience? |
| [Retrieval-augmented generation](/modules/13-ai-systems/02-rag) | How does the model get the right facts, and only those this user may see? |
| [Tools, agents & long-running work](/modules/13-ai-systems/03-agents-tools) | What changes when the model can act? |
| [Cost, quality & safety](/modules/13-ai-systems/04-cost-quality-safety) | Can we afford it, is it good enough, and what if it is wrong? |
| [Lab: a streaming model gateway](/modules/13-ai-systems/lab) | Does it hold when models fail and users leave? |

## Prerequisites

[Choosing a real-time channel](/modules/05-apis-realtime/03-realtime-channels) for SSE and resume,
[Failure, retries & overload](/modules/09-reliability/02-failure-overload), and
[Authorization & multi-tenancy](/modules/10-security/03-authorization-tenancy), which matters more here than anywhere else.

## The lab

You run a chat page against a gateway with a deterministic mock model, so there is no key, no network and no bill. You stop answers, reload in the middle
of one, take the primary model down, and read in a ledger what each accident cost.
