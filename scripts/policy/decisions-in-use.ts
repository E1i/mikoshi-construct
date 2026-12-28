import type { ScopedDecision } from '../core/decisions/decision-tables.js'
import type { UnspentShardRow } from '../core/decisions/rule-reads.js'
import type { CleanUpdate } from './decisions/read.js'
import { liveDecisionOf } from './live-decision.js'
import { ENDED_CARD_STATES, ownerPrDecisionOf } from './policy.js'
import { roundLimitDecisionOf } from './round-limit-decision.js'
import { unspentShard } from './shards.js'

export interface DecisionUseReads {
  queues: readonly string[]
  cards: () => { cardsWithAState: () => ReadonlyMap<number, string> }
  openPullRequests: () => readonly { pr: number, card_id: number | null, head: string | null }[]
  unspentShardRows: (cardId: number, pr: number | null) => readonly UnspentShardRow[]
  cleanUpdatesOf: (pr: number) => readonly CleanUpdate[]
}

interface MechanismReader {
  stops: string
  decides: (decisions: readonly ScopedDecision[]) => boolean
}

export interface AskedDecision {
  decision: ScopedDecision
  stops: readonly string[]
}

export interface DropPlan {
  missing: readonly number[]
  inUse: readonly AskedDecision[]
  dropped: readonly AskedDecision[]
}

const NO_CARD = 0

function shardReader(reads: DecisionUseReads, cardId: number, pr: number | null, stops: string): MechanismReader {
  const rows = reads.unspentShardRows(cardId, pr)
  return { stops, decides: decisions => unspentShard({ unspentShardRows: () => rows }, cardId, pr, decisions) !== null }
}

function cardReaders(reads: DecisionUseReads): MechanismReader[] {
  return [...reads.cards().cardsWithAState()]
    .filter(([, state]) => !ENDED_CARD_STATES.has(state))
    .map(([cardId]) => shardReader(reads, cardId, null, `the unspent shard of card #${cardId} no longer covers it`))
}

function pullRequestReaders(reads: DecisionUseReads): MechanismReader[] {
  return reads.openPullRequests().flatMap(({ pr, card_id, head }) => {
    const shard = shardReader(reads, card_id ?? NO_CARD, pr, `the unspent shard of PR #${pr} no longer covers it`)
    if (head === null)
      return [shard]
    const cleanUpdates = reads.cleanUpdatesOf(pr)
    return [shard, { stops: `PR #${pr} at ${head} no longer merges past the review round limit`, decides: decisions => roundLimitDecisionOf(decisions, pr, head, cleanUpdates) !== null }]
  })
}

function mechanismReaders(reads: DecisionUseReads): MechanismReader[] {
  return [
    ...reads.queues.map((queue): MechanismReader => ({ stops: `the ${queue} queue no longer runs live`, decides: decisions => liveDecisionOf(decisions, queue) !== null })),
    ...cardReaders(reads),
    ...pullRequestReaders(reads),
    { stops: 'the bus no longer merges an owner pull request without a shard', decides: decisions => ownerPrDecisionOf(decisions) !== null },
  ]
}

export function dropPlanOf(asked: readonly number[], inForce: readonly ScopedDecision[], reads: DecisionUseReads, evenInUse: boolean): DropPlan {
  const readers = mechanismReaders(reads)
  const missing: number[] = []
  const inUse: AskedDecision[] = []
  const dropped: AskedDecision[] = []
  let kept = inForce
  for (const decisionId of new Set(asked)) {
    const decision = kept.find(each => each.decisionId === decisionId)
    if (decision === undefined) {
      missing.push(decisionId)
      continue
    }
    const without = kept.filter(each => each !== decision)
    const stops = readers.filter(reader => reader.decides(kept) && !reader.decides(without)).map(reader => reader.stops)
    if (stops.length > 0 && !evenInUse) {
      inUse.push({ decision, stops })
      continue
    }
    dropped.push({ decision, stops })
    kept = without
  }
  return { missing, inUse, dropped }
}
