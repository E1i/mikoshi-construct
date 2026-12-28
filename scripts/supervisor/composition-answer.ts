import type { ContinuationReads } from '../core/decisions/card-decisions.js'
import type { QueueSource } from '../core/queue.js'
import type { AnswerPort, AnswerReadPort, AnswerRoundBus } from '../core/repositories/answer-repository.js'
import type { QueuePort } from '../core/repositories/queue-repository.js'
import type { AnswerParts } from '../nodes/answer/answer-candidates.js'
import { ANSWER_BUS_PARTS } from '../core/bus-adapter.js'
import { ownerQuestionAnswered } from '../core/bus-readings.js'
import { cardReadsOf } from '../core/card/card-reads.js'
import { withDecidedContinuations } from '../core/decisions/card-decisions.js'
import { events } from '../core/events-query.js'
import * as prs from '../core/pr/pr-readings.js'
import { answerReadingsOf, answerRepositoryOf } from '../core/repositories/answer-repository.js'
import { decisionReadsOf } from '../core/repositories/decision-repository.js'
import { queueRepositoryOf } from '../core/repositories/queue-repository.js'
import { decisionsInForceOn } from '../core/repositories/rule-repository.js'
import * as tasks from '../core/tasks-query.js'
import { answerSource } from '../nodes/answer/answer-candidates.js'
import { cardDecisionLines, decisionsInForceAt } from '../policy/shards.js'
import { cardTree } from '../ports/worktree-home.js'
import { downgradeParkedSource, noCardTreeSource, stopNoLongerHoldsSource } from './derive-queues.js'

const ANSWER_READS: AnswerReadPort = { ...ANSWER_BUS_PARTS, cardsOf: db => cardReadsOf(db, ANSWER_BUS_PARTS.cardJournal(db)), decisionsInForceAt: (db, now) => decisionsInForceAt(decisionsInForceOn(db), now), cardDecisionLines: (db, cardId, now) => cardDecisionLines(decisionsInForceOn(db), cardId, now), decisionRecordedAfter: (db, decisionId, eventId) => decisionReadsOf(db).recordedAfter(decisionId, eventId) }
const answers: AnswerRoundBus['answers'] = db => answerReadingsOf(db, ANSWER_READS)

export const ANSWER_BUS = { ...ANSWER_BUS_PARTS, cardTree, answers } as const

const [OPEN_PR_STATE, ANSWER_QUEUE] = ['open', 'answer']

export const CONTINUATION_READS: ContinuationReads = {
  events,
  taskOf: tasks.byKey,
  answersOfCard: (db, cardId) => tasks.ofCard(db, cardId, { queue: ANSWER_QUEUE }),
  answers: db => tasks.ofQueue(db, ANSWER_QUEUE),
  openPrOf: (db, cardId) => prs.ofCard(db, cardId).filter(row => row.state === OPEN_PR_STATE).at(-1) ?? null,
}

type SharedAnswerParts = Pick<AnswerParts, 'bus' | 'windowWho'> & Pick<AnswerPort, 'rules' | 'nobodyHolds'>

export function answerParts({ bus, windowWho, rules, nobodyHolds }: SharedAnswerParts): AnswerParts {
  const port: AnswerPort = { ...ANSWER_BUS_PARTS, ...ANSWER_READS, rules, nobodyHolds, continuations: (db, planned, how) => withDecidedContinuations(db, planned, how, CONTINUATION_READS) }
  return { bus, windowWho, answered: ownerQuestionAnswered, answers: db => answerRepositoryOf(db, port) }
}

export function noCardTreeRow(port: QueuePort): QueueSource {
  return noCardTreeSource(db => queueRepositoryOf(db, port))
}

export function downgradeParkedRow(port: QueuePort): QueueSource {
  return downgradeParkedSource(db => queueRepositoryOf(db, port))
}

export function stopNoLongerHoldsRow(port: QueuePort): QueueSource {
  return stopNoLongerHoldsSource(db => queueRepositoryOf(db, port), ownerQuestionAnswered)
}

export function answerQueueRow(parts: AnswerParts): QueueSource {
  return answerSource(parts)
}
