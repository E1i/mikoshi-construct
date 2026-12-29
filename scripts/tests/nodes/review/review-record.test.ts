import type { VerdictSchema } from '../../../nodes/review/review-record.js'
import { describe, expect, it } from 'vitest'
import { readContourSchema } from '../../../contract/contours.js'
import { fullReview } from '../../../nodes/review/review-depth.js'
import { reviewPrompt } from '../../../nodes/review/review-prompt.js'
import { reviewOf, verdictFileLine, verdictSchemaOf } from '../../../nodes/review/review-record.js'
import { ROLE_CONTRACTS } from '../../../policy/role-contract.js'
import { claudeClient } from '../../client/claude-client.js'

const SESSION = 's-1'
const VERDICT_PATH = '/tmp/v.json'
const SCHEMA: VerdictSchema = readContourSchema('bus-review')
const FINDING = 'a finding'
const MARK = { finding: FINDING, path: 'scripts/x.ts' }
const WHOLE = { verdict: 'changes', findings: [FINDING, 'a defect'], survivingMutations: [FINDING], prBodyNotes: [], advice: [FINDING], outsideTouches: [MARK] }
const LEASE = { taskKey: 'review:1', queue: 'review' as const, cardId: 1, pr: 1, head: 'a'.repeat(40), leaseGen: 1, actor: 'worker:review:w' }

function read(file: unknown): ReturnType<typeof reviewOf> {
  return reviewOf(JSON.stringify(file), SESSION)
}

describe('the record a review returns', () => {
  it('a verdict file is read by the schema the review contract names', () => {
    expect(verdictSchemaOf(ROLE_CONTRACTS.review)).toEqual(SCHEMA)
    expect(verdictSchemaOf({ returns: [{ name: 'report', schema: 'answer' }, { name: 'bus-verdict', schema: 'question' }] })).toEqual(readContourSchema('question'))
    for (const returns of [[], [{ name: 'bus-verdict', schema: null }]])
      expect(() => verdictSchemaOf({ returns })).toThrow('the contract of the review names no schema for the bus-verdict it returns')
    expect(Object.keys(WHOLE)).toEqual(Object.keys(SCHEMA.properties!))
    expect(read(WHOLE)).toEqual({ ...WHOLE, session: SESSION })
    expect(read({ verdict: 'pass', findings: [] })).toStrictEqual({ verdict: 'pass', findings: [], session: SESSION })
  })

  it('a key the schema does not know is let through and is not kept', () => {
    expect(read({ verdict: 'pass', findings: [], outsideTouches: [{ ...MARK, line: 1 }], note: 'x' })).toStrictEqual({ verdict: 'pass', findings: [], outsideTouches: [MARK], session: SESSION })
  })

  it('a verdict file that does not fit is refused with the field that is wrong', () => {
    const refused: [unknown, string][] = [
      [null, 'value: expected object'],
      [[], 'value: expected object'],
      [{ findings: [] }, 'verdict: missing'],
      [{ ...WHOLE, verdict: 'approve' }, 'verdict: expected one of "pass", "changes"'],
      [{ verdict: 'pass' }, 'findings: missing'],
      [{ verdict: 'pass', findings: 'a' }, 'findings: expected array'],
      [{ ...WHOLE, findings: ['a', 1] }, 'findings[1]: expected string'],
      ...['survivingMutations', 'prBodyNotes', 'advice'].flatMap((field): [unknown, string][] => [
        [{ ...WHOLE, [field]: null }, `${field}: expected array`],
        [{ ...WHOLE, [field]: [1] }, `${field}[0]: expected string`],
      ]),
      [{ ...WHOLE, outsideTouches: MARK }, 'outsideTouches: expected array'],
      [{ ...WHOLE, outsideTouches: [FINDING] }, 'outsideTouches[0]: expected object'],
      [{ ...WHOLE, outsideTouches: [{ finding: FINDING }] }, 'outsideTouches[0].path: missing'],
      [{ ...WHOLE, outsideTouches: [{ ...MARK, finding: 1 }] }, 'outsideTouches[0].finding: expected string'],
      [{ verdict: 'no', findings: 1 }, 'verdict: expected one of "pass", "changes"; findings: expected array'],
    ]
    for (const [file, reason] of refused)
      expect(() => read(file), reason).toThrow(new Error(`the review of session ${SESSION} does not fit its schema: ${reason}`))
  })

  it('the review prompt asks for every field of the schema and no other', () => {
    const line = reviewPrompt(claudeClient, LEASE, fullReview('a fixed plan'), '/tmp/t', VERDICT_PATH).split('\n').find(text => text.startsWith('Finish by writing'))!
    expect(line).toBe(verdictFileLine(VERDICT_PATH))
    const [, form, optional] = line.split(/ as JSON: |\. Optional fields: /)
    const asked = JSON.parse(form!.replace('"pass" | "changes"', '"pass"')) as Record<string, unknown>
    expect(Object.keys(asked)).toEqual(Object.keys(SCHEMA.properties!))
    expect(optional).toBe('survivingMutations, prBodyNotes, advice, outsideTouches.')
    expect(read(asked)).toMatchObject(asked)
  })

  it('the line that asks for the file follows a change of the schema', () => {
    const changed: VerdictSchema = { type: 'object', required: ['word'], properties: { word: { enum: ['yes', 'no'] }, notes: { type: 'array', items: { type: 'string', description: 'one note' } }, count: { type: 'integer' } } }
    expect(verdictFileLine(VERDICT_PATH, changed)).toBe(`Finish by writing ${VERDICT_PATH} as JSON: {"word": "yes" | "no", "notes": ["one note"], "count": "integer"}. Optional fields: notes, count.`)
  })
})
