import { describe, expect, it } from 'vitest'
import * as limit from '../../../nodes/review/pr-close.js'
import * as tail from '../../../nodes/review/tail-card.js'

const PR = 2724
const CARD = PR + 100
const LIMIT_LINE = `PR #${PR} reached the review round limit (D-104).`
const REPEAT_LINE = `Review stopped on a repeat: every finding of this round on PR #${PR} repeats an earlier round.`
const STOP = { cardId: CARD, pr: PR, line: LIMIT_LINE }

describe('the review round limit', () => {
  it('a review that reaches the round limit opens an owner wait offering merge, slices or stop, with no re-cut outcome', () => {
    const wait = tail.limitWaitOf(STOP, null)

    expect(wait).toEqual({ need: 'decision', text: limit.limitChoiceLine(CARD, PR, LIMIT_LINE), card: CARD, pr: PR, lift: { on: ['decision', 'amend', 'pr-merged'] } })
    expect(wait!.text.startsWith(LIMIT_LINE)).toBe(true)
    for (const choice of limit.LIMIT_CHOICES)
      expect(wait!.text).toContain(choice)
    expect(wait!.text).toContain(`#${CARD}`)
  })

  it('a review that stops on a repeat opens the same choice, naming the repeat', () => {
    expect(tail.limitWaitOf({ ...STOP, line: REPEAT_LINE }, null)?.text).toBe(limit.limitChoiceLine(CARD, PR, REPEAT_LINE))
  })

  it.each(['recut', 'parked', 'owner_wait'])('a re-cut that routes the PR or opens its own wait (%s) leaves the review no second wait', (kind) => {
    expect(tail.limitWaitOf(STOP, { kind })).toBeNull()
  })
})
