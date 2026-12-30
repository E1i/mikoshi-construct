import type { RoundRulePort, WindowShardPort, WitnessRecordPort } from '../../core/repositories/rule-repository.js'
import type { WindowRequestRepository, WindowRequestRules } from '../../core/repositories/window-request-repository.js'
import type { WindowRequestBus } from './context.js'
import { decisionReadsOf } from '../../core/repositories/decision-repository.js'
import { decisionsInForceOn, roundRulesOf, windowShardRulesOf, witnessRecordRulesOf } from '../../core/repositories/rule-repository.js'
import { windowRequestRepositoryOf } from '../../core/repositories/window-request-repository.js'
import { activeDecisionsShard, activeWindowShards, BusDecisions, changesRoundsOf, cleanUpdatesOf, closedByRounds, decisionsInForceAt, observedHeadsOnTheBus } from './reach.js'

export function requestRulesOver(reads: RoundRulePort & WindowShardPort & WitnessRecordPort): WindowRequestRules {
  return {
    reviewRounds: reads.reviewRounds,
    decisionsInForceAt: (db, now) => decisionsInForceAt(decisionsInForceOn(db), now),
    ownerWordsInForce: db => new BusDecisions(decisionReadsOf(db)).inForce(),
    changesRoundsOf: (db, pr) => changesRoundsOf(roundRulesOf(db, reads), pr),
    cleanUpdatesOf: (db, pr) => cleanUpdatesOf(roundRulesOf(db, reads), pr),
    observedHeadsOf: (db, pr) => observedHeadsOnTheBus(roundRulesOf(db, reads), pr),
    closedByRounds: (db, ts, { queue, pr, head }) => closedByRounds(roundRulesOf(db, reads), ts, queue, pr, head),
    windowShardsAt: (db, now) => activeWindowShards(windowShardRulesOf(db, reads), now),
    decisionsShardAt: (db, now) => activeDecisionsShard(windowShardRulesOf(db, reads), now),
    witnessRecordsOf: db => witnessRecordRulesOf(db, reads),
  }
}

export function requestRepositoryOver(bus: WindowRequestBus): (db: Parameters<typeof windowRequestRepositoryOf>[0]) => WindowRequestRepository {
  const port = { ...bus, rules: requestRulesOver(bus) }
  return db => windowRequestRepositoryOf(db, port)
}
