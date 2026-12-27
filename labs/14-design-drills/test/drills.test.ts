import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { run } from '../src/cli.ts'
import type { Io } from '../src/cli.ts'
import { drills, findDrill } from '../src/drills.ts'
import { phasesFor } from '../src/phases.ts'
import { pick } from '../src/random.ts'
import { parseScores, score } from '../src/scoring.ts'

async function cli(...argv: string[]) {
  const lines: string[] = []
  let slept = 0
  const io: Io = {
    print: (line) => void lines.push(line),
    sleep: async (ms) => void (slept += ms),
    today: () => 1,
  }
  await run(argv, io)
  return { text: lines.join('\n'), minutes: slept / 60_000 }
}

describe('drill data', () => {
  it('has at least 12 drills with unique ids, and at least 5 per track', () => {
    assert.ok(drills.length >= 12)
    assert.equal(new Set(drills.map((d) => d.id)).size, drills.length)
    for (const track of ['frontend', 'full-stack']) assert.ok(drills.filter((d) => d.track === track).length >= 5)
  })
  for (const d of drills)
    it(`${d.id}: weights add up to 100 and every step is covered in order`, () => {
      assert.equal(d.rubric.reduce((sum, c) => sum + c.weight, 0), 100)
      assert.deepEqual(d.rubric.map((c) => c.step), [1, 2, 3, 4, 5, 6, 7])
      for (const c of d.rubric) assert.ok(c.name && c.strong && c.weak && c.strong !== c.weak)
      assert.ok(d.ifAsked.length >= 3 && d.followUps.length >= 3)
    })
})

describe('time plan', () => {
  it('always adds up to the session length', () => {
    for (const track of ['frontend', 'full-stack'] as const)
      for (let minutes = 15; minutes <= 90; minutes++) {
        const phases = phasesFor(minutes, track)
        assert.equal(phases.reduce((sum, p) => sum + p.minutes, 0), minutes)
        assert.ok(phases.every((p) => p.minutes >= 1))
      }
  })
  it('matches the 45-minute plan of the lessons', () => {
    assert.deepEqual(phasesFor(45, 'full-stack').map((p) => p.minutes), [5, 4, 8, 7, 6, 11, 4])
    assert.deepEqual(phasesFor(45, 'frontend').map((p) => p.start), [0, 6, 9, 18, 26, 31, 42])
  })
  it('rejects sessions that are too short or not whole minutes', () => {
    assert.throws(() => phasesFor(10, 'frontend'), RangeError)
    assert.throws(() => phasesFor(Number.NaN, 'frontend'), RangeError)
  })
})

describe('scoring', () => {
  const chat = findDrill('chat')

  it('goes from 0 to 100', () => {
    assert.equal(score(chat, [3, 3, 3, 3, 3, 3, 3]).percent, 100)
    assert.equal(score(chat, [0, 0, 0, 0, 0, 0, 0]).percent, 0)
  })
  it('weights criteria and names the most expensive gaps', () => {
    // weights 10 10 20 15 20 15 10 → (30 + 20 + 40 + 45 + 20 + 30 + 20) / 3 = 68.3
    const result = score(chat, [3, 2, 2, 3, 1, 2, 2])
    assert.equal(result.percent, 68)
    assert.deepEqual(result.practice.map((p) => p.criterion.name), ['Reconnect and gaps', 'Contract'])
  })
  it('rejects a wrong number of scores and values off the scale', () => {
    assert.throws(() => score(chat, [3, 3]), /7 criteria, got 2/)
    assert.throws(() => score(chat, [3, 3, 3, 3, 3, 3, 4]), /0 to 3/)
    assert.throws(() => score(chat, [3, 3, 3, 3, 3, 3, Number.NaN]), /0 to 3/)
  })
  it('accepts commas and spaces', () => {
    assert.deepEqual(parseScores(['3,2', '1', ' 0']), [3, 2, 1, 0])
  })
})

describe('cli', () => {
  it('lists every drill', async () => {
    const { text } = await cli()
    for (const d of drills) assert.ok(text.includes(d.id))
  })
  it('does not leak the rubric or the facts before you ask', async () => {
    const d = findDrill('news-feed')
    const { text } = await cli('start', d.id)
    assert.ok(text.includes(d.prompt))
    for (const hidden of [...d.ifAsked, ...d.rubric.map((c) => c.strong)]) assert.ok(!text.includes(hidden))
  })
  it('reveals everything with rubric', async () => {
    const d = findDrill('news-feed')
    const { text } = await cli('rubric', d.id)
    for (const part of [...d.ifAsked, ...d.followUps, ...d.rubric.map((c) => c.weak)]) assert.ok(text.includes(part))
  })
  it('runs the timer for exactly the session length', async () => {
    const { text, minutes } = await cli('start', 'chat', '--minutes', '30', '--timer')
    assert.equal(minutes, 30)
    assert.ok(text.endsWith('then open the rubric.'))
  })
  it('picks the same drill for the same seed and respects the track', async () => {
    assert.equal((await cli('random', '--seed', '7')).text, (await cli('random', '--seed', '7')).text)
    const seen = new Set(Array.from({ length: 200 }, (_, seed) => pick(drills, seed).id))
    assert.equal(seen.size, drills.length)
    assert.match((await cli('random', '--track', 'frontend', '--seed', '3')).text, /\(frontend/)
  })
  it('explains bad input', async () => {
    await assert.rejects(cli('start', 'nope'), /Unknown drill/)
    await assert.rejects(cli('dance'), /Unknown command/)
    await assert.rejects(cli('random', '--track', 'backend'), /frontend or full-stack/)
  })
})
