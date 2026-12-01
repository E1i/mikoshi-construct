import type { DatabaseSync } from 'node:sqlite'
import type { BusEvent, WaitLift } from './db.js'
import type { Queue } from './identifiers.js'
import { pathsOutsideTheBody } from './card-bodies.js'
import { closedWaitsOfCard } from './card-readings.js'
import { appendEvent, isWaitLift } from './db.js'
import { EITHER_JOURNAL, events, ofCard } from './events-query.js'
import { CARD_ADMITTED, CARD_HELD, CARD_RELEASED, CARD_STOPPED, DECISION_RECORDED, OPEN_QUESTION, OUTSIDE_TOUCHES, TASK_FAILED, TASK_REQUEUED, TASK_WITHDRAWN } from './events.js'
import { generationOfKey } from './identifiers.js'
import { generationField, QUEUE_ACTOR, QUEUED, TASK_FOLDS, WITHDRAWN } from './queue.js'
import { storedByKey } from './stored.js'
import * as tasks from './tasks-query.js'

export const HOLD_RECHECK_MS = 5 * 60_000

export const LIVE_SESSION_IN_THE_TREE = 'live_session_in_the_tree'

const NO_REASON = 'the hold names no reason'

export type SessionStopCode = typeof OUTSIDE_TOUCHES | typeof OPEN_QUESTION

export const SESSION_STOP_CODES: readonly SessionStopCode[] = [OUTSIDE_TOUCHES, OPEN_QUESTION]

export interface SessionStop {
  code: SessionStopCode
  blocker: string
  paths: string[]
}

export function outsideTouchesLift(paths: readonly string[]): WaitLift {
  return { on: ['touches-cover'], paths: [...paths] }
}

export function untilMergedLift(card: number): WaitLift {
  return { on: ['card-merged'], card }
}

export function outsideTouchesReason(stop: number, paths: readonly string[]): string {
  return `${OUTSIDE_TOUCHES}: its session stopped at ${stop} on paths outside its touches: ${paths.join(', ')}`
}

export interface StopRow {
  id: number
  card: number | null
  fields: { readonly code?: unknown, readonly paths?: unknown }
}

function namedPaths(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((each): each is string => typeof each === 'string') : []
}

function decidedOnTheCardSince(db: DatabaseSync, cardId: number, stop: number): boolean {
  return events(db, { types: [DECISION_RECORDED], since: stop }).some(decided => Array.isArray(decided.data?.scope) && decided.data.scope.includes(cardId))
}

function ownerAnsweredSince(db: DatabaseSync, cardId: number, stop: number): boolean {
  return decidedOnTheCardSince(db, cardId, stop) || closedWaitsOfCard(db, cardId).some(wait => wait.event_id > stop && wait.type !== CARD_ADMITTED)
}

export function pathsStillOutside(db: DatabaseSync, cardId: number, stop: number, paths: readonly string[]): string[] {
  const uncovered = pathsOutsideTheBody(db, cardId, paths.join('\n'))
  return uncovered.length === 0 || ownerAnsweredSince(db, cardId, stop) ? [] : uncovered
}

export function outsideTouchesStops(db: DatabaseSync, stops: readonly StopRow[]): Map<number, string> {
  const latest = new Map<number, StopRow>()
  for (const stop of [...stops].sort((a, b) => a.id - b.id)) {
    if (stop.card !== null)
      latest.set(stop.card, stop)
  }
  return new Map([...latest].flatMap(([card, stop]) => {
    const missed = stop.fields.code === OUTSIDE_TOUCHES ? pathsStillOutside(db, card, stop.id, namedPaths(stop.fields.paths)) : []
    return missed.length > 0 ? [[card, outsideTouchesReason(stop.id, missed)] as const] : []
  }))
}

function unnamedHoldReason(db: DatabaseSync, cardId: number): string {
  const stops = ofCard(db, cardId, { types: [CARD_STOPPED] }).map(({ id, data }) => ({ id: Number(id), card: cardId, fields: { code: data?.code, paths: data?.paths } }))
  return outsideTouchesStops(db, stops).get(cardId) ?? NO_REASON
}

export function sessionStopOf(questions: readonly string[], outsideTheTouches: (text: string) => string[]): SessionStop | null {
  if (questions.length === 0)
    return null
  const paths = outsideTheTouches(questions.join('\n'))
  return { code: paths.length > 0 ? OUTSIDE_TOUCHES : OPEN_QUESTION, blocker: questions.join('; '), paths }
}

export function holdRecheckAt(now: Date): string {
  return new Date(now.getTime() + HOLD_RECHECK_MS).toISOString()
}

export interface QueueTaskRow {
  task_key: string
  queue: Queue
  card_id: number
  pr: number | null
  head: string | null
  state: string
}

const ANSWER_QUEUE: Queue = 'answer'

const HELD_FOR_OWNER = 'held_for_owner'
const HOLD_EVENTS = [CARD_HELD, CARD_RELEASED]
const WITHDRAWN_BY_A_HOLD = `${TASK_WITHDRAWN}:${CARD_HELD}:`

export interface HoldLayer {
  id: number
  reason: string
}

export interface HoldLayers {
  owner: HoldLayer | null
  takeover: HoldLayer | null
  opened: number | null
}

function withdrawnForTheOwner(db: DatabaseSync, opened: number, eventIds: readonly number[]): Set<number> {
  const withdrawals = events(db, { types: [TASK_FAILED], since: opened, ids: eventIds, legacy: EITHER_JOURNAL })
  return new Set(withdrawals.filter(withdrawal => withdrawal.data?.reason === HELD_FOR_OWNER).map(withdrawal => withdrawal.id))
}

function answersWithdrawnSince(db: DatabaseSync, cardId: number, opened: number): QueueTaskRow[] {
  const rows = tasks.ofCard(db, cardId, { queue: ANSWER_QUEUE, state: WITHDRAWN, after: opened }).sort((a, b) => a.task_key < b.task_key ? -1 : a.task_key > b.task_key ? 1 : 0)
  const withdrawn = withdrawnForTheOwner(db, opened, rows.map(row => row.event_id))
  return rows.filter(row => withdrawn.has(row.event_id)).map(row => ({ task_key: row.task_key, queue: ANSWER_QUEUE, card_id: row.card_id, pr: row.pr, head: row.head, state: row.state }))
}

function latestLayerOf(layers: HoldLayers): 'owner' | 'takeover' | null {
  if (layers.owner === null)
    return layers.takeover === null ? null : 'takeover'
  return layers.takeover === null || layers.owner.id > layers.takeover.id ? 'owner' : 'takeover'
}

export function holdLayersOf(db: DatabaseSync, cardId: number): HoldLayers {
  const layers: HoldLayers = { owner: null, takeover: null, opened: null }
  for (const { id, type, data } of ofCard(db, cardId, { types: HOLD_EVENTS })) {
    const row = { id, reason: data?.reason, takeover: data?.takeover ?? null }
    if (type === CARD_RELEASED) {
      const latest = latestLayerOf(layers)
      if (latest !== null)
        layers[latest] = null
      if (latestLayerOf(layers) === null)
        layers.opened = null
      continue
    }
    const kind = row.takeover === null ? 'owner' : 'takeover'
    const reason = typeof row.reason === 'string' && row.reason !== '' ? row.reason : unnamedHoldReason(db, cardId)
    layers[kind] = { id: layers[kind]?.id ?? Number(row.id), reason }
    layers.opened ??= Number(row.id)
  }
  return layers
}

export function holderOf(layers: HoldLayers): string | null {
  const latest = latestLayerOf(layers)
  return latest === null ? null : latest === 'owner' ? 'the owner' : 'the window'
}

function queueRowOf(row: tasks.TaskRow): QueueTaskRow {
  return { task_key: row.task_key, queue: row.queue as Queue, card_id: row.card_id, pr: row.pr, head: row.head, state: row.state }
}

function withdrawnByAHold(db: DatabaseSync, ts: string, rows: readonly tasks.TaskRow[], mark: (row: tasks.TaskRow) => string): string[] {
  for (const row of rows) {
    const event: BusEvent = { ts, type: TASK_WITHDRAWN, actor: QUEUE_ACTOR, cardId: row.card_id, pr: row.pr, head: row.head, dedupeKey: `${WITHDRAWN_BY_A_HOLD}${mark(row)}:${row.task_key}`, payload: { task_key: row.task_key, queue: row.queue, ...generationField(generationOfKey(row.task_key, { queue: row.queue as Queue, cardId: row.card_id })) }, legacy: false }
    if (appendEvent(db, event))
      TASK_FOLDS[TASK_WITHDRAWN]!(db, storedByKey(db, event.dedupeKey))
  }
  return rows.map(row => row.task_key)
}

export function withdrawQueuedTasksOfHeldCard(db: DatabaseSync, ts: string, cardId: number, request: number): string[] {
  return withdrawnByAHold(db, ts, tasks.ofCard(db, cardId, { state: QUEUED }), () => `request-${request}`)
}

const LAUNCH_QUEUE: Queue = 'launch'
const OWNER_GENERATION = 'owner-'

function isOwnerTask(row: tasks.TaskRow): boolean {
  return generationOfKey(row.task_key, { queue: row.queue as Queue, cardId: row.card_id })?.startsWith(OWNER_GENERATION) === true
}

export function withdrawLaunchTasksOfHeldCards(db: DatabaseSync, ts: string): string[] {
  const queued = tasks.ofQueue(db, LAUNCH_QUEUE).filter(row => row.state === QUEUED && !isOwnerTask(row))
  const openedOf = new Map(queued.map(row => [row.task_key, holdLayersOf(db, row.card_id).opened]))
  const held = queued.filter(row => openedOf.get(row.task_key) !== null)
  return withdrawnByAHold(db, ts, held, row => `hold-${openedOf.get(row.task_key)}:event-${row.event_id}`)
}

function queuedTasksWithdrawnSince(db: DatabaseSync, cardId: number, opened: number): QueueTaskRow[] {
  const rows = tasks.ofCard(db, cardId, { state: WITHDRAWN, after: opened })
  const byAHold = new Set(events(db, { types: [TASK_WITHDRAWN], ids: rows.map(row => row.event_id), legacy: EITHER_JOURNAL })
    .filter(event => event.dedupe_key.startsWith(WITHDRAWN_BY_A_HOLD))
    .map(event => event.id))
  return rows.filter(row => byAHold.has(row.event_id)).map(queueRowOf)
}

export function answersWithdrawnByAClosedHold(db: DatabaseSync, cardId: number, opened: number | null): QueueTaskRow[] {
  if (opened === null || holderOf(holdLayersOf(db, cardId)) !== null)
    return []
  return [...answersWithdrawnSince(db, cardId, opened), ...queuedTasksWithdrawnSince(db, cardId, opened)]
}

export interface HoldRelease {
  dedupeKey: string
  reason: string | null
  request: number | null
  after: string
}

export function releaseHoldAndQueueAgain(db: DatabaseSync, ts: string, cardId: number, release: HoldRelease): { released: boolean, requeued: string[] } {
  const opened = holdLayersOf(db, cardId).opened
  const { request, reason } = release
  const released = appendEvent(db, { ts, type: CARD_RELEASED, actor: QUEUE_ACTOR, cardId, pr: null, head: null, dedupeKey: release.dedupeKey, payload: { ...(request === null ? {} : { request }), ...(reason === null ? {} : { reason }) }, legacy: false })
  const again = answersWithdrawnByAClosedHold(db, cardId, opened)
  again.forEach(task => queueAgain(db, ts, task, release.request, release.after))
  return { released, requeued: again.map(task => task.task_key) }
}

export interface LiftableHold {
  event: number
  card: number
  lift: WaitLift
}

export function heldLiftOf(until: number | null): { lift?: WaitLift } {
  return until === null ? {} : { lift: untilMergedLift(until) }
}

function declaredCardMergedLift(lift: unknown): WaitLift | null {
  return isWaitLift(lift) && lift.on.includes('card-merged') && typeof lift.card === 'number' ? lift : null
}

export function liftableHolds(db: DatabaseSync): LiftableHold[] {
  const latest = new Map<number, { id: number, type: string, data: Record<string, unknown> | null }>()
  for (const row of events(db, { types: HOLD_EVENTS })) {
    if (row.card_id !== null)
      latest.set(row.card_id, { id: row.id, type: row.type, data: row.data })
  }
  return [...latest].flatMap(([card, row]) => {
    const lift = row.type === CARD_HELD && (row.data?.takeover ?? null) === null ? declaredCardMergedLift(row.data?.lift) : null
    return lift === null ? [] : [{ event: row.id, card, lift }]
  })
}

export function holdThatStays(db: DatabaseSync, cardId: number): string | null {
  const holder = holderOf(holdLayersOf(db, cardId))
  return holder === null ? null : `; queued nothing: ${cardHoldOf(db, cardId)}; the answer resumes when ${holder} releases it`
}

export function ownerHoldGround(db: DatabaseSync, cardId: number): { named: string } | null {
  const { owner } = holdLayersOf(db, cardId)
  return owner === null ? null : { named: `the owner holds it: ${owner.reason}` }
}

export function cardHoldOf(db: DatabaseSync, cardId: number): string | null {
  const { owner, takeover } = holdLayersOf(db, cardId)
  if (takeover !== null)
    return `card #${cardId} is taken over by the window: ${takeover.reason}${owner === null ? '' : ` (held for the owner: ${owner.reason})`}`
  return owner === null ? null : `card #${cardId} is held for the owner: ${owner.reason}`
}

export function queueAgain(db: DatabaseSync, ts: string, task: QueueTaskRow, request: number | null, after: string): void {
  const plain = { queue: task.queue, cardId: task.card_id, pr: task.pr ?? undefined, head: task.head ?? undefined }
  const generation = generationOfKey(task.task_key, plain)
  const event: BusEvent = { ts, type: TASK_REQUEUED, actor: QUEUE_ACTOR, cardId: task.card_id, pr: task.pr, head: task.head, dedupeKey: `${TASK_REQUEUED}:${task.task_key}:${after}`, payload: { task_key: task.task_key, queue: task.queue, ...(generation === undefined ? {} : { generation }), ...(request === null ? {} : { request }) }, legacy: false }
  if (appendEvent(db, event))
    TASK_FOLDS[TASK_REQUEUED]!(db, storedByKey(db, event.dedupeKey))
}
