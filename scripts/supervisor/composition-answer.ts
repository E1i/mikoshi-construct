import type { ContinuationReads } from '../core/card-decisions.js'
import type { QueueSource } from '../core/queue.js'
import type { AnswerParts } from '../nodes/answer/answer-candidates.js'
import type { QueueBus } from './derive-queues.js'
import { ANSWER_BUS_PARTS } from '../core/bus-adapter.js'
import { ownerQuestionAnswered } from '../core/bus-readings.js'
import { withDecidedContinuations } from '../core/card-decisions.js'
import { events } from '../core/events-query.js'
import * as prs from '../core/pr-readings.js'
import * as tasks from '../core/tasks-query.js'
import { answerSource } from '../nodes/answer/answer-candidates.js'
import { cardTree } from '../ports/worktree-home.js'
import { downgradeParkedSource, noCardTreeSource, stopNoLongerHoldsSource } from './derive-queues.js'

export const ANSWER_BUS = { ...ANSWER_BUS_PARTS, cardTree } as const

const [OPEN_PR_STATE, ANSWER_QUEUE] = ['open', 'answer']

export const CONTINUATION_READS: ContinuationReads = {
  events,
  taskOf: tasks.byKey,
  answersOfCard: (db, cardId) => tasks.ofCard(db, cardId, { queue: ANSWER_QUEUE }),
  answers: db => tasks.ofQueue(db, ANSWER_QUEUE),
  openPrOf: (db, cardId) => prs.ofCard(db, cardId).filter(row => row.state === OPEN_PR_STATE).at(-1) ?? null,
}

export const answerParts = (shared: Omit<AnswerParts, 'answered' | 'continuations'>): AnswerParts => ({ ...shared, answered: ownerQuestionAnswered, continuations: (db, planned, how) => withDecidedContinuations(db, planned, how, CONTINUATION_READS) })

export function noCardTreeRow(queues: QueueBus): QueueSource {
  return noCardTreeSource(queues, prs)
}

export function downgradeParkedRow(queues: QueueBus): QueueSource {
  return downgradeParkedSource(queues, prs)
}

export function stopNoLongerHoldsRow(queues: QueueBus, cardBus: Parameters<typeof stopNoLongerHoldsSource>[3]): QueueSource {
  return stopNoLongerHoldsSource(queues, prs, ownerQuestionAnswered, cardBus)
}

export function answerQueueRow(parts: AnswerParts): QueueSource {
  return answerSource(parts)
}
