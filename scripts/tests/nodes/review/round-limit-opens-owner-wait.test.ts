import { describe, expect, it } from 'vitest'
import { LIMIT_CHOICES, limitChoiceLine, limitWaitOf } from '../../../nodes/review/limit-choice.js'

const PR = 2724
const CARD = PR + 100
const LIMIT_LINE = `PR #${PR} reached the review round limit (D-104).`
const REPEAT_LINE = `Review stopped on a repeat: every finding of this round on PR #${PR} repeats an earlier round.`
const STOP = { cardId: CARD, pr: PR, line: LIMIT_LINE }

describe('the review round limit', () => {
  it.each([
    ['with no re-cut outcome', null],
    ['when the re-cut ended in its own owner wait', { kind: 'owner_wait' }],
  ] as const)('a review that reaches the round limit opens an owner wait offering merge, slices or stop, %s', (_, outcome) => {
    const wait = limitWaitOf(STOP, outcome)

    expect(wait).toEqual({ need: 'decision', text: limitChoiceLine(CARD, PR, LIMIT_LINE), card: CARD, pr: PR, lift: { on: ['decision', 'amend', 'pr-merged'] } })
    expect(wait!.text.startsWith(LIMIT_LINE)).toBe(true)
    for (const choice of LIMIT_CHOICES)
      expect(wait!.text).toContain(choice)
    expect(wait!.text).toContain(`#${CARD}`)
  })

  it('a review that stops on a repeat opens the same choice, naming the repeat', () => {
    expect(limitWaitOf({ ...STOP, line: REPEAT_LINE }, null)?.text).toBe(limitChoiceLine(CARD, PR, REPEAT_LINE))
  })

  it.each(['recut', 'parked'])('a re-cut that routes the PR (%s) opens no wait', (kind) => {
    expect(limitWaitOf(STOP, { kind })).toBeNull()
  })
})
