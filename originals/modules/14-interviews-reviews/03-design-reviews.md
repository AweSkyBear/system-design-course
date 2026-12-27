# Design docs & reviews at work

> After this lesson you can decide when a design doc is worth writing, run a review that ends in a decision, and
> review other people's designs with questions that find real problems.

## Why it matters

You find out about the new notifications API in the sprint in which you should build against it. It returns
unread counts that take a separate request per item, and it has no way to mark things as read in bulk. The backend
team is polite but clear: the design was approved three weeks ago. Was there a review? Yes, with five backend
developers.

No one kept you out on purpose. There was no document you could have seen, or you saw the title and assumed it did
not concern you. Design reviews are where decisions are still cheap. This lesson is about making them work, and about
being in them.

## When a design doc is worth it

Writing costs a day or two. It pays off when being wrong costs more. Write one if **two or more** of these are true:

- Another team must build against it or operate it.
- It contains a one-way door: stored data, a public contract, ownership.
- It takes more than about two weeks to build.
- Reasonable colleagues would choose differently.
- It touches money, personal data or permissions.

Otherwise a clear pull request, or a single [ADR](/modules/01-method/05-diagrams-adrs), is enough. And if you do not
know enough to write, build a prototype first with a fixed time limit, and write afterwards.

## Structure and size

The one-page template from module 01 is the core. For a review, add the parts that reviewers act on:

| Section | Length | Reader's question |
| --- | --- | --- |
| Summary: problem, proposal, decision needed | 5 lines | Do I need to read this? |
| Scope, non-goals, numbers | ½ page | Are we solving the same problem? |
| Contract | ½–1 page | What must I build against? |
| Design: one container and one sequence diagram | 1 page | How does it work? |
| Failure, security, rollout, rollback | ½–1 page | What happens on a bad day? |
| Alternatives with reasons | ½ page | Why not the obvious thing? |
| Open questions, each with an owner | A few lines | Where do you need me? |

Aim for three to five pages. Beyond that, people skim, and a skimmed document produces comments about names. Put
benchmarks and full schemas in an appendix.

The most important sentence is the third line of the summary: **"I need a decision on X by Thursday, from Y."**
Without it, readers assume that you are informing them.

Write the *alternatives* honestly. If every alternative is obviously silly, reviewers will notice that you left out
the serious one.

## Running a review

### Roles

| Role | Does | Common mistake |
| --- | --- | --- |
| Author | Writes, answers, updates the document | Presents slides and leaves no time for questions |
| Decider (one person) | Decides when there is no agreement | Is not named, so nobody decides |
| Reviewers (3 to 6) | Read before, find risks | Invited for politeness |
| Facilitator | Watches time and scope, brings in quiet people | Is also the author |
| Note taker | Records decisions and owners | Writes a transcript |

Choose reviewers by the question "who will be surprised by this in three months?" That list always includes one client
developer, someone who operates the system, and whoever owns the data.

### A 45-minute format

1. **Before:** share the document two working days earlier. Collect comments in it. Resolve the small ones in writing.
2. **0–10: silent reading.** Some people have not read it. Accept this and make time. Everyone then starts with the
   same facts.
3. **10–15:** the author names the two or three questions that need discussion. No presentation.
4. **15–38:** discuss only these, the riskiest first.
5. **38–45:** the decider sums up. The notes say what was decided, what is open, who owns it, and until when.

If all comments were resolved in writing, cancel the meeting. That is a success.

### The decisions log

A few lines at the end of the document:

```md
| Date | Decision | By | Because |
| --- | --- | --- | --- |
| 05-12 | Unread count is part of the list response | Ana | avoids one request per item |
| 05-12 | Bulk mark-as-read by "up to id" | Ana | idempotent, one write |
| 05-12 | OPEN: retention, 90 days or 1 year? | Tom, by 05-19 | needs the legal team |
```

Three outcomes are possible: **approved**, **approved with changes**, or **not yet**, with the specific question that
must be answered. "Let us keep thinking about it" is not an outcome.

## Reviewing other people's designs

Read twice. In the first pass, only try to understand: could you explain it to someone else? In the second, look for
what is **missing**. The text shows what the author thought about. The risks are in what they did not.

### Questions that find problems

| Question | What it often uncovers |
| --- | --- |
| Walk me through one write, from click to disk. | Missing steps, unclear ownership |
| What does the user see if this arrow fails? | Error handling nobody designed |
| What if this message arrives twice, or late? | Missing idempotency, reliance on order |
| Which number would make you choose the other option? | A decision without a threshold |
| How do we get back if this goes wrong on day two? | A migration without rollback |
| What do we delete when this is done? | The old system that stays forever |
| Who is paged, and what do they do? | Operation without an owner |
| What is the largest X? | Skew, missing limits |

Ask real questions. "Have you considered using events?" is a suggestion in disguise. Say what you see: "If the email
service is slow, the save is slow too. Is that intended?"

Mark each comment with its weight: **blocking** (with the failure it would cause), **suggestion**, or **question**. An
author with 40 unweighted comments cannot tell which three matter.

### A checklist per area

Use it to find gaps, not as a form to fill in.

- **Client:** loading, empty, error and stale states; old clients; payload on a phone; keyboard and screen reader.
- **Contract:** ids, pagination, error format, idempotency, versioning, how a field is removed.
- **Data:** owner, access patterns, growth, retention, deletion, backfill.
- **Failure:** timeouts, retries with a limit, overload, what is lost.
- **Security:** who may do this, checked where; what is logged; untrusted input.
- **Operation:** one user-level indicator, alerts, flag, rollback, cost per month.
- **People:** who owns each part after launch, and what stops being maintained.

## The frontend perspective

You are often the only person in the room who sees the whole user journey. These findings typically come from frontend
reviewers:

- **Request count.** "To render this list we need 1 + 30 requests. Can the list include the author's name?"
- **States the API cannot express.** "Processing, failed and deleted all look like `null` to me."
- **Time.** "This is eventually consistent. After saving, the user returns to the list and does not find the item. Can
  the write return a version that I can wait for?"
- **Versions in the wild.** "Some tabs stay open for two weeks. They will keep sending the old format."
- **Error meaning.** "I need to know whether to retry, to ask the user, or to give up. A 500 for everything does not
  tell me."

Bring them as consequences for users, with numbers. "31 requests, which at 150 ms per round trip and six in parallel
is about 900 ms before the list is complete" starts a different conversation from "this API is annoying to use". (One
trip for the list, then ⌈30 ÷ 6⌉ = 5 more: 6 × 150 ms.)

::: tip 🌉 Frontend bridge
Consumer feedback on an API design is what you give on a component's props before the first release. You would not wait
until 40 screens use a component to mention that `onChange` returns the wrong thing. Ask for the contract section
early, and write a small fake against it. An hour of coding against a mock finds more than a day of reading.
:::

## Influence without authority

You can rarely order another team to change its design. What works:

- **Arrive early.** An hour of help on a draft beats ten comments on a finished document.
- **Offer work, not only objections.** "I can write the contract section and a mock server by Wednesday."
- **Speak in their goals.** The backend team cares about load: "one combined endpoint removes 30 requests per view."
- **Settle it beforehand.** Talk to the person most likely to object before the meeting. Surprises create opponents.
- **Give credit in public.** People remember who made their design better, and invite them again.

### Disagree and commit

At some point the decider decides, perhaps against you. Then do three things. State your disagreement once, clearly, in
writing, with the outcome you expect: "I expect support tickets about missing items within a month." Ask for a signal
that would reopen the question. Then help to make the decision succeed, also when you talk to your own team.

There is a limit. If the risk is to security, privacy or someone's safety, escalate openly. That is not disloyal. It is
what the process is for.

::: info 📌 Corkboard
In the review of the offline design, a frontend reviewer asked: "What does someone see who returns after three days,
when colleagues have changed the same notes?" The document said "last writer wins". Correct, and invisible: the user's
older edits would arrive with a newer `seq` and quietly overwrite three days of work. The rule stayed, but the review
added a requirement: after a long absence, the client shows which notes its queued edits changed. The question took
fifteen seconds. (This is an illustration, consistent with the [offline
design](/modules/03-client-data/04-offline-sync).)
:::

## Choosing

| Format | Choose it when | Avoid it when |
| --- | --- | --- |
| Pull request description | One team, reversible | A contract with others changes |
| Asynchronous comments on a document | Different time zones, few open questions | Comment threads pass five replies: talk |
| 45-minute review with silent reading | Several teams, real disagreement | The document is not ready |
| Pairing on the design | The problem is unclear, two people have the knowledge | Others will feel left out of the result |
| Architecture board | Regulated environments, shared platforms | It becomes a queue for small decisions |

## ▶ Walkthrough

<SequencePlayer
  title="A review that ends in a decision"
  :actors="[
    { id: 'a', label: 'Author', icon: '🖥️' },
    { id: 'd', label: 'Document', icon: '📄' },
    { id: 'f', label: 'You (client)', icon: '🧑‍💻' },
    { id: 'z', label: 'Decider', icon: '🧭' },
  ]"
  :steps="[
    { from: 'a', to: 'd', label: 'draft: contract first', say: 'The author shares three pages, and asks for a decision by Thursday.' },
    { from: 'd', to: 'f', label: 'two days to read', kind: 'event', say: 'You are on the list, because the author asked who would be surprised later.' },
    { from: 'f', to: 'd', label: 'fake client in 1 h', say: 'You write a small client against the proposed contract. The problem appears at once.' },
    { from: 'f', to: 'd', label: 'blocking: 31 requests', kind: 'error', say: 'Your comment names the consequence. Thirty one requests, about nine hundred milliseconds on a phone.' },
    { from: 'a', to: 'd', label: 'embed authors', say: 'The author agrees and changes the contract in writing. No meeting was needed for that.' },
    { from: 'f', to: 'a', label: 'Read state: when?', say: 'One question is left for the meeting. How soon must another device show that a message was read?' },
    { from: 'a', to: 'f', label: 'I prefer 1 min', kind: 'res', say: 'You would have chosen five seconds. The two of you weigh cost and polish differently.' },
    { from: 'z', to: 'd', label: 'decided: 1 min', say: 'The decider chooses one minute, writes down why, and adds a signal: complaints about unread badges.' },
    { from: 'f', to: 'd', label: 'disagree, commit', say: 'You record your concern in one line, and then you build it as decided.' },
  ]"
/>

## Common pitfalls

::: warning Reviewing the document and not the design
Comments on wording feel productive. Limit yourself: first the three largest risks, then nothing else until they are
answered.
:::

::: warning Approval as a formality
If no review in six months has changed a design, the reviews come too late. Move them to the draft stage.
:::

::: warning Showing how clever you are
A review in which the author loses face is the last one they ask for. Criticise the design, ask before you claim, and
say what is good and should stay.
:::

::: warning Everyone is a reviewer
With twelve reviewers, each assumes that another one has checked the hard part. Three to six people, each with a
named area, find more.
:::

## Quiz

<Quiz :questions="[
  { q: 'Which change needs a design doc the most?', options: ['A new events API that two other teams consume', 'A three-week refactoring inside one module', 'A new chart library behind an existing wrapper', 'A faster query without changes to the response'], answer: 0, explain: 'A shared contract with other teams is hard to reverse. The others stay inside one team or can be undone.' },
  { q: 'Which review comment is the most useful?', options: ['Have you thought about using event sourcing?', 'This will not scale and should be reconsidered', 'If email is slow, the save blocks. Intended?', 'We did this differently in my previous team'], answer: 2, explain: 'It names a concrete path and its consequence, and leaves room for an answer.' },
  { q: 'Half of the invited people have not read the document. What do you do?', options: ['Cancel, and tell them to come prepared', 'Start with ten minutes of silent reading', 'Let the author present all of the sections', 'Go on with those who have read it'], answer: 1, explain: 'Reading in the meeting gives everyone the same facts in ten minutes. A presentation takes longer and hides gaps.' },
  { q: 'The decider chose the option that you argued against. What is professional?', options: ['Carry on, and mention the risk at each chance', 'Build your option as well, in case theirs fails', 'Say nothing, so that the team stays in harmony', 'Record the expected risk once, then support it'], answer: 3, explain: 'Written once with an expected signal, your concern can be checked later. After that, the decision deserves a fair chance.' },
  { q: 'As the only client developer in a review, where do you look first?', options: ['Whether the services are cut correctly', 'Whether the contract can express each UI state', 'Whether the queue technology is a good choice', 'Whether the diagram uses standard notation'], answer: 1, explain: 'Others will check services and queues. States such as processing, failed and stale are often missed, and they are in the contract.' },
]" />

## Key takeaways

- Write a design doc when being wrong costs more than two days. Say which decision you need, from whom, by when.
- Name **one decider**, invite three to six reviewers, and start with silent reading.
- Look for what is missing: failed arrows, duplicates, rollback, deletion, owners.
- Mark comments as blocking, suggestion or question.
- Your perspective is the user journey: request counts, missing states, staleness, old clients. Bring it with numbers.
- Disagree once in writing, name the signal, and then commit.
