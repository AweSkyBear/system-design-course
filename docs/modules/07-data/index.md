# Module 07 · Data at Scale

> Choose storage by access pattern, and know what replication and sharding cost the UI.

## What you'll learn

- How to choose a **database** from the queries you need and the guarantees you cannot give up, and what counts as proof that
  PostgreSQL is no longer enough.
- How to **model for access patterns**: start from the screens, then decide what to normalize, copy, count and index.
- What **replication** gives you, what **lag** looks like from the browser, and which fix belongs to which symptom.
- How to **partition** data: choosing a key, living with hot keys, and moving data while users keep working.

## Why it matters for frontend developers

The database decides what your UI can promise. Whether a list can sort by any column, whether "42 comments" is exact, whether a
saved change survives a refresh, whether you can show page 500: each is a data-model decision that somebody made before you opened the design file.

It also works the other way round. You know the screens. You know which list opens on every visit, which filter nobody uses, and
where a number may be ten seconds old. That is precisely the input data modeling needs, and backend
teams often have to guess it. This module teaches you to state it in a form they can build on.

## Lessons

| # | Lesson | In one line |
| --- | --- | --- |
| 1 | [Choosing a database](/modules/07-data/01-choosing-a-database) | Families, storage engines, transactions, and Postgres until proven otherwise |
| 2 | [Modeling for access patterns](/modules/07-data/02-access-patterns) | From screens to queries to tables and indexes |
| 3 | [Replication & what lag does to your UI](/modules/07-data/03-replication) | Three anomalies, each as a UI bug with its fix |
| 4 | [Partitioning & sharding](/modules/07-data/04-partitioning) | Keys, hot spots, consistent hashing, resharding live |
| Lab | [A consistent hash ring](/modules/07-data/lab) | Modulo against a ring: movement, balance and hot boards |

## Prerequisites

- [Back-of-the-envelope estimation](/modules/01-method/03-estimation): you will size tables and write rates.
- [Caching across the whole stack](/modules/06-building-blocks/02-caching) and
  [Search & derived data](/modules/06-building-blocks/05-search): read models and indexes are the same idea.
- Basic SQL: `SELECT`, `JOIN`, and what an index is.

## The lab

You'll place 100,000 boards on a cluster in two ways, add a node, and count how many boards had to move: 91% with
modulo hashing and 9% with a **hash ring**. Then you'll balance the ring with virtual nodes, mix machine sizes, and meet
the problem no hash function solves: one very hot board. The exercises cover rendezvous hashing, replica placement and a live reshard.
