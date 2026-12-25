import type { WindowRequestRepository, WindowRequestRules } from '../../core/repositories/window-request-repository.js'
import type { WindowRequestBus } from './context.js'
import type { RoundReads, ShardReads } from './reach.js'
import { decisionReadsOf } from '../../core/repositories/decision-repository.js'
import { windowRequestRepositoryOf } from '../../core/repositories/window-request-repository.js'
import { activeDecisionsShard, activeWindowShards, BusDecisions, changesRoundsOf, cleanUpdatesOf, closedByRounds, decisionsInForceAt, observedHeadsOnTheBus } from './reach.js'

export function requestRulesOver(reads: RoundReads & Pick<ShardReads, 'unendedWindowShardRows'>): WindowRequestRules {
  return {
    reviewRounds: reads.reviewRounds,
    decisionsInForceAt,
    ownerWordsInForce: db => new BusDecisions(decisionReadsOf(db)).inForce(),
    changesRoundsOf: (db, pr) => changesRoundsOf(db, reads, pr),
    cleanUpdatesOf: (db, pr) => cleanUpdatesOf(db, reads, pr),
    observedHeadsOf: (db, pr) => observedHeadsOnTheBus(db, reads, pr),
    closedByRounds: (db, ts, { queue, pr, head }) => closedByRounds(db, reads, ts, queue, pr, head),
    windowShardsAt: (db, now) => activeWindowShards(db, reads, now),
    decisionsShardAt: (db, now) => activeDecisionsShard(db, reads, now),
  }
}

export function requestRepositoryOver(bus: WindowRequestBus): (db: Parameters<typeof windowRequestRepositoryOf>[0]) => WindowRequestRepository {
  const port = { ...bus, rules: requestRulesOver(bus) }
  return db => windowRequestRepositoryOf(db, port)
}
