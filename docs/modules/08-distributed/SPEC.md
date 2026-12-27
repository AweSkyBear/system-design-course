# SPEC — Module 08: Distributed Systems Essentials

Parent: [../../../SPEC.md](../../../SPEC.md) · Authoring rules: [../../SPEC.md](../../SPEC.md) · Labs: [../../../labs/SPEC.md](../../../labs/SPEC.md)

## Objectives
Reason precisely about what "consistent" means and make effects safe under retries and partial failure.

## Lessons
| File | Must cover |
| --- | --- |
| `01-consistency.md` | Linearizable, sequential, causal, eventual; session guarantees; CAP stated correctly (only during a partition) and PACELC; quorums R+W>N and why that alone is not linearizable; pick per operation, not per system; what the user perceives; table mapping product features to the weakest acceptable model. |
| `02-time-order-ids.md` | Clocks drift, wall vs monotonic; happened-before; Lamport and vector clocks (short, with example); hybrid logical clocks; per-entity sequence numbers; IDs: auto-increment, UUIDv4, UUIDv7, ULID, Snowflake: ordering, index locality, leakage, client-side generation; LWW and clock trouble. |
| `03-coordination.md` | Why agreement is hard; Raft at intuition level (leader, term, log, majority); use etcd/ZooKeeper/Postgres rather than write your own; leases and fencing tokens (why a lock alone is unsafe); leader election; avoiding coordination (partition ownership, idempotency, commutative ops); browser analogue: Web Locks, leader tab. |
| `04-idempotency-sagas.md` | Exactly-once delivery is a myth, exactly-once **effect** is achievable; idempotency keys (storage, scope, TTL, same key different body); dual-write problem; transactional outbox, CDC, inbox dedupe; sagas: orchestration vs choreography, compensation; 2PC briefly; UX for in-between states. |

## Lab `labs/08-quorum`
Deterministic simulator (virtual time, seeded network) of N replicas with configurable R/W, latency, partitions, crash.
Scenarios print a timeline and count stale reads for (R,W) choices; read repair; LWW losing a concurrent write vs version vectors
detecting siblings. Tests on each. Exercises: hinted handoff; sloppy quorum; read-your-writes with session tokens.
