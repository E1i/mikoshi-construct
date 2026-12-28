import type { DatabaseSync, SQLInputValue } from 'node:sqlite'
import type { CardEventReads, EitherJournal, OpenDecisionWait } from '../card/card-reads.js'
import { cardReadsOf } from '../card/card-reads.js'
import { anOpenPrOnTheHead } from '../pr/pr-readings.js'

export type MergeQueue = 'merge'

export interface MergeRow {
  pr: number | null
  card_id: number
  head: string | null
  verdict_on_head?: string | null
  body_sha?: string | null
}

export interface MergePr {
  pr: number
  card_id: number | null
  base: string | null
  head: string | null
  state: string | null
  mergeable: string | null
  ci: string | null
  verdict_on_head: string | null
  draft: number | null
  body_sha: string | null
}

export interface OpenMerge {
  cardId: number
  pr?: number
  head?: string
  prBody?: string
  decision?: number
}

export interface MergeTask {
  task_key: string
  card_id: number
  pr: number | null
  head: string | null
  state: string
  event_id: number
}

export interface MergeOrder {
  groups: readonly { prs: readonly number[], turn: number | null }[]
  needUpdate: ReadonlySet<number>
}

export type AdmitsMerge = (row: MergeRow) => boolean

export type MergeRowsOf = (db: DatabaseSync, prs: readonly MergePr[], mergedCards: readonly number[]) => MergeRow[]

export interface MergeEventsQuery {
  types: readonly string[]
  task?: string
  card?: number
  pr?: number
  head?: string
  newestFirst?: boolean
  limit?: number
  legacy?: EitherJournal
}

export interface MergeEvent {
  id: number
  ts: string | null
  data: Record<string, unknown> | null
}

export interface MergeEventById {
  type: string
  data: { readonly reason?: unknown } | null
}

export interface MergeBusReads {
  withdrawn: string
  questionOpen: string
  cardReads: (db: DatabaseSync) => CardEventReads
  byId: (db: DatabaseSync, id: number) => MergeEventById | null
  events: (db: DatabaseSync, query: MergeEventsQuery) => readonly MergeEvent[]
  tasksOfQueue: (db: DatabaseSync, queue: MergeQueue) => MergeTask[]
  recordedOrder: (db: DatabaseSync) => MergeOrder
  holdsTheTurn: (order: MergeOrder, pr: number | null) => boolean
  noTurnHeldBeside: (order: MergeOrder, pr: number | null) => boolean
  rowsWithAPass: MergeRowsOf
  rowsWithoutAPass: MergeRowsOf
  decidedPastRoundLimit: (db: DatabaseSync, ts: string) => AdmitsMerge
  openMerges: (db: DatabaseSync, ts: string, rows: MergeRow[]) => OpenMerge[]
}

export type FastLane = (db: DatabaseSync, row: MergeRow) => boolean

export const NO_FAST_LANE: FastLane = () => false

export interface MergeRules {
  prs: (db: DatabaseSync) => readonly MergePr[]
  mergeDecided: (db: DatabaseSync, ts: string, pr: number | null, head: string | null) => number | null
  reviewedUnderTheCardDecision: (db: DatabaseSync, ts: string) => AdmitsMerge
  mergedCards: (db: DatabaseSync) => readonly number[]
  fastLane?: FastLane
  bus: MergeBusReads
}

export interface LaterShards {
  named: string
  window: string
}

export interface MergeParts {
  rules: MergeRules
  laterShards: LaterShards
}

export type ShardedTask = Pick<MergeTask, 'card_id' | 'pr' | 'event_id'>

export interface MergeRepository extends Pick<MergeBusReads, 'withdrawn' | 'questionOpen' | 'holdsTheTurn' | 'noTurnHeldBeside'> {
  pullRequests: () => readonly MergePr[]
  mergedCards: () => readonly number[]
  events: (query: MergeEventsQuery) => readonly MergeEvent[]
  eventById: (id: number) => MergeEventById | null
  tasksOfQueue: (queue: MergeQueue) => MergeTask[]
  recordedOrder: () => MergeOrder
  rowsWithAPass: (prs: readonly MergePr[], mergedCards: readonly number[]) => MergeRow[]
  rowsWithoutAPass: (prs: readonly MergePr[], mergedCards: readonly number[]) => MergeRow[]
  openMerges: (ts: string, rows: MergeRow[]) => OpenMerge[]
  mergeDecided: (ts: string, pr: number | null, head: string | null) => number | null
  reviewedUnderTheCardDecision: (ts: string) => AdmitsMerge
  decidedPastRoundLimit: (ts: string) => AdmitsMerge
  inTheFastLane: AdmitsMerge
  anOpenPrOnTheHead: (pr: number | null, head: string | null) => boolean
  openDecisionWaitsOfCard: (cardId: number) => OpenDecisionWait[]
  aNamedShardLaterThan: (task: ShardedTask) => boolean
  aWindowShardLaterThan: (ts: string, task: ShardedTask) => boolean
}

function aShardLaterThanTheTask(shards: string): string {
  return `SELECT EXISTS (SELECT 1 FROM (${shards}) AS shard WHERE shard.event_id > tasks.event_id) AS later
  FROM (SELECT ? AS card_id, ? AS pr, ? AS event_id) AS tasks`
}

function laterThanTheTask(db: DatabaseSync, shards: string, task: ShardedTask, ...shardValues: SQLInputValue[]): boolean {
  const { later } = db.prepare(aShardLaterThanTheTask(shards)).get(...shardValues, task.card_id, task.pr, task.event_id) as { later: number }
  return Number(later) === 1
}

export function mergeRepositoryOf(db: DatabaseSync, { rules, laterShards }: MergeParts): MergeRepository {
  const { bus, fastLane = NO_FAST_LANE } = rules
  return {
    withdrawn: bus.withdrawn,
    questionOpen: bus.questionOpen,
    holdsTheTurn: bus.holdsTheTurn,
    noTurnHeldBeside: bus.noTurnHeldBeside,
    pullRequests: () => rules.prs(db),
    mergedCards: () => rules.mergedCards(db),
    events: query => bus.events(db, query),
    eventById: id => bus.byId(db, id),
    tasksOfQueue: queue => bus.tasksOfQueue(db, queue),
    recordedOrder: () => bus.recordedOrder(db),
    rowsWithAPass: (prs, mergedCards) => bus.rowsWithAPass(db, prs, mergedCards),
    rowsWithoutAPass: (prs, mergedCards) => bus.rowsWithoutAPass(db, prs, mergedCards),
    openMerges: (ts, rows) => bus.openMerges(db, ts, rows),
    mergeDecided: (ts, pr, head) => rules.mergeDecided(db, ts, pr, head),
    reviewedUnderTheCardDecision: ts => rules.reviewedUnderTheCardDecision(db, ts),
    decidedPastRoundLimit: ts => bus.decidedPastRoundLimit(db, ts),
    inTheFastLane: row => fastLane(db, row),
    anOpenPrOnTheHead: (pr, head) => anOpenPrOnTheHead(db, pr, head),
    openDecisionWaitsOfCard: cardId => cardReadsOf(db, bus.cardReads(db)).openDecisionWaitsOfCard(cardId),
    aNamedShardLaterThan: task => laterThanTheTask(db, laterShards.named, task),
    aWindowShardLaterThan: (ts, task) => laterThanTheTask(db, laterShards.window, task, ts),
  }
}
