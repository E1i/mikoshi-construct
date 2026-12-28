import type { Question, QuestionKind } from '../../core/ports/question.js'
import type { AskedIn, RealSpelling, SessionQuestion, TreeText } from '../../policy/session-question.js'
import type { Role } from '../../ports/client/contract.js'
import { describe, expect, it } from 'vitest'
import { RATCHET_FILE } from '../../core/layout/factory-paths.js'
import { parseQuestion } from '../../core/ports/question.js'
import { answerQuestion } from '../../nodes/answer/answer-questions.js'
import { sessionQuestions } from '../../nodes/launch/session-questions.js'
import { ROLE_CONTRACTS } from '../../policy/role-contract.js'
import { readSessionQuestion } from '../../policy/session-question.js'
import { blockOf, questionRecord } from '../nodes/question-report.js'

const ORIGIN = { id: 'asked:1', card: 3126, worktree: '/tree' }
const FREE_PATH = 'scripts/core/quality/layer-map.ts'
const R1_PATH = 'eslint.config.mjs'
const SESSION_ROLES = (Object.keys(ROLE_CONTRACTS) as Role[]).filter(role => role !== 'window')

function rawOf(kind: QuestionKind, paths: string[] = []): string {
  return JSON.stringify(questionRecord('which reader?', { kind, paths }))
}

const NO_LINKS: RealSpelling = file => file
const NO_FILES: TreeText = () => null

function asked(role: Role, raw: string, read: Partial<Pick<AskedIn, 'realSpelling' | 'treeText'>> = {}): SessionQuestion {
  return readSessionQuestion(raw, { ...ORIGIN, role, realSpelling: NO_LINKS, treeText: NO_FILES, notJson: 'not JSON', ...read })
}

function recordOf(raw: string): { record: Question } {
  return { record: { ...JSON.parse(raw) as Question, id: ORIGIN.id, card: ORIGIN.card } }
}

function settles(role: Role, kind: QuestionKind): string {
  return `question.kind: the role ${role} decides ${kind} itself, so its session settles the question and does not ask it`
}

function whileDeciding(role: Role, decides: readonly QuestionKind[], run: () => void): void {
  const contract = ROLE_CONTRACTS[role]
  const kept = contract.decides
  contract.decides = decides
  try {
    run()
  }
  finally {
    contract.decides = kept
  }
}

describe('the question of a session and the contract of its role', () => {
  it('a question the asking role decides itself is refused by its kind', () => {
    const raw = rawOf('agent-question', [FREE_PATH])
    expect(asked('window', raw)).toEqual({ refused: { raw, reasons: [settles('window', 'agent-question')], owners: false } })
    for (const role of SESSION_ROLES) {
      whileDeciding(role, ['agent-question'], () => {
        expect(asked(role, raw), role).toEqual({ refused: { raw, reasons: [settles(role, 'agent-question')], owners: false } })
        expect(asked(role, rawOf('witness-moved')), role).toHaveProperty('record')
      })
    }
  })

  it('no session role decides a kind today, so its question is read', () => {
    const raw = rawOf('agent-question', [FREE_PATH])
    for (const role of SESSION_ROLES)
      expect(asked(role, raw), role).toEqual(recordOf(raw))
  })

  it('a question about a path of risk R1 stays the owner\'s, whatever its role decides', () => {
    for (const file of [R1_PATH, `./${R1_PATH}`])
      expect(asked('window', rawOf('agent-question', [file])), file).toEqual(recordOf(rawOf('agent-question', [R1_PATH])))
  })

  it('a question with a path and no widen option is refused with the mark, the path and the missing action', () => {
    const unwidened = (change: Partial<Question>): string => JSON.stringify(questionRecord('may it?', { options: [{ label: 'yes', effect: 'the card goes on' }, { label: 'no', effect: 'the card is cut' }], ...change }))
    const raw = unwidened({ paths: [FREE_PATH] })
    expect(asked('launch', raw)).toEqual({ refused: { raw, reasons: [expect.stringMatching(new RegExp(`${FREE_PATH}.*"action": "widen"`))], owners: false, lacksWiden: true } })
    expect(asked('launch', unwidened({ paths: [R1_PATH] }))).toMatchObject({ refused: { owners: true, lacksWiden: true } })
    expect(parseQuestion(JSON.parse(raw))).toHaveProperty('record')

    expect(asked('launch', unwidened({}))).toHaveProperty('record')
    const second = { paths: [FREE_PATH], options: [{ label: 'no', effect: 'cut' }, { label: 'yes', effect: 'goes on', action: 'widen' as const }] }
    expect(asked('launch', unwidened(second))).toHaveProperty('record')
  })

  it('the refusal of another fault carries no mark, and a ratchet question needs no widen option', () => {
    const options = [{ label: 'yes', effect: 'the card goes on' }, { label: 'no', effect: 'the card is cut' }]
    const faulty = asked('window', JSON.stringify(questionRecord('may it?', { kind: 'agent-question', paths: [FREE_PATH], options })))
    expect(faulty).toMatchObject({ refused: { reasons: [settles('window', 'agent-question'), expect.stringContaining('"action": "widen"')] } })
    expect(faulty).not.toHaveProperty('refused.lacksWiden')

    const growth = asked('launch', JSON.stringify(questionRecord('may it grow?', { kind: 'ratchet-growth', paths: [FREE_PATH], options })))
    expect(growth).toMatchObject({ refused: { reasons: [expect.stringContaining('question.rows')] } })
  })

  it('a question is judged with no tree on the disk', () => {
    const throughTheLink: RealSpelling = file => file.replace(/^\/link(?=\/|$)/, ORIGIN.worktree)
    const linked = rawOf('agent-question', [`/link/${R1_PATH}`])
    expect(asked('launch', linked, { realSpelling: throughTheLink })).toEqual(recordOf(rawOf('agent-question', [R1_PATH])))
    expect(asked('launch', linked)).toEqual(recordOf(linked))

    const raw = JSON.stringify(questionRecord('may it grow?', { kind: 'ratchet-growth', rows: ['lines:a', 'lines:b'] }))
    const holding = (text: string | null): SessionQuestion => asked('launch', raw, { treeText: (worktree, file) => worktree === ORIGIN.worktree && file === RATCHET_FILE.path ? text : '{}' })
    expect(holding('{"lines:a":1,"lines:b":2}')).toEqual(recordOf(raw))
    expect(holding('{"lines:a":1}')).toEqual({ refused: { raw, reasons: [`question.rows[1]: lines:b is not a row of ${RATCHET_FILE.path}`], owners: true } })
    for (const unread of [null, '{', '[]'])
      expect(holding(unread), String(unread)).toEqual({ refused: { raw, reasons: [`question.rows: ${RATCHET_FILE.path} of the tree could not be read`], owners: true } })
  })

  it('a launch, a ladder and an answer are each read by the contract of their own role', () => {
    const raw = rawOf('agent-question')
    const refusedOf = (role: Role): unknown => sessionQuestions(blockOf(raw), { role, card: ORIGIN.card, start: 'start', worktree: ORIGIN.worktree }).refused
    whileDeciding('answer', ['agent-question'], () => {
      expect(answerQuestion(raw, ORIGIN)).toMatchObject({ refused: { reasons: [settles('answer', 'agent-question')] } })
      expect(refusedOf('launch')).toEqual([])
    })
    whileDeciding('ladder', ['agent-question'], () => {
      expect(answerQuestion(raw, ORIGIN)).toHaveProperty('record')
      expect(refusedOf('launch')).toEqual([])
      expect(refusedOf('ladder')).toEqual([{ raw, reasons: [settles('ladder', 'agent-question')], owners: false }])
    })
  })
})
