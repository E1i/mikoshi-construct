import type { DatabaseSync } from 'node:sqlite'
import type { BusEventDraft, BusEventRow } from '../ports/bus-contract.js'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { CARD_STOPPED, COMMAND_EXECUTED, DECISION_RECORDED, MERGE_DONE, POLICY_DENIED, PR_OPENED, PR_STATUS_REFUSED, PR_STATUS_SET, REVIEW_RECORDED, TASK_LEASED, WITNESS_RECORDED } from '../events/events.js'
import { objectOrEmpty, WITHDRAWN } from '../events/stored-event.js'
import { headOf as headOfPr } from './pr-readings.js'
import { isTaskEnd, sourceIdsOf, statusTheWithdrawalRestores, TASK_ENDS } from './withdrawn-status.js'

export const PREFIX = '[bus:pr-status] '
export const STATUS_CURSOR = 'pr-status'
export const STATUS_BATCH = 20
export const STATUS_OFF_FILE = 'pr-status.off'
export const STATUS_CONTEXT = 'mikoshi'
export const STATUS_ACTOR = 'worker:status:bus'
export const STEP_EVENTS = [PR_OPENED, TASK_LEASED, REVIEW_RECORDED, 'card.answered', 'update.done', MERGE_DONE, CARD_STOPPED, WITNESS_RECORDED, DECISION_RECORDED, POLICY_DENIED, ...TASK_ENDS] as const

const ALLOW_MERGE_AT = /allow-merge PR #(\d+) at ([0-9a-f]{7,40})(?![0-9a-f])/

const HEAD_IS_GONE = 422

const WITNESS_STEPS: Readonly<Partial<Record<string, [string, StatusState]>>> = { green: ['witness green', 'success'], unchecked: ['witness could not check', 'pending'] }

export type StatusState = 'pending' | 'success' | 'failure' | 'error'

export interface StepStatus {
  pr: number
  head: string
  step: string
  state: StatusState
  refused?: number
}

export interface StepEvent {
  id: number
  type: string
  pr: number | null
  head: string | null
  payload: string
}

export interface StatusEventsQuery {
  types?: readonly string[]
  pr?: number | null
  head?: string
  since?: number
  before?: number
  ids?: readonly number[]
  legacy?: boolean | 'either'
  limit?: number
}

export interface StatusBus {
  events: (db: DatabaseSync, query: StatusEventsQuery) => BusEventRow[]
  lastStatusSetOnHead: (db: DatabaseSync, pr: number, head: string) => { step: unknown, state: unknown } | null
  appendEvent: (db: DatabaseSync, event: BusEventDraft) => boolean
  openCursor: (db: DatabaseSync, kind: string) => number
  moveCursor: (db: DatabaseSync, kind: string, eventId: number) => void
}

export type GitHubPost = (endpoint: string, fields: Record<string, string>) => { status: number }

function stepAndState(event: StepEvent): [string, StatusState] | null {
  const payload = objectOrEmpty(event.payload)
  switch (event.type) {
    case PR_OPENED: return ['opened', 'pending']
    case TASK_LEASED: return typeof payload.queue === 'string' ? [payload.queue, 'pending'] : null
    case REVIEW_RECORDED: return payload.verdict === 'pass' ? ['review pass', 'success'] : [`review ${String(payload.verdict ?? 'recorded')}`, 'pending']
    case 'card.answered': return ['answered', 'pending']
    case 'update.done': return ['updated', 'pending']
    case MERGE_DONE: return ['merged', 'success']
    case CARD_STOPPED: return ['stopped', 'failure']
    case WITNESS_RECORDED: return WITNESS_STEPS[String(payload.verdict)] ?? ['witness red', 'failure']
    case DECISION_RECORDED: return [`merge allowed by the owner, D-${String(payload.decision_id)}`, 'success']
    case POLICY_DENIED: return payload.command === 'merge' ? mergeDenialStep(payload) : null
    default: return null
  }
}

function mergeDenialStep(payload: Record<string, unknown>): [string, StatusState] {
  const reason = String(payload.reason ?? payload.rule)
  return payload.refused === true ? [`merge refused: ${reason}`, 'failure'] : [`merge held: ${reason}`, 'error']
}

function headOf(event: StepEvent): string | null {
  const head = event.head ?? objectOrEmpty(event.payload).head
  return typeof head === 'string' && head !== '' ? head : null
}

function isSuccess(status: number): boolean {
  return status >= 200 && status < 300
}

function isPermanentRefusal(status: number): boolean {
  return status === HEAD_IS_GONE
}

const OPEN_HEAD_STARTING_WITH = `SELECT head FROM prs WHERE pr = ? AND state = 'open' AND substr(head, 1, ?) = ?`

function withAllowedPrHead(db: DatabaseSync, event: StepEvent): StepEvent {
  const text = objectOrEmpty(event.payload).text
  const named = typeof text === 'string' ? ALLOW_MERGE_AT.exec(text) : null
  if (named === null)
    return { ...event, pr: null }
  const pr = Number(named[1])
  const row = db.prepare(OPEN_HEAD_STARTING_WITH).get(pr, named[2]!.length, named[2]!) as { head: string } | undefined
  return row === undefined ? { ...event, pr: null } : { ...event, pr, head: row.head }
}

function withPrHead(db: DatabaseSync, event: StepEvent): StepEvent {
  if (event.type === DECISION_RECORDED)
    return withAllowedPrHead(db, event)
  if (event.type !== PR_OPENED || event.pr === null || headOf(event) !== null)
    return event
  const head = headOfPr(db, event.pr)
  return head ? { ...event, head } : event
}

export function stepStatusOf(event: StepEvent): StepStatus | null {
  const step = stepAndState(event)
  const head = headOf(event)
  if (step === null || event.pr === null || head === null)
    return null
  return { pr: event.pr, head, step: step[0], state: step[1] }
}

function restoredOnHead(bus: StatusBus, db: DatabaseSync, event: StepEvent): StepStatus | null {
  const head = headOf(event)
  if (event.pr === null || head === null)
    return null
  const end = { id: event.id, type: event.type, pr: event.pr, head, data: objectOrEmpty(event.payload) }
  const sets = bus.events(db, { types: [PR_STATUS_SET], pr: event.pr, head })
  const restored = statusTheWithdrawalRestores(end, WITHDRAWN, sets, bus.events(db, { ids: sourceIdsOf(sets), legacy: 'either' }))
  return restored === null ? null : { ...restored, state: restored.state as StatusState }
}

function statusOf(bus: StatusBus, db: DatabaseSync, event: StepEvent): StepStatus | null {
  return isTaskEnd(event.type) ? restoredOnHead(bus, db, event) : stepStatusOf(event)
}

export function statusFields(status: StepStatus): Record<string, string> {
  return { state: status.state, context: STATUS_CONTEXT, description: `${STATUS_CONTEXT}: ${status.step}` }
}

const OPEN_ON_HEAD = `SELECT 1 FROM prs WHERE pr = ? AND head = ? AND state = 'open'`

function nextStepAfter(bus: StatusBus, db: DatabaseSync, id: number): StepEvent | undefined {
  return bus.events(db, { since: id, types: STEP_EVENTS, limit: 1 })[0]
}

function isOnOpenHead(db: DatabaseSync, status: StepStatus): boolean {
  return db.prepare(OPEN_ON_HEAD).get(status.pr, status.head) !== undefined
}

function isAlreadySet(bus: StatusBus, db: DatabaseSync, status: StepStatus): boolean {
  const last = bus.lastStatusSetOnHead(db, status.pr, status.head)
  return last?.step === status.step && last.state === status.state
}

function isWitnessLeaseAfterItsVerdict(bus: StatusBus, db: DatabaseSync, event: StepEvent, status: StepStatus): boolean {
  return event.type === TASK_LEASED && status.step === 'witness' && bus.events(db, { types: [WITNESS_RECORDED], pr: status.pr, head: status.head, before: event.id, limit: 1 }).length > 0
}

export function setStepStatuses(bus: StatusBus, db: DatabaseSync, post: GitHubPost, now: () => Date = () => new Date(), batch = STATUS_BATCH): StepStatus[] {
  const set: StepStatus[] = []
  for (let event = nextStepAfter(bus, db, bus.openCursor(db, STATUS_CURSOR)); event !== undefined && set.length < batch; event = nextStepAfter(bus, db, event.id)) {
    const status = statusOf(bus, db, withPrHead(db, event))
    if (status === null || !isOnOpenHead(db, status) || isWitnessLeaseAfterItsVerdict(bus, db, event, status) || isAlreadySet(bus, db, status)) {
      bus.moveCursor(db, STATUS_CURSOR, event.id)
      continue
    }
    const endpoint = `repos/{owner}/{repo}/statuses/${status.head}`
    const response = post(endpoint, statusFields(status))
    const ts = now().toISOString()
    bus.appendEvent(db, { ts, type: COMMAND_EXECUTED, actor: STATUS_ACTOR, cardId: null, pr: status.pr, head: status.head, dedupeKey: `${COMMAND_EXECUTED}:status:${event.id}:${ts}`, payload: { command: 'status', event_id: event.id, endpoint, status: response.status }, legacy: false })
    const refused = !isSuccess(response.status)
    if (refused && !isPermanentRefusal(response.status))
      throw new StatusRefusedForNow(`${PREFIX}PR #${status.pr} ${status.head}: GitHub answered ${response.status} to the status ${STATUS_CONTEXT}: ${status.step}; the step is not recorded and is posted again on the next run`)
    bus.appendEvent(db, {
      ts,
      type: refused ? PR_STATUS_REFUSED : PR_STATUS_SET,
      actor: STATUS_ACTOR,
      cardId: null,
      pr: status.pr,
      head: status.head,
      dedupeKey: `${refused ? PR_STATUS_REFUSED : PR_STATUS_SET}:${event.id}`,
      payload: { event_id: event.id, step: status.step, state: status.state, status: response.status },
      legacy: false,
    })
    bus.moveCursor(db, STATUS_CURSOR, event.id)
    set.push(refused ? { ...status, refused: response.status } : status)
  }
  return set
}

export function statusesSwitchedOff(busPath: string): boolean {
  return existsSync(path.join(path.dirname(busPath), STATUS_OFF_FILE))
}

export class StatusRefusedForNow extends Error {}

export function statusFailureLine(error: unknown): string {
  if (error instanceof StatusRefusedForNow)
    return error.message
  return `${PREFIX}the status step broke and recorded nothing, the bus tick goes on: ${error instanceof Error ? error.message : String(error)}`
}

export function statusLine(status: StepStatus): string {
  return `${PREFIX}PR #${status.pr} ${status.head.slice(0, 7)}: ${STATUS_CONTEXT}: ${status.step} (${status.refused === undefined ? status.state : `refused ${status.refused}, recorded and passed`})`
}
