import type { CardDiffSource, Carried } from '../../nodes/review/carried-verdict.js'
import { describe, expect, it } from 'vitest'
import { carriedVerdict, carriedVerdictLine, recordedVerdictOf } from '../../nodes/review/carried-verdict.js'
import { BusFake } from '../bus/bus-fake.js'

const REVIEW_RECORDED = 'review.recorded'
const PR = 2506
const CARD = 2506
const CARD_BODY = 'card-body-0123456789ab'
const FINDINGS = [
  'scripts/core/queue.ts: the generation filter is read twice',
  'scripts/nodes/review/review-executor.ts: a surviving mutation in settle',
]
const NEW_FINDING = 'scripts/ci/verdict.ts treats a cancelled check as failed'
const FIRST_HEAD = 'a'.repeat(40)
const UPDATED_HEAD = 'b'.repeat(40)
const RULES_VERSION = 3
const UNCHANGED_CARD_DIFF: CardDiffSource = () => 'the same card diff'

function busWithVerdict(verdict: string, findings: readonly string[], rulesVersion: number = RULES_VERSION): BusFake {
  const bus = new BusFake()
  bus.append({ ts: '2026-12-01T10:00:00.000Z', type: REVIEW_RECORDED, actor: 'worker:review:s1', cardId: CARD, pr: PR, head: FIRST_HEAD, dedupeKey: `${REVIEW_RECORDED}:review:${PR}:${FIRST_HEAD}:1`, payload: { head: FIRST_HEAD, card_body: CARD_BODY, verdict, rules_version: rulesVersion, findings }, legacy: false })
  return bus
}

function reReview(bus: BusFake, findings: readonly string[], cardDiff: CardDiffSource = UNCHANGED_CARD_DIFF): Carried | null {
  const earlier = recordedVerdictOf(bus.latest({ types: [REVIEW_RECORDED], pr: PR })?.data)
  return carriedVerdict(earlier, { head: UPDATED_HEAD, cardBody: CARD_BODY, rulesVersion: RULES_VERSION, readings: [findings] }, cardDiff)
}

describe('a re-review records a verdict that follows its findings', () => {
  it('a re-review whose findings equal those of the last verdict on an unchanged card diff records the last verdict, pass stays pass', () => {
    const carried = reReview(busWithVerdict('pass', FINDINGS), [...FINDINGS].reverse())

    expect(carried).toEqual({ head: FIRST_HEAD, verdict: 'pass', findings: FINDINGS })
    expect(carriedVerdictLine(carried!)).toContain(`the pass verdict at ${FIRST_HEAD}`)
  })

  it('a re-review with the same findings on an unchanged card diff records the last changes verdict, changes stays changes', () => {
    expect(reReview(busWithVerdict('changes', FINDINGS), FINDINGS)).toEqual({ head: FIRST_HEAD, verdict: 'changes', findings: FINDINGS })
  })

  it('a re-review whose card diff changed is judged afresh even with the same findings', () => {
    expect(reReview(busWithVerdict('pass', FINDINGS), FINDINGS, head => `the card diff at ${head}`)).toBeNull()
  })

  it('a re-review with a new finding is judged afresh on an unchanged card diff', () => {
    expect(reReview(busWithVerdict('pass', FINDINGS), [...FINDINGS, NEW_FINDING])).toBeNull()
  })

  it('a card diff that cannot be read is judged afresh', () => {
    const unreadable: unknown[] = []
    const carried = carriedVerdict(recordedVerdictOf(busWithVerdict('pass', FINDINGS).latest({ types: [REVIEW_RECORDED], pr: PR })?.data), { head: UPDATED_HEAD, cardBody: CARD_BODY, rulesVersion: RULES_VERSION, readings: [FINDINGS] }, () => {
      throw new Error('unknown revision')
    }, error => unreadable.push(error))

    expect(carried).toBeNull()
    expect(unreadable).toHaveLength(1)
  })

  it('a re-review under an amended card body is judged afresh', () => {
    const earlier = recordedVerdictOf(busWithVerdict('pass', FINDINGS).latest({ types: [REVIEW_RECORDED], pr: PR })?.data)

    expect(carriedVerdict(earlier, { head: UPDATED_HEAD, cardBody: 'card-body-ffffffffffff', rulesVersion: RULES_VERSION, readings: [FINDINGS] }, UNCHANGED_CARD_DIFF)).toBeNull()
  })

  it('a verdict recorded under other review rules is judged afresh, never re-stamped as current', () => {
    expect(reReview(busWithVerdict('pass', FINDINGS, RULES_VERSION - 1), FINDINGS)).toBeNull()
  })

  it('a verdict recorded with no rules version is judged afresh', () => {
    const bus = new BusFake()
    bus.append({ ts: '2026-12-01T10:00:00.000Z', type: REVIEW_RECORDED, actor: 'worker:review:s1', cardId: CARD, pr: PR, head: FIRST_HEAD, dedupeKey: `${REVIEW_RECORDED}:review:${PR}:${FIRST_HEAD}:1`, payload: { head: FIRST_HEAD, card_body: CARD_BODY, verdict: 'pass', findings: FINDINGS }, legacy: false })

    expect(reReview(bus, FINDINGS)).toBeNull()
  })

  it('an earlier record whose word is neither pass nor changes carries nothing', () => {
    expect(reReview(busWithVerdict('dry-run', FINDINGS), FINDINGS)).toBeNull()
  })
})
