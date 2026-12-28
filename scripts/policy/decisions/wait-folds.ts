import type { DecisionRepository } from '../../core/decisions/decision-tables.js'
import { allowLiveCommandsEverPrinted, namesQueueLive } from '../live-decision.js'
import { waitsTheDecisionNames } from './index.js'

export interface DecisionAnswer {
  answer: string
  scope: string
  commands: string[]
  named: string[]
}

const QUEUE_NAME = /^[\w-]+$/

function commandsTheDecisionAnswers(text: string): string[] {
  const queue = text.trim().split(/\s+/).at(-1) ?? ''
  return QUEUE_NAME.test(queue) && namesQueueLive(text, queue) ? allowLiveCommandsEverPrinted(queue) : []
}

export function answersOfTheDecisions(decisions: Pick<DecisionRepository, 'ofEvent' | 'waitIdsAmong'>, eventId: number): DecisionAnswer[] {
  return decisions.ofEvent(eventId).map(({ decisionId, text, scope }) => ({
    answer: `D-${decisionId}`,
    scope,
    commands: commandsTheDecisionAnswers(text),
    named: waitsTheDecisionNames(decisions, text),
  }))
}
