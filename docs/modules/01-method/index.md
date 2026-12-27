# Module 01 · The Design Method

> Go from "we need boards to be collaborative" to a design with numbers, reasons and known weaknesses, using
> the same seven steps every time.

## What you'll learn

- A **seven-step method** that works in a planning meeting, a design doc and an interview. Every case study in
  this course follows it.
- How to turn adjectives ("fast", "real-time", "reliable") into **requirements** that rule designs in or out.
- **Estimation**: from daily users to requests per second, bytes, connections and memory, in a few lines of
  arithmetic.
- How to argue about **trade-offs** with scenarios and thresholds instead of preferences.
- How to write it down: diagrams people can read, decision records people can find, and a one-page design doc.

## Why it matters for frontend developers

You make architecture decisions already. You choose where state lives, what gets cached and what the user sees
while a request is in flight. What often goes missing is the step before: which numbers and requirements made
that choice right. Without them, a design discussion becomes a contest of tools, and the person with the most
confidence wins.

A method also fixes a practical problem. When the system extends past the part you know well, it is easy to
stay in the comfortable part and design a perfect component tree around an API that cannot exist. The steps
force you to visit the contract, the data and the failure cases, even if only for five minutes.

## Lessons

| # | Lesson | In one line |
| --- | --- | --- |
| 1 | [The seven-step method](/modules/01-method/01-framework) | What each step produces, how long it takes, and one complete example |
| 2 | [Requirements that drive the design](/modules/01-method/02-requirements) | The questions whose answers change the architecture |
| 3 | [Back-of-the-envelope estimation](/modules/01-method/03-estimation) | Rates, bytes, connections, memory, and when to stop calculating |
| 4 | [Quality attributes & trade-offs](/modules/01-method/04-tradeoffs) | Scenarios, reversible decisions, and "it depends" with a threshold |
| 5 | [Diagrams, ADRs & design docs](/modules/01-method/05-diagrams-adrs) | Communicating a design so that others can challenge it |
| Lab | [A capacity model in code](/modules/01-method/lab) | Turn assumptions into numbers and find the one that matters |

## Prerequisites

- [Set up your environment](/start/setup): Node 24 and one `npm install` in the course root.
- [From components to systems](/start/mindset), for the vocabulary used here.

No backend experience is needed. Building blocks such as queues and replicas are introduced briefly here and in
depth from [module 05](/modules/05-apis-realtime/) on.

## The lab

You run a small **capacity model** for three products: Corkboard, a photo-sharing site and a team chat. It
prints rates, storage, egress, connections and servers, then ranks the inputs by how far each one moves the
result. You will see that the same product can be limited by connections, by bytes or by nothing at all, and you
will extend the model with a cache, growth and cost.
