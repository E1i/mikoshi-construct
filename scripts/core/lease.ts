import type { DatabaseSync } from 'node:sqlite'
import type { BusAfterFailure, BusCardTransitions, BusCarriedTree, BusFailure, BusLease, BusWait } from './bus-contract.js'
import type { BusEvent } from './db.js'
import type { EventRow } from './events-query.js'
import type { Handover } from './executor-holds.js'
import type { Queue, TaskIdentity } from './identifiers.js'
import type { StoredEvent } from './stored.js'
import { appendEvent, inTransaction } from './db.js'
import { EITHER_JOURNAL, events } from './events-query.js'
import { BOARD_ALARM, CARD_STOPPED, CHILD_ENDED, CHILD_STARTED, GENERATION_ENDED, LEASES_DRAINING, RESTARTED, SESSION_HEARTBEAT, SIGNAL_SENT, TASK_COMPLETED, TASK_EXPIRED, TASK_FAILED, TASK_LEASED, TASK_RELEASED, TASK_RENEWED, TASK_SUPERSEDED, WORKER_RETIRING, WORKER_STARTED } from './events.js'
import { HELD_BY_A_LIVE_EXECUTOR, heldBindings, INLINE_QUEUES, NOTHING_HELD } from './executor-holds.js'
import { generationOfKey, taskKey } from './identifiers.js'
import { appendedAndReduced, FAILURES_TO_STOP, generationField, LEASE_MS, LEASED, QUEUE_ACTOR, QUEUED, queueTaskWithin, STOPPED, WITHDRAWN } from './queue.js'
import { reject, storedByKey } from './stored.js'
import { retryAfterSecondsIn } from './task-must-wait.js'

export { SESSION_HELD_QUEUES as HEARTBEAT_QUEUES, LEASE_FOLDS, LEASE_MS } from './queue.js'

export const RENEW_MS = 10 * 60_000
export const HANDOVER_DEADLINE_MS = LEASE_MS
export const LEASE_EXPIRED = 'lease_expired'
export const RESTART_CUT = 'restart_cut'
export const LEASE_NOT_RECORDED = 'lease_not_recorded'

const REQUEUED_TO_THE_BACK: Queue = 'review'

export class StaleLease extends Error {}

export type CardTransitions = BusCardTransitions

export type Lease = BusLease<Queue>

export type CarriedTree = BusCarriedTree

export type Failure = BusFailure

export interface PullHead {
  pr: number
  state: string | null
  head: string | null
}

function carrying(tree: CarriedTree | undefined): { tree?: CarriedTree } {
  return tree === undefined ? {} : { tree }
}

export type Wait = BusWait

export const SUPERSEDED_LEASE = 'superseded'

export type AfterFailure = BusAfterFailure

const STALE_HEAD = 'stale_head'

export const TREE_CARRIER_QUEUE: Queue = 'answer'
const UPDATE_AFTER_THE_ANSWER: Queue = 'update'

interface LeaseRow {
  id: number
  task_key: string
  queue: Queue
  card_id: number
  pr: number | null
  head: string | null
  state: string
  lease_gen: number
  lease_until: string | null
  failures: number
  event_id: number
}

const LEASABLE_FROM = `
  FROM tasks
  WHERE tasks.queue = ? AND tasks.state = '${QUEUED}' AND (tasks.pr IS NULL OR (tasks.pr || ':' || tasks.head) IN (SELECT value FROM json_each(?)))
`

const OWNER_TASK = `tasks.task_key GLOB tasks.queue || ':' || tasks.card_id || ':owner-*'`

const GRANT_ORDER = `ORDER BY ${OWNER_TASK} DESC, tasks.card_id IN (SELECT value FROM json_each(?)) DESC, CASE WHEN tasks.queue = '${REQUEUED_TO_THE_BACK}' THEN tasks.event_id ELSE tasks.id END`

const HELD_CARD = `EXISTS (SELECT 1 FROM tasks AS held WHERE held.queue = tasks.queue AND held.state = '${LEASED}' AND held.card_id = tasks.card_id)`

const HELD_BACK = `(EXISTS (
  SELECT 1 FROM events AS waited WHERE waited.id = tasks.event_id AND waited.type = '${TASK_RELEASED}' AND json_extract(waited.payload, '$.until') > ?
) OR (tasks.queue = '${UPDATE_AFTER_THE_ANSWER}' AND EXISTS (
  SELECT 1 FROM events AS carrier WHERE carrier.card_id = tasks.card_id AND carrier.legacy = 0
    AND carrier.type IN ('${TASK_FAILED}', '${TASK_RELEASED}') AND json_extract(carrier.payload, '$.queue') = '${TREE_CARRIER_QUEUE}'
    AND json_type(carrier.payload, '$.tree') = 'object'
    AND NOT EXISTS (SELECT 1 FROM events AS owned WHERE owned.card_id = carrier.card_id AND owned.id > carrier.id AND owned.legacy = 0
      AND owned.type IN ('${TASK_COMPLETED}', '${TASK_FAILED}', '${TASK_SUPERSEDED}') AND json_extract(owned.payload, '$.queue') = '${TREE_CARRIER_QUEUE}'))))`

const NEXT_LEASABLE = `
  SELECT tasks.* ${LEASABLE_FROM}
    AND NOT (? AND ${HELD_CARD}) AND NOT ${HELD_BACK} AND NOT ${HELD_BY_A_LIVE_EXECUTOR}
    AND tasks.task_key NOT IN (SELECT value FROM json_each(?))
  ${GRANT_ORDER} LIMIT 1
`

const LAST_BEAT_OF_THE_TASK = `
  SELECT max(ts) AS ts FROM events
  WHERE type = '${SESSION_HEARTBEAT}' AND legacy = 0 AND card_id = ?
    AND (json_extract(payload, '$.task_key') = ? OR (json_type(payload, '$.task_key') IS NULL AND ?))
`

const QUEUES_THAT_RUN_A_CARD_SESSION: ReadonlySet<Queue> = new Set(['answer', 'launch'])

const LEASABLE_IN_GRANT_ORDER = `SELECT tasks.task_key, tasks.card_id, ${HELD_CARD} AS held ${LEASABLE_FROM} ${GRANT_ORDER}`

const QUEUED_CARDS = `SELECT DISTINCT card_id FROM tasks WHERE queue = ? AND state = '${QUEUED}' ORDER BY card_id`

export interface LeaseOrder {
  onePerCard: boolean
  firstCards: readonly number[]
}

const IN_ARRIVAL_ORDER: LeaseOrder = { onePerCard: false, firstCards: [] }

const PR_STATE_OF_QUEUE: Partial<Record<Queue, string>> = { close: 'merged' }

function leasableHeads(pulls: readonly PullHead[], queue: Queue): string {
  const state = PR_STATE_OF_QUEUE[queue] ?? 'open'
  return JSON.stringify(pulls.flatMap(pull => pull.state === state && pull.head !== null ? [`${pull.pr}:${pull.head}`] : []))
}

const UPDATE_DERIVED_FOR_THE_HEAD = `
  SELECT 1 FROM tasks
  WHERE tasks.pr = ? AND tasks.head = ? AND tasks.queue = 'update' AND tasks.state IN ('${QUEUED}', '${LEASED}')
`

const LAPSED = `SELECT * FROM tasks WHERE state = '${LEASED}' AND lease_until < ? ORDER BY id`

const HELD_BY_KIND = `
  SELECT tasks.* FROM tasks JOIN events ON events.dedupe_key = '${TASK_LEASED}:' || tasks.task_key || ':' || tasks.lease_gen
  WHERE tasks.state = '${LEASED}' AND events.actor LIKE ?
    AND NOT EXISTS (SELECT 1 FROM events AS retiring WHERE retiring.dedupe_key = '${WORKER_RETIRING}:' || events.actor)
  ORDER BY tasks.id
`

const HELD_BY_RETIRING = `
  SELECT tasks.queue, retiring.payload FROM tasks
  JOIN events AS leased ON leased.dedupe_key = '${TASK_LEASED}:' || tasks.task_key || ':' || tasks.lease_gen
  JOIN events AS retiring ON retiring.dedupe_key = '${WORKER_RETIRING}:' || leased.actor
  WHERE tasks.state = '${LEASED}'
`

const LAST_DRAIN_SINCE_RESTART = `
  SELECT payload FROM events WHERE type = '${LEASES_DRAINING}'
    AND id > (SELECT coalesce(max(id), 0) FROM events WHERE type = '${RESTARTED}')
    AND coalesce(json_extract(payload, '$.node'), ?) = ?
  ORDER BY id DESC LIMIT 1
`

function rowOf(db: DatabaseSync, key: string): LeaseRow | undefined {
  return db.prepare('SELECT * FROM tasks WHERE task_key = ?').get(key) as LeaseRow | undefined
}

function leaseOf(row: LeaseRow, actor: string): Lease {
  return { taskKey: row.task_key, queue: row.queue, cardId: row.card_id, pr: row.pr, head: row.head, leaseGen: row.lease_gen, actor }
}

function taskEvent(ts: string, type: string, actor: string, row: LeaseRow, leaseGen: number, dedupeKey: string, fields: object = {}): BusEvent {
  const generation = generationOfKey(row.task_key, { queue: row.queue, cardId: row.card_id, pr: row.pr ?? undefined, head: row.head ?? undefined })
  return { ts, type, actor, cardId: row.card_id, pr: row.pr, head: row.head, dedupeKey, payload: { task_key: row.task_key, queue: row.queue, ...generationField(generation), lease_gen: leaseGen, ...fields }, legacy: false }
}

function held(db: DatabaseSync, lease: Lease): LeaseRow {
  const row = rowOf(db, lease.taskKey)
  if (row === undefined || row.state !== LEASED || row.lease_gen !== lease.leaseGen)
    throw new StaleLease(`task ${lease.taskKey} is no longer leased under lease_gen ${lease.leaseGen}`)
  return row
}

export function assertHeld(db: DatabaseSync, lease: Lease): void {
  held(db, lease)
}

export function queuedCards(db: DatabaseSync, queue: Queue): number[] {
  return (db.prepare(QUEUED_CARDS).all(queue) as { card_id: number }[]).map(row => Number(row.card_id))
}

export function leaseNext(db: DatabaseSync, pulls: readonly PullHead[], ts: string, queue: Queue, actor: string, order: LeaseOrder = IN_ARRIVAL_ORDER, held: Handover = NOTHING_HELD): Lease | null {
  return inTransaction(db, () => {
    if (workerRetiring(db, actor))
      return null
    const next = db.prepare(NEXT_LEASABLE)
    const notRecorded: string[] = []
    while (true) {
      const row = next.get(queue, leasableHeads(pulls, queue), order.onePerCard ? 1 : 0, ts, ...heldBindings(held), JSON.stringify(notRecorded), JSON.stringify(order.firstCards)) as LeaseRow | undefined
      if (row === undefined)
        return null
      const lease = leased(db, ts, row, actor)
      if (lease !== null)
        return lease
      notRecorded.push(row.task_key)
    }
  })
}

function waitsPast(db: DatabaseSync, key: string, ts: string): boolean {
  return db.prepare(`SELECT 1 FROM tasks WHERE task_key = ? AND ${HELD_BACK}`).get(key, ts) !== undefined
}

export function leaseQueued(db: DatabaseSync, ts: string, key: string, actor: string): Lease | null {
  return inTransaction(db, () => {
    const row = rowOf(db, key)
    return row?.state === QUEUED && !waitsPast(db, key, ts) ? leased(db, ts, row, actor) : null
  })
}

export interface Waiting {
  taskKey: string
  cardId: number
}

export function grantOrder(db: DatabaseSync, pulls: readonly PullHead[], queue: Queue, order: LeaseOrder = IN_ARRIVAL_ORDER): Waiting[] {
  const rows = db.prepare(LEASABLE_IN_GRANT_ORDER).all(queue, leasableHeads(pulls, queue), JSON.stringify(order.firstCards)) as { task_key: string, card_id: number, held: number }[]
  const granted = new Set<number>()
  const now: Waiting[] = []
  const later: Waiting[] = []
  for (const row of rows) {
    const waits = order.onePerCard && (row.held === 1 || granted.has(row.card_id))
    granted.add(row.card_id)
    if (waits)
      later.push({ taskKey: row.task_key, cardId: row.card_id })
    else
      now.push({ taskKey: row.task_key, cardId: row.card_id })
  }
  return [...now, ...later]
}

function leased(db: DatabaseSync, ts: string, row: LeaseRow, actor: string): Lease | null {
  const leaseGen = row.lease_gen + 1
  appendedAndReduced(db, taskEvent(ts, TASK_LEASED, actor, row, leaseGen, `${TASK_LEASED}:${row.task_key}:${leaseGen}`))
  const recorded = rowOf(db, row.task_key)
  if (recorded?.state === LEASED && recorded.lease_gen === leaseGen)
    return leaseOf(recorded, actor)
  leaseNotRecordedAlarm(db, ts, row, leaseGen)
  return null
}

function leaseNotRecordedAlarm(db: DatabaseSync, ts: string, row: LeaseRow, leaseGen: number): void {
  const detail = `the bus did not record ${row.task_key} as leased under lease_gen ${leaseGen}: its row in tasks is behind its events, so no lease is given and no session starts on it`
  appendEvent(db, { ts, type: BOARD_ALARM, actor: QUEUE_ACTOR, cardId: row.card_id, pr: row.pr, head: row.head, dedupeKey: `${BOARD_ALARM}:${LEASE_NOT_RECORDED}:${row.task_key}:${leaseGen}`, payload: { reason: LEASE_NOT_RECORDED, task_key: row.task_key, lease_gen: leaseGen, detail }, legacy: false })
}

export function leasedCount(db: DatabaseSync, queue: Queue): number {
  return Number((db.prepare(`SELECT count(*) AS n FROM tasks WHERE queue = ? AND state = '${LEASED}'`).get(queue) as { n: number }).n)
}

export function leasedOn(db: DatabaseSync, queue: Queue, pr: number): boolean {
  return db.prepare(`SELECT 1 FROM tasks WHERE queue = ? AND pr = ? AND state = '${LEASED}' LIMIT 1`).get(queue, pr) !== undefined
}

export function leaseWhileFree(db: DatabaseSync, ts: string, task: TaskIdentity, actor: string, slots: number): Lease | null {
  return inTransaction(db, () => {
    if (leasedCount(db, task.queue) >= slots)
      return null
    queueTaskWithin(db, ts, task)
    const row = rowOf(db, taskKey(task)) ?? reject(`task ${taskKey(task)} was never queued`)
    return row.state === QUEUED ? leased(db, ts, row, actor) : null
  })
}

export function renewLease(db: DatabaseSync, ts: string, lease: Lease): void {
  inTransaction(db, () => {
    const row = held(db, lease)
    appendedAndReduced(db, taskEvent(ts, TASK_RENEWED, lease.actor, row, lease.leaseGen, `${TASK_RENEWED}:${row.task_key}:${lease.leaseGen}:${ts}`))
  })
}

export function completeTask(db: DatabaseSync, cards: CardTransitions, ts: string, lease: Lease, outcome: BusEvent[], stillDue: (db: DatabaseSync) => void = () => {}): void {
  inTransaction(db, () => {
    const row = held(db, lease)
    stillDue(db)
    for (const event of outcome)
      cards.appendedOnCard(db, event)
    appendedAndReduced(db, taskEvent(ts, TASK_COMPLETED, lease.actor, row, lease.leaseGen, `${TASK_COMPLETED}:${row.task_key}:${lease.leaseGen}`))
  })
}

function waitsForTheHead(db: DatabaseSync, row: LeaseRow, failure: Failure): boolean {
  return failure.reason === 'not_mergeable' && failure.behind === true && row.pr !== null && db.prepare(UPDATE_DERIVED_FOR_THE_HEAD).get(row.pr, row.head) !== undefined
}

function afterFailure(row: LeaseRow, failure: Failure, uncounted: boolean): AfterFailure {
  if (failure.withdraw)
    return WITHDRAWN
  return !uncounted && row.failures + 1 >= FAILURES_TO_STOP ? STOPPED : QUEUED
}

function freshBeatUntil(db: DatabaseSync, ts: string, row: LeaseRow, silentMs: number): string | null {
  const cardSessionBeats = QUEUES_THAT_RUN_A_CARD_SESSION.has(row.queue) ? 1 : 0
  const beat = (db.prepare(LAST_BEAT_OF_THE_TASK).get(row.card_id, row.task_key, cardSessionBeats) as { ts: string | null }).ts
  if (beat === null)
    return null
  const until = new Date(Date.parse(beat) + silentMs).toISOString()
  return until > ts ? until : null
}

function waited(db: DatabaseSync, cards: CardTransitions, ts: string, actor: string, row: LeaseRow, wait: Wait, context: BusEvent[], tree?: CarriedTree): typeof QUEUED {
  for (const event of context)
    cards.appendedOnCard(db, event)
  appendedAndReduced(db, taskEvent(ts, TASK_RELEASED, actor, row, row.lease_gen, `${TASK_RELEASED}:${row.task_key}:${row.lease_gen}`, { reason: wait.reason, until: wait.until, ...carrying(tree) }))
  return QUEUED
}

export function waitTask(db: DatabaseSync, cards: CardTransitions, ts: string, lease: Lease, wait: Wait, context: BusEvent[] = [], tree?: CarriedTree): typeof QUEUED {
  return inTransaction(db, () => waited(db, cards, ts, lease.actor, held(db, lease), wait, context, tree))
}

function failed(db: DatabaseSync, cards: CardTransitions, ts: string, type: string, actor: string, row: LeaseRow, failure: Failure, silentMs: number, context: BusEvent[]): AfterFailure {
  const uncounted = waitsForTheHead(db, row, failure)
  const next = afterFailure(row, failure, uncounted)
  const beating = next === STOPPED ? freshBeatUntil(db, ts, row, silentMs) : null
  if (beating !== null)
    return waited(db, cards, ts, actor, row, { reason: failure.reason, until: beating }, context, failure.tree)
  for (const event of context)
    cards.appendedOnCard(db, event)
  appendedAndReduced(db, taskEvent(ts, type, actor, row, row.lease_gen, `${type}:${row.task_key}:${row.lease_gen}`, { reason: failure.reason, next, ...(uncounted ? { uncounted } : {}), ...carrying(failure.tree) }))
  if (next === STOPPED) {
    const detail = `${FAILURES_TO_STOP} failures in a row on ${row.task_key}, the last: ${failure.reason}`
    cards.appendedOnCard(db, { ts, type: CARD_STOPPED, actor, cardId: row.card_id, pr: row.pr, head: row.head, dedupeKey: `${CARD_STOPPED}:${row.task_key}`, payload: { reason: 'fault', detail }, legacy: false })
    appendEvent(db, { ts, type: BOARD_ALARM, actor: QUEUE_ACTOR, cardId: row.card_id, pr: row.pr, head: row.head, dedupeKey: `${BOARD_ALARM}:${row.task_key}`, payload: { task_key: row.task_key, reason: 'fault', failures: row.failures + 1, detail }, legacy: false })
  }
  return next
}

function retryAfterIn(ts: string, context: readonly BusEvent[]): string | null {
  for (const event of context) {
    const detail = (event.payload as Record<string, unknown> | null)?.detail
    const seconds = typeof detail === 'string' ? retryAfterSecondsIn(detail) : null
    if (seconds !== null)
      return new Date(Date.parse(ts) + seconds * 1000).toISOString()
  }
  return null
}

export function failTask(db: DatabaseSync, cards: CardTransitions, ts: string, lease: Lease, failure: Failure, silentMs: number, context: BusEvent[] = []): AfterFailure {
  if (failure.reason === STALE_HEAD && !failure.withdraw)
    return supersedeLease(db, cards, ts, lease, context)
  const rateLimitedUntil = failure.withdraw ? null : retryAfterIn(ts, context)
  if (rateLimitedUntil !== null)
    return waitTask(db, cards, ts, lease, { reason: failure.reason, until: rateLimitedUntil }, context, failure.tree)
  return inTransaction(db, () => failed(db, cards, ts, TASK_FAILED, lease.actor, held(db, lease), failure, silentMs, context))
}

export function releaseTask(db: DatabaseSync, cards: CardTransitions, ts: string, lease: Lease, reason: string, context: BusEvent[] = [], tree?: CarriedTree): void {
  inTransaction(db, () => {
    const row = held(db, lease)
    for (const event of context)
      cards.appendedOnCard(db, event)
    appendedAndReduced(db, taskEvent(ts, TASK_RELEASED, lease.actor, row, row.lease_gen, `${TASK_RELEASED}:${row.task_key}:${row.lease_gen}`, { reason, ...carrying(tree) }))
  })
}

export function supersedeLease(db: DatabaseSync, cards: CardTransitions, ts: string, lease: Lease, context: BusEvent[] = []): typeof SUPERSEDED_LEASE {
  return inTransaction(db, () => {
    const row = held(db, lease)
    for (const event of context)
      cards.appendedOnCard(db, event)
    appendedAndReduced(db, taskEvent(ts, TASK_SUPERSEDED, lease.actor, row, row.lease_gen, `${TASK_SUPERSEDED}:${row.task_key}:after-${row.event_id}`))
    return SUPERSEDED_LEASE
  })
}

interface HeldWithHolder {
  task_key: string
  card_id: number
  pr: number | null
  head: string | null
  lease_gen: number
  lease_until: string
  holder: string
  start: string | null
  executors: string
}

const LEASES_WITH_THEIR_HOLDER = `
  SELECT tasks.task_key, tasks.card_id, tasks.pr, tasks.head, tasks.lease_gen, tasks.lease_until, leased.actor AS holder,
    (SELECT started.payload FROM events AS started WHERE started.type = '${WORKER_STARTED}' AND started.actor = leased.actor ORDER BY started.id DESC LIMIT 1) AS start,
    (SELECT json_group_array(json_object('instance', child.payload ->> 'instance', 'pid', child.payload ->> 'pid', 'lstart', child.payload ->> 'lstart',
      'signal', (SELECT sent.payload ->> 'signal' FROM events AS sent WHERE sent.type = '${SIGNAL_SENT}' AND sent.id > child.id
        AND sent.payload ->> 'pid' = child.payload ->> 'pid' AND sent.payload ->> 'lstart' = child.payload ->> 'lstart' ORDER BY sent.id DESC LIMIT 1)))
      FROM events AS child WHERE child.type = '${CHILD_STARTED}' AND child.id > leased.id AND child.payload ->> 'task_key' = tasks.task_key
        AND NOT EXISTS (SELECT 1 FROM events AS ended WHERE ended.type = '${CHILD_ENDED}' AND ended.id > child.id
          AND ended.payload ->> 'instance' IS child.payload ->> 'instance' AND ended.payload ->> 'pid' = child.payload ->> 'pid'
          AND ended.payload ->> 'task_key' = child.payload ->> 'task_key')) AS executors
  FROM tasks JOIN events AS leased ON leased.dedupe_key = '${TASK_LEASED}:' || tasks.task_key || ':' || tasks.lease_gen
  WHERE tasks.state = '${LEASED}' ORDER BY tasks.id
`

interface OpenExecutor {
  instance: string | null
  pid: number
  lstart: string
  signal: NodeJS.Signals | null
}

function openExecutors(row: { executors: string }): OpenExecutor[] {
  return JSON.parse(row.executors) as OpenExecutor[]
}

function registeredExecutorLeases(db: DatabaseSync): Set<string> {
  return new Set((db.prepare(LEASES_WITH_THEIR_HOLDER).all() as unknown as HeldWithHolder[]).filter(row => openExecutors(row).length > 0).map(row => row.task_key))
}

function expired(db: DatabaseSync, cards: CardTransitions, ts: string, rows: LeaseRow[], reason: string, silentMs: number): string[] {
  const registered = rows.length === 0 ? new Set<string>() : registeredExecutorLeases(db)
  const unregistered = rows.filter(row => !registered.has(row.task_key))
  for (const row of unregistered)
    failed(db, cards, ts, TASK_EXPIRED, QUEUE_ACTOR, row, { reason, withdraw: false }, silentMs, [])
  return unregistered.map(row => row.task_key)
}

export function expireLeases(db: DatabaseSync, cards: CardTransitions, ts: string, silentMs: number): string[] {
  return inTransaction(db, () => expired(db, cards, ts, db.prepare(LAPSED).all(ts) as unknown as LeaseRow[], LEASE_EXPIRED, silentMs))
}

function heldBy(db: DatabaseSync, workerKinds: readonly string[]): LeaseRow[] {
  return workerKinds.flatMap(kind => db.prepare(HELD_BY_KIND).all(`worker:${kind}:%`) as unknown as LeaseRow[])
}

export function leasesHeldBy(db: DatabaseSync, workerKinds: readonly string[]): string[] {
  return heldBy(db, workerKinds).map(row => row.task_key)
}

export function expireLeasesHeldBy(db: DatabaseSync, cards: CardTransitions, ts: string, workerKinds: readonly string[], silentMs: number): string[] {
  return inTransaction(db, () => expired(db, cards, ts, heldBy(db, workerKinds), 'holder_stopped', silentMs))
}

export const HOLDER_DEAD = 'holder_dead'
export const WORKER_HUNG = 'worker_hung'
export const HOLDER_UNPROVEN = 'holder_unproven'
export const SAME_START_MS = 2_000

export interface HolderStart {
  pid: number
  started: string
}

export type HolderProcess = { state: 'gone' } | { state: 'running', started: string } | { state: 'unreadable' }

export type ProcessStartOf = (pid: number) => HolderProcess

export interface HolderReading {
  freed: string[]
  hung: string[]
  unproven: string[]
  renewed?: string[]
  returned?: string[]
}

export const SUPERVISOR_RENEWS = 'worker:supervisor:executor-'

export function renewedByTheSupervisorFor(executorPid: number): string {
  return `${SUPERVISOR_RENEWS}${executorPid}`
}

type HolderVerdict = 'dead' | 'alive' | 'unproven'

export function recordWorkerStarted(db: DatabaseSync, ts: string, worker: string, start: HolderStart): boolean {
  return appendEvent(db, { ts, type: WORKER_STARTED, actor: worker, cardId: null, pr: null, head: null, dedupeKey: `${WORKER_STARTED}:${worker}`, payload: { worker, pid: start.pid, started: start.started }, legacy: false })
}

function recordedStart(payload: string | null): HolderStart | null {
  if (payload === null)
    return null
  const { pid, started } = JSON.parse(payload) as { pid?: unknown, started?: unknown }
  return typeof pid === 'number' && Number.isSafeInteger(pid) && pid > 0 && typeof started === 'string' && !Number.isNaN(Date.parse(started)) ? { pid, started } : null
}

export function sameStart(recorded: string, running: string): boolean {
  return Math.abs(Date.parse(recorded) - Date.parse(running)) < SAME_START_MS
}

function verdictOn(start: HolderStart | null, startOf: ProcessStartOf): HolderVerdict {
  if (start === null)
    return 'unproven'
  const running = startOf(start.pid)
  if (running.state === 'unreadable')
    return 'unproven'
  return running.state === 'running' && sameStart(start.started, running.started) ? 'alive' : 'dead'
}

function silentSince(row: HeldWithHolder, ts: string, silentMs: number): boolean {
  return Date.parse(row.lease_until) - LEASE_MS + silentMs < Date.parse(ts)
}

function releasedFromTheDead(db: DatabaseSync, cards: CardTransitions, ts: string, row: HeldWithHolder, silentMs: number): boolean {
  return inTransaction(db, () => {
    const current = rowOf(db, row.task_key)
    if (current === undefined || current.state !== LEASED || current.lease_gen !== row.lease_gen)
      return false
    failed(db, cards, ts, TASK_EXPIRED, QUEUE_ACTOR, current, { reason: HOLDER_DEAD, withdraw: false }, silentMs, [])
    return true
  })
}

function executorVerdict(executors: readonly OpenExecutor[], startOf: ProcessStartOf): { verdict: HolderVerdict | 'none', executor: OpenExecutor | null } {
  const judged = executors.map(executor => ({ executor, verdict: verdictOn({ pid: Number(executor.pid), started: executor.lstart }, startOf) }))
  for (const verdict of ['alive', 'unproven'] as const) {
    const found = judged.find(each => each.verdict === verdict)
    if (found !== undefined)
      return found
  }
  return judged.length === 0 ? { verdict: 'none', executor: null } : { verdict: 'dead', executor: judged.find(each => each.executor.signal !== null)?.executor ?? null }
}

function stillHeld(db: DatabaseSync, row: HeldWithHolder): LeaseRow | null {
  const current = rowOf(db, row.task_key)
  return current !== undefined && current.state === LEASED && current.lease_gen === row.lease_gen ? current : null
}

function renewedForTheExecutor(db: DatabaseSync, ts: string, row: HeldWithHolder, executor: OpenExecutor): boolean {
  if (Date.parse(row.lease_until) - LEASE_MS + RENEW_MS > Date.parse(ts))
    return false
  return inTransaction(db, () => {
    const current = stillHeld(db, row)
    if (current !== null)
      appendedAndReduced(db, taskEvent(ts, TASK_RENEWED, renewedByTheSupervisorFor(Number(executor.pid)), current, current.lease_gen, `${TASK_RENEWED}:${current.task_key}:${current.lease_gen}:${ts}`))
    return current !== null
  })
}

function returnedAfterTheSignal(db: DatabaseSync, ts: string, row: HeldWithHolder, executor: OpenExecutor): boolean {
  return inTransaction(db, () => {
    const current = stillHeld(db, row)
    if (current === null)
      return false
    appendEvent(db, { ts, type: CHILD_ENDED, actor: QUEUE_ACTOR, cardId: null, pr: null, head: null, dedupeKey: `${CHILD_ENDED}:${executor.instance}:${executor.pid}:${current.task_key}`, payload: { instance: executor.instance, pid: Number(executor.pid), task_key: current.task_key, exit: null, signal: executor.signal }, legacy: false })
    appendedAndReduced(db, taskEvent(ts, TASK_RELEASED, QUEUE_ACTOR, current, current.lease_gen, `${TASK_RELEASED}:${current.task_key}:${current.lease_gen}`, { reason: RESTART_CUT }))
    return true
  })
}

function holderAlarm(db: DatabaseSync, ts: string, row: HeldWithHolder, reason: typeof WORKER_HUNG | typeof HOLDER_UNPROVEN, detail: string): boolean {
  return appendEvent(db, { ts, type: BOARD_ALARM, actor: QUEUE_ACTOR, cardId: row.card_id, pr: row.pr, head: row.head, dedupeKey: `${BOARD_ALARM}:${reason}:${row.task_key}:${row.lease_gen}`, payload: { reason, lease: row.task_key, lease_gen: row.lease_gen, worker: row.holder, detail }, legacy: false })
}

export function judgeHolders(db: DatabaseSync, cards: CardTransitions, ts: string, startOf: ProcessStartOf, silentMs: number): HolderReading {
  const reading: HolderReading = { freed: [], hung: [], unproven: [] }
  const renewed: string[] = []
  const returned: string[] = []
  for (const row of db.prepare(LEASES_WITH_THEIR_HOLDER).all() as unknown as HeldWithHolder[]) {
    const start = recordedStart(row.start)
    const verdict = verdictOn(start, startOf)
    const run = verdict === 'dead' ? executorVerdict(openExecutors(row), startOf) : null
    if (run?.verdict === 'alive' && renewedForTheExecutor(db, ts, row, run.executor!))
      renewed.push(row.task_key)
    if (run?.verdict === 'unproven' && holderAlarm(db, ts, row, HOLDER_UNPROVEN, `${row.holder} has ended and the executor pid ${run.executor!.pid} of ${row.task_key} cannot be read in the process table; whether it is alive cannot be proven, so the lease is not freed`))
      reading.unproven.push(row.task_key)
    if (run?.verdict === 'dead' && run.executor !== null && returnedAfterTheSignal(db, ts, row, run.executor))
      returned.push(row.task_key)
    if ((run?.verdict === 'none' || (run?.verdict === 'dead' && run.executor === null)) && releasedFromTheDead(db, cards, ts, row, silentMs))
      reading.freed.push(row.task_key)
    if (verdict === 'alive' && silentSince(row, ts, silentMs) && holderAlarm(db, ts, row, WORKER_HUNG, `${row.holder} (pid ${start!.pid}) is running and has not renewed ${row.task_key} for ${silentMs / 60_000} min; the lease stays with it`))
      reading.hung.push(row.task_key)
    if (verdict === 'unproven' && silentSince(row, ts, silentMs) && holderAlarm(db, ts, row, HOLDER_UNPROVEN, `${row.holder} holds ${row.task_key} with ${start === null ? 'no worker.started record' : `pid ${start.pid} unreadable`}; whether it is alive cannot be proven, so the lease is not freed`))
      reading.unproven.push(row.task_key)
  }
  return { ...reading, ...renewed.length === 0 ? {} : { renewed }, ...returned.length === 0 ? {} : { returned } }
}

export interface Retirement {
  node: string
  pids: readonly number[]
  sha: string
  from: string
}

export function retireHolders(db: DatabaseSync, ts: string, retirement: Retirement): string[] {
  return inTransaction(db, () => {
    const held = (db.prepare(LEASES_WITH_THEIR_HOLDER).all() as unknown as HeldWithHolder[]).filter(row => row.holder.startsWith(`worker:${retirement.node}:`) && retirement.pids.includes(recordedStart(row.start)?.pid ?? 0))
    for (const holder of new Set(held.map(row => row.holder)))
      appendEvent(db, { ts, type: WORKER_RETIRING, actor: QUEUE_ACTOR, cardId: null, pr: null, head: null, dedupeKey: `${WORKER_RETIRING}:${holder}`, payload: { worker: holder, ...retirement }, legacy: false })
    return held.map(row => row.task_key)
  })
}

export function workerRetiring(db: DatabaseSync, actor: string): boolean {
  return db.prepare('SELECT 1 FROM events WHERE dedupe_key = ?').get(`${WORKER_RETIRING}:${actor}`) !== undefined
}

const LEASED_BY = `
  SELECT tasks.task_key FROM tasks JOIN events ON events.dedupe_key = '${TASK_LEASED}:' || tasks.task_key || ':' || tasks.lease_gen
  WHERE tasks.state = '${LEASED}' AND events.actor = ? ORDER BY tasks.id
`

export function leasedBy(db: DatabaseSync, actor: string): string[] {
  return (db.prepare(LEASED_BY).all(actor) as { task_key: string }[]).map(row => row.task_key)
}

export const QUEUE_HELD = 'queue_held'

export interface QueueStarter {
  worker: string
  pid: number
  generation: string
}

export interface QueueHolder {
  worker: string
  pid: number
  lstart: string
  generation: string
}

export type HolderIdentityOf = (pid: number) => { lstart: string } | null

function holderOf(row: EventRow): QueueHolder {
  const data = row.data ?? {}
  return { worker: row.actor ?? '', pid: Number(data.pid), lstart: String(data.lstart ?? data.started ?? ''), generation: String(data.generation ?? '') }
}

function generationEnded(db: DatabaseSync, generation: string): boolean {
  return events(db, { keys: [`${GENERATION_ENDED}:${generation}`], legacy: EITHER_JOURNAL, limit: 1 }).length > 0
}

function unendedOf(db: DatabaseSync, rows: readonly EventRow[], starter: QueueStarter): QueueHolder[] {
  return rows.map(holderOf).filter(holder => holder.pid !== starter.pid && !generationEnded(db, holder.generation))
}

function runsNow(holder: QueueHolder, identityOf: HolderIdentityOf): boolean {
  const running = identityOf(holder.pid)
  return running !== null && sameStart(holder.lstart, running.lstart)
}

export function liveQueueHolder(db: DatabaseSync, kind: string, starter: QueueStarter, identityOf: HolderIdentityOf | undefined): QueueHolder | null {
  if (identityOf === undefined)
    return null
  const started = events(db, { types: [WORKER_STARTED], actorPrefix: `worker:${kind}:`, exceptActor: starter.worker, legacy: EITHER_JOURNAL, newestFirst: true })
  return unendedOf(db, started, starter).filter(holder => !workerRetiring(db, holder.worker)).find(holder => runsNow(holder, identityOf)) ?? null
}

export function codeHandedSinceStart(db: DatabaseSync, kind: string, holder: { worker: string, generation: string }): boolean {
  const since = events(db, { keys: [`${WORKER_STARTED}:${holder.worker}`], legacy: EITHER_JOURNAL, limit: 1 })[0]?.id ?? 0
  const handed = (row: EventRow): boolean => row.type === RESTARTED ? row.data?.sha !== holder.generation : row.data?.node === kind
  return events(db, { types: [RESTARTED, LEASES_DRAINING], since, legacy: EITHER_JOURNAL }).some(handed)
}

function runsTheCodeOf(db: DatabaseSync, kind: string, holder: QueueHolder, generation: string): boolean {
  return holder.generation === generation || !codeHandedSinceStart(db, kind, holder)
}

export function queueHeldByGeneration(db: DatabaseSync, kind: string, generation: string, identityOf: HolderIdentityOf): boolean {
  const started = events(db, { types: [WORKER_STARTED], actorPrefix: `worker:${kind}:`, legacy: EITHER_JOURNAL, newestFirst: true })
  const ofTheGeneration = unendedOf(db, started, { worker: '', pid: 0, generation }).filter(holder => runsTheCodeOf(db, kind, holder, generation) && !workerRetiring(db, holder.worker))
  return ofTheGeneration.some(holder => runsNow(holder, identityOf))
}

export function retiringOfTheQueue(db: DatabaseSync, kind: string, starter: QueueStarter): QueueHolder[] {
  const retiring = events(db, { types: [WORKER_RETIRING], keyPrefix: `${WORKER_RETIRING}:worker:${kind}:`, legacy: EITHER_JOURNAL })
  const keys = retiring.map(row => `${WORKER_STARTED}:${String(row.data?.worker ?? '')}`).filter(key => key !== `${WORKER_STARTED}:${starter.worker}`)
  if (keys.length === 0)
    return []
  const holders = unendedOf(db, events(db, { types: [WORKER_STARTED], keys, legacy: EITHER_JOURNAL, newestFirst: true }), starter)
  return [...new Map(holders.map(holder => [`${holder.pid}:${holder.lstart}`, holder])).values()]
}

export function retiringProcessRuns(db: DatabaseSync, kind: string, starter: QueueStarter, identityOf: HolderIdentityOf | undefined): boolean {
  return identityOf !== undefined && retiringOfTheQueue(db, kind, starter).some(holder => runsNow(holder, identityOf))
}

export function generationStartedAt(db: DatabaseSync, generation: string): string | null {
  return events(db, { types: [WORKER_STARTED], legacy: EITHER_JOURNAL }).filter(row => holderOf(row).generation === generation).map(row => row.ts ?? '').filter(ts => ts !== '').sort()[0] ?? null
}

function handoverOverdue(db: DatabaseSync, ts: string, generation: string): boolean {
  const began = generationStartedAt(db, generation)
  return began === null || Date.parse(ts) - Date.parse(began) >= HANDOVER_DEADLINE_MS
}

export function refusedForAHeldQueue(db: DatabaseSync, ts: string, kind: string, starter: QueueStarter, identityOf: HolderIdentityOf | undefined): string | null {
  const holder = liveQueueHolder(db, kind, starter, identityOf)
  if (holder === null)
    return null
  const keeps = runsTheCodeOf(db, kind, holder, starter.generation)
  const sameCode = holder.generation === starter.generation ? 'the holder is of that same generation' : `no restart and no drain of the ${kind} node is recorded since the holder started, so it runs the code ${starter.generation} runs`
  const detail = `${holder.worker} (pid ${holder.pid}, generation ${holder.generation}) is alive and holds the ${kind} queue; ${starter.worker} (pid ${starter.pid}, generation ${starter.generation}) does not start beside it, and ${keeps ? `${sameCode}, so no handover comes and it keeps the queue` : `the generation handover stops the holder when ${starter.generation} is the generation the supervisor hands; ${QUEUE_HELD} is raised only once ${HANDOVER_DEADLINE_MS / 60_000} min have passed since ${starter.generation} started and the holder still runs`}`
  if (!keeps && handoverOverdue(db, ts, starter.generation))
    appendEvent(db, { ts, type: BOARD_ALARM, actor: starter.worker, cardId: null, pr: null, head: null, dedupeKey: `${BOARD_ALARM}:${QUEUE_HELD}:${starter.worker}`, payload: { reason: QUEUE_HELD, worker: holder.worker, cause: starter.generation, ref: starter.worker, detail }, legacy: false })
  return detail
}

export function slotsHeldInHandover(db: DatabaseSync, kind: Queue, slots: number, starter: QueueStarter, identityOf: HolderIdentityOf | undefined): number {
  const held = leasedByRetiring(db, kind)
  if (!INLINE_QUEUES.has(kind))
    return held
  return held > 0 || retiringProcessRuns(db, kind, starter, identityOf) ? Math.max(held, slots) : held
}

export interface HeldLease {
  taskKey: string
  leasedAt: number
}

export function releaseHeld(db: DatabaseSync, ts: string, actor: string, pick: (held: readonly HeldLease[]) => readonly string[], reason: string): string[] {
  return inTransaction(db, () => {
    const held = (db.prepare(LEASES_WITH_THEIR_HOLDER).all() as unknown as HeldWithHolder[]).filter(row => row.holder === actor)
    const picked = pick(held.map(row => ({ taskKey: row.task_key, leasedAt: (storedByKey(db, `${TASK_LEASED}:${row.task_key}:${row.lease_gen}`) as StoredEvent | undefined)?.id ?? 0 })))
    for (const key of picked) {
      const row = rowOf(db, key)!
      appendedAndReduced(db, taskEvent(ts, TASK_RELEASED, actor, row, row.lease_gen, `${TASK_RELEASED}:${key}:${row.lease_gen}`, { reason }))
    }
    return [...picked]
  })
}

function heldByRetiring(db: DatabaseSync): { queue: Queue, payload: string }[] {
  return db.prepare(HELD_BY_RETIRING).all() as unknown as { queue: Queue, payload: string }[]
}

export function retiringPids(db: DatabaseSync): Set<number> {
  return new Set(heldByRetiring(db).flatMap(row => (JSON.parse(row.payload) as Retirement).pids))
}

export function leasedByRetiring(db: DatabaseSync, queue: Queue): number {
  return heldByRetiring(db).filter(row => row.queue === queue).length
}

const RESTART_SIGNALLED_A_CHILD_OF_THE_LEASE = `
  SELECT 1 FROM events AS leased JOIN events AS restart ON restart.id > leased.id
  JOIN events AS child ON child.id > leased.id AND child.type = '${CHILD_STARTED}'
    AND json_extract(child.payload, '$.task_key') = json_extract(leased.payload, '$.task_key')
  JOIN events AS sent ON sent.id > child.id AND sent.type = '${SIGNAL_SENT}'
    AND sent.payload ->> 'pid' = child.payload ->> 'pid'
    AND sent.payload ->> 'lstart' = child.payload ->> 'lstart'
  WHERE leased.dedupe_key = ?
    AND (restart.dedupe_key = '${WORKER_RETIRING}:' || leased.actor
      OR (restart.type = '${LEASES_DRAINING}' AND json_extract(restart.payload, '$.node') = ?))
  LIMIT 1
`

export function cutByRestart(db: DatabaseSync, lease: Lease): boolean {
  return db.prepare(RESTART_SIGNALLED_A_CHILD_OF_THE_LEASE).get(`${TASK_LEASED}:${lease.taskKey}:${lease.leaseGen}`, lease.queue) !== undefined
}

export function openDrain(db: DatabaseSync, ts: string, sha: string, until: string, node: string, from: string | null = null): void {
  appendEvent(db, { ts, type: LEASES_DRAINING, actor: QUEUE_ACTOR, cardId: null, pr: null, head: null, dedupeKey: `${LEASES_DRAINING}:${node}:${sha}:${until}`, payload: { sha, until, node, ...(from === null ? {} : { from }) }, legacy: false })
}

export function closeDrain(db: DatabaseSync, ts: string, sha: string, node: string): void {
  openDrain(db, ts, sha, ts, node)
}

export function drainOpen(db: DatabaseSync, ts: string, node: string, codeSha: string | null = null): boolean {
  const row = db.prepare(LAST_DRAIN_SINCE_RESTART).get(node, node) as { payload: string } | undefined
  if (row === undefined)
    return false
  const { until, sha } = JSON.parse(row.payload) as { until?: unknown, sha?: unknown }
  return typeof until === 'string' && until > ts && (codeSha === null || codeSha !== sha)
}
