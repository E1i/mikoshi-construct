import type { Question, QuestionKind } from '../../core/question.js'
import type { SessionQuestion } from '../../policy/session-question.js'
import type { Role } from '../../ports/client/contract.js'
import { describe, expect, it } from 'vitest'
import { answerQuestion } from '../../nodes/answer/answer-questions.js'
import { sessionQuestions } from '../../nodes/launch/session-questions.js'
import { ROLE_CONTRACTS } from '../../policy/role-contract.js'
import { readSessionQuestion } from '../../policy/session-question.js'
import { blockOf, questionRecord } from '../nodes/question-report.js'

const ORIGIN = { id: 'asked:1', card: 3126, worktree: '/tree' }
const FREE_PATH = 'scripts/core/layer-map.ts'
const R1_PATH = 'eslint.config.mjs'
const SESSION_ROLES = (Object.keys(ROLE_CONTRACTS) as Role[]).filter(role => role !== 'window')

function rawOf(kind: QuestionKind, paths: string[] = []): string {
  return JSON.stringify(questionRecord('which reader?', { kind, paths }))
}

function asked(role: Role, raw: string): SessionQuestion {
  return readSessionQuestion(raw, { ...ORIGIN, role, notJson: 'not JSON' })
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
