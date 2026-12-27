# Lab: timed design drills

> Design something under a clock, score it against a rubric you could not see, and find out which step of the method
> costs you the most points.

## Goal

By the end of this lab you will have:

- completed at least two full designs, out loud, inside a time plan;
- scored them against rubrics that ask for evidence and not for keywords;
- compared your answers with three worked ones;
- run one drill with a colleague, using a protocol that produces useful feedback.

<LabLink lab="14-design-drills" />

You need paper or a whiteboard, and something to record your voice. The tool provides prompts, a time plan, rubrics and
scores. It cannot judge you. That is your job, and learning to do it honestly is half of the exercise.

## Step 1: look at the drills

```bash
cd labs/14-design-drills
npm test
npm run dev
```

```
frontend
  autocomplete      45 min   Search autocomplete
  feed-ui           45 min   News feed UI
  design-system     45 min   Design system for 30 teams
  collab-editor     60 min   Collaborative document editor
  live-dashboard    45 min   Live operations dashboard
  image-gallery     30 min   Image gallery with uploads
  form-builder      45 min   Form builder

full-stack
  url-shortener     45 min   URL shortener
  news-feed         45 min   News feed backend
  chat              60 min   Team chat
  notifications     45 min   Notification system
  ticket-booking    60 min   Ticket booking
  video-streaming   60 min   Video streaming
  ai-assistant      45 min   AI assistant over company documents

start <id> [--minutes 30] [--timer]   prompt and time plan
rubric <id>                           reveal facts, criteria and follow-ups
score <id> 3,2,1,...                  one score per criterion, 0 to 3
random [--track frontend] [--seed 7]  pick one for me
```

Several drills match case studies in modules [11](/modules/11-frontend-cases/) and [12](/modules/12-fullstack-cases/).
Do the drill **before** you read or reread the case. The other way round you practice memory.

## Step 2: run one

```bash
npm run dev -- start autocomplete
```

```
Search autocomplete (frontend, 45 minutes)

  "Design the search box of a large shop. Suggestions appear while the user types."

  00:00  1. Clarify scope                        6 min
  06:00  2. Set the numbers                      3 min
  09:00  3. Define the contract                  9 min
  18:00  4. Draw the simplest system that works  8 min
  26:00  5. Find what breaks first               5 min
  31:00  6. Deepen one or two parts              11 min
  42:00  7. State trade-offs and next steps      3 min
  45:00  stop

The prompt is vague on purpose. Write down your questions and assumptions, then run: rubric autocomplete
```

Add `--timer` for a live clock that announces each phase and its last minute (Ctrl+C stops it), or `--minutes 30` for
a shorter session; the plan is scaled. If your shell swallows the flags, call `node src/main.ts start autocomplete
--timer` directly.

Rules that make it worth the time:

1. **Speak**, even alone. Thinking silently is a different skill.
2. Nobody answers your questions, so **ask them, write down an assumption, and go on**.
3. When a phase ends, move on, even in the middle of a sentence. In the first runs this will hurt.
4. Do not open the rubric before the end.

## Step 3: reveal the rubric and score yourself

```bash
npm run dev -- rubric chat
```

You see the facts that an interviewer would have given you, then one entry per criterion with a strong and a weak
version. The scale is the same everywhere:

| Score | Means | Test |
| --- | --- | --- |
| 0 | Missing | You did not say it. "I thought of it" is 0. |
| 1 | Mentioned | The right word, no mechanism |
| 2 | Explained | A mechanism that works for *this* problem |
| 3 | Defended | Mechanism, a number, its cost and a rejected alternative |

Then score it, one number per criterion, in the order shown:

```bash
npm run dev -- score chat 3,2,2,3,1,2,2
```

```
Team chat: 68/100
Solid. Turn the explained parts into defended ones.

  ●●●  Scope (weight 10)
  ●●○  Numbers (weight 10)
  ●●○  Contract (weight 20)
  ●●●  Simplest system (weight 15)
  ●○○  Reconnect and gaps (weight 20)
  ●●○  Large channels or unread counts (weight 15)
  ●●○  Trade-offs (weight 10)

Practice next
  - Reconnect and gaps (−13): Detects a gap by sequence, fetches the missing range and spreads reconnects with jitter.
  - Contract (−7): Client-generated message id, per-channel sequence, fetch-after-sequence and read markers.
```

By hand: weights 10, 10, 20, 15, 20, 15, 10 times the scores is 30 + 20 + 40 + 45 + 20 + 30 + 20 = 205 of 300, or 68.

## Read the results

- **The gaps matter more than the total.** The tool sorts them by lost points, so a 2 on a heavy criterion can rank
  above a 1 on a light one.
- **Look for a pattern over several drills.** If step 5 is low each time, the problem is not chat. You stop when the
  happy path works.
- **A total of 90 in the first week usually means generous scoring.** Listen to the recording and look for the number
  and the cost. No number and no cost means 2 at most.

The bands (80, 60, 40) and the weights are this course's judgement. They do not predict what a company will decide.

## Three worked rubrics

Each one shows what a 3 sounds like. They are examples of depth, not the only right answers.

### Worked example 1: search autocomplete (frontend)

| Criterion | An answer that earns a 3 |
| --- | --- |
| **Scope** (10) | "Suggestions are shared by all users of a locale. Recent searches are personal and stay in the browser, so they never touch a shared cache. Minimum two characters. Images in the list are out." |
| **Numbers** (10) | "2 M × 5 × 6 = 60 M keystrokes a day, about 700 per second, 3,500 at a peak factor of 5. If a CDN answers 80%, which I would have to verify, 700 per second reach the origin at peak." |
| **Contract** (15) | "`GET /suggest?q=run&locale=de&limit=8`, with `q` trimmed and lower-cased so that it caches well. The response repeats `q`. Each item has `id`, `text`, `type`. `Cache-Control: public, max-age=300`, because a new product may appear five minutes late." |
| **Data flow and state** (15) | "Four pieces: input text, results by query, highlighted id, open or closed. Results live in a small map by query, so deleting a character shows the old answer at once. The highlight is an id and not an index, because the list changes under it." |
| **Races and slow networks** (20) | "The answer to `ru` can arrive after the answer to `run`. I abort the old request, and I also check that the response's `q` equals the current input, because an abort can come too late. Debounce does not fix this, it only makes it rarer. Previous results stay visible while loading. After 1 second without an answer, Enter still searches." |
| **Accessibility** (20) | "Combobox pattern. Focus stays in the input, `aria-activedescendant` points to the option, arrows move, Enter selects, Escape closes. A polite live region says '8 suggestions', after typing pauses. I would test with two screen readers, since support differs." |
| **Trade-offs** (10) | "A debounce of 150 ms delays each answer by 150 ms. With a gap of 200 ms between keys it removes almost nothing, because each pause is long enough to fire. So I would measure real typing gaps first. With an 80% cache hit rate, sending every key may be the better product." |

Notice the last row. The usual reflex, "add debounce", was tested against a number and did not survive.

### Worked example 2: team chat (full stack)

| Criterion | An answer that earns a 3 |
| --- | --- |
| **Scope** (10) | "Channels up to 10,000 members, history kept, several devices per user. Order per channel, not globally. A message that shows as sent is never lost. Calls and search are out." |
| **Numbers** (10) | "200 M messages a day, 2,300 per second, 9,300 at a factor of 4. But 1 M connections: at 12,000 per gateway that is 84 machines, while the message rate alone would need far fewer. The gateways are their own tier." |
| **Contract** (20) | "`POST /channels/:id/messages` with a `clientId` made in the browser. The server returns `seq`, gap-free per channel. `GET …/messages?after=812` fills holes. Read state is one number per user and channel: `lastReadSeq`." |
| **Simplest system** (15) | "API, one database, one gateway tier, pub/sub between them. Store first, then acknowledge, then publish. If the publish is lost, the next message reveals the gap." |
| **Reconnect and gaps** (20) | "The client knows its last `seq`. If 815 arrives after 812, it fetches 813 and 814 before showing 815. After a gateway failure, 12,000 clients return with a random delay of up to 10 seconds: 1,200 per second. Without the delay, all of them would arrive in the same second." |
| **Large channels or unread counts** (15) | "I choose unread counts. The naive way increments a counter for each member: 10,000 writes for one message. I store `lastReadSeq` and calculate `channel.lastSeq − lastReadSeq` when it is read. Cost: a deleted message is still counted, unless I correct for it. I accept that." |
| **Trade-offs** (10) | "Delivery is at least once, and clients remove duplicates by `clientId`. Presence may be 30 seconds wrong, because exact presence would cost more messages than the chat itself. I would check that claim with numbers before building presence." |

### Worked example 3: ticket booking (full stack)

| Criterion | An answer that earns a 3 |
| --- | --- |
| **Scope** (10) | "One rule may never break: a seat has at most one buyer. A hold lasts 8 minutes. Resale and refunds are out. I need to know whether 'fair' means first come, or a lottery." |
| **Numbers** (10) | "20,000 seats and 500,000 people: 25 per seat, and most must leave without a ticket. Storage is trivial. The arrival rate is over 8,000 per second in the first minute, before anyone reloads." |
| **Contract** (15) | "`POST /holds { seatIds, clientKey }` returns `holdId` and `expiresAt`, or 409 with the seats that are gone. `POST /orders { holdId }` starts the payment. Both can be repeated safely. The UI counts down to the server's `expiresAt`, corrected for the clock difference." |
| **Simplest system** (15) | "One relational database decides. `UPDATE seats SET hold_id = :h, hold_until = now() + interval '8 minutes' WHERE id = :s AND sold = false AND (hold_until IS NULL OR hold_until < now())`. One row changed means that you have the seat. No distributed lock, and no cleanup job is needed for correctness." |
| **The rush** (20) | "A waiting room in front, served from the edge. I keep about 5,000 shoppers inside. If each stays 4 minutes, I can admit 5,000 ÷ 240 ≈ 21 per second. If orders average 2 seats and half of the shoppers buy, 20,000 shoppers are needed: about 16 minutes. The seat map may be 2 seconds old, because the hold decides, not the map." |
| **Hold, pay, expire** (20) | "The payment takes 30 seconds and starts at 7:50. I extend the hold once when payment starts. If the confirmation still arrives late, I try to take the seat again with the same conditional update. If it is gone, I refund automatically and say so. No transaction is open while the provider works." |
| **Trade-offs** (10) | "Shorter holds sell faster, but people with a slow bank lose their seats. I would start with 8 minutes and look at the share of holds that expire. The waiting room costs goodwill, and it is honest: a number in a queue beats an error page." |

## Self and peer review protocol

### Alone (75 minutes for a 45-minute drill)

1. Run the drill, and record it.
2. Wait ten minutes. Then score from the **recording**, not from memory. For each 2 or 3, write down the sentence that
   earned it. If there is no such sentence, lower the score.
3. Take the two gaps that the tool names. Say an improved version of each aloud, in under a minute.
4. Repeat the same drill after about a week. The second attempt shows what stayed.

### With a colleague (75 minutes)

| Minutes | Candidate | Interviewer |
| --- | --- | --- |
| 0–5 | Sets up the board | Reads the rubric, does not show it |
| 5–50 | Designs, leads | Gives facts only when asked, interrupts once, uses one follow-up |
| 50–55 | Scores alone | Scores alone |
| 55–70 | Compares | Compares, discusses only differences of 2 or more |
| 70–75 | Names one thing to practice | Names one thing to keep |

Rules for feedback: quote what was said and say what it caused. "You said 'we cache it' at minute 20, and I did not know
for how long" helps. "Be more confident" does not. Then change roles. Interviewers learn at least as much, because they
hear how a missing number sounds from outside.

## Exercises

### 1. Write a drill for a system you know

Choose something from your own work, and add it to the data. Then give it to a colleague.

::: details Solution
Add an object to `src/drills-frontend.ts` or `src/drills-full-stack.ts` and run `npm test`. The tests check that weights
add up to 100, that steps 1 to 7 appear in order, and that there are at least three facts and three follow-ups. The
difficult part is the `strong` line. "Handles errors well" is a virtue. "Detects a gap by sequence and fetches the
missing range" is evidence that two people would score alike.
:::

### 2. Find the disagreements

Write a function that takes your scores and those of a peer, and lists only the criteria worth discussing.

::: details Solution
```ts
import type { Drill } from './types.ts'

export function disagreements(drill: Drill, a: number[], b: number[]) {
  return drill.rubric.flatMap((criterion, i) => {
    const pair = [a[i] ?? 0, b[i] ?? 0] as const
    return Math.abs(pair[0] - pair[1]) >= 2 ? [{ name: criterion.name, self: pair[0], peer: pair[1] }] : []
  })
}
```

For chat with `[3,2,2,3,3,2,2]` and `[2,2,2,3,1,2,1]` it returns only "Reconnect and gaps", 3 against 1. That is the
usual pattern: you knew the mechanism, and you did not say it.
:::

### 3. Reweight for your target role

Copy a rubric and move 15 points to what the role is hired for. Score the same attempt with both versions.

::: details Solution
For a UI platform role, move weight to accessibility and rendering. For a full-stack role, to failure and contract. If
the total changes by more than 10 points, your profile is uneven, and you know which drills to choose next.
:::

### 4. The same drill in 20 minutes

Run a drill that you have already done with `--minutes 20`. What do you leave out?

::: details Solution
Good candidates for cutting: the second user action, exact arithmetic, a second deep dive. Bad ones: the contract and the
closing trade-offs. If you cannot finish step 4 by minute 12, your simplest system is not simple enough yet.
:::

## Stretch goals

- Store results in a JSON file and print the average per step over time.
- Add a `followup <id> --seed 3` command that asks one random "what if" question with a 60-second limit.
- Run the Corkboard design as a drill, and compare it with [the capstone](/modules/15-capstone/01-design).

## What you practiced

- Working through all seven steps under time pressure, and finishing.
- Separating **mentioned** from **explained** from **defended**.
- Judging designs by evidence, your own included.
- Giving and receiving feedback that changes the next attempt.
