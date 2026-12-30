import type { Question } from '../core/ports/question.js'
import type { StandingFacts } from './standing-answers.js'
import { riskOf } from '../../src/card/risk.js'
import { QUESTION_KINDS } from '../core/ports/question.js'
import { standingDecisionOn } from './standing-answers.js'

export function r1PathOf(question: Question): string | undefined {
  return question.paths.find(file => riskOf(file).level === 'R1')
}

export function isTheOwners(question: Question, standing?: StandingFacts): boolean {
  if (r1PathOf(question) !== undefined)
    return true
  return QUESTION_KINDS[question.kind] === 'owner' && (standing === undefined || standingDecisionOn(question, standing) === null)
}

export function underItsStandingDecision(question: Question, standing: StandingFacts): Question {
  const decision = isTheOwners(question, standing) ? null : standingDecisionOn(question, standing)
  return decision === null ? question : { ...question, decision }
}
