import type { DatabaseSync, SQLInputValue } from 'node:sqlite'
import type { CardEventReads, EitherJournal } from '../../core/card-reads.js'
import { cardReadsOf } from '../../core/card-reads.js'
import { TASK_FAILED, TASK_REQUEUED } from '../../core/events.js'
import { anOpenPrOnTheHead } from '../../core/pr-readings.js'

export const MERGE_KIND = 'merge'

export type MergeQueue = typeof MERGE_KIND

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

export interface QueuedMerge extends OpenMerge {
  queue: MergeQueue
}

export interface MergeTask {
  task_key: string
  card_id: number
  pr: number | null
  head: string | null
  state: string
  event_id: number
}

export interface MergeRequeue {
  task_key: string
  queue: MergeQueue
  card_id: number
  pr: number | null
  head: string | null
  failure: number
}

export interface MergeSource {
  queue: MergeQueue
  requeue: (db: DatabaseSync, ts: string) => MergeRequeue[]
}

export interface MergeOrder {
  groups: readonly { prs: readonly number[], turn: number | null }[]
  needUpdate: ReadonlySet<number>
}

export type AdmitsMerge = (row: MergeRow) => boolean

export type MergeRowsOf = (db: DatabaseSync, prs: readonly MergePr[], mergedCards: readonly number[]) => MergeRow[]

export interface MergeBusReads {
  eitherJournal: EitherJournal
  withdrawn: string
  questionOpen: string
  cardReads: (db: DatabaseSync) => CardEventReads
  byId: (db: DatabaseSync, id: number) => { type: string, data: { readonly reason?: unknown } | null } | null
  events: (db: DatabaseSync, query: { types: readonly string[], task: string, legacy: EitherJournal }) => readonly unknown[]
  tasksOfQueue: (db: DatabaseSync, queue: MergeQueue) => MergeTask[]
  recordedOrder: (db: DatabaseSync) => MergeOrder
  holdsTheTurn: (order: MergeOrder, pr: number | null) => boolean
  noTurnHeldBeside: (order: MergeOrder, pr: number | null) => boolean
  rowsWithAPass: MergeRowsOf
  rowsWithoutAPass: MergeRowsOf
  decidedPastRoundLimit: (db: DatabaseSync, ts: string) => AdmitsMerge
  openMerges: (db: DatabaseSync, ts: string, rows: MergeRow[]) => OpenMerge[]
}

export interface LaterShards {
  named: string
  window: string
}

export interface MergeParts {
  rules: MergeRules
  laterShards: LaterShards
}

function byTaskKey(a: MergeTask, b: MergeTask): number {
  return a.task_key < b.task_key ? -1 : a.task_key > b.task_key ? 1 : 0
}

function withdrawnMergesOnTheirOpenHead(bus: MergeBusReads, db: DatabaseSync): MergeTask[] {
  return bus.tasksOfQueue(db, MERGE_KIND).filter(task => task.state === bus.withdrawn && anOpenPrOnTheHead(db, task.pr, task.head)).sort(byTaskKey)
}

function requeueRowOf(task: MergeTask): MergeRequeue {
  return { task_key: task.task_key, queue: MERGE_KIND, card_id: task.card_id, pr: task.pr, head: task.head, failure: task.event_id }
}

function parkedOnAQuestion(bus: MergeBusReads, db: DatabaseSync, task: MergeTask): boolean {
  const parked = bus.byId(db, task.event_id)
  return parked?.type === TASK_FAILED && parked.data?.reason === bus.questionOpen
}

function mergesParkedOnAQuestionNowClosed(bus: MergeBusReads, db: DatabaseSync): MergeRequeue[] {
  return withdrawnMergesOnTheirOpenHead(bus, db)
    .filter(task => parkedOnAQuestion(bus, db, task) && cardReadsOf(db, bus.cardReads(db)).openDecisionWaitsOfCard(task.card_id).length === 0)
    .map(requeueRowOf)
}

function aShardLaterThanTheTask(shards: string): string {
  return `SELECT EXISTS (SELECT 1 FROM (${shards}) AS shard WHERE shard.event_id > tasks.event_id) AS later
  FROM (SELECT ? AS card_id, ? AS pr, ? AS event_id) AS tasks`
}

function withdrawnMergesALaterShardOf(bus: MergeBusReads, db: DatabaseSync, shards: string, ...shardValues: SQLInputValue[]): MergeRequeue[] {
  const later = db.prepare(aShardLaterThanTheTask(shards))
  return withdrawnMergesOnTheirOpenHead(bus, db)
    .filter(task => bus.events(db, { types: [TASK_REQUEUED], task: task.task_key, legacy: bus.eitherJournal }).length === 0
      && Number((later.get(...shardValues, task.card_id, task.pr, task.event_id) as { later: number }).later) === 1)
    .map(requeueRowOf)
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

const CHANGES = 'changes'

function mergeRows(db: DatabaseSync, ts: string, rules: MergeRules, fastLane: FastLane): MergeRow[] {
  const { bus } = rules
  const order = bus.recordedOrder(db)
  const inTurn: AdmitsMerge = row => bus.holdsTheTurn(order, row.pr) && !order.needUpdate.has(row.pr!)
  const mayTakeTheTurn: AdmitsMerge = row => inTurn(row) || bus.noTurnHeldBeside(order, row.pr)
  const decided = bus.decidedPastRoundLimit(db, ts)
  const merged = rules.mergedCards(db)
  const prs = rules.prs(db)
  const changesAsked = new Set(prs.filter(pr => pr.verdict_on_head === CHANGES).map(pr => pr.pr))
  const fast: AdmitsMerge = row => !changesAsked.has(row.pr!) && fastLane(db, row)
  return [...bus.rowsWithAPass(db, prs, merged).filter(inTurn).filter(rules.reviewedUnderTheCardDecision(db, ts)), ...bus.rowsWithoutAPass(db, prs, merged).filter(row => (decided(row) || fast(row)) && mayTakeTheTurn(row))]
}

export function mergeCandidates(db: DatabaseSync, ts: string, rules: MergeRules): QueuedMerge[] {
  return rules.bus.openMerges(db, ts, mergeRows(db, ts, rules, rules.fastLane ?? NO_FAST_LANE)).map(task => ({ ...task, queue: MERGE_KIND }))
}

export function mergeSource(parts: MergeParts): MergeSource {
  const { named, window } = parts.laterShards
  const { bus } = parts.rules
  return {
    queue: MERGE_KIND,
    requeue: (db, ts) => [...withdrawnMergesALaterShardOf(bus, db, named), ...withdrawnMergesALaterShardOf(bus, db, window, ts), ...mergesParkedOnAQuestionNowClosed(bus, db)],
  }
}
