import type { ScopedDecision } from '../core/decisions/decision-tables.js'
import type { DecisionsInForce, ShardRules, WindowShardRules } from '../core/decisions/rule-reads.js'
import type { SHARD_REVOKED } from '../core/events/events.js'
import { SHARD_EXPIRED } from '../core/events/events.js'
import { Slot } from '../core/layout/slot.js'
import { decisionCommand, lapsed, termOf, visibleToCard } from './decisions/decisions.js'
import { inForceDecisions } from './decisions/index.js'
import { OWNER_EVEN_UNDER_THE_DECISION } from './decisions/read.js'

export const WINDOW_SHARD_HOURS = 6
export const SHARD_NOTICE_HOURS = 2
const MINUTE_MS = 60_000
const MINUTES_PER_HOUR = 60
export const DECISIONS_SCOPE = 'merge+decisions'
export const WINDOW_SCOPES = ['merge', DECISIONS_SCOPE] as const
export const VERSION_PR_RESERVATION = 'version-pr'
export const DROPPED_WITNESS = 'dropped-witness'
export const WITNESS_MOVED = 'witness-moved'
export const AGENT_QUESTION = 'agent-question'
export const RATCHET_GROWTH = 'ratchet-growth'
export const OWNER_DECIDES = 'owner'
export const WINDOW_DECIDES = 'window'

export type StopDecider = typeof OWNER_DECIDES | typeof WINDOW_DECIDES

export interface StopKind {
  risk: string
  underAnyShard: boolean
}

export const STOP_KINDS: Readonly<Record<string, StopKind>> = {
  [VERSION_PR_RESERVATION]: { risk: 'R1', underAnyShard: true },
  'npm-stage': { risk: 'R1', underAnyShard: true },
  'security-invariants': { risk: 'R1', underAnyShard: true },
  [RATCHET_GROWTH]: { risk: 'R1', underAnyShard: true },
  'claude-config': { risk: 'R1', underAnyShard: false },
  'owner-merges': { risk: 'R1', underAnyShard: false },
  'workflows': { risk: 'R1', underAnyShard: false },
  [DROPPED_WITNESS]: { risk: 'R1', underAnyShard: false },
  [WITNESS_MOVED]: { risk: 'R4', underAnyShard: false },
  'outside-touches': { risk: 'R3', underAnyShard: false },
  [AGENT_QUESTION]: { risk: 'R3', underAnyShard: false },
}

export function deciderOf(kind: StopKind): StopDecider {
  return kind.risk === OWNER_EVEN_UNDER_THE_DECISION ? OWNER_DECIDES : WINDOW_DECIDES
}

function kindsWhere(keep: (kind: StopKind) => boolean): Readonly<Record<string, StopKind>> {
  return Object.fromEntries(Object.entries(STOP_KINDS).filter(([, kind]) => keep(kind)))
}

export const OWNERS_OF_A_STOP = kindsWhere(kind => deciderOf(kind) === OWNER_DECIDES)
export const OWNERS_UNDER_ANY_SHARD = kindsWhere(kind => deciderOf(kind) === OWNER_DECIDES && kind.underAnyShard)

export type WindowScope = typeof WINDOW_SCOPES[number]

export interface UnspentShard {
  id: string
  under: number | null
}

export interface WindowShard {
  id: string
  by: string
  scope: WindowScope
  until: string
}

export function isWindowScope(value: unknown): value is WindowScope {
  return WINDOW_SCOPES.includes(value as WindowScope)
}

function unendedWindowShards(reads: WindowShardRules): WindowShard[] {
  return reads.unendedWindowShardRows().flatMap(row =>
    typeof row.id === 'string' && typeof row.by === 'string' && isWindowScope(row.scope) && typeof row.until === 'string'
      ? [{ id: row.id, by: row.by, scope: row.scope, until: row.until }]
      : [])
}

export function activeWindowShards(reads: WindowShardRules, now: Date): WindowShard[] {
  return unendedWindowShards(reads)
    .filter(shard => Date.parse(shard.until) > now.getTime())
    .sort((one, other) => Date.parse(other.until) - Date.parse(one.until))
}

function twoDigits(value: number): string {
  return String(value).padStart(2, '0')
}

export function printedTerm(stamp: string): string {
  const at = new Date(stamp)
  if (Number.isNaN(at.getTime()))
    return stamp
  const minutesEast = -at.getTimezoneOffset()
  const local = new Date(at.getTime() + minutesEast * MINUTE_MS).toISOString().replace('Z', '')
  const distance = Math.abs(minutesEast)
  return `${local}${minutesEast < 0 ? '-' : '+'}${twoDigits(Math.floor(distance / MINUTES_PER_HOUR))}:${twoDigits(distance % MINUTES_PER_HOUR)}`
}

export function activeDecisionsShard(reads: WindowShardRules, now: Date): WindowShard | null {
  return activeWindowShards(reads, now).find(shard => shard.scope === DECISIONS_SCOPE) ?? null
}

export function cardDecisionCommand(cardId: number): string {
  return decisionCommand('<decision>', [cardId])
}

export interface WindowShardEnded {
  ts: string
  type: typeof SHARD_REVOKED | typeof SHARD_EXPIRED
  actor: string
  cardId: null
  pr: null
  head: null
  dedupeKey: string
  payload: { id: string }
  legacy: boolean
}

export function windowShardEnded(type: typeof SHARD_REVOKED | typeof SHARD_EXPIRED, actor: string, id: string, now: Date): WindowShardEnded {
  return { ts: now.toISOString(), type, actor, cardId: null, pr: null, head: null, dedupeKey: `${type}:${id}`, payload: { id }, legacy: false }
}

export function expiredWindowShards(reads: WindowShardRules, now: Date, actor: string): WindowShardEnded[] {
  return unendedWindowShards(reads).filter(shard => Date.parse(shard.until) <= now.getTime()).map(shard => windowShardEnded(SHARD_EXPIRED, actor, shard.id, now))
}

interface HeldDecisions {
  at: number
  decisions: ScopedDecision[]
}

const heldDecisions = new Slot<HeldDecisions>(Symbol('held decisions'))

export function decisionsInForceAt(decisions: DecisionsInForce, now: Date): ScopedDecision[] {
  const held = heldDecisions.get(decisions)
  if (held !== undefined && held.at === now.getTime())
    return held.decisions
  return inForceDecisions(decisions).filter(decision => !lapsed(termOf(decision.text), now))
}

export function withDecisionsHeldAt<T>(decisions: DecisionsInForce, now: Date, work: () => T): T {
  const outer = heldDecisions.get(decisions)
  heldDecisions.set(decisions, { at: now.getTime(), decisions: decisionsInForceAt(decisions, now) })
  try {
    return work()
  }
  finally {
    if (outer === undefined)
      heldDecisions.delete(decisions)
    else
      heldDecisions.set(decisions, outer)
  }
}

export function cardDecisionLines(decisions: DecisionsInForce, cardId: number, now: Date): string[] {
  return decisionsInForceAt(decisions, now)
    .filter(decision => visibleToCard(decision, cardId))
    .map(decision => `D-${decision.decisionId}: ${decision.text}`)
}

export function shardActive(reads: Pick<ShardRules, 'shardUsedByRun'>, run: string | null): boolean {
  if (run === null)
    return false
  return reads.shardUsedByRun(run)
}

function covers(under: unknown, decisions: readonly ScopedDecision[]): under is number | null {
  return under === null || (typeof under === 'number' && decisions.some(decision => decision.decisionId === under))
}

export function unspentShard(reads: Pick<ShardRules, 'unspentShardRows'>, cardId: number, pr: number | null, decisions: readonly ScopedDecision[] = []): UnspentShard | null {
  for (const row of reads.unspentShardRows(cardId, pr)) {
    if (typeof row.id === 'string' && covers(row.under, decisions))
      return { id: row.id, under: row.under }
  }
  return null
}
