import type { BusCardVersion, BusContract } from '../../core/bus-contract.js'
import type { CardDecisionReads } from '../../core/card-decisions.js'
import type { CardBus } from '../../core/card-reads.js'
import type { MergeRules } from '../../nodes/merge/merge-candidates.js'
import type { ExecutorParts } from '../../nodes/merge/merge-executor.js'
import type { QueueRules } from '../../supervisor/derive-queues.js'
import type { DetectionScope } from './bus-fake.js'
import type { Clock, FakeGitHub } from './github-fake.js'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { readAttachRecord } from '../../../src/commands/attach/record.js'
import { pathsOutsideTheBody } from '../../core/card-bodies.js'
import { cardDecisionReads, reviewedUnderTheCardDecision } from '../../core/card-decisions.js'
import { cardReadsOf } from '../../core/card-reads.js'
import { messageOf } from '../../core/errors.js'
import { CARD_BLOCKS } from '../../core/inbox.js'
import { mergedCards, ofPr as pullOf, all as pullRequests } from '../../core/pr-readings.js'
import { Rejection } from '../../core/stored-event.js'
import { mergeCandidates, mergeSkips, mergeSource, raiseReadyUnmerged } from '../../nodes/merge/merge-candidates.js'
import { MergeExecutor } from '../../nodes/merge/merge-executor.js'
import { inMergeScope, mergeScopeOf } from '../../nodes/merge/merge-worker.js'
import { MERGE_NODE } from '../../nodes/node-rows.js'
import { decidedOnTheCardAfter } from '../../policy/decisions/index.js'
import { mayRequeueUnderTheRounds, mergeDecidedPastRoundLimit, outOfRounds } from '../../policy/round-limit-decision.js'
import { decisionsInForceAt } from '../../policy/shards.js'
import { requiredCheckOf } from '../../ports/snapshot.js'
import { windowDecisionOfTheCard } from '../../supervisor/card-waits.js'
import { fastLaneOnTheBus } from '../../window/window-prs.js'
import { busContractOnFakeStore, cardJournalOnFakeStore, cardOpsOnFakeStore, contractOnFakeStore, decisionRequestsOnFakeStore, detectedOnFakeStore, FAKE_LATER_SHARDS, FAKE_REVIEWS_OF_A_PR, mergeExecutorBusOnFakeStore, mergeReadsOnFakeStore, queueBusOnFakeStore, roundReadsOnFakeStore } from './bus-fake.js'

export { NO_FAST_LANE, READY_UNMERGED_AFTER_MS } from '../../nodes/merge/merge-candidates.js'
export type { MergePartition, MergeRules } from '../../nodes/merge/merge-candidates.js'
export { FAST_LANE_STATUS, MERGE_QUEUE } from '../../nodes/merge/merge-executor.js'
export type { MergeOutcome, MergeTechnicalReason } from '../../nodes/merge/merge-executor.js'

const CARD_CONTRACT = path.resolve(import.meta.dirname, '../../../contract/factory/card.json')
const UNRECORDED_CARD_VERSION = 1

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
export const BUS_CONTRACT = busContractOnFakeStore(DatabaseSync, Rejection, MERGE_EXECUTOR_BUS)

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
      decidedOnTheCardAfter: (eventId, cardId) => decidedOnTheCardAfter(db, eventId, cardId),
    }),
  }
}

export function mergeCandidatesOf(db: DatabaseSync, ts: string, rules: MergeRules = RULES): ReturnType<typeof mergeCandidates> {
  return mergeCandidates(db, ts, rules)
}

export function mergeSkipsOf(db: DatabaseSync, ts: string, rules: MergeRules = RULES): ReturnType<typeof mergeSkips> {
  return mergeSkips(db, ts, rules)
}

export function raiseReadyUnmergedOf(db: DatabaseSync, ts: string, port: Parameters<typeof raiseReadyUnmerged>[3], rules: MergeRules = RULES): void {
  raiseReadyUnmerged(db, ts, rules, port)
}

export const MERGE_SOURCE = mergeSource({ rules: RULES, laterShards: FAKE_LATER_SHARDS })

const requiredCheck = (): string => requiredCheckOf(readAttachRecord)

export const MERGE_NODE_WIRING = {
  declared: MERGE_NODE,
  scopeOf: mergeScopeOf,
  candidates: (db: DatabaseSync, ts: string) => mergeCandidatesOf(db, ts),
  executor: MergeExecutor,
  bus: BUS_CONTRACT,
  rules: RULES,
  requiredCheck,
  windowDecision: windowDecisionOfTheCard,
}

export type MergeExecutorParts = Omit<ExecutorParts, 'bus' | 'rules' | 'requiredCheck'> & Partial<Pick<ExecutorParts, 'rules' | 'requiredCheck'>>

export function mergeExecutorOf(parts: MergeExecutorParts): MergeExecutor {
  return new MergeExecutor({ bus: BUS_CONTRACT, rules: RULES, requiredCheck, ...parts })
}

export function detectMerge(bench: Pick<NodeBench, 'db' | 'gitHub' | 'clock'>, scope: DetectionScope = {}): void {
  const ts = bench.clock.now().toISOString()
  detectedOnFakeStore(Rejection, 'merge', bench.db, ts, mergeCandidatesOf(bench.db, ts).filter(task => inMergeScope(task, scope)))
}
