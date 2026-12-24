import type { DatabaseSync } from 'node:sqlite'
import type { BusAfterFailure, BusCardTransitions, BusCarriedTree, BusContract, BusEventDraft, BusEventRow, BusEventsQuery, BusFailure, BusLease, BusOwnerAsk, BusQueued, BusWait } from '../../core/bus-contract.js'
import type { HoldBus, QueueTaskRow } from '../../core/card-hold.js'
import type { CardReads, EitherJournal } from '../../core/card-reads.js'
import type { EventType, PayloadKey } from '../../core/events.js'
import type { PrRow } from '../../core/pr-readings.js'
import type { Question } from '../../core/question.js'
import type { WaitLift, WaitLiftKind } from '../../core/stored-event.js'
import type { CardClosure } from '../../intake/bus-intake.js'
import type { InForceDecision } from '../../policy/decisions/index.js'
import type { ShardReads } from '../../policy/shards.js'
import { cardSessionsIn } from '../../core/card-bodies.js'
import { cardHoldOn } from '../../core/card-hold.js'
import { CARD_ADMITTED, CARD_STARTED, PR_OBSERVED, QUESTION_AGENT, QUESTION_OWNER, REVIEW_RECORDED, TASK_COMPLETED, TASK_FAILED, TASK_RELEASED, TASK_SUPERSEDED } from '../../core/events.js'
import * as prs from '../../core/pr-readings.js'
import { recordedClosureOf } from '../../intake/bus-intake.js'
import { decisionRecordedAfter } from '../../policy/decisions/index.js'
import { growthIn } from '../../policy/session-question.js'
import { cardDecisionLines, decisionsInForceAt } from '../../policy/shards.js'

export { cardDecisionLines as boundDecisionLines } from '../../policy/shards.js'

export const LATEST_EVENTS = 20

export const EITHER_JOURNAL: EitherJournal = 'either'

export type Lease = BusLease

export type DowngradeWaitOpen = 'downgrade_wait_open'

export interface AnswerEventsQuery extends Omit<BusEventsQuery, 'legacy'> {
  head?: string
  keyPrefix?: string
  withPr?: boolean
  legacy?: boolean | EitherJournal
}

export interface AnswerSlice<K extends string> {
  id: number
  pr: number | null
  head: string | null
  fields: { readonly [P in K]?: unknown }
}

export interface AnswerSlices {
  where: (filter: { card?: number, from?: number, legacy?: boolean }) => AnswerSlices
  slice: <T extends EventType, K extends PayloadKey<T>>(type: T, fields: readonly K[], take?: 'all' | 'last') => AnswerSlice<K>[]
}

export interface AnswerWaitAsk extends Omit<BusOwnerAsk, 'need'> {
  need: 'decision'
  lift: WaitLift
  question?: Question
}

export interface AnswerSourceBus extends BusContract {
  events: (db: DatabaseSync, query?: AnswerEventsQuery) => BusEventRow[]
  latest: (db: DatabaseSync, query: AnswerEventsQuery) => BusEventRow | null
  cardsOf: (db: DatabaseSync) => CardReads
  decisionOfKey: (key: unknown) => number | undefined
}

export interface AnswerTaskBus {
  assertHeld: (db: DatabaseSync, lease: Lease) => void
  completeTask: (db: DatabaseSync, cards: BusCardTransitions, ts: string, lease: Lease, outcome: BusEventDraft[], inTheSameCommit?: (db: DatabaseSync) => void) => void
  waitTask: (db: DatabaseSync, cards: BusCardTransitions, ts: string, lease: Lease, wait: BusWait) => BusQueued
  failTask: (db: DatabaseSync, cards: BusCardTransitions, ts: string, lease: Lease, failure: BusFailure, silentMs: number, context?: BusEventDraft[]) => BusAfterFailure
  releaseTask: (db: DatabaseSync, cards: BusCardTransitions, ts: string, lease: Lease, reason: string, context?: BusEventDraft[], tree?: BusCarriedTree) => void
  supersedeLease: (db: DatabaseSync, cards: BusCardTransitions, ts: string, lease: Lease, context?: BusEventDraft[]) => BusAfterFailure
  cutByRestart: (db: DatabaseSync, lease: Lease) => boolean
  isStaleLease: (error: unknown) => boolean
  restartCut: string
}

export interface AnswerBus extends AnswerSourceBus, AnswerTaskBus, Pick<ShardReads, 'unendedWindowShardRows' | 'unspentShardRows'> {
  inTransaction: <T>(db: DatabaseSync, work: () => T) => T
  openOwnerWait: (db: DatabaseSync, closedWaits: readonly string[], ts: string, actor: string, ask: AnswerWaitAsk) => string
  liftHeldAtOpen: (db: DatabaseSync, ask: Pick<AnswerWaitAsk, 'lift' | 'pr'>) => WaitLiftKind | null
  slicesOf: (db: DatabaseSync) => AnswerSlices
  timeoutUnderLoadOutside: (question: string, outsideTouches: (paths: readonly string[]) => readonly string[], gate: string) => boolean
  answerOnAnOldCardBody: (db: DatabaseSync, task: { taskKey: string, cardId: number }) => boolean
  latestAnswerOf: (db: DatabaseSync, cardId: number) => AnswerTaskRow | null
  latestReleaseOf: (db: DatabaseSync, cardId: number) => { id: number, request: number | null } | null
  latestWidenStopOf: (db: DatabaseSync, cardId: number) => { id: number, detail: unknown, widen: string[] } | null
  supersededAnswerWithinItsLease: (db: DatabaseSync, cardId: number, ts: string) => boolean
  unmergedDependenciesOf: (db: DatabaseSync, mergedCards: readonly number[], cardId: number) => number[]
  treeCarrierQueue: string
  cardTree: (env: NodeJS.ProcessEnv, busPath: string, id: string) => string
  downgradeWaitOpen: DowngradeWaitOpen
  reviewRounds: number
  failuresToStop: number
}

export interface AnswerChildren {
  started: (run: { actor: string, taskKey: string, kind: string, tree: string | null }, pid: number) => boolean
  around: (run: { actor: string, taskKey: string, kind: string, tree: string | null }, spawn: (started: (pid: number) => (signal: NodeJS.Signals) => void) => Promise<number>) => Promise<number>
}

export interface AnswererBus extends Pick<AnswerBus, 'appendEvent' | 'assertHeld' | 'isStaleLease' | 'timeoutUnderLoadOutside'> {
  open: (busPath: string) => DatabaseSync
  machineOverloadedLine: (cardId: number, question: string, gate: string) => string
  childLog: (busPath: string, identity: (pid: number) => { pid: number, pgid: number, lstart: string } | null, env: NodeJS.ProcessEnv) => AnswerChildren
}

export type AnswerTaskRow = QueueTaskRow & { state: string }

export interface AnswerCards extends BusCardTransitions {
  bus: AnswerBus
}

export type ScopeBus = BusContract & Pick<AnswerSourceBus, 'cardsOf'>

export interface CardEvent {
  id: number
  ts: string
  type: string
  payload: unknown
}

export interface WideningRequest {
  paths: string[]
}

export type AnswerSource
  = | { kind: 'question', detail: string, widen: WideningRequest | null, refusedRows?: string[], events: CardEvent[], decisions: string[] }
    | { kind: 'changes', findings: string[], failedChecks?: string[], events: CardEvent[], decisions: string[] }
    | { kind: 'ci', failedChecks: string[], events: CardEvent[], decisions: string[] }
    | { kind: 'decision', decisionId: number, text: string, events: CardEvent[], decisions: string[] }

export interface CardSession {
  session: string
  worktree: string
  branch: string
}

function dataOf(event: BusEventRow): Record<string, unknown> {
  return event.data ?? {}
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((each): each is string => typeof each === 'string' && each !== '') : []
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null
}

function latestEvents(bus: BusContract, db: DatabaseSync, cardId: number): CardEvent[] {
  const rows = bus.events(db, { card: cardId, newestFirst: true, limit: LATEST_EVENTS })
  return rows.reverse().map(row => ({ id: row.id, ts: row.ts, type: row.type, payload: dataOf(row) }))
}

function openQuestion(bus: ScopeBus, db: DatabaseSync, cardId: number): Record<string, unknown> | null {
  const payload = bus.cardsOf(db).standingStopOf(cardId)?.payload ?? null
  return payload?.reason === QUESTION_AGENT ? payload : null
}

function decisionsBoundTo(db: DatabaseSync, cardId: number, now: Date): InForceDecision[] {
  return decisionsInForceAt(db, now).filter(decision => decision.cards.includes(cardId))
}

const QUESTION_REASONS: readonly unknown[] = [QUESTION_AGENT, QUESTION_OWNER]

export function decisionAnsweringRepeat(bus: ScopeBus, db: DatabaseSync, cardId: number, question: string, now: Date): number | null {
  const stop = bus.cardsOf(db).standingStopOf(cardId)
  if (stop === null || !QUESTION_REASONS.includes(stop.payload.reason) || text(stop.payload.detail)?.trim() !== question.trim())
    return null
  return decisionsBoundTo(db, cardId, now).find(decision => decisionRecordedAfter(db, decision.decisionId, stop.id))?.decisionId ?? null
}

function widenOf(payload: Record<string, unknown>): WideningRequest | null {
  const paths = strings(payload.widen)
  return paths.length === 0 ? null : { paths }
}

const CHANGES = 'changes'
const RED = 'red'

function prAtHead(db: DatabaseSync, pr: number, head: string): PrRow | null {
  const row = prs.ofPr(db, pr)
  return row?.head === head ? row : null
}

function newestWith(bus: AnswerSourceBus, db: DatabaseSync, query: AnswerEventsQuery, field: string, value: string): Record<string, unknown> | null {
  const found = bus.events(db, { ...query, legacy: EITHER_JOURNAL, newestFirst: true }).find(event => dataOf(event)[field] === value)
  return found === undefined ? null : dataOf(found)
}

function changesOn(bus: AnswerSourceBus, db: DatabaseSync, lease: Lease): string[] | null {
  if (lease.pr === null || lease.head === null)
    return null
  if (prAtHead(db, lease.pr, lease.head)?.verdict_on_head !== CHANGES)
    return null
  const review = newestWith(bus, db, { types: [REVIEW_RECORDED], card: lease.cardId, head: lease.head }, 'verdict', CHANGES)
  return review === null ? [] : strings(review.findings)
}

export function failedChecksOn(bus: AnswerSourceBus, db: DatabaseSync, lease: Lease): string[] | null {
  if (lease.pr === null || lease.head === null)
    return null
  if (prAtHead(db, lease.pr, lease.head)?.ci !== RED)
    return null
  const observed = newestWith(bus, db, { types: [PR_OBSERVED], pr: lease.pr, head: lease.head }, 'ci', RED)
  return observed === null ? [] : strings(observed.failed_checks)
}

export function answerSourceOf(bus: AnswerSourceBus, db: DatabaseSync, lease: Lease, now: Date = new Date()): AnswerSource | null {
  const events = latestEvents(bus, db, lease.cardId)
  const decisions = cardDecisionLines(db, lease.cardId, now)
  const decided = bus.decisionOfKey(lease.taskKey)
  const decision = decided === undefined ? undefined : decisionsInForceAt(db, now).find(each => each.decisionId === decided)
  if (decision !== undefined)
    return { kind: 'decision', decisionId: decision.decisionId, text: decision.text, events, decisions }
  const question = openQuestion(bus, db, lease.cardId)
  if (question !== null)
    return { kind: 'question', detail: text(question.detail) ?? '', widen: widenOf(question), refusedRows: growthIn(question.questions), events, decisions }
  const findings = changesOn(bus, db, lease)
  const failedChecks = failedChecksOn(bus, db, lease)
  if (findings !== null)
    return { kind: 'changes', findings, ...(failedChecks === null ? {} : { failedChecks }), events, decisions }
  return failedChecks === null ? null : { kind: 'ci', failedChecks, events, decisions }
}

export interface AdmittedScope {
  admission: number
  touches: string[]
  creates: string[]
  closure?: CardClosure | null
}

function closureRecordedAt(bus: BusContract, db: DatabaseSync, cardId: number, admission: number): CardClosure | null {
  const admitted = bus.events(db, { ids: [admission], card: cardId, types: [CARD_ADMITTED] })[0]
  if (admitted === undefined)
    return null
  const { closure, ownerPlan } = dataOf(admitted)
  return recordedClosureOf(closure, ownerPlan)
}

export function admittedScopeOf(bus: ScopeBus, db: DatabaseSync, cardId: number): AdmittedScope | null {
  const body = bus.cardsOf(db).admittedBodyOf(cardId)
  return body === null ? null : { admission: body.admission_event_id, touches: strings(body.touches), creates: strings(body.creates), closure: closureRecordedAt(bus, db, cardId, body.admission_event_id) }
}

export const NO_RECORDED_SESSION = ''
export const START_LINE = 'path'

function startedOf(bus: BusContract, db: DatabaseSync, cardId: number): CardSession | null {
  const row = bus.latest(db, { card: cardId, types: [CARD_STARTED] })
  if (row === null)
    return null
  const payload = dataOf(row)
  const started = text(payload.session)
  const worktree = text(payload.worktree)
  const branch = text(payload.branch)
  if (started === null || worktree === null || branch === null)
    return null
  return { session: cardSessionsIn(bus, db, cardId).at(-1) ?? started, worktree, branch }
}

function chainSessionOf(payload: Record<string, unknown>): string {
  const windowSession = text(payload.shift) === null
  return windowSession ? NO_RECORDED_SESSION : text(payload.session) ?? NO_RECORDED_SESSION
}

function namesATree(payload: Record<string, unknown>): boolean {
  return typeof payload.worktree === 'string' && typeof payload.branch === 'string'
}

function startLineOf(bus: BusContract, db: DatabaseSync, cardId: number): CardSession | null {
  const row = bus.events(db, { card: cardId, types: [START_LINE], legacy: true, newestFirst: true }).find(line => namesATree(dataOf(line)))
  if (row === undefined)
    return null
  const payload = dataOf(row)
  const worktree = text(payload.worktree)
  const branch = text(payload.branch)
  return worktree === null || branch === null ? null : { session: chainSessionOf(payload), worktree, branch }
}

export function cardSessionOf(bus: BusContract, db: DatabaseSync, cardId: number): CardSession | null {
  return startedOf(bus, db, cardId) ?? startLineOf(bus, db, cardId)
}

const OPEN_PR = 'open'
const DRAFT = 1

function openPrsOf(db: DatabaseSync, cardId: number): PrRow[] {
  return prs.ofCard(db, cardId).filter(row => row.state === OPEN_PR)
}

export function ownerHoldOf(db: DatabaseSync, holds: HoldBus, cardId: number): string | null {
  return cardHoldOn(holds, cardId) ?? draftHoldOf(db, cardId)
}

export function draftHoldOf(db: DatabaseSync, cardId: number): string | null {
  const draft = openPrsOf(db, cardId).filter(row => row.draft === DRAFT).at(-1)
  return draft === undefined ? null : `card #${cardId} has the draft pull request #${draft.pr}, which is the owner's until it is marked ready`
}

function treeOf(value: unknown): BusCarriedTree | null {
  if (value === null || typeof value !== 'object')
    return null
  const { path, head, localCommits, dirty } = value as Record<string, unknown>
  return typeof path === 'string' && typeof head === 'string' && typeof dirty === 'boolean' ? { path, head, localCommits: strings(localCommits), dirty } : null
}

const ENDS_OF_A_CARRIER = [TASK_COMPLETED, TASK_FAILED, TASK_SUPERSEDED, TASK_RELEASED]

function isObject(value: unknown): boolean {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function carriesOrOwnsTheTree(event: BusEventRow, treeCarrierQueue: string): boolean {
  const payload = dataOf(event)
  return payload.queue === treeCarrierQueue && (event.type !== TASK_RELEASED || isObject(payload.tree))
}

export function carriedTreeOf(bus: Pick<AnswerBus, 'events' | 'treeCarrierQueue'>, db: DatabaseSync, cardId: number): BusCarriedTree | null {
  const last = bus.events(db, { card: cardId, types: ENDS_OF_A_CARRIER, newestFirst: true }).find(event => carriesOrOwnsTheTree(event, bus.treeCarrierQueue))
  return last === undefined ? null : treeOf(dataOf(last).tree)
}

export function openPrOfCard(db: DatabaseSync, cardId: number): number | null {
  return openPrsOf(db, cardId).at(-1)?.pr ?? null
}

export function openPrHeadOf(db: DatabaseSync, pr: number): string | null {
  return prs.headOf(db, pr)
}
