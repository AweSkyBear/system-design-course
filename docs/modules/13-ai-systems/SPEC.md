# SPEC — Module 13: Designing AI Features

Parent: [../../../SPEC.md](../../../SPEC.md) · Authoring rules: [../../SPEC.md](../../SPEC.md) · Labs: [../../../labs/SPEC.md](../../../labs/SPEC.md)

## Objectives
Design product features on top of large language models as systems with latency, cost, quality and safety constraints. **Provider-neutral**: no vendor
API specifics, model names or prices as facts; use clearly labelled example assumptions.

## Lessons
| File | Must cover |
| --- | --- |
| `01-streaming-chat.md` | Time to first token vs total time arithmetic; why SSE through your own server (keys, limits, logging); event protocol (delta, tool, usage, error, done); rendering streamed markdown safely and cheaply (per-frame batching, sanitizing); cancel, resume, retry, regenerate; conversation storage and branching; a11y live regions; stop on disconnect. |
| `02-rag.md` | Why retrieval; ingest pipeline (chunk, embed, index), hybrid search + rerank, prompt assembly with token budget, citations; **permission-aware retrieval**; freshness and deletion; evaluation of retrieval vs generation; when long context or plain search is better. |
| `03-agents-tools.md` | Tool calling loop; tool design as API design; workflows vs agents; durable execution (jobs, checkpoints, resumable progress UI); human approval for side effects; idempotency; limits (steps, time, spend); prompt injection and least privilege; MCP in a sentence or two. |
| `04-cost-quality-safety.md` | Token cost model with arithmetic; prompt/response/semantic caching and dangers; routing small/large models, fallbacks; rate limits and queues per tenant; evals (golden sets, graders, online metrics) as CI; guardrails; privacy and logging; degradation when the model is down; UX for wrong answers. |

## Lab `labs/13-llm-gateway`
Streaming gateway with a deterministic **mock model** (no key, no network): SSE deltas, cancel on disconnect, per-user token budget, retry only
before first token, fallback model, exact-match cache, usage accounting, resume by event id. Small chat page. Tests on all of it. Exercises: tool call
with approval; semantic-cache danger demo; swap in a real provider behind the same interface (described, optional).
