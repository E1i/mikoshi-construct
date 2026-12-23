import type { DatabaseSync, SQLInputValue } from 'node:sqlite'
import type { BusEventDraft } from '../../core/bus-contract.js'
import type { CardEventReads, EitherJournal } from '../../core/card-reads.js'
import type { MergeTechnicalReason } from './merge-executor.js'
import { cardReadsOf } from '../../core/card-reads.js'
import { messageOf } from '../../core/errors.js'
import { BOARD_ALARM, CARD_ADMITTED, MERGE_DONE, POLICY_DENIED, PR_OBSERVED, REVIEW_RECORDED, TASK_FAILED, TASK_REQUEUED } from '../../core/events.js'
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

export interface MergeBusReads {
  eitherJournal: EitherJournal
  withdrawn: string
  questionOpen: string
  cardReads: (db: DatabaseSync) => CardEventReads
  byId: (db: DatabaseSync, id: number) => { type: string, data: { readonly reason?: unknown } | null } | null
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
const PASS = 'pass'
const QUEUED = 'queued'
const NEEDS_UPDATE = 'needs_update'
const NOT_REVIEWED_UNDER_THE_CARD_DECISION = 'not_reviewed_under_card_decision'
const UNEXPLAINED = 'unexplained'

interface MergeGate {
  admits: AdmitsMerge
  skipReason?: (row: MergeRow) => string | null
}

interface MergeGates {
  turn: readonly MergeGate[]
  passed: readonly MergeGate[]
}

function turnHolderReason(order: MergeOrder, pr: number | null): string | null {
  const holder = order.groups.find(group => pr !== null && group.prs.includes(pr))?.turn ?? null
  return holder === null ? null : `turn_held_by_#${holder}`
}

function mergeGates(db: DatabaseSync, ts: string, rules: MergeRules, order: MergeOrder): MergeGates {
  const turn: MergeGate[] = [
    { admits: row => rules.bus.holdsTheTurn(order, row.pr), skipReason: row => turnHolderReason(order, row.pr) },
    { admits: row => !order.needUpdate.has(row.pr!), skipReason: () => NEEDS_UPDATE },
  ]
  return { turn, passed: [...turn, { admits: rules.reviewedUnderTheCardDecision(db, ts), skipReason: () => NOT_REVIEWED_UNDER_THE_CARD_DECISION }] }
}

function admittedByEvery(gates: readonly MergeGate[]): AdmitsMerge {
  return row => gates.every(gate => gate.admits(row))
}

function mergeRows(db: DatabaseSync, ts: string, rules: MergeRules, fastLane: FastLane): MergeRow[] {
  const { bus } = rules
  const order = bus.recordedOrder(db)
  const gates = mergeGates(db, ts, rules, order)
  const inTurn = admittedByEvery(gates.turn)
  const mayTakeTheTurn: AdmitsMerge = row => inTurn(row) || bus.noTurnHeldBeside(order, row.pr)
  const decided = bus.decidedPastRoundLimit(db, ts)
  const merged = rules.mergedCards(db)
  const prs = rules.prs(db)
  const changesAsked = new Set(prs.filter(pr => pr.verdict_on_head === CHANGES).map(pr => pr.pr))
  const fast: AdmitsMerge = row => !changesAsked.has(row.pr!) && fastLane(db, row)
  return [...bus.rowsWithAPass(db, prs, merged).filter(admittedByEvery(gates.passed)), ...bus.rowsWithoutAPass(db, prs, merged).filter(row => (decided(row) || fast(row)) && mayTakeTheTurn(row))]
}

export function mergeCandidates(db: DatabaseSync, ts: string, rules: MergeRules): QueuedMerge[] {
  return rules.bus.openMerges(db, ts, mergeRows(db, ts, rules, rules.fastLane ?? NO_FAST_LANE)).map(task => ({ ...task, queue: MERGE_KIND }))
}

export type RefusalLift = 'itself' | 'amend' | 'base'

export const MERGE_REFUSAL_LIFTS: Readonly<Record<MergeTechnicalReason, RefusalLift>> = {
  outside_touches: 'amend',
  wrong_base: 'base',
  version_pr_open: 'itself',
  not_mergeable: 'itself',
  not_a_candidate: 'itself',
  held_for_owner: 'itself',
  owner_question_open: 'itself',
  no_pass_on_head: 'itself',
  needs_update: 'itself',
  stale_head: 'itself',
  github_error: 'itself',
  ci_not_ready: 'itself',
  ci_red: 'itself',
  review_failed: 'itself',
  no_isolation: 'itself',
  not_mine: 'itself',
  witness: 'itself',
  kept_by_push_policy: 'itself',
}

export interface StandingRefusal {
  lift: Exclude<RefusalLift, 'itself'>
  paths: readonly string[]
  admission: number | null
}

export interface MergeSkip {
  pr: number
  cardId: number | null
  head: string | null
  reason: string
  detail: string
  refusal?: StandingRefusal
}

export interface MergePartition {
  candidates: QueuedMerge[]
  skips: MergeSkip[]
}

function endedOrLeasedTaskOf(tasks: readonly MergeTask[], merge: QueuedMerge): MergeTask | undefined {
  const inputs = `${merge.prBody === undefined ? '' : `:pr-body-${merge.prBody}`}${merge.decision === undefined ? '' : `:decision-${merge.decision}`}`
  return tasks.find(task => task.state !== QUEUED && task.pr === merge.pr && task.head === merge.head && task.task_key.endsWith(inputs))
}

function mergedOnTheHead(bus: MergeBusReads, db: DatabaseSync, pr: MergePr): boolean {
  return bus.events(db, { types: [MERGE_DONE], pr: pr.pr, head: pr.head ?? undefined }).length > 0
}

function sentToUpdateOnTheHead(bus: MergeBusReads, db: DatabaseSync, pr: MergePr): boolean {
  return bus.events(db, { types: [POLICY_DENIED], pr: pr.pr, head: pr.head ?? undefined }).some(({ data }) => data?.command === MERGE_KIND && data.reason === NEEDS_UPDATE)
}

function liftOf(reason: string): RefusalLift {
  return Object.hasOwn(MERGE_REFUSAL_LIFTS, reason) ? MERGE_REFUSAL_LIFTS[reason as MergeTechnicalReason] : 'itself'
}

function sortedPaths(paths: unknown): string[] {
  return Array.isArray(paths) ? paths.map(String).sort() : []
}

function latestAdmissionOf(bus: MergeBusReads, db: DatabaseSync, card: number | null): number | null {
  return card === null ? null : bus.events(db, { types: [CARD_ADMITTED], card, newestFirst: true, limit: 1 })[0]?.id ?? null
}

function skipOnAStandingRefusal(bus: MergeBusReads, db: DatabaseSync, pr: MergePr): MergeSkip | null {
  const refused = bus.events(db, { types: [POLICY_DENIED], pr: pr.pr, head: pr.head ?? undefined }).filter(({ data }) => data?.command === MERGE_KIND).at(-1)
  const reason = String(refused?.data?.reason)
  const lift = liftOf(reason)
  if (refused === undefined || lift === 'itself')
    return null
  const admission = latestAdmissionOf(bus, db, pr.card_id)
  if (admission !== null && admission > refused.id)
    return null
  return { pr: pr.pr, cardId: pr.card_id, head: pr.head, reason, detail: String(refused.data?.detail), refusal: { lift, paths: sortedPaths(refused.data?.paths), admission } }
}

function reasonBeforeTheGates(db: DatabaseSync, bus: MergeBusReads, pr: MergePr, merged: readonly number[]): string {
  const rowsWhen = (mergeable: string | null): number => bus.rowsWithAPass(db, [{ ...pr, ci: 'green', draft: 0, mergeable }], merged).length
  if (rowsWhen(pr.mergeable) === 0 && rowsWhen('clean') > 0)
    return `merge_state_${pr.mergeable ?? 'unknown'}`
  return sentToUpdateOnTheHead(bus, db, pr) ? NEEDS_UPDATE : UNEXPLAINED
}

function skipDetail(pr: MergePr, reason: string): string {
  return `pull request #${pr.pr} has a pass on ${pr.head} and is not merged: ${reason}; merge state ${pr.mergeable ?? 'unknown'}, ci ${pr.ci ?? 'unknown'}, base ${pr.base ?? 'unknown'}, ${pr.draft === 1 ? 'a draft' : 'not a draft'}`
}

export function mergeSkips(db: DatabaseSync, ts: string, rules: MergeRules): MergePartition {
  const { bus } = rules
  const merged = rules.mergedCards(db)
  const unmerged = rules.prs(db).filter(pr => pr.state === 'open' && !mergedOnTheHead(bus, db, pr))
  const refused = unmerged.flatMap(pr => skipOnAStandingRefusal(bus, db, pr) ?? [])
  const ready = unmerged.filter(pr => pr.verdict_on_head === PASS && !refused.some(skip => skip.pr === pr.pr))
  const { passed } = mergeGates(db, ts, rules, bus.recordedOrder(db))
  const rows = new Map(bus.rowsWithAPass(db, ready, merged).map(row => [row.pr, row]))
  const found = new Map(mergeCandidates(db, ts, rules).map(merge => [merge.pr, merge]))
  const tasks = bus.tasksOfQueue(db, MERGE_KIND)
  const partition: MergePartition = { candidates: [], skips: refused }
  for (const pr of ready) {
    const merge = found.get(pr.pr)
    const task = merge === undefined ? undefined : endedOrLeasedTaskOf(tasks, merge)
    if (merge !== undefined && task === undefined) {
      partition.candidates.push(merge)
      continue
    }
    const row = rows.get(pr.pr)
    const dropped = (): string => row === undefined ? reasonBeforeTheGates(db, bus, pr, merged) : passed.find(gate => !gate.admits(row))?.skipReason?.(row) ?? UNEXPLAINED
    const reason = task === undefined ? dropped() : `merge_task_${task.state}`
    partition.skips.push({ pr: pr.pr, cardId: pr.card_id, head: pr.head, reason, detail: skipDetail(pr, reason) })
  }
  return partition
}

export const READY_UNMERGED = 'ready_unmerged'
export const READY_UNMERGED_AFTER_MS = 30 * 60_000

function passedAt(bus: MergeBusReads, db: DatabaseSync, skip: MergeSkip): string | null {
  const onTheHead = { pr: skip.pr, head: skip.head ?? undefined }
  const reviewed = bus.events(db, { types: [REVIEW_RECORDED], ...onTheHead }).filter(({ data }) => data?.verdict === PASS).at(-1)
  const seen = reviewed ?? bus.events(db, { types: [PR_OBSERVED], ...onTheHead }).find(({ data }) => data?.verdict_on_head === PASS)
  return seen?.ts ?? null
}

function passedLongAgo(at: string | null, ts: string): boolean {
  return at === null || Date.parse(ts) - Date.parse(at) > READY_UNMERGED_AFTER_MS
}

function alarmOf(skip: MergeSkip): Pick<BusEventDraft, 'dedupeKey' | 'payload'> {
  const dedupeKey = `${BOARD_ALARM}:${READY_UNMERGED}:${skip.pr}:${skip.head}:${skip.reason}`
  const payload = { reason: READY_UNMERGED, detail: skip.detail }
  if (skip.refusal === undefined)
    return { dedupeKey, payload }
  const { lift, paths, admission } = skip.refusal
  const judgedUnder = lift === 'amend' ? [`admission-${admission}`] : []
  return { dedupeKey: [dedupeKey, ...judgedUnder, ...paths].join(':'), payload: { ...payload, cause: skip.reason, paths } }
}

export interface AlarmPort {
  actor: string
  append: (event: BusEventDraft) => unknown
  log: (line: string) => void
}

export function raiseReadyUnmerged(db: DatabaseSync, ts: string, rules: MergeRules, port: AlarmPort): void {
  try {
    for (const skip of mergeSkips(db, ts, rules).skips) {
      if (skip.refusal !== undefined || passedLongAgo(passedAt(rules.bus, db, skip), ts))
        port.append({ ts, type: BOARD_ALARM, actor: port.actor, cardId: skip.cardId, pr: skip.pr, head: skip.head, ...alarmOf(skip), legacy: false })
    }
  }
  catch (error) {
    port.log(`ready pull requests: not read: ${messageOf(error)}`)
  }
}

export function mergeSource(parts: MergeParts): MergeSource {
  const { named, window } = parts.laterShards
  const { bus } = parts.rules
  return {
    queue: MERGE_KIND,
    requeue: (db, ts) => [...withdrawnMergesALaterShardOf(bus, db, named), ...withdrawnMergesALaterShardOf(bus, db, window, ts), ...mergesParkedOnAQuestionNowClosed(bus, db)],
  }
}
