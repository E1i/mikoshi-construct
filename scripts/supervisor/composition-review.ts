import type { CardsSelected } from '../ci/card-automaton.js'
import type { CardDecisionSources } from '../core/card-decisions.js'
import type { QueueSource } from '../core/queue.js'
import type { ClientAdapter } from '../ports/client/contract.js'
import type { ReviewRules } from './derive-queues.js'
import type { SessionMeasure } from './heartbeat.js'
import { BUS_CONTRACT } from '../core/bus-adapter.js'
import { cardDecisionReads, reviewsTheCardDecisionReopens } from '../core/card-decisions.js'
import { reviewInputOf, reviewInputOfKey, taskKey } from '../core/identifiers.js'
import { expireLeases, leaseNext, leaseQueued, RENEW_MS, renewLease, supersedeLease } from '../core/lease.js'
import { busWriteAt, ChildLog, DRY_RUN_ACTOR, Node, runNode, TREE_LEFT, UNDERSTOOD_NOW } from '../core/node.js'
import * as prs from '../core/pr-readings.js'
import { cardBodyShaOfCard, keyOf, LEASED, taskRow } from '../core/queue.js'
import * as tasks from '../core/tasks-query.js'
import { cardTree } from '../ports/worktree-home.js'
import { causeGoneSource, reviewCandidates } from './derive-queues.js'
import { measureCardSession } from './heartbeat.js'

export const REVIEW_BUS = { ...BUS_CONTRACT, Node, runNode, UNDERSTOOD_NOW, DRY_RUN_ACTOR, LEASED, TREE_LEFT, RENEW_MS, ChildLog, busWriteAt, cardBodyShaOfCard, expireLeases, leaseNext, leaseQueued, renewLease, supersedeLease, reviewInputOf, reviewInputOfKey, taskKey, tasksOfQueue: tasks.ofQueue, cardTree } as const

export const cardSessionMeasure: (client: ClientAdapter) => SessionMeasure = measureCardSession

export function reviewsDue(rules: ReviewRules): Required<QueueSource>['enqueue'] {
  return (db, ts) => reviewCandidates(db, ts, rules)
}

export function reviewCardsSelected(rules: ReviewRules): CardsSelected {
  return (db, ts) => reviewCandidates(db, ts, rules).map(task => task.cardId)
}

function reopenedReviews(rules: ReviewRules, sources: CardDecisionSources): Required<QueueSource>['requeue'] {
  return (db, ts) => reviewsTheCardDecisionReopens(cardDecisionReads(db, rules.decisionsAt(db, ts), sources), reviewCandidates(db, ts, rules), keyOf, key => taskRow(db, key))
}

export function reviewQueueRow(rules: ReviewRules, sources: CardDecisionSources): QueueSource {
  return causeGoneSource(rules.queues, prs, reopenedReviews(rules, sources))
}
