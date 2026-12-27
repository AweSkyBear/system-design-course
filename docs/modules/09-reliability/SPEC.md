# SPEC — Module 09: Reliability & Operations

Parent: [../../../SPEC.md](../../../SPEC.md) · Authoring rules: [../../SPEC.md](../../SPEC.md) · Labs: [../../../labs/SPEC.md](../../../labs/SPEC.md)

## Objectives
Set reliability targets, survive overload and region loss, and account for cost.

## Lessons
| File | Must cover |
| --- | --- |
| `01-slos.md` | SLI/SLO/SLA; nines → minutes arithmetic; user-journey SLIs including client-side ones (failed interactions, not only 5xx); error budgets as a decision tool; burn-rate alerts; dependency math (serial availability 0.999^n, redundancy); graceful degradation plan per feature. |
| `02-failure-overload.md` | Partial failure; timeouts and deadline propagation; retries + backoff + full jitter; retry budgets; amplification arithmetic across layers (3^n); circuit breakers, bulkheads; metastable failure; load shedding, admission control, queue limits, prioritization; browser as a DDoS source (retry on focus/reconnect); idempotency prerequisite. |
| `03-multi-region.md` | RTO/RPO; backup vs standby vs active-passive vs active-active; latency physics (light in fibre ≈ 200,000 km/s arithmetic); data placement, home region per tenant/board, write forwarding; failover testing; DNS/anycast routing; residency; cost. When one region with multiple zones is right. |
| `04-observability-cost.md` | Logs/metrics/traces and what each answers; correlation from browser to DB (trace context); cardinality; client telemetry; RED/USE; sampling; unit economics (cost per 1,000 requests or per user), biggest lines: egress, observability, idle; design changes that cut cost; release health, progressive delivery and rollback signals. Prices only as labelled illustrative assumptions. |

## Lab `labs/09-overload`
Discrete-event simulator: clients → service with bounded capacity and a queue. Trigger a short slowdown; show naive retries turning
it into a lasting outage (metastable), then cure it with backoff + jitter, retry budget, load shedding, and deadline-aware dropping.
Output: time series as ASCII sparkline + summary table (goodput, offered load, p99). Tests assert the qualitative results.
Exercises: circuit breaker; priority shedding; LIFO vs FIFO queue under overload.
