import type { BusWaitAsk } from '../../core/ports/bus-contract.js'
import type { WindowAsked } from '../../core/ports/bus-questions.js'
import type { Question } from '../../core/ports/question.js'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import * as busQuestions from '../../core/ports/bus-questions.js'
import { OPTION_ACTIONS, parseQuestion, QUESTION_KINDS } from '../../core/ports/question.js'
import * as roundLimitQuestions from '../../nodes/review/round-limit-question.js'

const ROOT = fileURLToPath(new URL('../../../', import.meta.url))
const CARD = 3118
const PR = 2616
const TEXT = 'what happens next?'
const PATHS = ['scripts/core/db.ts', 'scripts/core/queue.ts']
const ROWS_TEXT = 'gate:bus grows, boundary:bus->ports grows and gate:bus grows again'

const HEAD = 'a'.repeat(40)
const WORDED_DOOR_AT = ['scripts/core/db.ts']

const {
  allowLiveQuestion,
  amendOwedQuestion,
  busRepairQuestion,
  deadEndQuestion,
  emptyRoundQuestion,
  growthQuestion,
  intakeChoicesQuestion,
  lostRecutQuestion,
  ownerMergeQuestion,
  releaseRunQuestion,
  roleStartQuestion,
  shardTermQuestion,
  stoppedCardQuestion,
  unprovenHolderQuestion,
  unreadableTreeQuestion,
  windowQuestion,
  witnessNotCheckedQuestion,
  wordedAsk,
} = busQuestions
const { roundLimitQuestion } = roundLimitQuestions

const windowAsked = (change: Partial<WindowAsked> = {}): WindowAsked => ({ need: 'decision', text: TEXT, card: CARD, pr: null, ...change })

const BUILT: Record<string, Question[]> = {
  allowLiveQuestion: [allowLiveQuestion(TEXT)],
  amendOwedQuestion: [amendOwedQuestion(CARD, null, TEXT, null), amendOwedQuestion(CARD, PR, TEXT, []), amendOwedQuestion(CARD, PR, TEXT, PATHS, 'D-441')],
  busRepairQuestion: [busRepairQuestion(TEXT)],
  deadEndQuestion: [deadEndQuestion(CARD, null, TEXT), deadEndQuestion(CARD, PR, TEXT)],
  emptyRoundQuestion: [emptyRoundQuestion(CARD, null, TEXT), emptyRoundQuestion(CARD, PR, TEXT)],
  growthQuestion: [growthQuestion(CARD, ROWS_TEXT), growthQuestion(null, TEXT)],
  intakeChoicesQuestion: [intakeChoicesQuestion(TEXT)],
  lostRecutQuestion: [lostRecutQuestion(CARD, PR, TEXT), lostRecutQuestion(CARD, PR, TEXT, 'the owner decides')],
  ownerMergeQuestion: [ownerMergeQuestion(CARD, PR, TEXT), ownerMergeQuestion(CARD, PR, TEXT, 'D-441'), ownerMergeQuestion(null, PR, TEXT), ownerMergeQuestion(null, null, TEXT)],
  releaseRunQuestion: [releaseRunQuestion(TEXT)],
  roleStartQuestion: [roleStartQuestion(TEXT)],
  roundLimitQuestion: [true, false].map(offersACut => roundLimitQuestion({ cardId: CARD, pr: PR, head: HEAD, line: TEXT, blocking: [TEXT], repeats: false, offersACut })),
  shardTermQuestion: [shardTermQuestion(TEXT)],
  stoppedCardQuestion: [stoppedCardQuestion(CARD, TEXT), stoppedCardQuestion(CARD, TEXT, PATHS, 'D-441')],
  unprovenHolderQuestion: [unprovenHolderQuestion(TEXT)],
  unreadableTreeQuestion: [unreadableTreeQuestion(CARD, PR, TEXT)],
  windowQuestion: [windowQuestion(windowAsked()), windowQuestion(windowAsked({ need: 'command', command: 'pnpm bus' })), windowQuestion(windowAsked({ need: 'merge', pr: PR })), windowQuestion(windowAsked({ options: ['a: first', 'b: second'], recommended: '2' }))],
  witnessNotCheckedQuestion: [witnessNotCheckedQuestion(CARD, TEXT)],
}

const actionsOf = (question: Question): (string | undefined)[] => question.options.map(option => option.action)

function productSources(): { file: string, source: string }[] {
  return readdirSync(path.join(ROOT, 'scripts'), { recursive: true, encoding: 'utf8' })
    .map(file => path.posix.join('scripts', file.split(path.sep).join('/')))
    .filter(file => file.endsWith('.ts') && !file.startsWith('scripts/tests/'))
    .map(file => ({ file, source: readFileSync(path.join(ROOT, file), 'utf8') }))
}

function objectAt(source: string, start: number): string {
  let depth = 0
  for (let at = start; at < source.length; at++) {
    depth += source[at] === '{' ? 1 : source[at] === '}' ? -1 : 0
    if (depth === 0)
      return source.slice(start, at + 1)
  }
  return source.slice(start)
}

const ASK_LITERAL = /\{\s*need(?::\s*'(?:decision|merge|command)'(?:\s+as\s+const)?)?,/g
const TYPE_OR_BUILDER_ARGUMENT = /(?:Omit<\w+, 'question'> = |> & |windowQuestion\()$/
const TAKEN_APART = /^(?: = |: WindowAsked\b)/
const HANDS_A_QUESTION = /\bquestion[:,]|\.\.\.askOfTheRow\(/

function asksIn(source: string): string[] {
  return [...source.matchAll(ASK_LITERAL)].flatMap(({ index }) => {
    const literal = objectAt(source, index)
    const isAnAsk = !TYPE_OR_BUILDER_ARGUMENT.test(source.slice(0, index)) && !TAKEN_APART.test(source.slice(index + literal.length))
    return isAnAsk ? [literal] : []
  })
}

describe('the questions the bus asks itself', () => {
  it('every question the bus builds is accepted by the contract and recommends one of its options', () => {
    expect(Object.keys(BUILT).sort()).toEqual([...Object.keys(busQuestions), ...Object.keys(roundLimitQuestions)].filter(name => name.endsWith('Question')).sort())
    for (const [name, questions] of Object.entries(BUILT)) {
      for (const question of questions) {
        expect(parseQuestion(question), name).toEqual({ record: question })
        expect(question.options[question.recommended - 1], name).toBeDefined()
      }
    }
  })

  it('a kind the window decides is asked only where the window amends the card', () => {
    const byTheWindow = Object.entries(BUILT).filter(([, questions]) => questions.some(({ kind }) => QUESTION_KINDS[kind] === 'window')).map(([name]) => name)
    expect(byTheWindow).toEqual(['amendOwedQuestion'])
    expect(BUILT.amendOwedQuestion.map(({ kind }) => kind)).toEqual(['agent-question', 'outside-touches', 'outside-touches'])
  })

  it('the kinds only the bus asks are the owner\'s and each is built here', () => {
    const built = new Set(Object.values(BUILT).flat().map(({ kind }) => kind))
    expect(busQuestions.KINDS_ONLY_THE_BUS_ASKS.filter(kind => !built.has(kind) || QUESTION_KINDS[kind] !== 'owner')).toEqual([])
  })

  it('are built with no database', () => {
    expect(readFileSync(path.join(ROOT, 'scripts/core/ports/bus-questions.ts'), 'utf8')).not.toMatch(/node:sqlite|DatabaseSync/)
  })

  it('names the paths it widens, the decision it stands on and each ratchet row once', () => {
    expect(amendOwedQuestion(CARD, PR, TEXT, PATHS, 'D-441')).toMatchObject({ card: CARD, paths: PATHS, decision: 'D-441', options: [{ action: 'widen' }, { action: 'answer' }] })
    expect(stoppedCardQuestion(CARD, TEXT, PATHS)).toMatchObject({ paths: PATHS, options: [{ action: 'widen' }, {}] })
    expect(growthQuestion(CARD, ROWS_TEXT)).toMatchObject({ kind: 'ratchet-growth', paths: ['contract/ratchet.json'], rows: ['gate:bus', 'boundary:bus->ports'], recommended: 2 })
    expect(growthQuestion(CARD, TEXT)).not.toHaveProperty('rows')
  })

  it('a card goes back to the launch without a pull request and to an answer round with one', () => {
    const goesOn = (pr: number | null): (string | undefined)[][] => [deadEndQuestion(CARD, pr, TEXT), emptyRoundQuestion(CARD, pr, TEXT), unreadableTreeQuestion(CARD, pr, TEXT), amendOwedQuestion(CARD, pr, TEXT, null)].map(actionsOf)
    expect(goesOn(null)).toEqual([['launch', 'window-takes'], ['launch', 'window-takes'], ['launch', 'window-takes'], ['window-takes', 'launch']])
    expect(goesOn(PR)).toEqual([['answer', 'window-takes'], ['answer', 'window-takes'], ['answer', 'window-takes'], ['window-takes', 'answer']])
    expect(amendOwedQuestion(CARD, null, TEXT, null).options[1]!.effect).not.toContain('answer round')
  })

  it('only the growth of a card is allowed by an option, and a growth with no card says that it allows nothing', () => {
    expect(actionsOf(growthQuestion(CARD, ROWS_TEXT))).toEqual(['allow-growth', 'answer'])
    expect(actionsOf(growthQuestion(null, ROWS_TEXT))).toEqual([undefined, 'window-takes'])
    expect(growthQuestion(null, ROWS_TEXT).options[0]!.effect).toContain('the bus allows no row by it')
  })

  it('the question of an owner merge offers no merge action', () => {
    const merges = [...BUILT.ownerMergeQuestion, windowQuestion(windowAsked({ need: 'merge', pr: PR })), windowQuestion(windowAsked({ need: 'merge', card: null }))]
    expect(OPTION_ACTIONS).toContain('merge')
    for (const question of merges) {
      expect(question.kind).toBe('owner-merges')
      expect(actionsOf(question)).not.toContain('merge')
      expect(question.options[0]).toMatchObject({ label: 'I merge it on GitHub', action: 'keep-open' })
    }
    expect(() => windowQuestion(windowAsked({ need: 'merge', pr: PR, options: ['merge: the bus merges it', 'wait: not yet'] }))).toThrow('a merge wait takes no options')
  })
})

describe('the door of an owner wait', () => {
  it('no caller opens an owner wait without a question', () => {
    const asks = productSources().flatMap(({ file, source }) => asksIn(source).filter(ask => !ask.includes('\'owner.wait\'')).map(ask => ({ file, ask })))
    const withQuestion = asks.filter(({ ask }) => HANDS_A_QUESTION.test(ask))
    const without = asks.filter(({ ask }) => !HANDS_A_QUESTION.test(ask))
    expect(without.map(({ file }) => file)).toEqual([])
    expect(withQuestion.map(({ file }) => file)).toEqual(expect.arrayContaining(['scripts/nodes/review/pr-close.ts', 'scripts/nodes/review/tail-card.ts']))
    expect(new Set(withQuestion.map(({ file }) => file)).size).toBeGreaterThanOrEqual(15)
  })

  it('no node is bound to the door that takes words', () => {
    const named = productSources().filter(({ source }) => /\bopenWordedWait\b/.test(source)).map(({ file }) => file)
    expect(named.sort()).toEqual(WORDED_DOOR_AT)
  })

  it('takes the text of the wait from the question and leaves the rest of the ask as it is', () => {
    const question = releaseRunQuestion(TEXT)
    const ask: BusWaitAsk = { need: 'decision', question, command: 'pnpm owner:answer', card: CARD, lift: { on: ['decision'] } }
    expect(wordedAsk(ask)).toEqual({ ...ask, text: TEXT })
  })

  it('refuses at run time an ask with no question and one with a question the contract does not accept', () => {
    expect(() => wordedAsk({ need: 'decision', text: TEXT } as unknown as BusWaitAsk)).toThrow('an owner wait carries no question the contract accepts: question: expected an object; nothing written')
    expect(() => wordedAsk({ need: 'decision', question: { ...releaseRunQuestion(TEXT), recommended: 3 } })).toThrow('question.recommended: 3 is not one of the 2 options')
  })
})

describe('the options of a window question', () => {
  it('are go on and do not go on when none is given, and say that the answer runs no command', () => {
    expect(windowQuestion(windowAsked()).options).toEqual([
      { label: 'go on', effect: 'the window goes on as it proposes' },
      { label: 'do not go on', effect: 'the window leaves it and follows your comment' },
    ])
    expect(windowQuestion(windowAsked({ command: 'pnpm bus' })).options[0].effect).toContain('the answer does not run pnpm bus')
  })

  it('are the given ones, split at the first colon', () => {
    expect(windowQuestion(windowAsked({ options: ['a: first: now', ' b : second'], recommended: '2' }))).toMatchObject({ recommended: 2, options: [{ label: 'a', effect: 'first: now' }, { label: 'b', effect: 'second' }] })
  })

  it.each(['alone', ': no label', 'no effect: '])('refuse %j', (said) => {
    expect(() => windowQuestion(windowAsked({ options: [said, 'b: second'] }))).toThrow('reads "<label>: <effect>"')
  })
})
