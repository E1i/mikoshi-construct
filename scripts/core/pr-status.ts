import type { DatabaseSync } from 'node:sqlite'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { appendEvent } from './db.js'
import { events, lastStatusSetOnHead, statusBeforeTheTask } from './events-query.js'
import { CARD_STOPPED, COMMAND_EXECUTED, DECISION_RECORDED, MERGE_DONE, POLICY_DENIED, PR_OPENED, PR_STATUS_REFUSED, PR_STATUS_SET, REVIEW_RECORDED, TASK_FAILED, TASK_LEASED, TASK_WITHDRAWN, WITNESS_RECORDED } from './events.js'
import { moveCursor, openCursor } from './node.js'
import { headOf as headOfPr } from './pr-readings.js'
import { WITHDRAWN } from './queue.js'
import { objectOrEmpty } from './stored.js'

export const PREFIX = '[bus:pr-status] '
export const STATUS_CURSOR = 'pr-status'
export const STATUS_BATCH = 20
export const STATUS_OFF_FILE = 'pr-status.off'
export const STATUS_CONTEXT = 'mikoshi'
export const STATUS_ACTOR = 'worker:status:bus'
export const STEP_EVENTS = [PR_OPENED, TASK_LEASED, REVIEW_RECORDED, 'card.answered', 'update.done', MERGE_DONE, CARD_STOPPED, WITNESS_RECORDED, DECISION_RECORDED, POLICY_DENIED, TASK_FAILED, TASK_WITHDRAWN] as const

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

function isWithdrawal(event: StepEvent): boolean {
  return event.type === TASK_WITHDRAWN || (event.type === TASK_FAILED && objectOrEmpty(event.payload).next === WITHDRAWN)
}

function statusTheWithdrawalRestores(db: DatabaseSync, event: StepEvent): StepStatus | null {
  const head = headOf(event)
  const taskKey = objectOrEmpty(event.payload).task_key
  if (!isWithdrawal(event) || event.pr === null || head === null || typeof taskKey !== 'string')
    return null
  const before = statusBeforeTheTask(db, event.pr, head, taskKey)
  return before === null ? null : { pr: event.pr, head, step: String(before.step), state: before.state as StatusState }
}

function statusOf(db: DatabaseSync, event: StepEvent): StepStatus | null {
  return event.type === TASK_WITHDRAWN || event.type === TASK_FAILED ? statusTheWithdrawalRestores(db, event) : stepStatusOf(event)
}

export function statusFields(status: StepStatus): Record<string, string> {
  return { state: status.state, context: STATUS_CONTEXT, description: `${STATUS_CONTEXT}: ${status.step}` }
}

const OPEN_ON_HEAD = `SELECT 1 FROM prs WHERE pr = ? AND head = ? AND state = 'open'`

function nextStepAfter(db: DatabaseSync, id: number): StepEvent | undefined {
  return events(db, { since: id, types: STEP_EVENTS, limit: 1 })[0]
}

function isOnOpenHead(db: DatabaseSync, status: StepStatus): boolean {
  return db.prepare(OPEN_ON_HEAD).get(status.pr, status.head) !== undefined
}

function isAlreadySet(db: DatabaseSync, status: StepStatus): boolean {
  const last = lastStatusSetOnHead(db, status.pr, status.head)
  return last?.step === status.step && last.state === status.state
}

function isWitnessLeaseAfterItsVerdict(db: DatabaseSync, event: StepEvent, status: StepStatus): boolean {
  return event.type === TASK_LEASED && status.step === 'witness' && events(db, { types: [WITNESS_RECORDED], pr: status.pr, head: status.head, before: event.id, limit: 1 }).length > 0
}

export function setStepStatuses(db: DatabaseSync, post: GitHubPost, now: () => Date = () => new Date(), batch = STATUS_BATCH): StepStatus[] {
  const set: StepStatus[] = []
  for (let event = nextStepAfter(db, openCursor(db, STATUS_CURSOR)); event !== undefined && set.length < batch; event = nextStepAfter(db, event.id)) {
    const status = statusOf(db, withPrHead(db, event))
    if (status === null || !isOnOpenHead(db, status) || isWitnessLeaseAfterItsVerdict(db, event, status) || isAlreadySet(db, status)) {
      moveCursor(db, STATUS_CURSOR, event.id)
      continue
    }
    const endpoint = `repos/{owner}/{repo}/statuses/${status.head}`
    const response = post(endpoint, statusFields(status))
    const ts = now().toISOString()
    appendEvent(db, { ts, type: COMMAND_EXECUTED, actor: STATUS_ACTOR, cardId: null, pr: status.pr, head: status.head, dedupeKey: `${COMMAND_EXECUTED}:status:${event.id}:${ts}`, payload: { command: 'status', event_id: event.id, endpoint, status: response.status }, legacy: false })
    const refused = !isSuccess(response.status)
    if (refused && !isPermanentRefusal(response.status))
      throw new StatusRefusedForNow(`${PREFIX}PR #${status.pr} ${status.head}: GitHub answered ${response.status} to the status ${STATUS_CONTEXT}: ${status.step}; the step is not recorded and is posted again on the next run`)
    appendEvent(db, {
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
    moveCursor(db, STATUS_CURSOR, event.id)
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
