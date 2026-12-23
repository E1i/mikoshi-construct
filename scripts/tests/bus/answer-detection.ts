import type { DatabaseSync } from 'node:sqlite'
import type { AnswerParts } from '../../nodes/answer/answer-candidates.js'
import type { AnswerParts as AnswerExecutorParts } from '../../nodes/answer/answer-executor.js'
import { WINDOW_WHO } from '../../../src/card/parking.js'
import { withDecidedContinuations } from '../../core/card-decisions.js'
import { ofCard as pullsOfCard } from '../../core/pr-readings.js'
import { Rejection } from '../../core/stored-event.js'
import { answerCandidates, answerSource } from '../../nodes/answer/answer-candidates.js'
import { AnswerExecutor } from '../../nodes/answer/answer-executor.js'
import { answerPartsOnFakeStore } from './bus-fake.js'
import { cardBusOnTheFake, RULES } from './merge-detection.js'

export type { HoldingCardTransitions } from '../../nodes/answer/answer-executor.js'

export function answerPartsOf(rules: AnswerParts['rules'] = RULES): AnswerParts {
  return answerPartsOnFakeStore(Rejection, { cardsOf: cardBusOnTheFake, rules, continued: withDecidedContinuations, pullsOfCard, windowWho: WINDOW_WHO })
}

const ANSWER_PARTS = answerPartsOf()

export function answerCandidatesOf(db: DatabaseSync, ts: string, parts: AnswerParts = ANSWER_PARTS): ReturnType<typeof answerCandidates> {
  return answerCandidates(db, ts, parts)
}

export const ANSWER_QUEUE_SOURCE = answerSource(ANSWER_PARTS)

export function answerExecutorOf(parts: AnswerExecutorParts): AnswerExecutor {
  return new AnswerExecutor(parts)
}
