# Deep dives & defending trade-offs

> After this lesson you can choose what to deepen, answer "what if" questions with a repeatable structure, and
> disagree about a design without losing the design or the colleague.

## Why it matters

Your design is on the board and looks fine. Then someone asks: "What happens if the gateway dies?" You say it would
restart. "And the clients?" They reconnect. "All of them? At once?" Three questions, and a tidy box has become the
most interesting part of the system.

This is where designs are tested, in interviews and in reviews alike. The person asking is seldom trying to catch you
out. They are checking whether the boxes contain mechanisms or only names. The good news is that the questions are
predictable, and so is the form of a good answer.

## Choosing what to deepen

You have time for one or two parts. Rank the candidates by two questions: **how bad is it if this is wrong**, and
**how unusual is it**?

| | Common, well understood | Specific to this problem |
| --- | --- | --- |
| **Failure is severe** | State the standard solution in one sentence | **Go deep here** |
| **Failure is mild** | Skip | Mention it, and park it |

In a ticket shop, login is severe but standard. The seat hold that expires during a payment is severe and specific.
In a feed UI, a loading skeleton is mild. Losing the scroll position after going back is specific, and users hate it.

A quick test: finish the sentence "the hard part of this problem is…". If you cannot, go back to step 5.

## The shape of a good answer

Four parts, usually 30 to 60 seconds:

1. **Claim.** What you would do, first. "Clients resume from a sequence number."
2. **Mechanism.** How it works, precisely enough to implement. "Each event carries the board's `seq`. On reconnect the
   client sends the last one it applied, and the gateway replays what follows from the log."
3. **Cost.** What it takes away. "We must keep recent ops quick to read, and a client that was away for a week gets a
   snapshot, not a replay."
4. **Alternative.** What you rejected, and when you would choose it. "Refetching the board is simpler. With 50 KB
   boards and rare disconnects I would start there."

Most weak answers stop after part 1. Many strong engineers forget part 3, and then the interviewer has to dig it out.

Compare two answers to "how do you prevent duplicate orders?":

> *Name only:* We make the endpoint idempotent.
>
> *Complete:* The client creates a key when the form opens and sends it with every attempt. The server inserts the key
> and the order in one transaction, with a unique constraint, so a repeat finds the first result and returns it. We
> store keys for a day, which is some storage and a cleanup job. Disabling the button also helps, but it does not
> survive a reload or a lost response.

## The "what if" ladder

Follow-ups come in four families. Climb the ladder on your own design before anyone else does.

| Rung | The question | What it tests | Start with |
| --- | --- | --- | --- |
| 1. **More load** | "What if traffic is 10×?" | Do you know your limits? | Which resource runs out first, with a number |
| 2. **Slow dependency** | "What if search takes 5 s?" | Timeouts, isolation, UI states | What the user sees at 1 s and at 5 s |
| 3. **Something dies** | "What if the region is down?" | Redundancy, data loss, recovery | What is lost, and for how long |
| 4. **New requirement** | "What if boards become public?" | How well the design bends | Which decision no longer holds |

### Rung 1 for Corkboard: ten times the traffic

Do not answer "add more servers". Go through the numbers:

- Ops at peak: 1,160 → 11,600 per second. A single primary may no longer be comfortable. This is where partitioning by
  `board_id` starts, or batching of ops, which is cheaper and should be tried first.
- Connections: 100,000 → 1,000,000. At 12,000 per gateway, from 9 to 84 gateways. A larger number, but the same design.
- Egress: 30 → 300 MB/s, or 2.4 Gbit/s, mostly snapshots. Now it pays to cache them.
- Storage: 4.4 → 44 TB a year with copies. Old ops must be compacted into snapshots.

The answer worth giving is the **order**: writes first, storage second, snapshots third. The connection tier only grows.

### Rung 2: the slow dependency

Slow is worse than dead. A dead service fails in milliseconds. A slow one holds connections, and Little's law does the
rest: 200 requests per second that wait 5 seconds are 1,000 requests in progress. So set a timeout from the user's
patience, not from the dependency's habits. Limit how many requests may wait. Decide what the page shows without the
answer.

### Rung 3: a region is gone

Say the two numbers aloud: how much data may be lost (RPO) and how long recovery may take (RTO). Then check them
against the promise. Corkboard promises 99.9%, or about 43 minutes a month. A restore from backups in a second region
that takes two hours breaks the promise for that month. The honest question is whether such a rare event justifies
paying for a standby all year. Details are in [Multi-region & disaster
recovery](/modules/09-reliability/03-multi-region).

### Rung 4: the new requirement

First say what stays. Then name the one assumption that has changed. "Public boards" leaves the write path alone, but
the limit of 1,000 viewers is gone. Readers without an account can receive a cached snapshot every few seconds from a
CDN, and need no open stream. You extended the design. You did not start again.

::: tip 🌉 Frontend bridge
You already climb this ladder in component reviews: what if the list has 10,000 rows (load), what if the request is
slow (dependency), what if it fails (death), what if design wants it in a modal (new requirement). Use the same
reflexes, one level up.
:::

## Numbers in conversation

You do not need exact figures. You need to calculate aloud in a way others can follow and correct:

- **Round early.** 86,400 becomes 100,000. "10 million a day, so about 100 per second, in fact a bit more."
- **Say the unit and the class.** "About 30 megabytes per second. One network card can do that."
- **Compare with a limit.** A number alone is not an argument.
- **Invite correction.** "I assume 200 bytes per op. Does that sound right?"

If you find an error, fix it aloud. "That was bits. Divide by eight." Nobody minds.

## Handling disagreement

When someone says "I would not do it that way", there are three cases. Find out which one it is before you reply.

1. **They know a fact you do not.** "That proxy buffers streams." Thank them, and change the design.
2. **They weigh the qualities differently.** Bring the weights into the open. "You would accept slower writes for
   simpler operations. For two teams I agree. For one, I would not."
3. **They misunderstood you.** Repeat their point in your own words, then clarify.

A sentence that works in all three: *"What do you see breaking?"* It turns an opinion into a scenario.

Do not give in too early, either. If you fold at the first raised eyebrow, the interviewer learns that you had no
reason. Restate the reason once, with its number. If a new fact arrives, change your mind and say what changed it.

## Twelve follow-ups with strong outlines

Practice saying each of these in under a minute.

| # | Question | Outline of a strong answer |
| --- | --- | --- |
| 1 | What if traffic grows 10×? | Name the first exhausted resource with numbers, the cheapest fix, then the second one |
| 2 | How do you avoid duplicate writes? | Client-made key, unique constraint in the same transaction, stored result; cost: retention |
| 3 | How do you keep the cache correct? | Name the acceptable staleness first; TTL as a bound, delete on write; what still races |
| 4 | Why not microservices? | They solve team independence; with one team they add network failures; the module boundary is what counts |
| 5 | SQL or NoSQL? | From access patterns: transactions and ad hoc queries, or known keys at a scale one primary cannot hold |
| 6 | How do you handle one huge customer or celebrity? | Skew breaks averages; detect by size, use a separate path or limit, show the threshold |
| 7 | What does the user see when X is down? | Per widget: cached data with its age, a local error, or a blocked action; never a blank page |
| 8 | How do you deploy without downtime? | Old and new run together, so contracts accept both; canary with a metric; rollback in minutes |
| 9 | How do you know that it works? | One user-level indicator with a target, then the alert, then the trace that explains it |
| 10 | How do you page through a changing list? | Cursor on a stable unique order; offset repeats or skips; cost: no jump to page 37 |
| 11 | How do you secure it? | Who must not see what; check on the server per object; short sessions; what a stolen token allows |
| 12 | What would you do differently with more time? | The riskiest untested assumption, how to test it in a week, and what a bad result would change |

Number 12 is asked in almost every interview, and it is your chance to criticize your own design. Prepare it during
step 5.

::: info 📌 Corkboard
"What if a gateway with 12,000 connections dies?" *Claim:* no edit is lost, and clients are back within seconds.
*Mechanism:* ops are already in PostgreSQL, because the server stores them before acknowledging. Each client reconnects
after a random delay of up to 10 seconds and sends its last `seq`; the new gateway replays the gap. Spread over 10
seconds, that is 1,200 reconnects per second on the 9 other gateways, or about 130 each. *Cost:* some users see changes up
to 10 seconds late. *Alternative:* reconnect at once, and risk pushing the other gateways over.
:::

## Choosing

How to answer when you are not sure:

| Response | Choose it when | Avoid it when |
| --- | --- | --- |
| Full four-part answer | It is the core risk | Three other questions are waiting |
| One-sentence standard solution | The topic is severe but common | The interviewer asks again |
| "I would measure X" | A fact decides, and you name the test | It is used to escape a decision |
| "I do not know, I would assume…" | You are outside your experience | You could derive it from the numbers |
| Change the design | A new fact breaks an assumption | You only feel pressure |

## ▶ Walkthrough

<SequencePlayer
  title="One challenge, answered in four parts"
  :actors="[
    { id: 'r', label: 'Reviewer', icon: '🧐' },
    { id: 'y', label: 'You', icon: '🧑‍💻' },
    { id: 'gw', label: 'Gateway', icon: '📡' },
    { id: 'db', label: 'Ops log', icon: '🐘' },
  ]"
  :steps="[
    { from: 'r', to: 'y', label: 'If a gateway dies?', say: 'The question sounds small. It covers data loss, reconnects and load at the same time.' },
    { from: 'y', to: 'r', label: 'No edit is lost', kind: 'res', say: 'Claim first. The listener knows where the answer is going.' },
    { from: 'gw', to: 'db', label: 'crash after storing', kind: 'error', say: 'Mechanism. The operation was stored before it was acknowledged, so the crash cannot lose it.' },
    { from: 'db', to: 'gw', label: 'replay after seq 812', kind: 'res', say: 'Clients reconnect to another gateway with the last sequence number they applied, and receive the rest.' },
    { from: 'r', to: 'y', label: '12,000 at once?', kind: 'error', say: 'The reviewer climbs one rung. A correct mechanism can still fail from load.' },
    { from: 'y', to: 'r', label: '1,200/s with jitter', kind: 'res', say: 'You answer with a number. A random delay of up to ten seconds spreads the reconnects.' },
    { from: 'y', to: 'r', label: 'cost: up to 10 s late', say: 'You name the cost before being asked. Some people see changes later than usual.' },
    { from: 'r', to: 'y', label: 'Too slow for meetings', say: 'This is a difference in weighting, not in facts.' },
    { from: 'y', to: 'r', label: '3 s: 4,000/s, tested?', kind: 'res', say: 'You move the threshold and state what it requires. Four thousand per second over nine gateways is about 440 each, which needs a load test.' },
    { label: 'agreed: test, then set the delay', over: ['r', 'y'], say: 'The disagreement ends in an experiment with a number to beat.' },
  ]"
/>

## Common pitfalls

::: warning Answering a different question
Under pressure people give the answer they prepared. Repeat the question in five words first. It costs two seconds and
prevents three wasted minutes.
:::

::: warning Depth without a map
Ten minutes into a detail, listeners have lost the system. Open and close each deep dive with one sentence that places
it in the diagram.
:::

::: warning Solving every "what if"
Some scenarios are not worth handling. "If two regions fail in the same hour we are down, and I accept that, because
the promise is 99.9%" is a complete answer.
:::

::: warning Defending a choice because it is yours
If you hear yourself collecting reasons after the decision, stop. Ask what evidence would change your mind. If nothing
would, it is a preference.
:::

## Quiz

<Quiz :questions="[
  { q: 'You are designing ticket sales and have time for one deep dive. Which part do you choose?', options: ['Sign-in, since every buyer has to pass it', 'Rendering of the event list on phones', 'The seat hold that expires during payment', 'The email that confirms the purchase'], answer: 2, explain: 'It is both severe and specific to the problem. Sign-in is severe but has a standard solution.' },
  { q: 'What is missing from this answer? We cache the profile in Redis for 60 seconds, with the user id as key, so most reads skip the database.', options: ['The claim', 'The cost and an alternative', 'The mechanism', 'The technology that is used'], answer: 1, explain: 'It never says that profiles can be a minute old after an edit, or why that is acceptable.' },
  { q: 'Asked what happens at 10 times the traffic, what do you say first?', options: ['Which resource runs out first, with a number', 'That the services scale out automatically', 'That the system would move to microservices', 'That this is unlikely in the first year'], answer: 0, explain: 'The order in which limits are reached is the useful information. The rest postpones the question.' },
  { q: 'A reviewer says: I would not use a queue here. What is the best reply?', options: ['Queues are the standard solution for this', 'Fine, then we can remove it from the design', 'We can put it to a vote at the end', 'What do you see breaking if we do?'], answer: 3, explain: 'It turns an opinion into a scenario. Only then can you tell a missing fact from a different weighting.' },
  { q: 'A dependency now answers in 5 s and not in 50 ms, at 200 requests per second. Why is that so dangerous?', options: ['The responses become too large to be cached', '1,000 requests are in progress, not 10', 'Clients lose their sessions while waiting', 'The database must repeat each transaction'], answer: 1, explain: 'By the law of Little, 200 × 0.05 = 10 and 200 × 5 = 1,000. Connections and memory run out in callers that are otherwise healthy.' },
]" />

## Key takeaways

- Go deep where failure is **severe and specific** to the problem.
- Answer in four parts: **claim, mechanism, cost, alternative**.
- Climb the ladder yourself: more load, slow dependency, failure, new requirement.
- Calculate aloud, round early, and compare each number with a limit.
- Sort disagreement into a new fact, a different weighting or a misunderstanding.
- Some risks are accepted, not solved. Say which.
