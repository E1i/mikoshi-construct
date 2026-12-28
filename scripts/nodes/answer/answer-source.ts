import type { HoldBus } from '../../core/card/card-hold.js'
import type { CardReads, EitherJournal } from '../../core/card/card-reads.js'
import type { BusCarriedTree, BusEventRow, BusEventsQuery, BusLease } from '../../core/ports/bus-contract.js'
import type { PrRow } from '../../core/pr/pr-readings.js'
import type { CardClosure } from '../../intake/bus-intake.js'
import { cardHoldOn } from '../../core/card/card-hold.js'
import { CARD_ADMITTED, CARD_STARTED, PR_OBSERVED, QUESTION_AGENT, QUESTION_OWNER, REVIEW_RECORDED, TASK_COMPLETED, TASK_FAILED, TASK_RELEASED, TASK_SUPERSEDED } from '../../core/events/events.js'
import { recordedClosureOf } from '../../intake/bus-intake.js'
import { growthIn } from '../../policy/session-question.js'

export const LATEST_EVENTS = 20

export const EITHER_JOURNAL: EitherJournal = 'either'

export type Lease = BusLease

export interface PullReads {
  pullRequestsOf: (cardId: number) => PrRow[]
  headOf: (pr: number) => string | null
}

export interface SessionReads {
  events: (query: BusEventsQuery) => BusEventRow[]
  latest: (query: BusEventsQuery) => BusEventRow | null
  sessionsOf: (cardId: number) => string[]
}

export interface ScopeReads extends Pick<SessionReads, 'events'> {
  cards: () => Pick<CardReads, 'standingStopOf' | 'admittedBodyOf'>
}

interface SourceQuery extends Omit<BusEventsQuery, 'legacy'> {
  head?: string
  legacy?: boolean | EitherJournal
}

interface BoundDecision {
  decisionId: number
  text: string
  cards: readonly number[]
}

export interface SourceReads extends ScopeReads {
  events: (query: SourceQuery) => BusEventRow[]
  pullRequestOf: (pr: number) => PrRow | null
  decisionOfKey: (key: unknown) => number | undefined
  decisionsInForceAt: (now: Date) => readonly BoundDecision[]
  decisionLinesOf: (cardId: number, now: Date) => string[]
  decisionRecordedAfter: (decisionId: number, eventId: number) => boolean
}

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

function latestEvents(answers: ScopeReads, cardId: number): CardEvent[] {
  const rows = answers.events({ card: cardId, newestFirst: true, limit: LATEST_EVENTS })
  return rows.reverse().map(row => ({ id: row.id, ts: row.ts, type: row.type, payload: dataOf(row) }))
}

function openQuestion(answers: ScopeReads, cardId: number): Record<string, unknown> | null {
  const payload = answers.cards().standingStopOf(cardId)?.payload ?? null
  return payload?.reason === QUESTION_AGENT ? payload : null
}

function decisionsBoundTo(answers: SourceReads, cardId: number, now: Date): BoundDecision[] {
  return answers.decisionsInForceAt(now).filter(decision => decision.cards.includes(cardId))
}

const QUESTION_REASONS: readonly unknown[] = [QUESTION_AGENT, QUESTION_OWNER]

export function decisionAnsweringRepeat(answers: SourceReads, cardId: number, question: string, now: Date): number | null {
  const stop = answers.cards().standingStopOf(cardId)
  if (stop === null || !QUESTION_REASONS.includes(stop.payload.reason) || text(stop.payload.detail)?.trim() !== question.trim())
    return null
  return decisionsBoundTo(answers, cardId, now).find(decision => answers.decisionRecordedAfter(decision.decisionId, stop.id))?.decisionId ?? null
}

function widenOf(payload: Record<string, unknown>): WideningRequest | null {
  const paths = strings(payload.widen)
  return paths.length === 0 ? null : { paths }
}

const CHANGES = 'changes'
const RED = 'red'

function prAtHead(answers: SourceReads, pr: number, head: string): PrRow | null {
  const row = answers.pullRequestOf(pr)
  return row?.head === head ? row : null
}

function newestWith(answers: SourceReads, query: SourceQuery, field: string, value: string): Record<string, unknown> | null {
  const found = answers.events({ ...query, legacy: EITHER_JOURNAL, newestFirst: true }).find(event => dataOf(event)[field] === value)
  return found === undefined ? null : dataOf(found)
}

function changesOn(answers: SourceReads, lease: Lease): string[] | null {
  if (lease.pr === null || lease.head === null)
    return null
  if (prAtHead(answers, lease.pr, lease.head)?.verdict_on_head !== CHANGES)
    return null
  const review = newestWith(answers, { types: [REVIEW_RECORDED], card: lease.cardId, head: lease.head }, 'verdict', CHANGES)
  return review === null ? [] : strings(review.findings)
}

export function failedChecksOn(answers: SourceReads, lease: Lease): string[] | null {
  if (lease.pr === null || lease.head === null)
    return null
  if (prAtHead(answers, lease.pr, lease.head)?.ci !== RED)
    return null
  const observed = newestWith(answers, { types: [PR_OBSERVED], pr: lease.pr, head: lease.head }, 'ci', RED)
  return observed === null ? [] : strings(observed.failed_checks)
}

export function answerSourceOf(answers: SourceReads, lease: Lease, now: Date): AnswerSource | null {
  const events = latestEvents(answers, lease.cardId)
  const decisions = answers.decisionLinesOf(lease.cardId, now)
  const decided = answers.decisionOfKey(lease.taskKey)
  const decision = decided === undefined ? undefined : answers.decisionsInForceAt(now).find(each => each.decisionId === decided)
  if (decision !== undefined)
    return { kind: 'decision', decisionId: decision.decisionId, text: decision.text, events, decisions }
  const question = openQuestion(answers, lease.cardId)
  if (question !== null)
    return { kind: 'question', detail: text(question.detail) ?? '', widen: widenOf(question), refusedRows: growthIn(question.questions), events, decisions }
  const findings = changesOn(answers, lease)
  const failedChecks = failedChecksOn(answers, lease)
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

function closureRecordedAt(answers: ScopeReads, cardId: number, admission: number): CardClosure | null {
  const admitted = answers.events({ ids: [admission], card: cardId, types: [CARD_ADMITTED] })[0]
  if (admitted === undefined)
    return null
  const { closure, ownerPlan } = dataOf(admitted)
  return recordedClosureOf(closure, ownerPlan)
}

export function admittedScopeOf(answers: ScopeReads, cardId: number): AdmittedScope | null {
  const body = answers.cards().admittedBodyOf(cardId)
  return body === null ? null : { admission: body.admission_event_id, touches: strings(body.touches), creates: strings(body.creates), closure: closureRecordedAt(answers, cardId, body.admission_event_id) }
}

export const NO_RECORDED_SESSION = ''
export const START_LINE = 'path'

function startedOf(answers: SessionReads, cardId: number): CardSession | null {
  const row = answers.latest({ card: cardId, types: [CARD_STARTED] })
  if (row === null)
    return null
  const payload = dataOf(row)
  const started = text(payload.session)
  const worktree = text(payload.worktree)
  const branch = text(payload.branch)
  if (started === null || worktree === null || branch === null)
    return null
  return { session: answers.sessionsOf(cardId).at(-1) ?? started, worktree, branch }
}

function chainSessionOf(payload: Record<string, unknown>): string {
  const windowSession = text(payload.shift) === null
  return windowSession ? NO_RECORDED_SESSION : text(payload.session) ?? NO_RECORDED_SESSION
}

function namesATree(payload: Record<string, unknown>): boolean {
  return typeof payload.worktree === 'string' && typeof payload.branch === 'string'
}

function startLineOf(answers: SessionReads, cardId: number): CardSession | null {
  const row = answers.events({ card: cardId, types: [START_LINE], legacy: true, newestFirst: true }).find(line => namesATree(dataOf(line)))
  if (row === undefined)
    return null
  const payload = dataOf(row)
  const worktree = text(payload.worktree)
  const branch = text(payload.branch)
  return worktree === null || branch === null ? null : { session: chainSessionOf(payload), worktree, branch }
}

export function cardSessionOf(answers: SessionReads, cardId: number): CardSession | null {
  return startedOf(answers, cardId) ?? startLineOf(answers, cardId)
}

const OPEN_PR = 'open'
const DRAFT = 1

function openPrsOf(answers: PullReads, cardId: number): PrRow[] {
  return answers.pullRequestsOf(cardId).filter(row => row.state === OPEN_PR)
}

export function ownerHoldOf(answers: PullReads, holds: HoldBus, cardId: number): string | null {
  return cardHoldOn(holds, cardId) ?? draftHoldOf(answers, cardId)
}

export function draftHoldOf(answers: PullReads, cardId: number): string | null {
  const draft = openPrsOf(answers, cardId).filter(row => row.draft === DRAFT).at(-1)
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

export function carriedTreeOf(answers: Pick<SourceReads, 'events'> & { treeCarrierQueue: string }, cardId: number): BusCarriedTree | null {
  const last = answers.events({ card: cardId, types: ENDS_OF_A_CARRIER, newestFirst: true }).find(event => carriesOrOwnsTheTree(event, answers.treeCarrierQueue))
  return last === undefined ? null : treeOf(dataOf(last).tree)
}

export function openPrOfCard(answers: PullReads, cardId: number): number | null {
  return openPrsOf(answers, cardId).at(-1)?.pr ?? null
}

export function openPrHeadOf(answers: PullReads, pr: number): string | null {
  return answers.headOf(pr)
}
