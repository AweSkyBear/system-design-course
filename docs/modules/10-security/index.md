# Module 10 · Security & Privacy by Design

> Find the risks while they are still boxes and arrows, and make the safe path the easy one to build.

## What you'll learn

- Draw a data-flow diagram, mark its trust boundaries, and turn the threats you find into acceptance criteria.
- Choose between sessions and tokens by what happens when you must revoke one, and place credentials where script cannot read them.
- Model permissions as roles, attributes or relationships, and enforce them where the data is, for single objects and for lists.
- Isolate tenants, and decide how much isolation each customer is worth.
- Plan deletion before you have twelve copies of the data, and design limits for people who misuse the product.

## Why it matters for frontend developers

You own the most exposed part of the system. Your code runs on machines you do not control, next to scripts you did
not write, with the user's authority. One injected script can do everything the user can do, and no framework badge
changes that. You also decide things that look like UI and are really security design: where a token lives, what the
login redirect accepts, whether a hidden button is the only thing protecting an endpoint.

The good news is that you already think in the right shape. "What if this response arrives late?" and "what if this
request was forged?" are the same habit pointed at different failures. This module is defensive throughout: it shows
attacks only as far as you need to design against them.

## Lessons

| Lesson | The decision you will be able to make |
| --- | --- |
| [Threat modeling a web system](/modules/10-security/01-threat-modeling) | Which risks in this feature deserve work before we ship it? |
| [Auth architecture for web apps](/modules/10-security/02-auth-architecture) | Where does the credential live, and how fast can we take it back? |
| [Authorization & multi-tenancy](/modules/10-security/03-authorization-tenancy) | Who may do what, where is that checked, and what separates customers? |
| [Privacy, deletion & abuse](/modules/10-security/04-privacy-abuse) | What do we store, how does it disappear, and who will misuse this? |
| [Lab: relationship-based authorization](/modules/10-security/lab) | How does a permission engine answer, explain and go stale? |

## Prerequisites

[API styles & contracts](/modules/05-apis-realtime/01-api-contracts) and
[BFFs & gateways](/modules/05-apis-realtime/02-bff-gateway) for the request path, and
[Caching](/modules/06-building-blocks/02-caching) for the revocation discussion.
[Consistency models](/modules/08-distributed/01-consistency) helps with consistency tokens but is not required.

## The lab

You will run a small authorization engine built on relation tuples, the idea behind Google's Zanzibar. It answers
`check`, explains why, lists what a user can see, survives group cycles, and serves a stale "allow" from a cache until
you hand it a consistency token. Then you read another board's notes through a classic IDOR in a local API, and close
the hole. Node 24, no dependencies, no Docker.
