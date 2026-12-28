import type { Question } from '../core/ports/question.js'
import { riskOf } from '../../src/card/risk.js'
import { QUESTION_KINDS } from '../core/ports/question.js'

export function r1PathOf(question: Question): string | undefined {
  return question.paths.find(file => riskOf(file).level === 'R1')
}

export function isTheOwners(question: Question): boolean {
  return QUESTION_KINDS[question.kind] === 'owner' || r1PathOf(question) !== undefined
}
