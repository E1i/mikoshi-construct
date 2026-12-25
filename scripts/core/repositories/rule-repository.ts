import type { DatabaseSync } from 'node:sqlite'
import type { RoundRulePort, RoundRules, ShardPort, ShardRules, WitnessRecordPort, WitnessRecordRules } from '../rule-reads.js'
import { roundRulesOf, shardRulesOf, witnessRecordRulesOf } from '../rule-reads.js'

export type { CardEventPort, RoundReview, RoundRulePort, RoundRules, ShardPort, WindowShardPort, WitnessRecordPort } from '../rule-reads.js'
export { cardEventRulesOf, decisionsInForceOn, roundRulesOf, shardRulesOf, windowShardRulesOf, witnessRecordRulesOf } from '../rule-reads.js'

export type RulePort = ShardPort & WitnessRecordPort & RoundRulePort

export interface RuleRepository extends ShardRules, WitnessRecordRules, RoundRules {}

export function ruleRepositoryOf(db: DatabaseSync, port: RulePort): RuleRepository {
  return { ...shardRulesOf(db, port), ...witnessRecordRulesOf(db, port), ...roundRulesOf(db, port) }
}
