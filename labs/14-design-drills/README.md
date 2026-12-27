# Lab 14 · Timed design drills

Terse version of the [lab page](../../docs/modules/14-interviews-reviews/lab.md), which also has three worked
rubrics and the review protocol.

## Goal

Practice whole designs under a clock, score them against a rubric you could not see while designing, and find
out which step of the seven-step method costs you the most points.

## Run it

Node 24 or newer, after one `npm install` in the course root.

```bash
npm run dev                                   # list the 14 drills
npm run dev -- start chat                     # prompt and time plan
npm run dev -- start chat --minutes 30 --timer  # live timer, Ctrl+C stops it
npm run dev -- rubric chat                    # reveal it AFTER you designed
npm run dev -- score chat 3,2,2,3,1,2,2       # one score per criterion, 0 to 3
npm run dev -- random --track frontend        # the same drill all day; --seed 7 to choose
npm test
npm run typecheck
```

Real output of `npm run dev -- score chat 3,2,2,3,1,2,2`:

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

## Code tour

| File | What it holds |
| --- | --- |
| `src/types.ts` | `Drill` and `Criterion`: the shape of a rubric |
| `src/drills-frontend.ts`, `src/drills-full-stack.ts` | Seven drills each, as typed data |
| `src/phases.ts` | Scales the 45-minute plan to any length without losing a minute |
| `src/scoring.ts` | Weighted score, band, and the two gaps worth practicing |
| `src/cli.ts` | Commands; printing and sleeping are injected so tests run instantly |

## Exercises

### 1. Write a drill for a system you know

<details><summary>Solution</summary>

Add an object to one of the two data files. The tests check that the weights add up to 100, that steps 1 to 7
appear in order and that there are at least three facts and three follow-ups. The hard part is writing a
`strong` line that names evidence ("detects a gap by sequence") and not a virtue ("handles errors well").

</details>

### 2. Find reviewer disagreement

Given your scores and a peer's, list only the criteria worth discussing.

<details><summary>Solution</summary>

```ts
import type { Drill } from './types.ts'

/** Criteria on which two reviewers differ by two points or more: discuss these, skip the rest. */
export function disagreements(drill: Drill, a: number[], b: number[]) {
  return drill.rubric.flatMap((criterion, i) => {
    const pair = [a[i] ?? 0, b[i] ?? 0] as const
    return Math.abs(pair[0] - pair[1]) >= 2 ? [{ name: criterion.name, self: pair[0], peer: pair[1] }] : []
  })
}
```

For chat with `[3,2,2,3,3,2,2]` and `[2,2,2,3,1,2,1]` it returns only "Reconnect and gaps", 3 against 1.

</details>

### 3. Reweight a rubric for your target role

<details><summary>Solution</summary>

Copy a rubric and move 15 points towards what the role is hired for: accessibility and rendering for a UI
platform role, failure and data for a full-stack role. Score the same attempt with both. If the result moves by
more than 10 points, your profile is uneven, and the drill told you where.

</details>

## Troubleshooting

| Symptom | Cause |
| --- | --- |
| `chat has 7 criteria, got 3 scores` | One score per criterion, in the order printed by `rubric` |
| `--timer` does nothing | Put `--` after `npm run dev`, or call `node src/main.ts start chat --timer` |
| `ERR_UNKNOWN_FILE_EXTENSION` for `.ts` | Node is older than 24 |
