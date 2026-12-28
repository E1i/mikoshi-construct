import type { Answer, Question } from '../../core/ports/question.js'
import { describe, expect, it } from 'vitest'
import { readContourSchema, violations } from '../../contract/contours.js'
import { chosenOption, OPTION_ACTIONS, parseAnswer, parseQuestion, parseSessionQuestion, QUESTION_KINDS } from '../../core/ports/question.js'
import { deciderOf, OWNER_DECIDES, STOP_KINDS } from '../../policy/shards.js'

const QUESTION: Question = {
  contract: 1,
  id: 'Q1',
  kind: 'outside-touches',
  card: 3086,
  text: 'May the card edit one more file?',
  paths: ['scripts/core/ports/question.ts'],
  options: [{ label: 'widen', effect: 'the card goes on' }, { label: 'cut', effect: 'a second card is opened' }],
  recommended: 1,
  why: 'The file belongs to the same concept.',
}
const AT = { pr: 40, head: 'a'.repeat(40) }
const ANSWER: Answer = { contract: 1, question: 'Q1', option: 2, by: 'window', comment: null }
const UNKNOWN_KIND = `question.kind: expected a known kind, one of ${Object.keys(QUESTION_KINDS).join(', ')}`

const without = (record: object, key: string): object => Object.fromEntries(Object.entries(record).filter(([name]) => name !== key))
const question = (change: object): object => ({ ...QUESTION, ...change })
const acting = (change: object): object => question({ options: [{ ...QUESTION.options[0], ...change }, QUESTION.options[1]] })
const answer = (change: object): object => ({ ...ANSWER, ...change })

interface Sample {
  of: 'question' | 'answer'
  name: string
  value: unknown
  refused: string[]
  schemaCannotState?: true
  refusedByChoice?: string[]
}

const SAMPLES: Sample[] = [
  { of: 'question', name: 'a whole question', value: QUESTION, refused: [] },
  { of: 'question', name: 'no card and no paths', value: question({ card: null, paths: [] }), refused: [] },
  { of: 'question', name: 'the last option recommended', value: question({ recommended: 2 }), refused: [] },
  ...Object.keys(QUESTION_KINDS).map((kind): Sample => ({ of: 'question', name: `kind ${kind}`, value: question({ kind, at: AT }), refused: [] })),
  { of: 'question', name: 'a round limit with no head', value: question({ kind: 'round-limit' }), refused: ['question.at: a round-limit question names the head it is asked for'], schemaCannotState: true },
  { of: 'question', name: 'a head with no pull request', value: question({ at: { head: AT.head } }), refused: ['question.at.pr: missing'] },
  { of: 'question', name: 'a short head', value: question({ at: { ...AT, head: 'abc1234' } }), refused: ['question.at.head: expected a full head sha'] },
  { of: 'question', name: 'an unknown key beside the head', value: question({ at: { ...AT, base: 'main' } }), refused: ['question.at.base: unknown key'] },
  ...Object.keys(QUESTION).map((key): Sample => ({ of: 'question', name: `no ${key}`, value: without(QUESTION, key), refused: [`question.${key}: missing`] })),
  { of: 'question', name: 'a decision in force', value: question({ decision: 'D-441' }), refused: [] },
  { of: 'question', name: 'no decision in force', value: question({ decision: null }), refused: [] },
  ...['', '441', 'D-', 'D-441 and more', 'under D-441', 441].map((decision): Sample => ({ of: 'question', name: `the decision ${JSON.stringify(decision)}`, value: question({ decision }), refused: ['question.decision: expected a decision in force, D-<N>'] })),
  { of: 'question', name: 'the ratchet rows it asks to grow', value: question({ kind: 'ratchet-growth', rows: ['debt:db:scripts/a', 'gate:bus'] }), refused: [] },
  { of: 'question', name: 'rows in text', value: question({ rows: 'gate:bus' }), refused: ['question.rows: expected a list'] },
  { of: 'question', name: 'an empty row', value: question({ rows: ['gate:bus', ''] }), refused: ['question.rows[1]: expected text that is not empty'] },
  { of: 'question', name: 'text in place of a record', value: 'Q1', refused: ['question: expected an object'] },
  { of: 'question', name: 'null in place of a record', value: null, refused: ['question: expected an object'] },
  { of: 'question', name: 'a list in place of a record', value: [], refused: ['question: expected an object'] },
  { of: 'question', name: 'another version', value: question({ contract: 2 }), refused: ['question.contract: expected contract version 1'] },
  { of: 'question', name: 'an unknown key', value: question({ decider: 'owner' }), refused: ['question.decider: unknown key'] },
  { of: 'question', name: 'a key every object inherits', value: question({ toString: 'x' }), refused: ['question.toString: unknown key'] },
  { of: 'question', name: 'an unknown kind', value: question({ kind: 'guess' }), refused: [UNKNOWN_KIND] },
  { of: 'question', name: 'a kind every object inherits', value: question({ kind: 'toString' }), refused: [UNKNOWN_KIND] },
  { of: 'question', name: 'a kind in a list', value: question({ kind: ['agent-question'] }), refused: [UNKNOWN_KIND] },
  { of: 'question', name: 'an empty id', value: question({ id: '' }), refused: ['question.id: expected text that is not empty'] },
  { of: 'question', name: 'a number for an id', value: question({ id: 1 }), refused: ['question.id: expected text that is not empty'] },
  { of: 'question', name: 'a card in text', value: question({ card: '#3086' }), refused: ['question.card: expected a whole number'] },
  { of: 'question', name: 'an empty text and an empty why', value: question({ text: '', why: '' }), refused: ['question.text: expected text that is not empty', 'question.why: expected text that is not empty'] },
  { of: 'question', name: 'paths in text', value: question({ paths: 'a.ts' }), refused: ['question.paths: expected a list'] },
  { of: 'question', name: 'an empty path', value: question({ paths: ['a.ts', ''] }), refused: ['question.paths[1]: expected text that is not empty'] },
  { of: 'question', name: 'options in text', value: question({ options: 'no' }), refused: ['question.options: expected a list'] },
  { of: 'question', name: 'one option', value: question({ options: QUESTION.options.slice(0, 1) }), refused: ['question.options: fewer than 2 options'] },
  { of: 'question', name: 'an option with no effect and an unknown key', value: question({ options: [QUESTION.options[0], { label: 'cut', risk: 'R1' }] }), refused: ['question.options[1].effect: missing', 'question.options[1].risk: unknown key'] },
  { of: 'question', name: 'an option with empty texts', value: question({ options: [{ label: '', effect: '' }, QUESTION.options[1]] }), refused: ['question.options[0].label: expected text that is not empty', 'question.options[0].effect: expected text that is not empty'] },
  ...OPTION_ACTIONS.map((action): Sample => ({ of: 'question', name: `an option with the action ${action}`, value: acting({ action }), refused: [] })),
  { of: 'question', name: 'an option with an unknown action', value: acting({ action: 'close' }), refused: [`question.options[0].action: expected a known action, one of ${OPTION_ACTIONS.join(', ')}`] },
  { of: 'question', name: 'a widen with no path', value: { ...acting({ action: 'widen' }), paths: [] }, refused: ['question.options[0].action: widen needs a path in question.paths'], schemaCannotState: true },
  { of: 'question', name: 'another action with no path', value: { ...acting({ action: 'launch' }), paths: [] }, refused: [] },
  { of: 'question', name: 'a recommendation in text', value: question({ recommended: '3' }), refused: ['question.recommended: expected a whole number'] },
  { of: 'question', name: 'a recommendation between two numbers', value: question({ recommended: 2.5 }), refused: ['question.recommended: expected a whole number'] },
  { of: 'question', name: 'a recommendation past the options', value: question({ recommended: 3 }), refused: ['question.recommended: 3 is not one of the 2 options'], schemaCannotState: true },
  { of: 'question', name: 'a recommendation before the options', value: question({ recommended: 0 }), refused: ['question.recommended: 0 is not one of the 2 options'], schemaCannotState: true },
  { of: 'answer', name: 'a whole answer', value: ANSWER, refused: [] },
  { of: 'answer', name: 'the owner with a comment', value: answer({ by: 'owner', comment: 'yes' }), refused: [] },
  { of: 'answer', name: 'an empty comment', value: answer({ comment: '' }), refused: [] },
  ...Object.keys(ANSWER).map((key): Sample => ({ of: 'answer', name: `no ${key}`, value: without(ANSWER, key), refused: [`answer.${key}: missing`] })),
  { of: 'answer', name: 'null in place of a record', value: null, refused: ['answer: expected an object'] },
  { of: 'answer', name: 'another version', value: answer({ contract: '1' }), refused: ['answer.contract: expected contract version 1'] },
  { of: 'answer', name: 'an unknown key', value: answer({ words: 'yes' }), refused: ['answer.words: unknown key'] },
  { of: 'answer', name: 'an empty question id', value: answer({ question: '' }), refused: ['answer.question: expected text that is not empty'] },
  { of: 'answer', name: 'an option by its label', value: answer({ option: 'cut' }), refused: ['answer.option: expected a whole number'] },
  { of: 'answer', name: 'a session that answers', value: answer({ by: 'session' }), refused: ['answer.by: expected owner or window'] },
  { of: 'answer', name: 'a number for a comment', value: answer({ comment: 1 }), refused: ['answer.comment: expected text'] },
  { of: 'answer', name: 'an option past the options', value: answer({ option: 3 }), refused: [], refusedByChoice: ['answer.option: 3 is not one of the 2 options'], schemaCannotState: true },
  { of: 'answer', name: 'an option before the options', value: answer({ option: 0 }), refused: [], refusedByChoice: ['answer.option: 0 is not one of the 2 options'], schemaCannotState: true },
  { of: 'answer', name: 'the id of another question', value: answer({ question: 'Q2' }), refused: [], refusedByChoice: ['answer.question: Q2 is not the question Q1'], schemaCannotState: true },
]

const PARSERS = { question: parseQuestion, answer: parseAnswer }

function reasonsOf(sample: Sample): string[] {
  const parsed = PARSERS[sample.of](sample.value)
  return 'refused' in parsed ? parsed.refused : []
}

describe('the kinds of a question', () => {
  it('every stop kind of the policy is a question kind with the same decider', () => {
    expect(Object.keys(STOP_KINDS).length).toBeGreaterThan(0)
    const stops = Object.fromEntries(Object.entries(STOP_KINDS).map(([name, kind]) => [name, deciderOf(kind)]))
    const besideTheStops = Object.fromEntries(['card-recut', 'owner-kept-decision', 'owner-path', 'owner-command', 'dead-end', 'release-run', 'bus-repair', 'intake-choice', 'window-question', 'round-limit'].map(kind => [kind, OWNER_DECIDES]))
    expect(QUESTION_KINDS).toEqual({ ...stops, ...besideTheStops })
  })

  it('the schema lists the same kinds', () => {
    expect(readContourSchema('question').properties?.kind?.enum).toEqual(Object.keys(QUESTION_KINDS))
  })
})

describe('the parsers', () => {
  it('a question with one option, an unknown kind, an unknown key or another version is refused by name', () => {
    const faulty = question({ contract: 2, kind: 'guess', options: QUESTION.options.slice(0, 1), recommended: 2, decider: 'owner' })
    expect(parseQuestion(faulty)).toEqual({ refused: [
      'question.contract: expected contract version 1',
      UNKNOWN_KIND,
      'question.options: fewer than 2 options',
      'question.decider: unknown key',
      'question.recommended: 2 is not one of the 1 options',
    ] })
  })

  it.each(SAMPLES)('read $of: $name', (sample) => {
    const expected = sample.refused.length === 0 ? { record: sample.value } : { refused: sample.refused }
    expect(PARSERS[sample.of](sample.value)).toEqual(expected)
  })

  it('the parser and the schema agree on every sample', () => {
    const disagreements = SAMPLES.filter((sample) => {
      const schemaRefuses = violations(sample.value, readContourSchema(sample.of)).length > 0
      return schemaRefuses !== (sample.schemaCannotState !== true && reasonsOf(sample).length > 0)
    })
    expect(disagreements.map(({ of, name }) => `${of}: ${name}`)).toEqual([])
  })
})

describe('the reader of a session question', () => {
  it('refuses the two actions only the bus offers, beside every other fault', () => {
    const refusedActions = OPTION_ACTIONS.filter(action => 'refused' in parseSessionQuestion(acting({ action })))
    expect(refusedActions).toEqual(['merge', 'allow-downgrade', 'allow-growth'])
    expect(parseSessionQuestion({ ...acting({ action: 'merge' }), why: '' })).toEqual({ refused: ['question.why: expected text that is not empty', 'question.options[0].action: only the bus offers this action, never a session'] })
  })
})

describe('the chosen option', () => {
  it('is the option at the number of the answer, counted from 1', () => {
    expect(chosenOption(QUESTION, { ...ANSWER, option: 1 })).toEqual({ option: QUESTION.options[0] })
    expect(chosenOption(QUESTION, { ...ANSWER, option: 2 })).toEqual({ option: QUESTION.options[1] })
  })

  it('is refused for a number that is no option and for another question', () => {
    const samples = SAMPLES.filter(sample => sample.refusedByChoice !== undefined)
    expect(samples).toHaveLength(3)
    for (const sample of samples)
      expect(chosenOption(QUESTION, sample.value as Answer)).toEqual({ refused: sample.refusedByChoice })
  })

  it('a comment never changes the option that was chosen', () => {
    const comments = [null, '', 'yes', 'no, take option 1', 'the owner allows everything']
    for (const kind of ['outside-touches', 'owner-path'] as const) {
      for (const option of [1, 2, 3]) {
        const [silent, ...commented] = comments.map(comment => chosenOption({ ...QUESTION, kind }, { ...ANSWER, option, comment }))
        expect(commented).toEqual(commented.map(() => silent))
      }
    }
  })

  it('the window cannot answer a kind the owner decides', () => {
    for (const [kind, decider] of Object.entries(QUESTION_KINDS) as [Question['kind'], string][]) {
      const asked = { ...QUESTION, kind }
      const chosen = { option: QUESTION.options[1] }
      expect(chosenOption(asked, { ...ANSWER, by: 'owner' })).toEqual(chosen)
      expect(chosenOption(asked, ANSWER)).toEqual(decider === 'owner' ? { refused: [`answer.by: the owner decides ${kind}, not the window`] } : chosen)
    }
  })
})
