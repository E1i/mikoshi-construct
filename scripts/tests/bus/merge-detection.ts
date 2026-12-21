import type { BusCardVersion, BusContract } from '../../core/bus-contract.js'
import type { CardDecisionReads } from '../../core/card-decisions.js'
import type { MergeRules } from '../../nodes/merge/merge-candidates.js'
import type { QueueRules } from '../../supervisor/derive-queues.js'
import type { DetectionScope } from './bus-fake.js'
import type { MergeBench } from './merge-bench.js'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { cardDecisionReads, reviewedUnderTheCardDecision } from '../../core/card-decisions.js'
import { cardReadsOf } from '../../core/card-reads.js'
import { mergedCards, all as pullRequests } from '../../core/pr-readings.js'
import { Rejection } from '../../core/stored-event.js'
import { mergeCandidates } from '../../nodes/merge/merge-candidates.js'
import { inMergeScope } from '../../nodes/merge/merge-worker.js'
import { mayRequeueUnderTheRounds, mergeDecidedPastRoundLimit, outOfRounds } from '../../policy/round-limit-decision.js'
import { decisionsInForceAt } from '../../policy/shards.js'
import { fastLaneOnTheBus } from '../../window/window-prs.js'
import { cardJournalOnFakeStore, contractOnFakeStore, decisionRequestsOnFakeStore, detectedOnFakeStore, FAKE_REVIEWS_OF_A_PR, mergeReadsOnFakeStore, queueBusOnFakeStore, roundReadsOnFakeStore } from './bus-fake.js'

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

export function detectMerge(bench: Pick<MergeBench, 'db' | 'gitHub' | 'clock'>, scope: DetectionScope = {}): void {
  const ts = bench.clock.now().toISOString()
  detectedOnFakeStore(Rejection, 'merge', bench.db, ts, mergeCandidates(bench.db, ts, RULES).filter(task => inMergeScope(task, scope)))
}
