# The 45-minute interview

> After this lesson you can lead a system design interview for a frontend or full-stack role with a time plan, show
> the evidence interviewers look for at your level, and recover when you get stuck.

## Why it matters

Two candidates get the same prompt: "Design a news feed." The first knows more. They talk for 25 minutes about
virtualization, very well, and run out of time before mentioning how the feed loads page two. The second knows less
about virtualization, but scopes the problem, writes a contract, finds the weak point and explains one part
properly. The second one gets the offer.

This is not unfair. The interview samples how you handle an open problem with other people in the room, which is
the job. It is a skill apart from design knowledge, and practice improves it quickly.

## Three interviews with the same name

Ask the recruiter which one you are getting. The words "system design" cover all three.

| | Frontend | Full-stack | Backend |
| --- | --- | --- | --- |
| Typical prompt | Autocomplete, feed UI, editor, design system | Chat, ticketing, notifications with UI | URL shortener, rate limiter, feed fan-out |
| Core of the answer | State model, data flow, rendering, a11y, performance | The contract, and both of its sides | Data model, partitioning, throughput |
| Numbers that count | KB, DOM nodes, round trips, main-thread time | Requests, bytes, connections, plus one client budget | Requests, storage, replication |
| Often missed | Slow networks, races, accessibility | Spending all the time on one side | What the user sees on failure |
| Backend depth | Know what you need from it | Design it at container level | Mechanisms in detail |

The seven steps apply to all three. The time you give to each step changes.

## The plan, minute by minute

| Step | Full-stack | Frontend | Say something like |
| --- | --- | --- | --- |
| 1. Clarify scope | 0–5 | 0–6 | "I will cover reading and liking. Composing is out unless you want it." |
| 2. Set the numbers | 5–9 | 6–9 | "So reads dominate, and images are the heavy part." |
| 3. Define the contract | 9–17 | 9–18 | "Before boxes, here is the data that crosses the network." |
| 4. Draw the simplest system that works | 17–24 | 18–26 | "This would work for a small product. Then I will break it." |
| 5. Find what breaks first | 24–30 | 26–31 | "The first problem is memory after a few hundred posts." |
| 6. Deepen one or two parts | 30–41 | 31–42 | "I would go deep on scroll and virtualization. Fine with you?" |
| 7. State trade-offs and next steps | 41–45 | 42–45 | "What I gave up, and what I would measure first." |

Reality is messier: an interviewer will pull you into detail at minute 12. Follow them, answer, then return: "That
settles ordering. I still owe you the write path." Knowing where you are in the plan is what lets you be flexible.

In a 60-minute slot, assume that 10 to 15 minutes go to introductions and your questions.

### Opening questions

Two or three minutes, three to five questions, each of which could change the design:

1. Who uses it, and what are the two or three actions that matter?
2. How many users, and what is the largest single case (followers, rows, members)?
3. How fresh must data be, and what must never happen?
4. Which devices and networks? Offline? Accessibility level?
5. Where would you like me to spend the time: client, server or the contract?

The last one is underrated. It is what you would ask a colleague, and it often reveals what is being assessed. If
the answer is "you decide", state an assumption and move on.

### Driving

At senior level and above, you are expected to lead. That means announcing where you go next, deciding without
asking for permission on small things, and checking in at the turning points between steps. A good rhythm is one
check-in every five to eight minutes: "I will go on to the contract, unless you want to change the scope."

Leading is not talking without a break. If the interviewer has said nothing for eight minutes, stop and ask.

### Whiteboarding

Reserve areas before you start: scope and numbers at the top left, contract on the left, diagram in the middle,
"open and parked" at the bottom right. The parking area is valuable. "I will note rate limiting here" shows
awareness for the price of three seconds.

Draw boxes with roles ("feed API") and not products. Label the arrows. Never erase the simple version: add to it, so
that the evolution stays visible.

## What is assessed at each level

Companies word it differently, but the pattern is common.

| Signal | Mid-level | Senior | Staff and above |
| --- | --- | --- | --- |
| Scope | Accepts the prompt, asks some questions | Cuts the scope and says why | Questions the goal, links it to the business |
| Design | Works with hints | Works, complete, driven alone | Simplest option, with a path to the next stage |
| Depth | Uses the right parts | Explains mechanism and failure in one or two areas | Finds the risk nobody asked about |
| Trade-offs | Knows that they exist | Names cost and alternative | Gives thresholds, and what would change the decision |
| People | Answers questions | Takes feedback into the design | Considers teams, migration and operation |

Notice what is absent: the number of technologies named.

## An annotated excerpt

Prompt: "Design the home feed of a social product for the web." The candidate has reached step 3.

**Weak**

> **Candidate:** I would use GraphQL here, with Apollo. It has caching, and pagination is built in.
> **Interviewer:** How does pagination work?
> **Candidate:** You pass the page number and it returns the next page.
> **Interviewer:** What happens if new posts arrive in between?
> **Candidate:** Then... they would show up on the next page. We could also use WebSockets to make it real-time.

*What went wrong:* a tool came first and hid the decision. The interviewer pointed at the actual problem, that a list
that moves makes page numbers repeat items, and the candidate heard a request for more technology.

**Strong**

> **Candidate:** The list changes while people read it, so page numbers would repeat posts. If three posts arrive
> while I read page one, the last three of page one appear again on page two. I would use a cursor: the server
> returns an opaque token for the position after the last item.
> **Interviewer:** And the new posts?
> **Candidate:** They sit above the reader, so I would not insert them. It moves the content under their thumb. I
> would show "3 new posts" and let them choose. For the count, polling once a minute is enough.
> **Interviewer:** Why not push?
> **Candidate:** Nobody is harmed if the count is a minute late, and polling needs no connection state. If this were a
> live sports feed, I would change my mind.

*What went right:* problem, mechanism, user consequence, cost, threshold. No tool was named, and none was missed.

## Recovering when stuck

Everybody gets stuck. What matters is what you do in the next thirty seconds.

- **You do not know a component.** Describe what you need from it. "I need a store that keeps messages in order per
  channel and lets a consumer re-read them. I believe a log such as Kafka does that. I have not operated one."
- **You took a wrong turn.** Say so and price it. "This makes every like an update to 20 million rows. That does not
  work. I will go back to counting at read time." Corrections made aloud count in your favor.
- **Your mind is blank.** Return to the plan and read your scope list aloud. For each action ask: "what happens when
  this fails?" You will find something to say.
- **The interviewer keeps repeating a question.** You are missing a hint. Ask directly: "I think you see a problem
  with ordering here. Is that it?"
- **Time is short.** Skip to step 7. A complete design with a shallow part beats a deep one without an end.

## Backend-heavy prompts, honestly

You are a frontend developer and the prompt is "design a payment ledger". Three rules help.

**Do not bluff.** Interviewers find the edge of your knowledge within two questions, and an invented mechanism costs
more trust than a gap does. A useful form is: *what I know, what I would assume, how I would check*. "I have not
sharded a database. I assume the partition key must match the main query, so I would choose the account id. I would
verify it against the queries we list here."

**Reason from requirements and numbers.** They need no operational experience, and they are most of the design. That
30 payments per second fit in one database is arithmetic.

**Use your transferable knowledge.** Idempotency is the double-clicked submit button. A replica lag problem is a stale
query cache. Then contribute what others omit: what the customer sees during those 30 seconds of uncertainty.

::: tip 🌉 Frontend bridge
Treat the interview like a pairing session on an unfamiliar codebase. You think aloud, check your assumptions, say
"let me look at that again", and do not pretend. The interviewer is trying to imagine a year of design meetings with
you.
:::

::: info 📌 Corkboard
Corkboard makes a good rehearsal, because you know it by now. Try "design a collaborative board" in 45 minutes. A
strong answer reaches 1,160 ops per second and 100,000 connections by minute 9, has `POST /boards/:id/ops` with a
client-made op id by minute 17, and goes deep on reconnecting with `seq`. Compare it with the
[capstone design](/modules/15-capstone/01-design).
:::

## Choosing

Where to spend your deep-dive time:

| Go deep on | Choose it when | Avoid it when |
| --- | --- | --- |
| The riskiest requirement | Always the first candidate; it shows judgement | You cannot explain any mechanism for it |
| Your strongest area | It carries real risk in this problem | It is unrelated and you only want to be safe |
| What the interviewer hints at | They have asked about it twice | You have not finished a working design |
| A second, different area | You have at least six minutes left | It would leave step 7 without time |

## ▶ Walkthrough

<SequencePlayer
  title="Forty-five minutes, driven by the candidate"
  :actors="[
    { id: 'i', label: 'Interviewer', icon: '🧑‍🏫' },
    { id: 'c', label: 'Candidate', icon: '🧑‍💻' },
    { id: 'b', label: 'Whiteboard', icon: '🖊️' },
  ]"
  :steps="[
    { from: 'i', to: 'c', label: 'Design a news feed', say: 'The prompt is one vague sentence. The vagueness is part of the test.' },
    { from: 'c', to: 'i', label: 'Reading and liking only. OK?', say: 'Minute one. The candidate proposes a scope and does not wait to be given one.' },
    { from: 'c', to: 'b', label: 'scope, numbers, parked items', say: 'By minute nine the board shows three actions, two numbers and a list of things left out.' },
    { from: 'c', to: 'b', label: 'GET /feed?cursor=…', say: 'Next the contract. The cursor is explained by the problem it solves, not by its name.' },
    { from: 'i', to: 'c', label: 'What about a slow phone?', say: 'The interviewer interrupts at minute twenty. This is a hint about where to go deep.' },
    { from: 'c', to: 'i', label: 'Short answer, then back', kind: 'res', say: 'The candidate answers in one minute, notes it for the deep dive, and returns to the open diagram.' },
    { from: 'c', to: 'b', label: 'breaks first: memory, DOM', say: 'After the simple system is drawn, the candidate breaks it in public.' },
    { from: 'c', to: 'i', label: 'Go deep on scrolling?', say: 'A check-in at the turning point. The interviewer agrees, and eleven minutes go to one mechanism.' },
    { from: 'i', to: 'c', label: 'That breaks find-in-page', kind: 'error', say: 'A challenge. The candidate agrees that it is a real cost.' },
    { from: 'c', to: 'i', label: 'True. Then only above 200 posts', kind: 'res', say: 'The design changes, with a threshold. Taking a good objection on board is one of the strongest signals there is.' },
    { from: 'c', to: 'i', label: 'Gave up, would measure', say: 'The last three minutes list the costs and the first metric to watch. The candidate ends the interview, not the clock.' },
  ]"
/>

## Common pitfalls

::: warning Reciting a memorised solution
Prepared answers fall apart at the first changed requirement, and interviewers change one on purpose. Learn the
reasons in the case studies. The diagrams follow from them.
:::

::: warning Asking questions as a ritual
Asking for the number of users and never using the answer is worse than not asking. Every number you collect should
appear in a sentence with "so".
:::

::: warning Going deep before the design is complete
Until step 4 is on the board, keep each answer under a minute and park the rest. An excellent detail in an
incomplete design cannot be scored well.
:::

::: warning Leaving out the user
In frontend and full-stack interviews, loading, empty, error, offline and keyboard use are design content. Mention
them where they happen, not as a list at the end.
:::

## Quiz

<Quiz :questions="[
  { q: 'At minute 14 the interviewer asks how you would virtualize the list. The diagram is not drawn yet. What do you do?', options: ['Answer fully now, since the question shows interest', 'Say that it is out of scope for this session', 'Answer in a minute, park the rest, and go on', 'Ask to postpone all questions until the end'], answer: 2, explain: 'You respect the hint and keep the design on track. Say when you will return to it.' },
  { q: 'You are asked about a database technology you have never used. What is the strongest reply?', options: ['State what you need, what you assume, and how to check', 'Describe it with confidence, based on similar tools', 'Say that you do not know and wait for a new question', 'Move the conversation back to the frontend at once'], answer: 0, explain: 'Requirements and honest assumptions show reasoning. Bluffing is found out quickly, and silence shows nothing.' },
  { q: 'What usually separates a senior from a mid-level answer?', options: ['More components in the final diagram', 'A larger number of known technologies', 'Faster drawing and more detailed boxes', 'Driving alone, with costs and alternatives'], answer: 3, explain: 'Senior candidates lead the session and name what each choice costs. Extra boxes without reasons count against you.' },
  { q: 'You notice that your design writes to 20 million rows for each like. What now?', options: ['Continue, and hope that it is not noticed', 'Say it aloud, explain the cost, and change it', 'Defend it, since changing looks insecure', 'Add a queue so that the writes happen later'], answer: 1, explain: 'Finding your own mistake is step 5 at work. A queue would delay the 20 million writes but not remove them.' },
  { q: 'Six minutes remain and only half of the deep dive is done. What is the best use of the time?', options: ['Finish the deep dive in full detail', 'Start a second deep dive to show breadth', 'Close it in a sentence and do step 7', 'Ask the interviewer for more time'], answer: 2, explain: 'Trade-offs and next steps carry much of the signal at senior level. Summarize what remains and finish.' },
]" />

## Key takeaways

- Find out which of the three interviews it is, then move the time between the same seven steps.
- Finish a simple, complete design by about minute 25. Go deep afterwards.
- Lead: announce, decide, check in every five to eight minutes.
- Strong answers contain a problem, a mechanism, a cost and a threshold. Tools are optional.
- Correct yourself aloud, and never bluff about the backend.
- Reserve the last three or four minutes for trade-offs.
