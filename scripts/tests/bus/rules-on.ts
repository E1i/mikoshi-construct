import type { DatabaseSync } from 'node:sqlite'
import type { CardEventPort, RoundReview, RoundRulePort, ShardPort, WindowShardPort, WitnessRecordPort } from '../../core/repositories/rule-repository.js'
import { cardEventRulesOf, decisionsInForceOn, roundRulesOf, shardRulesOf, windowShardRulesOf, witnessRecordRulesOf } from '../../core/repositories/rule-repository.js'
import * as rounds from '../../policy/round-limit-decision.js'
import * as shards from '../../policy/shards.js'
import * as witnesses from '../../policy/witness-denial.js'

type InForce = ReturnType<typeof shards.decisionsInForceAt>

export function decisionsInForceAt(db: DatabaseSync, now: Date): InForce {
  return shards.decisionsInForceAt(decisionsInForceOn(db), now)
}

export function withDecisionsHeldAt<T>(db: DatabaseSync, now: Date, work: () => T): T {
  return shards.withDecisionsHeldAt(decisionsInForceOn(db), now, work)
}

export function cardDecisionLines(db: DatabaseSync, cardId: number, now: Date): string[] {
  return shards.cardDecisionLines(decisionsInForceOn(db), cardId, now)
}

export function activeWindowShards(db: DatabaseSync, port: WindowShardPort, now: Date): shards.WindowShard[] {
  return shards.activeWindowShards(windowShardRulesOf(db, port), now)
}

export function activeDecisionsShard(db: DatabaseSync, port: WindowShardPort, now: Date): shards.WindowShard | null {
  return shards.activeDecisionsShard(windowShardRulesOf(db, port), now)
}

export function expiredWindowShards(db: DatabaseSync, port: WindowShardPort, now: Date, actor: string): shards.WindowShardEnded[] {
  return shards.expiredWindowShards(windowShardRulesOf(db, port), now, actor)
}

export function shardActive(db: DatabaseSync, port: ShardPort, run: string | null): boolean {
  return shards.shardActive(shardRulesOf(db, port), run)
}

export function unspentShard(db: DatabaseSync, port: ShardPort, cardId: number, pr: number | null, decisions?: Readonly<InForce>): shards.UnspentShard | null {
  return shards.unspentShard(shardRulesOf(db, port), cardId, pr, decisions)
}

export function witnessSubjectOf(db: DatabaseSync, port: CardEventPort, cardId: number): witnesses.WitnessSubject | null {
  return witnesses.witnessSubjectOf(cardEventRulesOf(db, port), cardId)
}

export function witnessRecordOf(db: DatabaseSync, port: CardEventPort, cardId: number, head: string, base: string | null, cardBody: string): witnesses.WitnessRecord | null {
  return witnesses.witnessRecordOf(cardEventRulesOf(db, port), cardId, head, base, cardBody)
}

export function witnessDenial(db: DatabaseSync, port: CardEventPort, cardId: number, head: string | null, base: string | null): witnesses.WitnessDenial | null {
  return witnesses.witnessDenial(cardEventRulesOf(db, port), cardId, head, base)
}

export function closeWitnessDenial(db: DatabaseSync, port: WitnessRecordPort, cardId: number, pr: number | null, head: string | null): witnesses.WitnessDenial | null {
  return witnesses.closeWitnessDenial(witnessRecordRulesOf(db, port), cardId, pr, head)
}

export function absorbedWitnessDenial(db: DatabaseSync, port: WitnessRecordPort, cardId: number, pr: number, head: string | null): witnesses.AbsorbedDenial | null {
  return witnesses.absorbedWitnessDenial(witnessRecordRulesOf(db, port), cardId, pr, head)
}

export function cleanUpdatesOf(db: DatabaseSync, port: RoundRulePort, pr: number): ReturnType<typeof rounds.cleanUpdatesOf> {
  return rounds.cleanUpdatesOf(roundRulesOf(db, port), pr)
}

export function bodiesOwnerAmendedFor(db: DatabaseSync, port: RoundRulePort, pr: number): ReadonlySet<string> {
  return rounds.bodiesOwnerAmendedFor(roundRulesOf(db, port), pr)
}

export function changesRoundsOf(db: DatabaseSync, port: RoundRulePort, pr: number, next?: RoundReview): number {
  return rounds.changesRoundsOf(roundRulesOf(db, port), pr, next)
}

export function outOfRounds(db: DatabaseSync, port: RoundRulePort, queue: string, pr: number | null): boolean {
  return rounds.outOfRounds(roundRulesOf(db, port), queue, pr)
}

export function mergeDecidedPastRoundLimit(db: DatabaseSync, port: RoundRulePort, ts: string, pr: number | null, head: string | null): number | null {
  return rounds.mergeDecidedPastRoundLimit(roundRulesOf(db, port), ts, pr, head)
}

export function observedHeadsOnTheBus(db: DatabaseSync, port: RoundRulePort, pr: number): string[] {
  return rounds.observedHeadsOnTheBus(roundRulesOf(db, port), pr)
}

export function closedByRounds(db: DatabaseSync, port: RoundRulePort, ts: string, queue: string, pr: number | null, head: string | null): boolean {
  return rounds.closedByRounds(roundRulesOf(db, port), ts, queue, pr, head)
}

export function mayRequeueUnderTheRounds(db: DatabaseSync, port: RoundRulePort, ts: string, task: { queue: string, pr: number | null, head: string | null }): boolean {
  return rounds.mayRequeueUnderTheRounds(roundRulesOf(db, port), ts, task)
}
