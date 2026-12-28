import type { LimitStop } from '../../../nodes/review/round-limit-question.js'
import { describe, expect, it } from 'vitest'
import { parseQuestion } from '../../../core/ports/question.js'
import { roundLimitQuestion } from '../../../nodes/review/round-limit-question.js'
import * as tail from '../../../nodes/review/tail-card.js'

const PR = 2724
const CARD = PR + 100
const LIMIT_LINE = `PR #${PR} reached the review round limit (D-104).`
const REPEAT_LINE = `Review stopped on a repeat: every finding of this round on PR #${PR} repeats an earlier round.`
const HEAD = 'a'.repeat(40)
const FINDING = 'scripts/a.ts:rowsOf drops\nthe second row'
const STOP: LimitStop = { cardId: CARD, pr: PR, head: HEAD, line: LIMIT_LINE, blocking: [FINDING], repeats: false, offersACut: false }

function recommendedOf(change: Partial<LimitStop>): { label: string, why: string } {
  const { options, recommended, why } = roundLimitQuestion({ ...STOP, ...change })
  return { label: options[recommended - 1]!.label, why }
}

describe('the review round limit', () => {
  it('a review that reaches the round limit opens an owner wait whose question names the head and the choices, with no re-cut outcome', () => {
    const wait = tail.limitWaitOf(STOP, null)

    expect(wait).toEqual({ need: 'decision', question: roundLimitQuestion(STOP), card: CARD, pr: PR, lift: { on: ['decision', 'amend', 'pr-merged'] } })
    expect(parseQuestion(wait!.question)).toEqual({ record: wait!.question })
    expect(wait!.question).toMatchObject({ kind: 'round-limit', card: CARD, text: LIMIT_LINE, at: { pr: PR, head: HEAD } })
    expect(wait!.question.options.map(({ label, action }) => [label, action])).toEqual([['accept the pull request', 'merge'], ['one more round of fixes', 'answer'], ['close it', 'window-takes']])
  })

  it('the cut is an option only where the review offers one', () => {
    const labels = (offersACut: boolean): string[] => roundLimitQuestion({ ...STOP, offersACut }).options.map(({ label }) => label)
    expect(labels(true)).toEqual(['accept the pull request', 'one more round of fixes', 'cut the rest into a new card', 'close it'])
    expect(labels(false)).not.toContain('cut the rest into a new card')
  })

  it('the recommended option and its reason come from what the review found', () => {
    const found = '1 open, the first: scripts/a.ts:rowsOf drops the second row'
    expect(recommendedOf({})).toEqual({ label: 'one more round of fixes', why: `The findings of the review block the merge and offer no cut; ${found}` })
    expect(recommendedOf({ offersACut: true, repeats: true })).toEqual({ label: 'cut the rest into a new card', why: `The findings of the review can be cut from the card; ${found}` })
    expect(recommendedOf({ repeats: true })).toMatchObject({ label: 'one more round of fixes', why: expect.stringContaining('needs your comment') })
    expect(recommendedOf({ blocking: [], offersACut: true })).toMatchObject({ label: 'accept the pull request', why: expect.stringContaining('none of them blocks the merge') })
  })

  it('a review that stops on a repeat opens the same question, naming the repeat', () => {
    expect(tail.limitWaitOf({ ...STOP, line: REPEAT_LINE }, null)?.question.text).toBe(REPEAT_LINE)
  })

  it.each(['recut', 'parked', 'owner_wait'])('a re-cut that routes the PR or opens its own wait (%s) leaves the review no second wait', (kind) => {
    expect(tail.limitWaitOf(STOP, { kind })).toBeNull()
  })
})
