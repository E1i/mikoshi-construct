/* eslint-disable test/prefer-lowercase-title -- card #3567 asks each title to be the id of its mutation */
import type { RoundRules, RuleEvent } from '../../core/decisions/rule-reads.js'
import { expect, it, onTestFinished, vi } from 'vitest'
import { OWNER_WORDS_PREFIX } from '../../../src/card/grammar.js'
import { AMEND_SOURCE } from '../../core/card/card-automaton.js'
import { CARD_ADMITTED, PR_OBSERVED, REVIEW_RECORDED } from '../../core/events/events.js'
import { RATCHET_FILE } from '../../core/layout/factory-paths.js'
import { closedByRounds } from '../../policy/round-limit-decision.js'
import { readSessionQuestion } from '../../policy/session-question.js'
import { printedTerm } from '../../policy/shards.js'
import { createdPaths } from '../../policy/touch-scope.js'
import { cardCreatesOf } from '../../policy/witness-denial.js'
import { growthOf, writtenQuestion } from '../nodes/question-report.js'

vi.mock('../../policy/touch-scope.js', { spy: true })

const NOW = '2026-12-30T10:00:00Z'
const PR = 70
const CARD = 7
const [FIRST, SECOND, THIRD] = ['a', 'b', 'c'].map(digit => digit.repeat(40)) as [string, string, string]
const BODY = 'the body of the card'
const OWNER_BODY = `${BODY}\n${OWNER_WORDS_PREFIX}one more round`

type Recorded = Pick<RuleEvent, 'type' | 'card_id' | 'head' | 'data'>

function admitted(bodySha: string, text: string | undefined, source: string = AMEND_SOURCE): Recorded {
  return { type: CARD_ADMITTED, card_id: CARD, head: null, data: { bodySha, source, text } }
}

function reviewed(head: string, verdict: string, cardBody: string, cardId: number | null = CARD): Recorded {
  return { type: REVIEW_RECORDED, card_id: cardId, head, data: { verdict, card_body: cardBody } }
}

function observed(head: string): Recorded {
  return { type: PR_OBSERVED, card_id: null, head, data: {} }
}

function readsOf(...recorded: Recorded[]): RoundRules {
  const events = recorded.map((event, at): RuleEvent => ({ id: at + 1, ts: NOW, ...event }))
  const ofTypes = (types: readonly string[]): RuleEvent[] => events.filter(event => types.includes(event.type))
  return {
    decisions: { inForce: () => [] },
    all: ofTypes,
    ofCard: vi.fn<RoundRules['ofCard']>((cardId, { types }) => ofTypes(types).filter(event => event.card_id === cardId)),
    ofPr: (_pr, { types }) => ofTypes(types),
    reviewsOfPr: () => ofTypes([REVIEW_RECORDED]).map(({ head, data }) => ({ head, verdict: data?.verdict, card_body: data?.card_body })),
    bodiesAdmittedBySource: () => new Set(),
    reviewRounds: 1,
  }
}

const FIRST_ADMISSION = admitted('first', BODY, 'intake')
const OWNER_AMEND = admitted('second', OWNER_BODY)
const CHANGES_ON_FIRST = reviewed(FIRST, 'changes', 'first')

function closed(queue: 'answer' | 'review' | 'merge', head: string, ...recorded: Recorded[]): boolean {
  return closedByRounds(readsOf(...recorded), NOW, queue, PR, head)
}

it('M07b778898a83b4d2c0a300cd7aa256ef2f16a2618c5f4b5a4b51ce2d4bd0af80', () => {
  expect(closed('answer', FIRST, FIRST_ADMISSION, CHANGES_ON_FIRST, OWNER_AMEND)).toBe(false)
})

it('Mcfcaa4be61a2f2d35ac97ead1738c6d69400d282368063c7fe3ca989965eae16', () => {
  const withoutText = admitted('unread', undefined)
  expect(closed('answer', FIRST, FIRST_ADMISSION, CHANGES_ON_FIRST, withoutText, OWNER_AMEND)).toBe(false)
})

it('Mf8cc84612d26bfebbe795dc621f420afb29aad36702857ef54b227d5334c7893', () => {
  expect(closed('merge', FIRST, FIRST_ADMISSION, CHANGES_ON_FIRST, OWNER_AMEND, reviewed(FIRST, 'pass', 'second'))).toBe(false)
})

it('M09457ffe7c11697538e4ca038db9c65259a062fed8e89b593309fcbf176e6694', () => {
  expect(closed('review', SECOND, FIRST_ADMISSION, observed(FIRST), CHANGES_ON_FIRST, OWNER_AMEND, observed(SECOND))).toBe(false)
})

it('M3f9d4142e4652a88e26dbf66d8921cf016ed1d142b3470cadef544e43ac43d87', () => {
  const reads = readsOf(FIRST_ADMISSION, CHANGES_ON_FIRST, OWNER_AMEND)
  expect(closedByRounds(reads, NOW, 'answer', PR, FIRST)).toBe(false)
  expect(reads.ofCard).toHaveBeenCalledWith(CARD, { types: [CARD_ADMITTED] })
})

it('Mc027a42dec6bdfe1d3cfc7c7ad0f065d9940d348520bf39184ab4739c5741ce3', () => {
  const reads = readsOf(FIRST_ADMISSION, reviewed(FIRST, 'changes', 'first', null), OWNER_AMEND)
  expect(closedByRounds(reads, NOW, 'answer', PR, FIRST)).toBe(true)
  expect(reads.ofCard).not.toHaveBeenCalled()
})

it('Mabc5f5ffdb1c715b82efbf40c6e462f3c21642af731899c4c6967e7c09de3122', () => {
  const reviewedWithTheWords = [admitted('second', OWNER_BODY, 'intake'), reviewed(FIRST, 'changes', 'second')]
  const wordsLostAndPutBack = [admitted('first', BODY), admitted('third', `${OWNER_BODY}\n`)]
  expect(closed('answer', FIRST, ...reviewedWithTheWords, ...wordsLostAndPutBack)).toBe(true)
})

it('M1f1404981b75cd06280be6ddbdedf2803fc270be48314cd03ca21b8681bc4b37', () => {
  const changesUnderTheAmendedBody = reviewed(FIRST, 'changes', 'second')
  expect(closed('merge', FIRST, FIRST_ADMISSION, changesUnderTheAmendedBody, OWNER_AMEND)).toBe(true)
})

it('Mabf512344481bcfdbc8be5e240498e4fffe7531a28d97d155df825e2f28a7fad', () => {
  expect(closed('answer', SECOND, FIRST_ADMISSION, CHANGES_ON_FIRST, OWNER_AMEND)).toBe(true)
})

it('Mb98d3a294af665da2b368feaad6ebc3bf887a50447c7a098e8112219ab8b2ae6', () => {
  expect(closed('answer', FIRST, FIRST_ADMISSION, observed(FIRST), CHANGES_ON_FIRST, OWNER_AMEND)).toBe(false)
})

it('Mb5898478a14a1b4a747d91df91658dd5813bf5cea665bdad505f58cd5c183677', () => {
  expect(closed('review', THIRD, FIRST_ADMISSION, observed(FIRST), CHANGES_ON_FIRST, observed(SECOND), OWNER_AMEND, observed(THIRD))).toBe(false)
})

it('Mff8cc186987ade60099e74ed10fe11dee5e4fd95817dd9420d12c319b830e948', () => {
  expect(closed('review', SECOND, FIRST_ADMISSION, observed(SECOND), observed(FIRST), CHANGES_ON_FIRST, OWNER_AMEND)).toBe(true)
})

it('Md33289dafe3a7c840e9f3cbe15f640fdd4edd97c14595b4b73de000f8b36a341', () => {
  const raw = writtenQuestion('may the row grow?', growthOf(['lines:a']))
  const parse = vi.spyOn(JSON, 'parse')
  onTestFinished(() => parse.mockRestore())
  const read = readSessionQuestion(raw, { role: 'launch', id: 'asked:1', card: CARD, worktree: '/tree', realSpelling: file => file, treeText: () => null, notJson: 'not JSON' })
  expect(read).toEqual({ refused: { raw, reasons: [`question.rows: ${RATCHET_FILE.path} of the tree could not be read`], owners: true } })
  expect(parse.mock.calls.map(([text]) => text)).toEqual([raw])
})

it('M1e9957d43d7f4287c3a10d24cb63eaa3d603f242ba6b4c883a5d84039d1a2e4e', () => {
  expect(printedTerm('no term')).toBe('no term')
})

it('Me9790170bd737106af655645fdf4709788af0f6e976b5d5bcdf96833718a013d', () => {
  expect(cardCreatesOf('creates: src/a.ts, , src/b.ts,')).toEqual(['src/a.ts', 'src/b.ts'])
  expect(createdPaths).toHaveBeenLastCalledWith(['src/a.ts', 'src/b.ts'])
})
