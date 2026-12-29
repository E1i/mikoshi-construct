import type { BusEventDraft } from '../../core/ports/bus-contract.js'
import type { AdmitsMerge, MergeOrder, MergePr, MergeQueue, MergeRepository, MergeRow, MergeTask, OpenMerge } from '../../core/repositories/merge-repository.js'
import type { MergeTechnicalReason } from './merge-executor.js'
import { BOARD_ALARM, CARD_ADMITTED, MERGE_DONE, POLICY_DENIED, PR_OBSERVED, REVIEW_RECORDED, TASK_FAILED, TASK_REQUEUED } from '../../core/events/events.js'
import { messageOf } from '../../core/layout/errors.js'

export type { MergeParts, MergeRules } from '../../core/repositories/merge-repository.js'

export const MERGE_KIND = 'merge' satisfies MergeQueue

export interface QueuedMerge extends OpenMerge {
  queue: MergeQueue
}

export interface MergeRequeue {
  task_key: string
  queue: MergeQueue
  card_id: number
  pr: number | null
  head: string | null
  failure: number
}

export interface MergeSource<Connection> {
  queue: MergeQueue
  requeue: (connection: Connection, ts: string) => MergeRequeue[]
}

function byTaskKey(a: MergeTask, b: MergeTask): number {
  return a.task_key < b.task_key ? -1 : a.task_key > b.task_key ? 1 : 0
}

function withdrawnMergesOnTheirOpenHead(merges: MergeRepository): MergeTask[] {
  return merges.tasksOfQueue(MERGE_KIND).filter(task => task.state === merges.withdrawn && merges.anOpenPrOnTheHead(task.pr, task.head)).sort(byTaskKey)
}

function requeueRowOf(task: MergeTask): MergeRequeue {
  return { task_key: task.task_key, queue: MERGE_KIND, card_id: task.card_id, pr: task.pr, head: task.head, failure: task.event_id }
}

function parkedOnAQuestion(merges: MergeRepository, task: MergeTask): boolean {
  const parked = merges.eventById(task.event_id)
  return parked?.type === TASK_FAILED && parked.data?.reason === merges.questionOpen
}

function mergesParkedOnAQuestionNowClosed(merges: MergeRepository): MergeRequeue[] {
  return withdrawnMergesOnTheirOpenHead(merges)
    .filter(task => parkedOnAQuestion(merges, task) && merges.openDecisionWaitsOfCard(task.card_id).length === 0)
    .map(requeueRowOf)
}

function withdrawnMergesALaterShardOf(merges: MergeRepository, aShardLaterThan: (task: MergeTask) => boolean): MergeRequeue[] {
  return withdrawnMergesOnTheirOpenHead(merges)
    .filter(task => merges.events({ types: [TASK_REQUEUED], task: task.task_key, legacy: 'either' }).length === 0 && aShardLaterThan(task))
    .map(requeueRowOf)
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

function mergeGates(merges: MergeRepository, ts: string, order: MergeOrder): MergeGates {
  const turn: MergeGate[] = [
    { admits: row => merges.holdsTheTurn(order, row.pr), skipReason: row => turnHolderReason(order, row.pr) },
    { admits: row => !order.needUpdate.has(row.pr!), skipReason: () => NEEDS_UPDATE },
  ]
  return { turn, passed: [...turn, { admits: merges.reviewedUnderTheCardDecision(ts), skipReason: () => NOT_REVIEWED_UNDER_THE_CARD_DECISION }] }
}

function admittedByEvery(gates: readonly MergeGate[]): AdmitsMerge {
  return row => gates.every(gate => gate.admits(row))
}

function mergeRows(merges: MergeRepository, ts: string): MergeRow[] {
  const order = merges.recordedOrder()
  const gates = mergeGates(merges, ts, order)
  const inTurn = admittedByEvery(gates.turn)
  const mayTakeTheTurn: AdmitsMerge = row => inTurn(row) || merges.noTurnHeldBeside(order, row.pr)
  const decided = merges.decidedPastRoundLimit(ts)
  const merged = merges.mergedCards()
  const prs = merges.pullRequests()
  const changesAsked = new Set(prs.filter(pr => pr.verdict_on_head === CHANGES).map(pr => pr.pr))
  const fast: AdmitsMerge = row => !changesAsked.has(row.pr!) && merges.inTheFastLane(row)
  return [...merges.rowsWithAPass(prs, merged).filter(admittedByEvery(gates.passed)), ...merges.rowsWithoutAPass(prs, merged).filter(row => (decided(row) || fast(row)) && mayTakeTheTurn(row))]
}

export function mergeCandidates(merges: MergeRepository, ts: string): QueuedMerge[] {
  return merges.openMerges(ts, mergeRows(merges, ts)).map(task => ({ ...task, queue: MERGE_KIND }))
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
  client_refused: 'itself',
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

function mergedOnTheHead(merges: MergeRepository, pr: MergePr): boolean {
  return merges.events({ types: [MERGE_DONE], pr: pr.pr, head: pr.head ?? undefined }).length > 0
}

function sentToUpdateOnTheHead(merges: MergeRepository, pr: MergePr): boolean {
  return merges.events({ types: [POLICY_DENIED], pr: pr.pr, head: pr.head ?? undefined }).some(({ data }) => data?.command === MERGE_KIND && data.reason === NEEDS_UPDATE)
}

function liftOf(reason: string): RefusalLift {
  return Object.hasOwn(MERGE_REFUSAL_LIFTS, reason) ? MERGE_REFUSAL_LIFTS[reason as MergeTechnicalReason] : 'itself'
}

function sortedPaths(paths: unknown): string[] {
  return Array.isArray(paths) ? paths.map(String).sort() : []
}

function latestAdmissionOf(merges: MergeRepository, card: number | null): number | null {
  return card === null ? null : merges.events({ types: [CARD_ADMITTED], card, newestFirst: true, limit: 1 })[0]?.id ?? null
}

function skipOnAStandingRefusal(merges: MergeRepository, pr: MergePr): MergeSkip | null {
  const refused = merges.events({ types: [POLICY_DENIED], pr: pr.pr, head: pr.head ?? undefined }).filter(({ data }) => data?.command === MERGE_KIND).at(-1)
  const reason = String(refused?.data?.reason)
  const lift = liftOf(reason)
  if (refused === undefined || lift === 'itself')
    return null
  const admission = latestAdmissionOf(merges, pr.card_id)
  if (admission !== null && admission > refused.id)
    return null
  return { pr: pr.pr, cardId: pr.card_id, head: pr.head, reason, detail: String(refused.data?.detail), refusal: { lift, paths: sortedPaths(refused.data?.paths), admission } }
}

function reasonBeforeTheGates(merges: MergeRepository, pr: MergePr, merged: readonly number[]): string {
  const rowsWhen = (mergeable: string | null): number => merges.rowsWithAPass([{ ...pr, ci: 'green', draft: 0, mergeable }], merged).length
  if (rowsWhen(pr.mergeable) === 0 && rowsWhen('clean') > 0)
    return `merge_state_${pr.mergeable ?? 'unknown'}`
  return sentToUpdateOnTheHead(merges, pr) ? NEEDS_UPDATE : UNEXPLAINED
}

function skipDetail(pr: MergePr, reason: string): string {
  return `pull request #${pr.pr} has a pass on ${pr.head} and is not merged: ${reason}; merge state ${pr.mergeable ?? 'unknown'}, ci ${pr.ci ?? 'unknown'}, base ${pr.base ?? 'unknown'}, ${pr.draft === 1 ? 'a draft' : 'not a draft'}`
}

export function mergeSkips(merges: MergeRepository, ts: string): MergePartition {
  const merged = merges.mergedCards()
  const unmerged = merges.pullRequests().filter(pr => pr.state === 'open' && !mergedOnTheHead(merges, pr))
  const refused = unmerged.flatMap(pr => skipOnAStandingRefusal(merges, pr) ?? [])
  const ready = unmerged.filter(pr => pr.verdict_on_head === PASS && !refused.some(skip => skip.pr === pr.pr))
  const { passed } = mergeGates(merges, ts, merges.recordedOrder())
  const rows = new Map(merges.rowsWithAPass(ready, merged).map(row => [row.pr, row]))
  const found = new Map(mergeCandidates(merges, ts).map(merge => [merge.pr, merge]))
  const tasks = merges.tasksOfQueue(MERGE_KIND)
  const partition: MergePartition = { candidates: [], skips: refused }
  for (const pr of ready) {
    const merge = found.get(pr.pr)
    const task = merge === undefined ? undefined : endedOrLeasedTaskOf(tasks, merge)
    if (merge !== undefined && task === undefined) {
      partition.candidates.push(merge)
      continue
    }
    const row = rows.get(pr.pr)
    const dropped = (): string => row === undefined ? reasonBeforeTheGates(merges, pr, merged) : passed.find(gate => !gate.admits(row))?.skipReason?.(row) ?? UNEXPLAINED
    const reason = task === undefined ? dropped() : `merge_task_${task.state}`
    partition.skips.push({ pr: pr.pr, cardId: pr.card_id, head: pr.head, reason, detail: skipDetail(pr, reason) })
  }
  return partition
}

export const READY_UNMERGED = 'ready_unmerged'
export const READY_UNMERGED_AFTER_MS = 30 * 60_000

function passedAt(merges: MergeRepository, skip: MergeSkip): string | null {
  const onTheHead = { pr: skip.pr, head: skip.head ?? undefined }
  const reviewed = merges.events({ types: [REVIEW_RECORDED], ...onTheHead }).filter(({ data }) => data?.verdict === PASS).at(-1)
  const seen = reviewed ?? merges.events({ types: [PR_OBSERVED], ...onTheHead }).find(({ data }) => data?.verdict_on_head === PASS)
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

export function raiseReadyUnmerged(merges: MergeRepository, ts: string, port: AlarmPort): void {
  try {
    for (const skip of mergeSkips(merges, ts).skips) {
      if (skip.refusal !== undefined || passedLongAgo(passedAt(merges, skip), ts))
        port.append({ ts, type: BOARD_ALARM, actor: port.actor, cardId: skip.cardId, pr: skip.pr, head: skip.head, ...alarmOf(skip), legacy: false })
    }
  }
  catch (error) {
    port.log(`ready pull requests: not read: ${messageOf(error)}`)
  }
}

export function mergeSource<Connection>(repositoryOf: (connection: Connection) => MergeRepository): MergeSource<Connection> {
  return {
    queue: MERGE_KIND,
    requeue: (connection, ts) => {
      const merges = repositoryOf(connection)
      return [
        ...withdrawnMergesALaterShardOf(merges, task => merges.aNamedShardLaterThan(task)),
        ...withdrawnMergesALaterShardOf(merges, task => merges.aWindowShardLaterThan(ts, task)),
        ...mergesParkedOnAQuestionNowClosed(merges),
      ]
    },
  }
}
