import type { DatabaseSync } from 'node:sqlite'
import type { AnswerReadPort, AnswerRules } from '../../core/repositories/answer-repository.js'
import type { AnswerBus } from '../../nodes/answer/answer-bus.js'
import type { AnswerParts } from '../../nodes/answer/answer-candidates.js'
import type { AnswerParts as AnswerExecutorParts } from '../../nodes/answer/answer-executor.js'
import type { StalledBus } from '../../supervisor/stalled-sessions.js'
import { WINDOW_WHO } from '../../../src/card/parking.js'
import { withDecidedContinuations } from '../../core/card-decisions.js'
import { cardReadsOf } from '../../core/card-reads.js'
import { ofCard as pullsOfCard } from '../../core/pr-readings.js'
import { answerReadingsOf, answerRepositoryOf } from '../../core/repositories/answer-repository.js'
import { Rejection } from '../../core/stored-event.js'
import { answerCandidates, answerSource } from '../../nodes/answer/answer-candidates.js'
import { AnswerExecutor } from '../../nodes/answer/answer-executor.js'
import { decisionRecordedAfter } from '../../policy/decisions/index.js'
import { cardDecisionLines, decisionsInForceAt } from '../../policy/shards.js'
import { answerExecutorBusOnFakeStore, answerPartsOnFakeStore } from './bus-fake.js'
import { cardBusOnTheFake, journalOf, MERGE_EXECUTOR_BUS, RULES } from './merge-detection.js'

export type { HoldingCardTransitions } from '../../nodes/answer/answer-executor.js'

const EXECUTOR_BUS = answerExecutorBusOnFakeStore(Rejection, MERGE_EXECUTOR_BUS, db => cardReadsOf(db, journalOf(db)))
const ANSWER_READS: AnswerReadPort = { ...EXECUTOR_BUS, decisionsInForceAt, cardDecisionLines, decisionRecordedAfter }

export const ANSWER_BUS: AnswerBus & StalledBus = { ...EXECUTOR_BUS, answers: db => answerReadingsOf(db, ANSWER_READS) }

export function answerPartsOf(rules: AnswerRules = RULES): AnswerParts {
  return answerPartsOnFakeStore(Rejection, { reads: ANSWER_READS, repositoryOf: answerRepositoryOf, cardsOf: cardBusOnTheFake, rules, continued: withDecidedContinuations, pullsOfCard, windowWho: WINDOW_WHO })
}

const ANSWER_PARTS = answerPartsOf()

export function answerCandidatesOf(db: DatabaseSync, ts: string, parts: AnswerParts = ANSWER_PARTS): ReturnType<typeof answerCandidates> {
  return answerCandidates(parts.answers(db), ts, parts)
}

export const ANSWER_QUEUE_SOURCE = answerSource(ANSWER_PARTS)

export function answerExecutorOf(parts: AnswerExecutorParts): AnswerExecutor {
  return new AnswerExecutor(parts)
}
