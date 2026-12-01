import type { Tail } from '../../nodes/review/tail-card.js'
import { describe, expect, it } from 'vitest'
import { BusTailIntake, mutationOnlyFindings, tailCardText } from '../../nodes/review/tail-card.js'

const MUTATION = 'scripts/nodes/review/tail-card.ts:48 dropping the trim survives the suite'
const BODY_NOTE = 'the pull request description has no measurement line'
const DEFECT = 'scripts/nodes/review/tail-card.ts:49 the tail drops the last finding'
const PARENT = { name: 'a-card', milestone: 'construct', continue: 'stop', who: 'shift', touches: ['src/a.ts', 'tests/a.test.ts'] }

function untouched(): never {
  throw new Error('a tail with no surviving mutation reached the bus')
}

function tailOf(findings: readonly string[]): Tail {
  return { parent: 1078, pr: 978, head: 'c'.repeat(40), taskKey: 'review:1078:978', findings }
}

describe('a pass review whose findings are pull request body notes', () => {
  it('with only body notes passes and leaves no mutation for a tail', () => {
    expect(mutationOnlyFindings({ verdict: 'changes', findings: [BODY_NOTE], prBodyNotes: [BODY_NOTE], session: 's' })).toEqual([])
  })

  it('files no tail card when no surviving mutation is left, and reads nothing of the bus', () => {
    const intake = new BusTailIntake({ db: undefined as never, gitHub: untouched, clock: untouched, cardStates: untouched, unstartedTails: untouched })
    expect(intake.file(tailOf([]))).toBeNull()
  })

  it('beside a surviving mutation hands the tail only the mutation', () => {
    expect(mutationOnlyFindings({ verdict: 'changes', findings: [MUTATION, BODY_NOTE], survivingMutations: [MUTATION], prBodyNotes: [BODY_NOTE], session: 's' })).toEqual([MUTATION])
  })

  it('beside a behaviour defect clears nothing', () => {
    expect(mutationOnlyFindings({ verdict: 'changes', findings: [MUTATION, BODY_NOTE, DEFECT], survivingMutations: [MUTATION], prBodyNotes: [BODY_NOTE], session: 's' })).toBeNull()
  })
})

describe('the text of a tail cut for surviving mutations', () => {
  it('lists the mutations and asks for no edit of the pull request body', () => {
    const text = tailCardText(1600, PARENT, tailOf([MUTATION]))
    expect(text).toContain(`\n- ${MUTATION}\n`)
    expect(text).not.toContain(BODY_NOTE)
    expect(text).not.toMatch(/pull request body|body note/)
  })
})
