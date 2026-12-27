# SPEC — Module 07: Data at Scale

Parent: [../../../SPEC.md](../../../SPEC.md) · Authoring rules: [../../SPEC.md](../../SPEC.md) · Labs: [../../../labs/SPEC.md](../../../labs/SPEC.md)

## Objectives
Choose storage by access pattern, and know what replication and sharding cost the UI.

## Lessons
| File | Must cover |
| --- | --- |
| `01-choosing-a-database.md` | Relational, document, key-value, wide-column, time-series, graph, columnar/OLAP, search, vector: by access pattern and guarantees; B-tree vs LSM trade-off; OLTP vs OLAP; "Postgres until proven otherwise" and what counts as proof with rough limits; polyglot persistence cost; transactions. |
| `02-access-patterns.md` | List queries first; normalization vs denormalization/read models; indexes (composite order, covering, write cost); keyset pagination; counters and aggregates; event log + snapshot; soft delete, history; JSON columns; schema evolution (expand/contract). SQL examples for Corkboard: `boards`, `board_members`, `ops`, `board_snapshots`. |
| `03-replication.md` | Leader/follower, multi-leader, leaderless; sync vs async; lag anomalies: read-your-writes, monotonic reads, consistent prefix, each shown as a UI bug with the fix; failover, split brain, lost writes; replicas for reads vs availability; what read replicas do not solve. |
| `04-partitioning.md` | Partition vs shard; range, hash, directory; choosing a key (cardinality, distribution, query alignment); hot partitions and celebrity problem; consistent hashing + virtual nodes; cross-shard queries and transactions; resharding live; secondary indexes; tenant sharding; order of operations before sharding. |

## Lab `labs/07-consistent-hashing`
Compare modulo hashing with a hash ring with virtual nodes: keys moved when adding/removing a node, load spread (stddev, max/avg)
by vnode count, weighted nodes, hot keys with bounded load. ASCII bar charts in the CLI. Tests: distribution, minimal movement,
determinism. Exercises: rendezvous hashing; replication to N distinct nodes; simulate a live reshard with dual reads.
