# Diagrams, ADRs & design docs

> After this lesson you can draw a system so that a newcomer understands it in two minutes, record a decision so
> that it is not argued again, and fit a design on one page.

## Why it matters

You join a team that owns a checkout. The wiki has a diagram with 34 boxes and no date. One box is called
"Service". Someone says it is "mostly right". You ask why orders are written twice, and the answer is: "Marta
knew, but Marta left."

The code tells you **what** the system does. It cannot tell you **why** it is like that, or what was tried and
rejected. Diagrams, decision records and a short design doc hold the part that code cannot. They need to be small
enough that people keep them true.

## Pick the diagram by the question

One diagram cannot answer everything. Choose the question first.

| Question | Diagram | Shows |
| --- | --- | --- |
| Who uses it, and what does it touch outside? | **C4 level 1: context** | One box for the system, people and external systems around it |
| What are the deployable parts and data stores? | **C4 level 2: container** | SPA, BFF, services, databases, queues, with protocols |
| In which order do things happen? | **Sequence** | Messages over time, including failures and retries |
| Where does data come from and end up? | **Data flow** | Sources, transformations, stores, trust boundaries |
| What can this thing be? | **State machine** | States and the events between them |

The [C4 model](https://c4model.com) by Simon Brown has two more levels, component and code. Most teams rarely need
to draw them, because the code answers those questions and changes too quickly. In C4, "container" means something
that runs or stores data: a browser app counts. It does not mean Docker.

Here is Corkboard at container level. Step from context to containers.

<ArchDiagram
  title="Corkboard: context, then containers"
  :nodes="[
    { id: 'user', label: 'Team member', icon: '🧑', col: 2, row: 1, kind: 'client', note: 'Person who edits boards. In a context diagram, people are part of the picture.' },
    { id: 'sys', label: 'Corkboard', icon: '📌', col: 2, row: 2.6, kind: 'service', until: 1, note: 'At context level the whole system is a single box. This view is for people who do not need the inside.' },
    { id: 'idp', label: 'Identity provider', icon: '🔑', col: 1, row: 3.4, kind: 'external', note: 'Signs people in. Outside our control, so its outages and changes are our risk.' },
    { id: 'mail', label: 'Email provider', icon: '✉️', col: 3.2, row: 3.4, kind: 'external', until: 1, note: 'Sends invitations. Only visible at context level here, to keep the second view about the main path.' },
    { id: 'spa', label: 'Board SPA', icon: '🌐', col: 2, row: 2.1, kind: 'client', at: 2, note: 'Normalized store and an IndexedDB outbox. It is a container: it runs on its own and stores data.' },
    { id: 'bff', label: 'BFF / API', icon: '🖥️', col: 2, row: 3.4, kind: 'service', at: 2, note: 'Holds the session, checks board roles, accepts ops and assigns seq.' },
    { id: 'gw', label: 'SSE gateway', icon: '📡', col: 3.6, row: 2.1, kind: 'service', at: 2, note: 'Keeps the open streams and replays missed ops after a reconnect.' },
    { id: 'db', label: 'PostgreSQL', icon: '🐘', col: 1, row: 4.8, kind: 'data', at: 2, note: 'Append-only ops log and periodic board snapshots.' },
    { id: 'redis', label: 'Redis pub/sub', icon: '📣', col: 3.6, row: 4.8, kind: 'async', at: 2, note: 'Tells every gateway instance about new ops. It may lose messages; the log in PostgreSQL does not.' },
  ]"
  :edges="[
    { from: 'user', to: 'sys', label: 'edits boards', until: 1 },
    { from: 'sys', to: 'idp', label: 'sign-in', until: 1 },
    { from: 'sys', to: 'mail', label: 'invites', until: 1 },
    { from: 'user', to: 'spa', label: 'uses', at: 2 },
    { from: 'spa', to: 'bff', label: 'POST ops', at: 2 },
    { from: 'gw', to: 'spa', label: 'SSE', at: 2 },
    { from: 'bff', to: 'idp', label: 'OIDC', at: 2 },
    { from: 'bff', to: 'db', label: 'append op', at: 2 },
    { from: 'bff', to: 'redis', label: 'publish', kind: 'async', at: 2 },
    { from: 'redis', to: 'gw', label: 'new ops', kind: 'async', at: 2 },
  ]"
  :stages="[
    { title: 'Context', say: 'One system, its users and the outside parties. A new colleague or a lawyer can read this.' },
    { title: 'Containers', say: 'The same system opened up. Each box can be deployed or stores data, and each arrow says what travels on it.' },
  ]"
/>

The email provider disappears in the second view on purpose, because that view is about the path of an edit. Leaving
things out is part of drawing. Say what you left out, as the notes do here; doing it silently is the mistake.

### What makes a diagram readable

- **One question per diagram**, stated in the title. "Architecture" is not a title. "Path of one edit" is.
- **Four to nine boxes.** Beyond that, split it.
- **One level of detail.** A company, a service and a function do not belong in the same picture.
- **Label every arrow** with what travels or why. Decide whether arrows mean "calls" or "data flows to", and stay
  with it.
- **Name real things.** Use the name people see in the repository.
- **Show the date and the owner.** Mark planned parts as planned.

Test it on someone who was not there. If they cannot explain it back after two minutes, the drawing is not
finished.

::: tip 🌉 Frontend bridge
You already practice this with components. A diagram with one level of detail is a component with one
responsibility, and an unlabelled arrow is a prop named `data`. A sequence diagram is close to what you read in
the DevTools network waterfall, except that you draw it before the bug.
:::

## Architecture decision records

An ADR is a short text file that records **one** decision: context, decision, consequences. Michael Nygard
described the format in 2011, and its strength is its size. It lives in the repository, next to the code, and is
reviewed like code.

A real one for Corkboard:

```md
# ADR 1: Server-Sent Events plus POST for live board updates

Status: accepted, 2026-03-02. Owner: Boards team.

## Context
Remote edits must appear within 300 ms at p95 in region, for up to 100,000 connected clients.
Traffic is asymmetric: about 1,160 ops/s come in at peak and 4,600 deliveries/s go out.
Clients lose their connection often and must not miss an op.

## Decision
Clients send edits with POST /boards/:id/ops and receive changes over one SSE stream per board.
Each event carries the board's seq as its id, so the browser resumes with Last-Event-ID.

## Consequences
+ Edits are ordinary requests: status codes, retries, auth and tracing work as everywhere else.
+ Resuming is part of the protocol. We write the replay, not the handshake.
- Cursor positions need separate small requests, throttled to a few per second.
- Needs HTTP/2, because HTTP/1.1 browsers allow only about six connections per host.
- Proxies must not buffer the stream. We send a heartbeat every 15 s and test it per environment.

## Alternatives
- WebSocket: one channel for both directions, better for frequent upstream messages. Rejected
  because we would rebuild acknowledgements, retries and resume ourselves.
- Polling: 100,000 clients every 300 ms is about 333,000 requests/s. Rejected.

## Revisit when
Cursor updates exceed 10/s per user, or we add voice or drawing with a continuous input stream.
```

What makes it work: numbers in the context, **minus signs** in the consequences, and a trigger at the end. An ADR
with only advantages is an advertisement.

Accepted records are not edited when you change your mind. You write a new one that says "supersedes ADR 1" and
link both ways. The history of wrong turns is worth keeping: it tells the next person why the obvious idea was
dropped.

**When to write one:** when the decision is hard to reverse, when it surprises people, or when you have explained
it twice. Not for choosing a lint rule.

## The one-page design doc

An ADR records a decision. A design doc proposes a system or a change, and it contains the seven steps in prose:

```md
# <Change> · author, date, status: draft | in review | accepted | superseded

1. Problem and scope   Who has which problem. In. Out. Promises.
2. Numbers             Load, sizes, budgets. Source of each number.
3. Contract            API or events, entities, ids, order, errors.
4. Design              One container diagram, one sequence diagram, a paragraph each.
5. Failure             What breaks first. What the user sees. How we notice.
6. The hard part       One or two mechanisms in detail.
7. Trade-offs          Alternatives rejected and why. What would change our mind.
   Rollout             Flag, migration, rollback, owner.
   Open questions      With a name and a date on each.
```

One page is an aim, two or three are normal. If a section is empty, say why ("no stored data, so no migration").
[Design docs & reviews at work](/modules/14-interviews-reviews/03-design-reviews) covers how to get such a document
through a review.

## Keeping documents alive

Documents rot because updating them is nobody's job. What helps:

- **Keep them in the repository**, in a text format such as Markdown and Mermaid, so that one pull request can
  change code and document together.
- **Document what changes slowly.** Context, containers, contracts and reasons last for years. Class diagrams last
  for weeks.
- **Generate what can be generated:** API references, dependency graphs, schema diagrams.
- **Give each document a status and a date**, and delete the wrong ones. No diagram is better than one that
  misleads.
- **Use them.** A diagram that opens every onboarding and every incident review gets corrected.

::: info 📌 Corkboard
The capstone keeps [its design document](/modules/15-capstone/01-design) next to the code, and records its
decisions as short ADRs. The SSE decision above is one of them. When collaborative text arrives, a new record will
supersede "last writer wins" for that one field. The old one will stay.
:::

## Choosing

| Artifact | Choose it when | Avoid it when |
| --- | --- | --- |
| Sketch on a whiteboard | You are thinking together, right now | Anyone absent must act on it: take a photo and write three lines |
| Container diagram | Explaining the system to a new person | The question is about order in time |
| Sequence diagram | Timing, retries, races, auth flows | There is only one request and one response |
| ADR | One decision that is hard to reverse or surprising | The decision is trivial or not yet made |
| Design doc | Several decisions and several teams | One pull request explains itself |

## ▶ Walkthrough

<SequencePlayer
  title="The life of a decision"
  :actors="[
    { id: 'you', label: 'Author', icon: '🧑‍💻' },
    { id: 'repo', label: 'Repository', icon: '📁' },
    { id: 'team', label: 'Reviewers', icon: '👥' },
    { id: 'new', label: 'New colleague', icon: '🌱' },
  ]"
  :steps="[
    { from: 'you', to: 'repo', label: 'ADR 1: proposed', say: 'You open a pull request with one page: context, decision, consequences and alternatives.' },
    { from: 'repo', to: 'team', label: 'review', kind: 'event', say: 'The review happens where the code is reviewed. No separate tool and no meeting yet.' },
    { from: 'team', to: 'you', label: 'And HTTP/1.1?', kind: 'error', say: 'A reviewer finds a missing consequence. Under HTTP 1.1, six open streams would block every other request.' },
    { from: 'you', to: 'repo', label: 'add the minus', say: 'You add it as a negative consequence, with the condition that production must use HTTP 2.' },
    { from: 'team', to: 'repo', label: 'accepted', say: 'The record is merged. From now on it is not rewritten.' },
    { from: 'new', to: 'repo', label: 'why not WebSocket?', say: 'Eight months later, a new colleague has the obvious question.' },
    { from: 'repo', to: 'new', label: 'ADR 1, alternatives', kind: 'res', say: 'The answer takes three minutes to read and nobody is interrupted.' },
    { from: 'new', to: 'you', label: 'now 15 cursors/s', kind: 'event', say: 'The colleague also notices that the revisit condition has been reached. The record told them what to look for.' },
    { from: 'you', to: 'repo', label: 'ADR 9 supersedes', say: 'A new record moves cursors to a WebSocket and links back. The old reasoning stays readable.' },
  ]"
/>

## Common pitfalls

::: warning The everything diagram
A picture with every service proves the author's diligence and answers no question. Split it by question, and link
the parts.
:::

::: warning Only the happy path
A sequence diagram without a failure shows what everybody already assumed. Add the timeout, the duplicate or the
expired session. That is where reviewers find things.
:::

::: warning ADRs written after the fact to look tidy
A record invented months later contains the reasons you wish you had. If you must write one late, say so and
include what you no longer know.
:::

::: warning A document as a substitute for a decision
A design doc that is "in review" for six weeks is a decision nobody wants to own. Name one person who decides, and
a date.
:::

## Quiz

<Quiz :questions="[
  { q: 'A reviewer needs to judge whether a retry can create a duplicate order. What do you draw?', options: ['A container diagram with the order service', 'A context diagram with the payment provider', 'An entity diagram of the order tables', 'A sequence diagram that includes the timeout'], answer: 3, explain: 'The question is about order in time and about a lost response. Only a sequence diagram shows both.' },
  { q: 'Which line is the best sign of an honest ADR?', options: ['We follow the approach used by market leaders', 'Cursor updates now need separate, throttled requests', 'This solution is scalable, robust and maintainable', 'All of the stakeholders have approved the decision'], answer: 1, explain: 'A specific negative consequence shows that the price was understood when the decision was made.' },
  { q: 'You reverse a decision recorded in ADR 1. What do you do?', options: ['Write a new ADR that supersedes it and link both', 'Edit ADR 1 so that it describes the current state', 'Delete ADR 1, so that nobody follows it by mistake', 'Leave ADR 1 alone and explain the change in chat'], answer: 0, explain: 'The old reasoning explains why the system once looked different. Status and links stop people from following it.' },
  { q: 'Which document is most likely to be still correct in two years without special effort?', options: ['A class diagram of the client store', 'A list of all endpoints, typed by hand', 'A context diagram with external systems', 'A screenshot of the deployment dashboard'], answer: 2, explain: 'Users and external systems change slowly. The rest changes weekly or should be generated.' },
  { q: 'Your container diagram has 19 boxes. What is the best next step?', options: ['Reduce the font size and widen the page', 'Split it by question, such as write path and read path', 'Remove the arrow labels to make it less crowded', 'Replace the diagram with a table of services'], answer: 1, explain: 'Too many boxes usually means more than one question. Labels carry the meaning, so they go last.' },
]" />

## Key takeaways

- Choose the diagram by the question: **context, container, sequence, data flow, state**.
- Readable means one question, one level of detail, four to nine boxes, and a label on every arrow.
- An **ADR** records one decision with its context, its costs, its rejected alternatives and a trigger to revisit it.
- Supersede records; do not rewrite them.
- A design doc is the seven steps on a page, plus rollout and open questions.
- Keep documents next to the code, write about what changes slowly, and delete what is wrong.
