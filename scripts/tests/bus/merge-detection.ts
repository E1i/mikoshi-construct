import type { CardBus } from '../../core/card/card-reads.js'
import type { CardDecisionReads } from '../../core/decisions/card-decisions.js'
import type { BusCardVersion, BusContract } from '../../core/ports/bus-contract.js'
import type { MergeRepository, MergeRules } from '../../core/repositories/merge-repository.js'
import type { CandidateRepository, QueuePass, QueuePassRepository, QueuePort, QueueRules, QueuesOf, ReviewRules } from '../../core/repositories/queue-repository.js'
import type { ReviewRules as ReviewRepositoryRules } from '../../core/repositories/review-repository.js'
import type { ExecutorParts, MergeRepositories } from '../../nodes/merge/merge-executor.js'
import type { DetectionScope } from './bus-fake.js'
import type { FakeMergeExecutorParts } from './fake/merge.js'
import type { Clock, FakeGitHub } from './github-fake.js'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { readAttachRecord } from '../../../src/commands/attach/record.js'
import { pathsOutsideTheBody } from '../../core/card/card-bodies.js'
import { cardHoldOn } from '../../core/card/card-hold.js'
import { cardReadsOf, closedWaitIds } from '../../core/card/card-reads.js'
import { cardDecisionReads, reviewedUnderTheCardDecision } from '../../core/decisions/card-decisions.js'
import { CARD_BLOCKS } from '../../core/decisions/inbox.js'
import { Rejection } from '../../core/events/stored-event.js'
import { messageOf } from '../../core/layout/errors.js'
import { mainsSinceLastMechanics, mergedCards, ofPr as pullOf, all as pullRequests } from '../../core/pr/pr-readings.js'
import { cardBodyReadsOf } from '../../core/repositories/card-body-repository.js'
import { decisionJournalOf } from '../../core/repositories/decision-repository.js'
import { mergeRepositoryOf } from '../../core/repositories/merge-repository.js'
import { verdictRecordsOf } from '../../core/repositories/pull-request-repository.js'
import { candidateRepositoryOf, queuePassOf, queueRepositoryOf } from '../../core/repositories/queue-repository.js'
import { reviewRepositoryOf } from '../../core/repositories/review-repository.js'
import { cardContract } from '../../intake/card-contract.js'
import { intakeRepositoryOf } from '../../intake/intake-repository.js'
import { mergeCandidates, mergeSkips, mergeSource, raiseReadyUnmerged } from '../../nodes/merge/merge-candidates.js'
import { MergeExecutor } from '../../nodes/merge/merge-executor.js'
import { inMergeScope, mergeScopeOf } from '../../nodes/merge/merge-worker.js'
import { MERGE_NODE } from '../../nodes/node-rows.js'
import { requiredCheckOf } from '../../ports/snapshot.js'
import { windowDecisionOfTheCard } from '../../supervisor/card-waits.js'
import { fastLaneOnTheBus } from '../../window/window-prs.js'
import { busContractOnFakeStore, cardJournalOnFakeStore, cardOpsOnFakeStore, contractOnFakeStore, decisionEventReadsOnFakeStore, decisionRequestsOnFakeStore, detectedOnFakeStore, FAKE_LATER_SHARDS, FAKE_REVIEWS_OF_A_PR, mergeExecutorBusOnFakeStore, mergeReadsOnFakeStore, queueBusOnFakeStore, roundReadsOnFakeStore } from './bus-fake.js'
import { activeDecisionsShard, activeWindowShards, bodiesOwnerAmendedFor, changesRoundsOf, decisionsInForceAt, expiredWindowShards, mayRequeueUnderTheRounds, mergeDecidedPastRoundLimit, outOfRounds, shardActive, unspentShard, withDecisionsHeldAt, witnessDenial, witnessSubjectOf } from './rules-on.js'

export { NO_FAST_LANE } from '../../core/repositories/merge-repository.js'
export { READY_UNMERGED_AFTER_MS } from '../../nodes/merge/merge-candidates.js'
export type { MergePartition, MergeRules } from '../../nodes/merge/merge-candidates.js'
export { FAST_LANE_STATUS, MERGE_QUEUE } from '../../nodes/merge/merge-executor.js'
export type { MergeOutcome, MergeTechnicalReason } from '../../nodes/merge/merge-executor.js'

const CARD_CONTRACT = path.resolve(import.meta.dirname, '../../../contract/factory/card.json')
const UNRECORDED_CARD_VERSION = 1
const DECISION_EVENT_READS = decisionEventReadsOnFakeStore(DatabaseSync, Rejection)

function cardVersionOfTheContract(): BusCardVersion {
  const { cardVersion } = JSON.parse(readFileSync(CARD_CONTRACT, 'utf8')) as { cardVersion: number }
  return {
    current: cardVersion,
    of: (payload) => {
      const recorded = payload === null ? undefined : (JSON.parse(payload) as Record<string, unknown>).cardVersion
      return typeof recorded === 'number' ? recorded : UNRECORDED_CARD_VERSION
    },
  }
}

export interface NodeBench {
  db: DatabaseSync
  gitHub: FakeGitHub
  clock: Clock
}

export const journalOf = cardJournalOnFakeStore(Rejection)
export const contract: BusContract = contractOnFakeStore(Rejection, { openReadOnly: file => new DatabaseSync(file, { readOnly: true }), cardVersion: cardVersionOfTheContract() })

export function decisionsAt(db: DatabaseSync, ts: string): ReturnType<typeof decisionsInForceAt> {
  return decisionsInForceAt(db, new Date(ts))
}

function latestDecisionOnTheCard(decisions: readonly { decisionId: number, cards: readonly number[] }[], cardId: number): number | undefined {
  return decisions.filter(decision => decision.cards.includes(cardId)).map(decision => decision.decisionId).sort((a, b) => a - b).at(-1)
}

const ROUNDS = roundReadsOnFakeStore(Rejection)
export const QUEUES = queueBusOnFakeStore(Rejection, contract, db => cardReadsOf(db, journalOf(db)))

export function decisionReadsOnTheCard(db: DatabaseSync, ts: string): CardDecisionReads {
  const { storedByKey } = decisionRequestsOnFakeStore(Rejection)
  return cardDecisionReads(db, decisionsAt(db, ts), { reviewsOfAPr: FAKE_REVIEWS_OF_A_PR, storedByKey, latestOnCard: latestDecisionOnTheCard, reopens: 'card_decision' })
}

function mergeRulesOnTheFake(): MergeRules & QueueRules {
  const rules: QueueRules = {
    queues: QUEUES,
    prs: pullRequests,
    mergedCards,
    decisionsAt,
    mayRequeue: (db, ts, task) => mayRequeueUnderTheRounds(db, ROUNDS, ts, task),
    mergeDecided: (db, ts, pr, head) => mergeDecidedPastRoundLimit(db, ROUNDS, ts, pr, head),
    outOfRounds: (db, queue, pr) => outOfRounds(db, ROUNDS, queue, pr),
    reviewedUnderTheCardDecision: (db, ts) => reviewedUnderTheCardDecision(decisionReadsOnTheCard(db, ts)),
  }
  return { ...rules, fastLane: fastLaneOnTheBus(contract.latest), bus: mergeReadsOnFakeStore(Rejection, journalOf, rules) }
}

export const RULES = mergeRulesOnTheFake()

export const MERGE_EXECUTOR_BUS = mergeExecutorBusOnFakeStore(Rejection, contract, { messageOf, openDecisionWaitsOfCard: (db, cardId) => cardReadsOf(db, journalOf(db)).openDecisionWaitsOfCard(cardId) })

function reviewRulesOn(reads: Parameters<typeof changesRoundsOf>[1] & Parameters<typeof activeDecisionsShard>[1]): ReviewRepositoryRules {
  return {
    changesRoundsOf: (db, pr, next) => changesRoundsOf(db, reads, pr, next),
    bodiesOwnerAmendedFor: (db, pr) => bodiesOwnerAmendedFor(db, reads, pr),
    decisionsShardActive: (db, now) => activeDecisionsShard(db, reads, now) !== null,
    decisionsInForceAt,
  }
}

export const BUS_CONTRACT = { ...busContractOnFakeStore(DatabaseSync, Rejection, MERGE_EXECUTOR_BUS), verdictRecordsOf, reviewRepositoryOf, reviewRulesOn, intakeRepositoryOf }

export function cardBusOnTheFake(db: DatabaseSync): CardBus {
  const journal = journalOf(db)
  return {
    ...cardReadsOf(db, journal),
    ...journal,
    ...cardOpsOnFakeStore(Rejection, db, {
      blocksFunction: CARD_BLOCKS,
      mergedCards: () => mergedCards(db),
      prOf: pr => pullOf(db, pr),
      pathsOutsideTheBody: (cardId, text) => pathsOutsideTheBody(db, cardId, text),
      decidedOnTheCardAfter: decisionJournalOf(db, DECISION_EVENT_READS).decidedOnTheCardAfter,
    }),
  }
}

export const QUEUE_PORT: QueuePort = { queues: QUEUES, prs: { all: pullRequests, ofPr: pullOf, mainsSinceLastMechanics }, cardBus: cardBusOnTheFake }
export const queuesOnTheFake: QueuesOf = db => queueRepositoryOf(db, QUEUE_PORT)

export function candidatesOnTheFake(db: DatabaseSync, rules: ReviewRules = RULES): CandidateRepository {
  return candidateRepositoryOf(db, rules)
}

export function queuePassOnTheFake(db: DatabaseSync, sources: QueuePass['sources'] = [], mayRequeue: QueuePass['mayRequeue'] = RULES.mayRequeue): QueuePassRepository {
  return queuePassOf(db, { ...QUEUE_PORT, sources, mayRequeue, decisionsAt, held: (bus, at, work) => withDecisionsHeldAt(bus, new Date(at), work) })
}

function mergesOnTheFake(db: DatabaseSync, rules: MergeRules = RULES): MergeRepository {
  return mergeRepositoryOf(db, { rules, laterShards: FAKE_LATER_SHARDS })
}

export function mergeCandidatesOf(db: DatabaseSync, ts: string, rules: MergeRules = RULES): ReturnType<typeof mergeCandidates> {
  return mergeCandidates(mergesOnTheFake(db, rules), ts)
}

export function mergeSkipsOf(db: DatabaseSync, ts: string, rules: MergeRules = RULES): ReturnType<typeof mergeSkips> {
  return mergeSkips(mergesOnTheFake(db, rules), ts)
}

export function raiseReadyUnmergedOf(db: DatabaseSync, ts: string, port: Parameters<typeof raiseReadyUnmerged>[2], rules: MergeRules = RULES): void {
  raiseReadyUnmerged(mergesOnTheFake(db, rules), ts, port)
}

export const MERGE_SOURCE = mergeSource((db: DatabaseSync) => mergesOnTheFake(db))

const requiredCheck = (): string => requiredCheckOf(readAttachRecord)

export interface MergeExecutorParts extends FakeMergeExecutorParts, Partial<Pick<ExecutorParts, 'requiredCheck' | 'windowDecision'>> {
  rules?: MergeRules
}

function mergeRepositoriesOnTheFake({ db, cards, run, silentMs, rules }: MergeExecutorParts): MergeRepositories {
  const bus = BUS_CONTRACT
  return {
    bus,
    merges: mergesOnTheFake(db, rules),
    cards: {
      contractOf: cardId => cardContract(cardBodyReadsOf(db), { lastHeartbeat: () => null }, cardId),
      holdOn: cardId => cardHoldOn(cards.busOf(db), cardId),
      openQuestionsOf: cardId => bus.openDecisionWaitsOfCard(db, cardId),
      widenedOnTheAdmission: (cardId, admission) => bus.widenedOnTheAdmission(db, cardId, admission),
      witnessSubjectOf: cardId => witnessSubjectOf(db, bus, cardId),
      witnessDenial: (cardId, head, base) => witnessDenial(db, bus, cardId, head, base),
    },
    shards: {
      expired: (now, actor) => expiredWindowShards(db, bus, now, actor),
      active: now => activeWindowShards(db, bus, now),
      activeForTheRun: () => shardActive(db, bus, run),
      unspent: (cardId, pr, decisions) => unspentShard(db, bus, cardId, pr, decisions),
    },
    tasks: {
      assertHeld: lease => bus.assertHeld(db, lease),
      complete: (ts, lease, outcome) => bus.completeTask(db, cards, ts, lease, outcome),
      fail: (ts, lease, failure, context) => bus.failTask(db, cards, ts, lease, failure, silentMs, context),
      release: (ts, lease, reason, context) => bus.releaseTask(db, cards, ts, lease, reason, context),
      wait: (ts, lease, wait, context) => void bus.delayTask(db, cards, ts, lease, wait, context),
      append: event => void bus.appendEvent(db, event),
      openOwnerWait: (closedWaits, ts, actor, { lift, ...ask }) => {
        const lifted = { ...ask, lift }
        bus.openOwnerWait(db, closedWaits, ts, actor, lifted)
      },
    },
    decisionsInForce: now => decisionsInForceAt(db, now),
    closedWaits: () => closedWaitIds(db),
    recordedPullRequest: pr => pullOf(db, pr),
    reviewsInFlightOn: (pr, head) => bus.reviewsInFlightOn(db, pr, head),
  }
}

export function mergeExecutorOf(parts: MergeExecutorParts): MergeExecutor {
  const { gitHub, put, publish, clock, pushPolicy, overlaps, windowDecision } = parts
  return new MergeExecutor({ ...mergeRepositoriesOnTheFake(parts), gitHub, put, publish, clock, pushPolicy, overlaps, windowDecision, requiredCheck: parts.requiredCheck ?? requiredCheck })
}

export const MERGE_NODE_WIRING = {
  declared: MERGE_NODE,
  scopeOf: mergeScopeOf,
  candidates: (db: DatabaseSync, ts: string) => mergeCandidatesOf(db, ts),
  executorOf: (parts: FakeMergeExecutorParts) => mergeExecutorOf({ windowDecision: windowDecisionOfTheCard, ...parts }),
}

export function detectMerge(bench: Pick<NodeBench, 'db' | 'gitHub' | 'clock'>, scope: DetectionScope = {}): void {
  const ts = bench.clock.now().toISOString()
  detectedOnFakeStore(Rejection, 'merge', bench.db, ts, mergeCandidatesOf(bench.db, ts).filter(task => inMergeScope(task, scope)))
}
