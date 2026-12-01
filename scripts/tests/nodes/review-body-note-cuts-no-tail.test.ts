import type { Tail } from '../../nodes/review/tail-card.js'
import { describe, expect, it } from 'vitest'
import { mutationOnlyFindings, tailCardLine, tailCardText, tailFiles } from '../../nodes/review/tail-card.js'

const MUTATION = 'scripts/nodes/review/tail-card.ts:48 dropping the trim survives the suite'
const BODY_NOTE = 'the pull request description has no measurement line'
const DEFECT = 'scripts/nodes/review/tail-card.ts:49 the tail drops the last finding'
const PARENT = { name: 'a-card', milestone: 'construct', continue: 'stop', who: 'shift', touches: ['src/a.ts', 'tests/a.test.ts'] }

function tailOf(findings: readonly string[]): Tail {
  return { parent: 1078, pr: 978, head: 'c'.repeat(40), taskKey: 'review:1078:978', findings }
}

describe('a pass review whose findings are pull request body notes', () => {
  it('with only body notes passes and leaves no mutation for a tail', () => {
    expect(mutationOnlyFindings({ findings: [BODY_NOTE], prBodyNotes: [BODY_NOTE] })).toEqual([])
  })

  it('files no tail card when no surviving mutation is left', () => {
    expect(tailFiles(tailOf([]))).toBe(false)
    expect(tailFiles(tailOf([MUTATION]))).toBe(true)
  })

  it('beside a surviving mutation hands the tail only the mutation', () => {
    expect(mutationOnlyFindings({ findings: [MUTATION, BODY_NOTE], survivingMutations: [MUTATION], prBodyNotes: [BODY_NOTE] })).toEqual([MUTATION])
  })

  it('matches a finding with surrounding whitespace to its bare mark', () => {
    expect(mutationOnlyFindings({ findings: [`  ${MUTATION}\n`, `\t${BODY_NOTE} `], survivingMutations: [MUTATION], prBodyNotes: [BODY_NOTE] })).toEqual([`  ${MUTATION}\n`])
  })

  it('beside a behaviour defect clears nothing', () => {
    expect(mutationOnlyFindings({ findings: [MUTATION, BODY_NOTE, DEFECT], survivingMutations: [MUTATION], prBodyNotes: [BODY_NOTE] })).toBeNull()
  })
})

describe('the text of a tail cut for surviving mutations', () => {
  it('lists the mutations and asks for no edit of the pull request body', () => {
    const text = tailCardText(1600, PARENT, tailOf([MUTATION]))
    expect(text).toContain(`\n- ${MUTATION}\n`)
    expect(text).not.toContain(BODY_NOTE)
    expect(text).not.toMatch(/pull request body|body note/)
  })

  it('admits its first line without the card header', () => {
    const text = tailCardText(1600, PARENT, tailOf([MUTATION]))
    expect(tailCardLine(text)).toBe(text.split('\n')[0]!.replace(/^card: /, ''))
    expect(tailCardLine(text)).toMatch(/^#1600 /)
  })
})
