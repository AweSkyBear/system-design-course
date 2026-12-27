# Quality attributes & trade-offs

> After this lesson you can describe what "good" means for a system in testable terms, tell reversible decisions
> from irreversible ones, and answer "it depends" with what it depends on and where the threshold lies.

## Why it matters

Two senior developers disagree about rendering the dashboard on the server. One says SSR is faster. The other
says it makes deployments fragile. Both are right, so the discussion repeats every month.

They are not disagreeing about facts. They value different **quality attributes** and have not said so. Once the
conversation becomes "we would pay 200 ms of first paint to keep static hosting, for a page people open once a
day and keep open", it can end. This lesson is about getting to that sentence.

## Quality attributes pull against each other

Every design scores differently on a small set of qualities. Improving one usually charges another.

| You improve | Typical mechanism | You often pay with |
| --- | --- | --- |
| Latency | Caches, replicas, precomputed views | Freshness, storage, invalidation bugs |
| Availability | Redundancy, failover, serving old data | Consistency, cost, operational effort |
| Consistency | One writer, quorums, transactions | Latency, availability during a network split |
| Scalability | Partitioning, asynchronous work | Simple queries, easy debugging |
| Team autonomy | Separate services or remotes | Duplicated code, bundle size, integration tests |
| Security | Isolation, short-lived credentials, checks | Convenience, latency, engineering time |
| Cost | Fewer, busier machines | Headroom for peaks and failures |

This gives you a review technique. When someone presents an option with only advantages, look at the right-hand
column and ask who pays.

### Simplicity is an attribute, not an absence

Simplicity is missing from most lists because nobody reports its loss. Yet each extra box costs something every
week: upgrades, alerts, access rights, a new way to fail, one more thing a new colleague must learn.

Make it countable. How many things must work for a user to save a note? Suppose each has 99.9% availability and
they fail independently. One dependency gives 99.9%. Five in sequence give 0.999⁵ ≈ 99.5%, or about 3.6 hours a
month and not 43 minutes. Every synchronous box in the request path spends availability.

So a new component needs a reason with a number, and "we might need it" is not one.

## Quality attribute scenarios

"It must be reliable" cannot be tested, so it cannot be traded. A **quality attribute scenario** can. It has
three essential parts: a **stimulus** under some condition, the system's **response**, and a **measure**.

| Attribute | Stimulus | Response | Measure |
| --- | --- | --- | --- |
| Latency | A user moves a note at peak load | Others on the board see it | p95 under 300 ms in region |
| Availability | A gateway process dies | Clients reconnect and miss no edit | Under 10 s, 0 ops lost |
| Offline | A laptop returns after 3 days | Its edits are merged by the normal rules | Every op applied exactly once |
| Modifiability | A new note type is requested | It is added without changing the sync protocol | One team, under a week |
| Security | A removed member replays an old request | The request is refused | Within 60 s of removal |
| Accessibility | A keyboard user moves a note | The note moves and the move is announced | No pointer needed |

Four to eight scenarios are enough for most systems. They work as acceptance tests for the architecture: for each
design option, walk through every scenario and note where it hurts. An option that no scenario separates from
another is a matter of taste, so take the simpler one.

::: tip 🌉 Frontend bridge
A scenario is a Playwright test written before the design: arrange (conditions), act (stimulus), assert (response
and measure). If you cannot imagine the assertion, the requirement is still an adjective.
:::

## One-way and two-way doors

Not all decisions deserve the same care. Ask one question first: **what does it cost to change this in a year?**

- **Two-way door:** you can go back cheaply. Choose quickly, preferably by trying.
- **One-way door:** going back means migrating data, coordinating other teams or breaking customers. Slow down,
  write it up, ask for disagreement.

| Mostly two-way | Mostly one-way |
| --- | --- |
| Component library behind your own wrappers | Public API shape and event formats |
| Cache TTL, pool size, instance count | Primary key format and partition key |
| Which CDN serves static files | What you never stored: you cannot recover missing history |
| Internal module layout | Data shared with third parties |
| A feature behind a flag | Which team owns which data |

Much good design consists of **turning one-way doors into two-way doors**. An adapter around a vendor SDK, a
version field in an event, a flag around a new path, an id with no meaning in it: each is a small payment now for
an option later. Do not buy options on everything, though. An abstraction over a database you will never replace
is a cost with no return. Pay for the option when change is likely *and* the later price is high.

The common failure is a mismatch: three meetings about a CSS solution, and ten minutes about the shape of an id
that ends up in customers' spreadsheets.

## "It depends", done properly

"It depends" is where a good answer begins. The complete form has three parts:

1. **On what?** Name the one or two variables that decide.
2. **Where is the threshold?** Give the value at which you would switch, even roughly.
3. **Which side are we on, and how do we know when we cross?** Name the signal.

Compare:

> *Weak:* Polling or push? It depends on your use case.
>
> *Complete:* It depends on how fresh data must be and on the number of clients. With 100,000 clients, polling every
> 30 seconds costs about 3,300 requests per second, which is acceptable. At every second it is 100,000 per second,
> which is not. We need changes in under 300 ms, so push. For a badge that may be a minute old, I would poll.

The threshold comes from arithmetic: 100,000 ÷ 30 ≈ 3,333. A decision with a threshold also has an expiry date.
You know what to monitor, and you can revisit it without anyone losing face.

## Decision matrices and how they are abused

A decision matrix lists options as columns and criteria as rows, with weights. It is useful for making
disagreement visible. It is also easy to bend, because the total looks like a measurement and is only a sum of
opinions.

Here is a choice for Corkboard's live updates, scores 1 to 5:

| Criterion | Weight | SSE + POST | WebSocket | Polling (5 s) |
| --- | --- | --- | --- | --- |
| Meets 300 ms p95 | 5 | 5 | 5 | 1 |
| Works with ordinary HTTP tooling and auth | 3 | 5 | 3 | 5 |
| Resume after a disconnect | 4 | 5 | 3 | 4 |
| Cheap high-rate messages upstream (cursors) | 2 | 3 | 5 | 1 |
| **Total** | | **66** | **56** | **38** |

(SSE: 25 + 15 + 20 + 6. WebSocket: 25 + 9 + 12 + 10. Polling: 5 + 15 + 16 + 2.)

Read it with these rules:

- **Knock-outs first.** Polling fails a hard requirement. It should have been removed, not given 38 points. A sum
  lets a fatal weakness be compensated by pleasant extras.
- **Agree on weights before scores.** Weights changed afterwards are a justification.
- **Test the winner.** If moving one weight by one point changes the result, the matrix says "too close to call".
  Here, raising the cursor weight from 2 to 5 gives 75 against 71: SSE still leads, but you have learned that
  cursors are what would change the answer.
- **Write the reason, not the total.** The decision record says "resumes natively and uses our existing HTTP
  stack", not "66 points".

::: info 📌 Corkboard
Each large choice gives something up on purpose:

- **Last writer wins per field** gives up some concurrent edits for a rule that fits in one sentence. Two people
  editing the same text at once can lose words. The signal to revisit is users reporting lost text.
- **99.9% availability** gives up about 43 minutes a month, and in return allows one region and ordinary deploys.
- **One PostgreSQL primary** gives up unlimited write growth for transactions and simple operation. Using
  `board_id` as the future partition key now keeps that door open.
:::

## Choosing

How should a decision be made?

| Technique | Choose it when | Avoid it when |
| --- | --- | --- |
| Pick one and try it | Two-way door, small cost | Data or public contracts are involved |
| Scenario walkthrough | Several qualities compete, the options are clear | You have no numbers in the requirements |
| Decision matrix | A group must make its priorities explicit | One hard requirement already decides |
| Prototype or load test | One unknown fact decides, and it is measurable | The disagreement is about values, not facts |
| Escalate to an owner | Teams have conflicting goals | Nobody has written the options down yet |

## ▶ Walkthrough

<SequencePlayer
  title="Turning a stalemate into a decision"
  :actors="[
    { id: 'a', label: 'Dev A', icon: '🧑‍💻' },
    { id: 'you', label: 'You', icon: '🧭' },
    { id: 'b', label: 'Dev B', icon: '👩‍💻' },
    { id: 'adr', label: 'Decision log', icon: '📄' },
  ]"
  :steps="[
    { from: 'a', to: 'you', label: 'SSR is faster', say: 'Developer A argues from latency. That is a quality attribute, although nobody has called it one.' },
    { from: 'b', to: 'you', label: 'SSR is fragile', say: 'Developer B argues from availability and operational cost. Both statements are true.' },
    { from: 'you', to: 'a', label: 'Faster for which visit?', say: 'You ask for a scenario. A user opens the dashboard on an office laptop, once each morning, with a warm cache.' },
    { from: 'a', to: 'you', label: 'About 200 ms gain', kind: 'res', say: 'Developer A measures it. The benefit is real, and small for this visit pattern.' },
    { from: 'you', to: 'b', label: 'What does it cost?', say: 'The same question goes to the other side. What exactly becomes fragile, and how often?' },
    { from: 'b', to: 'you', label: 'A server to run, 24/7', kind: 'res', say: 'A rendering tier needs capacity, alerts and an on-call rotation. Static hosting does not.' },
    { label: '200 ms, once a day, vs on-call', over: ['a', 'b'], say: 'Now both sides are looking at one trade-off, not at two principles.' },
    { from: 'you', to: 'adr', label: 'static, revisit at…', say: 'You record the decision with its threshold. If the page becomes public, or first paint passes two and a half seconds at p75, the question opens again.' },
    { from: 'adr', to: 'a', label: 'signal, not defeat', kind: 'event', say: 'Developer A knows what evidence would change the decision. The monthly argument is over.' },
  ]"
/>

## Common pitfalls

::: warning Best practice as an argument
"Best practice" is a trade-off whose context was lost. Ask which problem it solved, at what size, and whether you
have that problem.
:::

::: warning Averages in availability
Three components with 99.9% each do not give you 99.9%. In sequence they multiply down. In parallel, with real
failover, they multiply up. Know which one you drew.
:::

::: warning Treating a tie as a reason to keep analysing
If two options survive every scenario, either will do. Choose the one the team already knows how to operate, and
spend the time on the next one-way door.
:::

::: warning Hiding the loser
A decision without its rejected alternative will be challenged by every newcomer. One line, "polling: rejected,
cannot meet 300 ms at acceptable load", saves years of repetition.
:::

## Quiz

<Quiz :questions="[
  { q: 'Which statement can be used to compare two designs?', options: ['The system stays reliable under heavy load', 'The system uses industry-standard resilience patterns', 'If a gateway dies at peak, clients resume within 10 s', 'The system recovers from failures automatically'], answer: 2, explain: 'It has a stimulus, a response and a measure, so each design either meets it or does not.' },
  { q: 'Which decision deserves the most care before launch?', options: ['The format of ids in a public API', 'The TTL of the board list cache', 'The number of gateway instances', 'The library used for date formatting'], answer: 0, explain: 'Ids escape into client code, links and exports, so they are very hard to change. The others can be changed in an afternoon.' },
  { q: 'Four services, each 99.9% available and independent, are called in sequence to save a note. What is a fair estimate?', options: ['99.9%, since each one meets its target', '99.99%, since failures rarely coincide', '99.0%, since the worst case dominates', '99.6%, since each call must succeed'], answer: 3, explain: '0.999 to the fourth power is about 0.996. Every synchronous dependency lowers the ceiling.' },
  { q: 'Which is the best completion of: we should use a queue here, it depends...', options: ['...on whether the team is comfortable with queues', '...on work time: above 1 s, users should not wait', '...on the use case and on how the product evolves', '...on which cloud provider we select in the end'], answer: 1, explain: 'It names a variable and a threshold, so the team can tell which side it is on.' },
  { q: 'An option fails a hard latency requirement but wins the weighted matrix. What do you do?', options: ['Remove it, since a must cannot be averaged away', 'Choose it, since the matrix reflects all criteria', 'Raise the latency weight until another option wins', 'Add more criteria until the result is clear'], answer: 0, explain: 'Knock-out criteria come before scoring. Adjusting weights to get the wanted result defeats the purpose.' },
]" />

## Key takeaways

- Every gain in one quality is usually paid for in another. Ask **who pays**.
- Write qualities as **scenarios**: stimulus, response, measure.
- Give time to **one-way doors**, move fast through two-way doors, and buy options only where change is likely and
  expensive.
- Simplicity is measurable: count the parts that must work for one user action.
- "It depends" needs a variable, a **threshold** and a signal.
- A matrix shows priorities. It does not make the decision.
