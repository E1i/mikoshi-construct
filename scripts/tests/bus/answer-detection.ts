import type { DatabaseSync } from 'node:sqlite'
import type { AnswerReadPort, AnswerRounds, AnswerRules } from '../../core/repositories/answer-repository.js'
import type { StalledRoundPort } from '../../core/repositories/round-repository.js'
import type { AnswerBus, HoldingCardTransitions } from '../../nodes/answer/answer-bus.js'
import type { AnswerParts } from '../../nodes/answer/answer-candidates.js'
import type { ExecutorPartsOnTheBus } from './fake/answer.js'
import process from 'node:process'
import { WINDOW_WHO } from '../../../src/card/parking.js'
import { cardReadsOf } from '../../core/card/card-reads.js'
import { withDecidedContinuations } from '../../core/decisions/card-decisions.js'
import { Rejection } from '../../core/events/stored-event.js'
import { ofCard as pullsOfCard } from '../../core/pr/pr-readings.js'
import { answerReadingsOf, answerRepositoryOf, answerRoundsOf } from '../../core/repositories/answer-repository.js'
import { answerCandidates, answerSource } from '../../nodes/answer/answer-candidates.js'
import { AnswerExecutor } from '../../nodes/answer/answer-executor.js'
import { realCardTrees } from '../../nodes/answer/card-tree.js'
import { answerExecutorBusOnFakeStore, answerPartsOnFakeStore } from './bus-fake.js'
import { decisionRecordedAfter } from './decisions-on.js'
import { cardBusOnTheFake, journalOf, MERGE_EXECUTOR_BUS, RULES } from './merge-detection.js'
import { activeDecisionsShard, cardDecisionLines, decisionsInForceAt } from './rules-on.js'

export type { HoldingCardTransitions } from '../../nodes/answer/answer-bus.js'

const EXECUTOR_BUS = answerExecutorBusOnFakeStore(Rejection, MERGE_EXECUTOR_BUS, db => cardReadsOf(db, journalOf(db)))
const ANSWER_READS: AnswerReadPort = { ...EXECUTOR_BUS, decisionsInForceAt, cardDecisionLines, decisionRecordedAfter }

export const ANSWER_BUS: AnswerBus & StalledRoundPort = { ...EXECUTOR_BUS, answers: db => answerReadingsOf(db, ANSWER_READS) }

export function answerPartsOf(rules: AnswerRules = RULES): AnswerParts {
  return answerPartsOnFakeStore(Rejection, { reads: ANSWER_READS, repositoryOf: answerRepositoryOf, cardsOf: cardBusOnTheFake, rules, continued: withDecidedContinuations, pullsOfCard, windowWho: WINDOW_WHO })
}

const ANSWER_PARTS = answerPartsOf()

export function answerCandidatesOf(db: DatabaseSync, ts: string, parts: AnswerParts = ANSWER_PARTS): ReturnType<typeof answerCandidates> {
  return answerCandidates(parts.answers(db), ts, parts)
}

export const ANSWER_QUEUE_SOURCE = answerSource(ANSWER_PARTS)

export function answerRoundsOnTheFake(db: DatabaseSync, cards: HoldingCardTransitions): AnswerRounds {
  return answerRoundsOf(db, { cards, decisionsShardAt: (on, now) => activeDecisionsShard(on, cards.bus, now) })
}

export class AnswerExecutorOnTheFake extends AnswerExecutor {
  constructor({ db, cards, trees = realCardTrees(cards.bus.cardTree, process.env, Date.now), ...parts }: ExecutorPartsOnTheBus) {
    super({ ...parts, trees, answers: answerRoundsOnTheFake(db, cards) })
  }
}

export function answerExecutorOf(parts: ExecutorPartsOnTheBus): AnswerExecutor {
  return new AnswerExecutorOnTheFake(parts)
}
