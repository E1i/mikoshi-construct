import type { CardsSelected } from '../ci/card-automaton.js'
import type { CardDecisionSources } from '../core/card-decisions.js'
import type { QueueSource } from '../core/queue.js'
import type { QueuePort, ReviewRules } from '../core/repositories/queue-repository.js'
import type { ClientAdapter } from '../ports/client/contract.js'
import type { SessionMeasure } from './heartbeat.js'
import { BUS_CONTRACT } from '../core/bus-adapter.js'
import { cardDecisionReads, reviewsTheCardDecisionReopens } from '../core/card-decisions.js'
import { openWordedWait } from '../core/db.js'
import { reviewInputOf, reviewInputOfKey, taskKey } from '../core/identifiers.js'
import { expireLeases, leaseNext, leaseQueued, RENEW_MS, renewLease, supersedeLease } from '../core/lease.js'
import { busWriteAt, ChildLog, DRY_RUN_ACTOR, Node, runNode, TREE_LEFT, UNDERSTOOD_NOW } from '../core/node.js'
import { cardBodyShaOfCard, keyOf, LEASED, taskRow } from '../core/queue.js'
import { candidateRepositoryOf, queueRepositoryOf } from '../core/repositories/queue-repository.js'
import * as tasks from '../core/tasks-query.js'
import { cardTree } from '../ports/worktree-home.js'
import { causeGoneSource, reviewCandidates } from './derive-queues.js'
import { measureCardSession } from './heartbeat.js'

export const REVIEW_BUS = { ...BUS_CONTRACT, openOwnerWait: openWordedWait, Node, runNode, UNDERSTOOD_NOW, DRY_RUN_ACTOR, LEASED, TREE_LEFT, RENEW_MS, ChildLog, busWriteAt, cardBodyShaOfCard, expireLeases, leaseNext, leaseQueued, renewLease, supersedeLease, reviewInputOf, reviewInputOfKey, taskKey, tasksOfQueue: tasks.ofQueue, cardTree } as const

export const cardSessionMeasure: (client: ClientAdapter) => SessionMeasure = measureCardSession

export function reviewsDue(rules: ReviewRules): Required<QueueSource>['enqueue'] {
  return (db, ts) => reviewCandidates(candidateRepositoryOf(db, rules), ts)
}

export const reviewCardsSelected: (rules: ReviewRules) => CardsSelected = rules => (db, ts) => reviewsDue(rules)(db, ts).map(task => task.cardId)

function reopenedReviews(rules: ReviewRules, sources: CardDecisionSources): Required<QueueSource>['requeue'] {
  return (db, ts) => reviewsTheCardDecisionReopens(cardDecisionReads(db, rules.decisionsAt(db, ts), sources), reviewsDue(rules)(db, ts), keyOf, key => taskRow(db, key))
}

export function reviewQueueRow(rules: ReviewRules, port: QueuePort, sources: CardDecisionSources): QueueSource {
  return causeGoneSource(db => queueRepositoryOf(db, port), reopenedReviews(rules, sources))
}
