# SPEC — Module 10: Security & Privacy by Design

Parent: [../../../SPEC.md](../../../SPEC.md) · Authoring rules: [../../SPEC.md](../../SPEC.md) · Labs: [../../../labs/SPEC.md](../../../labs/SPEC.md)

## Objectives
Find the risks while the design is still cheap to change. Defensive focus throughout.

## Lessons
| File | Must cover |
| --- | --- |
| `01-threat-modeling.md` | Data-flow diagram + trust boundaries; STRIDE on Corkboard; ranking; the browser as untrusted client; XSS as total client compromise, CSP (nonce, strict-dynamic), Trusted Types; supply chain (third-party scripts, lockfiles, SRI); SSRF from link previews; security requirements as acceptance criteria; lightweight process for a feature. |
| `02-auth-architecture.md` | Sessions vs tokens by revocation, storage, scale; why browser apps should prefer `HttpOnly` cookie sessions via BFF over tokens in `localStorage`; OAuth 2.1/OIDC code flow + PKCE; refresh rotation and reuse detection; CSRF and SameSite; SSO, multi-app logout; passkeys; step-up; WebSocket/SSE auth; service-to-service identity. |
| `03-authorization-tenancy.md` | RBAC, ABAC, ReBAC (relations, Zanzibar idea); where checks live; IDOR/BOLA; filtering lists vs checking one; UI gating is not security; permission caching and revocation delay; share links; tenancy: pool/bridge/silo, row-level security, noisy neighbour, per-tenant limits and keys. |
| `04-privacy-abuse.md` | Data minimization, retention, purpose; deletion across primary, replicas, caches, search, logs, backups, analytics (crypto-shredding); consent and client analytics; residency; encryption in transit/at rest/E2EE and what E2EE costs features; rate limits, bot and signup abuse, content abuse; audit logs. General engineering guidance, not legal advice. |

## Lab `labs/10-authorization`
A small ReBAC engine: relation tuples (`board:1#editor@user:ana`, groups, parent workspace inheritance, public link), `check`, `expand`
(why was it allowed), `listObjects`, cycle/depth protection, and a cached variant with a consistency token showing stale permission after
revocation. A tiny API demonstrates an IDOR bug and its fix. CLI scenario output. Tests. Exercises: deny/ban relation; expiring share
links; list filtering without N checks.
