import type { DatabaseSync } from 'node:sqlite'
import type { DecisionReads } from './decision-tables.js'
import { Slot } from '../layout/slot.js'
import { decisionReadsOf } from './decision-tables.js'

export interface WindowShardRow {
  id: unknown
  by: unknown
  scope: unknown
  until: unknown
}

export interface UnspentShardRow {
  id: unknown
  under: unknown
}

export interface RuleEvent {
  id: number
  ts: string | null
  type: string
  card_id: number | null
  head: string | null
  data: Record<string, unknown> | null
}

export interface RoundReview {
  head: string | null
  verdict: unknown
  card_body: unknown
}

export interface CardEventsQuery {
  types: readonly string[]
  head?: string
  newestFirst?: true
}

interface EitherJournal { legacy: 'either' }

export type DecisionsInForce = Pick<DecisionReads, 'inForce'>

export interface WindowShardPort {
  unendedWindowShardRows: (db: DatabaseSync) => readonly WindowShardRow[]
}

export interface ShardPort extends WindowShardPort {
  unspentShardRows: (db: DatabaseSync, cardId: number, pr: number | null) => readonly UnspentShardRow[]
  shardUsedByRun: (db: DatabaseSync, run: string) => boolean
}

export interface CardEventPort {
  ofCard: (db: DatabaseSync, cardId: number, query: CardEventsQuery) => readonly RuleEvent[]
}

export interface WitnessRecordPort extends CardEventPort {
  mergeRecordOf: (db: DatabaseSync, pr: number) => Record<string, unknown> | null
}

export interface RoundRulePort extends CardEventPort {
  all: (db: DatabaseSync, types: readonly string[], query: EitherJournal) => readonly RuleEvent[]
  ofPr: (db: DatabaseSync, pr: number, query: { types: readonly string[] }) => RuleEvent[]
  reviewsOfPr: (db: DatabaseSync, pr: number) => readonly RoundReview[]
  bodiesAdmittedBySourceForAPr: (source: string) => string
  bodiesAdmittedBySource: (db: DatabaseSync, query: string, pr: number) => ReadonlySet<string>
  reviewRounds: number
}

export interface WindowShardRules {
  unendedWindowShardRows: () => readonly WindowShardRow[]
}

export interface ShardRules extends WindowShardRules {
  unspentShardRows: (cardId: number, pr: number | null) => readonly UnspentShardRow[]
  shardUsedByRun: (run: string) => boolean
}

export interface CardEventRules {
  ofCard: (cardId: number, query: CardEventsQuery) => readonly RuleEvent[]
}

export interface WitnessRecordRules extends CardEventRules {
  mergeRecordOf: (pr: number) => Record<string, unknown> | null
}

export interface RoundRules extends CardEventRules {
  decisions: DecisionsInForce
  all: (types: readonly string[], query: EitherJournal) => readonly RuleEvent[]
  ofPr: (pr: number, query: { types: readonly string[] }) => RuleEvent[]
  reviewsOfPr: (pr: number) => readonly RoundReview[]
  bodiesAdmittedBySource: (source: string, pr: number) => ReadonlySet<string>
  reviewRounds: number
}

const decisionsOfAConnection = new Slot<DecisionsInForce>(Symbol('decisions in force'))

export function decisionsInForceOn(db: DatabaseSync): DecisionsInForce {
  const known = decisionsOfAConnection.get(db)
  if (known !== undefined)
    return known
  const { inForce } = decisionReadsOf(db)
  const decisions = { inForce }
  decisionsOfAConnection.set(db, decisions)
  return decisions
}

export function windowShardRulesOf(db: DatabaseSync, port: WindowShardPort): WindowShardRules {
  return { unendedWindowShardRows: () => port.unendedWindowShardRows(db) }
}

export function shardRulesOf(db: DatabaseSync, port: ShardPort): ShardRules {
  return {
    ...windowShardRulesOf(db, port),
    unspentShardRows: (cardId, pr) => port.unspentShardRows(db, cardId, pr),
    shardUsedByRun: run => port.shardUsedByRun(db, run),
  }
}

export function cardEventRulesOf(db: DatabaseSync, port: CardEventPort): CardEventRules {
  return { ofCard: (cardId, query) => port.ofCard(db, cardId, query) }
}

export function witnessRecordRulesOf(db: DatabaseSync, port: WitnessRecordPort): WitnessRecordRules {
  return { ...cardEventRulesOf(db, port), mergeRecordOf: pr => port.mergeRecordOf(db, pr) }
}

export function roundRulesOf(db: DatabaseSync, port: RoundRulePort): RoundRules {
  return {
    ...cardEventRulesOf(db, port),
    decisions: decisionsInForceOn(db),
    all: (types, query) => port.all(db, types, query),
    ofPr: (pr, query) => port.ofPr(db, pr, query),
    reviewsOfPr: pr => port.reviewsOfPr(db, pr),
    bodiesAdmittedBySource: (source, pr) => port.bodiesAdmittedBySource(db, port.bodiesAdmittedBySourceForAPr(source), pr),
    reviewRounds: port.reviewRounds,
  }
}
