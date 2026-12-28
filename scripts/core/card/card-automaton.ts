import type { DatabaseSync } from 'node:sqlite'
import type { Fold, StoredEvent } from '../events/stored-event.js'
import type { BusContract, BusEventDraft, BusEventRow, BusProjection } from '../ports/bus-contract.js'
import { CARD_ADMITTED, CARD_ANSWERED, CARD_CLOSED, CARD_DEFERRED, CARD_DROPPED, CARD_FELL, CARD_MOVED, CARD_STARTED, CARD_STOPPED, CARD_VERIFIED, DECISION_RECORDED, DROPPED_LANE, MERGE_DONE, OPEN_QUESTION, PR_OPENED, QUESTION_AGENT, QUESTION_OWNER, REVIEW_RECORDED, REVIVE_SOURCE, TERMINAL_LANES, WITNESS_RECORDED } from '../events/events.js'
import { reject } from '../events/stored-event.js'
import { isBackfill } from './backfill-source.js'
import { payloadObjectOf } from './card-bodies.js'

export const QUEUED_CARD = 'queued'
export const RUNNING_CARD = 'running'
export const IN_REVIEW_CARD = 'in_review'
export const CHANGES_CARD = 'changes'
export const READY_CARD = 'ready'
export const MERGED_CARD = 'merged'
export const CLOSED_CARD = 'closed'
export const FALLEN_CARD = 'fallen'
export const STOPPED_CARD = 'stopped'
export const DROPPED_CARD = 'dropped'
export const DEFERRED_CARD = 'deferred'

export const NOT_MINE = 'not_mine'

const NOT_THE_BUS_CARD_STATES: ReadonlySet<string | null> = new Set([CLOSED_CARD, DROPPED_CARD])

export function notMine(card: { id: number, state: string | null } | null, command: string): string | null {
  if (card === null || !NOT_THE_BUS_CARD_STATES.has(card.state))
    return null
  return `card #${card.id} is ${card.state} in the bus, so no ${command} of it is the bus's to run`
}

export { DROPPED_LANE }

type CardState = string | null

export const STOP_REASONS: ReadonlySet<string> = new Set([QUESTION_AGENT, QUESTION_OWNER, 'review', 'conflict', 'fault', 'ci'])
const LINKED_INTO_REVIEW = new Set<CardState>([null, QUEUED_CARD, RUNNING_CARD, FALLEN_CARD, DEFERRED_CARD])
const OPENS_A_PULL_REQUEST = new Set<CardState>([null, QUEUED_CARD, RUNNING_CARD, DEFERRED_CARD])
const REVIEWED = new Set<CardState>([IN_REVIEW_CARD, CHANGES_CARD, READY_CARD])
const ADMITTED_AGAIN = new Set<CardState>([null, QUEUED_CARD, FALLEN_CARD, STOPPED_CARD, CLOSED_CARD, DROPPED_CARD])
const ANSWERED = new Set<CardState>([STOPPED_CARD, CHANGES_CARD, IN_REVIEW_CARD])
const FALLS = new Set<CardState>([RUNNING_CARD, IN_REVIEW_CARD, CHANGES_CARD])
const ENDED = new Set<CardState>([MERGED_CARD, CLOSED_CARD, DROPPED_CARD])
const NOT_IN_WORK = new Set<CardState>([DROPPED_CARD, DEFERRED_CARD])
const FAULT = 'fault'
const LEASED_TASK = 'leased'
export const JOURNAL_MERGE = 'merge'

function lastStopReason(bus: BusContract, db: DatabaseSync, cardId: number, before: number): unknown {
  return bus.latest(db, { types: [CARD_STOPPED], card: cardId, before })?.data?.reason
}

function sharedByADecisionRecorded(bus: BusContract, db: DatabaseSync, cardId: number, pr: number): boolean {
  return bus.events(db, { types: [CARD_VERIFIED], card: cardId, pr }).some(event => typeof event.data?.sharedBy === 'string')
}

const LAUNCH_QUEUE = 'launch'

interface LaunchLease {
  task_key: string
  state: string
  lease_gen: number
}

function currentLaunchLease(bus: BusContract, db: DatabaseSync, cardId: number): LaunchLease | undefined {
  return bus.tasksOfCard(db, cardId, { queue: LAUNCH_QUEUE }).at(-1)
}

export interface CardPrReadings {
  stateOf: (db: DatabaseSync, pr: number) => string | null
}

interface Card {
  state: CardState
  pr: number | null
}

function cardOf(db: DatabaseSync, cardId: number): Card | undefined {
  return db.prepare('SELECT state, pr FROM cards WHERE card_id = ?').get(cardId) as Card | undefined
}

function stateOf(db: DatabaseSync, cardId: number): CardState {
  return cardOf(db, cardId)?.state ?? null
}

function linkedPrState(db: DatabaseSync, cardId: number, prs: CardPrReadings): string | null {
  const pr = cardOf(db, cardId)?.pr ?? null
  return pr === null ? null : prs.stateOf(db, pr)
}

function moveCard(db: DatabaseSync, cardId: number, state: string, eventId: number): void {
  db.prepare(`
    INSERT INTO cards (card_id, state, pr, event_id) VALUES (?, ?, NULL, ?)
    ON CONFLICT (card_id) DO UPDATE SET state = excluded.state, event_id = excluded.event_id
  `).run(cardId, state, eventId)
}

function claimed(db: DatabaseSync, event: StoredEvent, from: Set<CardState>, to: string): void {
  const cardId = event.card_id ?? reject(`${event.type} needs a card_id`)
  const state = stateOf(db, cardId)
  if (!from.has(state))
    reject(`card ${cardId} is ${state ?? 'without state'}, and ${event.type} moves only a card that is ${[...from].map(each => each ?? 'without state').join(' | ')}`)
  moveCard(db, cardId, to, event.id)
}

function linkCard(db: DatabaseSync, cardId: number, pr: number, refusal: string | null, eventId: number): void {
  if (cardOf(db, cardId)?.pr === pr)
    return
  if (refusal !== null)
    reject(refusal)
  db.prepare(`
    INSERT INTO cards (card_id, state, pr, event_id) VALUES (?, NULL, ?, ?)
    ON CONFLICT (card_id) DO UPDATE SET pr = excluded.pr, event_id = excluded.event_id
  `).run(cardId, pr, eventId)
}

export function cardLinkObserved(db: DatabaseSync, cardId: number, pr: number, refusal: string | null, eventId: number): void {
  linkCard(db, cardId, pr, refusal, eventId)
  if (LINKED_INTO_REVIEW.has(stateOf(db, cardId)))
    moveCard(db, cardId, IN_REVIEW_CARD, eventId)
}

export function cardPrMerged(db: DatabaseSync, cardId: number, eventId: number): void {
  if (stateOf(db, cardId) !== CLOSED_CARD)
    moveCard(db, cardId, MERGED_CARD, eventId)
}

function stoppedByFault(bus: BusContract, db: DatabaseSync, cardId: number, before: number): boolean {
  if (stateOf(db, cardId) !== STOPPED_CARD)
    return false
  return lastStopReason(bus, db, cardId, before) === FAULT
}

const FIRST_LEASE_GEN = 1

export function launchStartKey(taskKey: string, leaseGen: number): string {
  return leaseGen === FIRST_LEASE_GEN ? `${CARD_STARTED}:${taskKey}` : `${CARD_STARTED}:${taskKey}:${leaseGen}`
}

export function launchStartLease(leaseGen: number): { lease_gen?: number } {
  return leaseGen === FIRST_LEASE_GEN ? {} : { lease_gen: leaseGen }
}

function leaseGenCarriedBy(event: StoredEvent, current: LaunchLease | undefined): number | null {
  const carried = payloadObjectOf(event).lease_gen
  if (typeof carried === 'number' && Number.isSafeInteger(carried) && carried > 0)
    return carried
  return current?.state === LEASED_TASK && event.dedupe_key === launchStartKey(current.task_key, current.lease_gen) ? current.lease_gen : null
}

function restoreFromFault(bus: BusContract, db: DatabaseSync, event: StoredEvent, cardId: number): void {
  const current = currentLaunchLease(bus, db, cardId)
  const carried = leaseGenCarriedBy(event, current)
  if (carried === null || carried !== current?.lease_gen)
    reject(`card ${cardId} is ${STOPPED_CARD} by ${FAULT}, and ${event.type} restores it only under the current lease_gen ${current?.lease_gen ?? 'of no launch'} of its launch, not ${carried ?? 'none'}`)
}

function storedById(bus: BusContract, db: DatabaseSync, eventId: number): StoredEvent {
  return bus.byId(db, eventId) ?? reject(`event ${eventId} is not in the bus`)
}

export function cardPrOpened(bus: BusContract, db: DatabaseSync, cardId: number, pr: number, refusal: string | null, eventId: number): void {
  const linkedBefore = cardOf(db, cardId)?.pr ?? null
  linkCard(db, cardId, pr, refusal, eventId)
  const state = stateOf(db, cardId)
  if (linkedBefore === pr && state === IN_REVIEW_CARD)
    return
  const relinked = linkedBefore !== null && linkedBefore !== pr
  if (!relinked && stoppedByFault(bus, db, cardId, eventId))
    restoreFromFault(bus, db, storedById(bus, db, eventId), cardId)
  else if (!relinked && !OPENS_A_PULL_REQUEST.has(state))
    reject(`card ${cardId} is ${state}, and ${PR_OPENED} moves only a card that is queued, running or without state`)
  moveCard(db, cardId, IN_REVIEW_CARD, eventId)
}

function mergedInTheJournalBefore(bus: BusContract, db: DatabaseSync, cardId: number, before: number): boolean {
  return bus.latest(db, { types: [JOURNAL_MERGE], card: cardId, before, legacy: true }) !== null
}

export const AMEND_SOURCE = 'amend'
export const AMENDING_SOURCES: ReadonlySet<unknown> = new Set([AMEND_SOURCE, REVIVE_SOURCE])
const CLOSED_OR_DROPPED: ReadonlySet<unknown> = new Set([CLOSED_CARD, DROPPED_CARD])
export const CARD_END_EVENTS = [CARD_CLOSED, CARD_DROPPED] as const

function amendOfAnEndedCard(db: DatabaseSync, event: StoredEvent, cardId: number): boolean {
  return payloadObjectOf(event).source === AMEND_SOURCE && CLOSED_OR_DROPPED.has(stateOf(db, cardId))
}

function foldAdmitted(bus: BusContract, db: DatabaseSync, event: StoredEvent): void {
  const cardId = event.card_id ?? reject(`${CARD_ADMITTED} needs a card_id`)
  if (isBackfill(payloadObjectOf(event)) || !ADMITTED_AGAIN.has(stateOf(db, cardId)) || amendOfAnEndedCard(db, event, cardId))
    return
  moveCard(db, cardId, mergedInTheJournalBefore(bus, db, cardId, event.id) ? MERGED_CARD : QUEUED_CARD, event.id)
}

function foldReviewRecorded(db: DatabaseSync, event: StoredEvent): void {
  if (event.card_id === null || !REVIEWED.has(stateOf(db, event.card_id)))
    return
  moveCard(db, event.card_id, payloadObjectOf(event).verdict === 'pass' ? READY_CARD : CHANGES_CARD, event.id)
}

function foldMergeDone(db: DatabaseSync, event: StoredEvent): void {
  if (event.card_id !== null)
    cardPrMerged(db, event.card_id, event.id)
}

function foldStarted(bus: BusContract, db: DatabaseSync, event: StoredEvent): void {
  const cardId = event.card_id ?? reject(`${CARD_STARTED} needs a card_id`)
  if (!stoppedByFault(bus, db, cardId, event.id)) {
    claimed(db, event, new Set([QUEUED_CARD]), RUNNING_CARD)
    return
  }
  restoreFromFault(bus, db, event, cardId)
  moveCard(db, cardId, RUNNING_CARD, event.id)
}

function backInWork(db: DatabaseSync, cardId: number, prs: CardPrReadings): string {
  return linkedPrState(db, cardId, prs) === 'open' ? IN_REVIEW_CARD : QUEUED_CARD
}

function cardReleased(db: DatabaseSync, cardId: number, eventId: number, prs: CardPrReadings): void {
  moveCard(db, cardId, backInWork(db, cardId, prs), eventId)
}

function stoppedOnAQuestionTheDecisionAnswers(bus: BusContract, db: DatabaseSync, cardId: number, before: number, prs: CardPrReadings): boolean {
  if (stateOf(db, cardId) !== STOPPED_CARD)
    return false
  const stop = bus.latest(db, { types: [CARD_STOPPED], card: cardId, before })?.data
  return stop?.reason === QUESTION_OWNER || (stop?.reason === QUESTION_AGENT && stop.code === OPEN_QUESTION && linkedPrState(db, cardId, prs) !== 'open')
}

function aWaitItDidNotNameStaysOpen(bus: BusContract, db: DatabaseSync, cardId: number, named: readonly string[]): boolean {
  return named.length > 0 && db.prepare(`SELECT 1 FROM owner_waits WHERE state = ? AND card_id = ? AND id NOT IN (SELECT value FROM json_each(?)) LIMIT 1`).get(bus.openWait, cardId, JSON.stringify(named)) !== undefined
}

export function cardsAnswered(bus: BusContract, db: DatabaseSync, cards: readonly number[], named: readonly string[], eventId: number, prs: CardPrReadings): void {
  for (const cardId of cards) {
    if (stoppedOnAQuestionTheDecisionAnswers(bus, db, cardId, eventId, prs) && !aWaitItDidNotNameStaysOpen(bus, db, cardId, named))
      cardReleased(db, cardId, eventId, prs)
  }
}

function foldAnswered(db: DatabaseSync, event: StoredEvent, prs: CardPrReadings): void {
  const cardId = event.card_id ?? reject(`${CARD_ANSWERED} needs a card_id`)
  const readmittedWithItsPullRequestOpen = stateOf(db, cardId) === QUEUED_CARD && linkedPrState(db, cardId, prs) === 'open'
  claimed(db, event, readmittedWithItsPullRequestOpen ? new Set([QUEUED_CARD]) : ANSWERED, backInWork(db, cardId, prs))
}

const GREEN_VERDICT = 'green'
const MERGED_PR = 'merged'

function reportsAClose(event: BusEventRow): boolean {
  const report = event.data?.report
  return report !== undefined && report !== null
}

const NEVER_REVIVED = 0

type CardEvent = Pick<BusEventRow, 'id' | 'card_id' | 'data'>

export function endsSinceTheLastRevive<T extends CardEvent>(ends: readonly T[], admissions: readonly CardEvent[]): T[] {
  const revives = admissions.filter(admitted => admitted.data?.source === REVIVE_SOURCE)
  return ends.filter(end => !revives.some(revived => revived.card_id === end.card_id && revived.id > end.id))
}

export interface CardEnding {
  state: string | null | undefined
  ends: readonly { id: number }[]
  admissions: readonly { id: number, source: unknown }[]
}

export function closedOrDropped({ state, ends, admissions }: CardEnding): boolean {
  const admittedAnew = admissions.filter(admitted => admitted.source !== AMEND_SOURCE)
  return CLOSED_OR_DROPPED.has(state) || ends.some(end => !admittedAnew.some(admitted => admitted.id > end.id))
}

function lastReviveOf(bus: BusContract, db: DatabaseSync, cardId: number): number {
  return bus.events(db, { types: [CARD_ADMITTED], card: cardId, newestFirst: true }).find(admitted => admitted.data?.source === REVIVE_SOURCE)?.id ?? NEVER_REVIVED
}

function closedByReport(bus: BusContract, db: DatabaseSync, cardId: number): boolean {
  const revived = lastReviveOf(bus, db, cardId)
  return bus.events(db, { types: [CARD_VERIFIED], card: cardId, pr: null }).some(verified => verified.id > revived && reportsAClose(verified))
}

function witnessedOnMain(bus: BusContract, db: DatabaseSync, cardId: number): boolean {
  const witnessed = bus.latest(db, { types: [WITNESS_RECORDED], card: cardId, pr: null })
  return witnessed?.data?.verdict === GREEN_VERDICT && witnessed.id > lastReviveOf(bus, db, cardId)
}

const SATISFIED_IN_THE_BUS = `SELECT card_id FROM cards WHERE state IN ('${MERGED_CARD}', '${CLOSED_CARD}')`

function closedByReportPerCard(bus: BusContract, db: DatabaseSync, satisfied: ReadonlySet<number>): number[] {
  return [...bus.perCard(db, { types: [CARD_VERIFIED], pr: null })].flatMap(([cardId, verified]) => {
    const reports = satisfied.has(cardId) ? [] : verified.filter(reportsAClose)
    return reports.length > 0 && reports.at(-1)!.id > lastReviveOf(bus, db, cardId) ? [cardId] : []
  })
}

interface PullRequestValue {
  card_id: number | null
  state: string | null
}

interface JournalLine {
  event?: unknown
  task?: unknown
  verification?: unknown
  report?: unknown
  pr?: unknown
}

export interface DependencyReadings {
  pullRequests: () => readonly PullRequestValue[]
  journal: () => readonly JournalLine[]
}

export const SATISFIED_ARCHIVED = [MERGED_CARD, CLOSED_CARD] as const

export interface DependencySources {
  pullRequests: (db: DatabaseSync) => readonly PullRequestValue[]
  archivedInState: (db: DatabaseSync, state: typeof SATISFIED_ARCHIVED[number]) => readonly number[]
  journal: (db: DatabaseSync) => readonly JournalLine[]
}

export function dependencyReadings(db: DatabaseSync, sources: DependencySources): DependencyReadings {
  const archivedAsMerged = (): PullRequestValue[] => SATISFIED_ARCHIVED.flatMap(state => sources.archivedInState(db, state)).map(cardId => ({ card_id: cardId, state: MERGED_PR }))
  return { pullRequests: () => [...sources.pullRequests(db), ...archivedAsMerged()], journal: () => sources.journal(db) }
}

function mergedPullRequestCards(pullRequests: readonly PullRequestValue[]): number[] {
  return pullRequests.flatMap(pr => pr.state === MERGED_PR && pr.card_id !== null ? [pr.card_id] : [])
}

function satisfiedInTheBus(bus: BusContract, db: DatabaseSync, readings: DependencyReadings): Set<number> {
  const satisfied = new Set([...(db.prepare(SATISFIED_IN_THE_BUS).all() as { card_id: number }[]).map(row => Number(row.card_id)), ...mergedPullRequestCards(readings.pullRequests())])
  return new Set([...satisfied, ...closedByReportPerCard(bus, db, satisfied)])
}

interface JournalSatisfied {
  merged: ReadonlySet<number>
  reported: ReadonlySet<number>
}

function satisfiedInTheJournal(history: readonly JournalLine[]): JournalSatisfied {
  const probeClosedByReport = (entry: JournalLine): boolean => entry.event === 'path' && typeof entry.verification === 'string' && typeof entry.report === 'string' && entry.pr === undefined
  const cardsOf = (counts: (entry: JournalLine) => boolean): ReadonlySet<number> => new Set(history.filter(entry => typeof entry.task === 'string' && counts(entry)).map(entry => Number(entry.task)))
  return { merged: cardsOf(entry => entry.event === 'merge'), reported: cardsOf(probeClosedByReport) }
}

export type UnsatisfiedDependencies = (depends: readonly number[]) => number[]

export function unsatisfiedDependencies(bus: BusContract, db: DatabaseSync, readings: DependencyReadings): UnsatisfiedDependencies {
  let inTheBus: Set<number> | undefined
  let inTheJournal: JournalSatisfied | undefined
  return (depends) => {
    if (depends.length === 0)
      return []
    inTheBus ??= satisfiedInTheBus(bus, db, readings)
    const open = depends.filter(dependency => !inTheBus!.has(dependency))
    if (open.length === 0)
      return []
    const { merged, reported } = inTheJournal ??= satisfiedInTheJournal(readings.journal())
    return open.filter(dependency => !merged.has(dependency) && !(reported.has(dependency) && lastReviveOf(bus, db, dependency) === NEVER_REVIVED))
  }
}

function sharedByADecision(bus: BusContract, db: DatabaseSync, cardId: number, pr: number | null, prs: CardPrReadings): boolean {
  if (pr === null)
    return false
  return prs.stateOf(db, pr) === MERGED_PR && sharedByADecisionRecorded(bus, db, cardId, pr)
}

function foldClosed(bus: BusContract, db: DatabaseSync, event: StoredEvent, prs: CardPrReadings): void {
  const cardId = event.card_id ?? reject(`${CARD_CLOSED} needs a card_id`)
  if (stateOf(db, cardId) !== MERGED_CARD && linkedPrState(db, cardId, prs) !== MERGED_PR && !(event.pr === null && (closedByReport(bus, db, cardId) || witnessedOnMain(bus, db, cardId))) && !sharedByADecision(bus, db, cardId, event.pr, prs))
    reject(`card ${cardId} is ${stateOf(db, cardId) ?? 'without state'} and its pull request is not merged, and ${CARD_CLOSED} closes only a merged card`)
  moveCard(db, cardId, CLOSED_CARD, event.id)
}

function foldFell(db: DatabaseSync, event: StoredEvent): void {
  if (event.card_id !== null && NOT_IN_WORK.has(stateOf(db, event.card_id)))
    return
  claimed(db, event, FALLS, FALLEN_CARD)
}

function foldMoved(db: DatabaseSync, event: StoredEvent, prs: CardPrReadings): void {
  const cardId = event.card_id ?? reject(`${CARD_MOVED} needs a card_id`)
  const lane = payloadObjectOf(event).lane
  if (typeof lane === 'string' && TERMINAL_LANES.has(lane) && !ENDED.has(stateOf(db, cardId)))
    moveCard(db, cardId, DROPPED_CARD, event.id)
  else if (stateOf(db, cardId) === DEFERRED_CARD)
    moveCard(db, cardId, backInWork(db, cardId, prs), event.id)
}

function foldDeferred(db: DatabaseSync, event: StoredEvent): void {
  const cardId = event.card_id ?? reject(`${CARD_DEFERRED} needs a card_id`)
  if (!ENDED.has(stateOf(db, cardId)))
    moveCard(db, cardId, DEFERRED_CARD, event.id)
}

function foldDropped(db: DatabaseSync, event: StoredEvent): void {
  const cardId = event.card_id ?? reject(`${CARD_DROPPED} needs a card_id`)
  if (!ENDED.has(stateOf(db, cardId)))
    moveCard(db, cardId, DROPPED_CARD, event.id)
}

function foldStopped(db: DatabaseSync, event: StoredEvent): void {
  const cardId = event.card_id ?? reject(`${CARD_STOPPED} needs a card_id`)
  const reason = payloadObjectOf(event).reason
  if (typeof reason !== 'string' || !STOP_REASONS.has(reason))
    reject(`reason is not one of ${[...STOP_REASONS].join(' | ')}`)
  if (stateOf(db, cardId) === CLOSED_CARD)
    reject(`card ${cardId} is ${CLOSED_CARD}, and ${CARD_STOPPED} stops no closed card`)
  moveCard(db, cardId, STOPPED_CARD, event.id)
}

const CARD_ON_APPEND_FOLDS: Record<string, Fold> = {
  [REVIEW_RECORDED]: foldReviewRecorded,
  [MERGE_DONE]: foldMergeDone,
  [CARD_STOPPED]: foldStopped,
}

export const CARD_FOLDED_ON_APPEND: readonly string[] = Object.keys(CARD_ON_APPEND_FOLDS)

export const CARDS_PROJECTION: BusProjection = { table: 'cards', folds: CARD_ON_APPEND_FOLDS }

const CARD_FOLDS: Record<string, Fold> = {
  ...CARD_ON_APPEND_FOLDS,
  [CARD_FELL]: foldFell,
  [CARD_DEFERRED]: foldDeferred,
  [CARD_DROPPED]: foldDropped,
}

export function cardFolds(bus: BusContract, prs: CardPrReadings): Record<string, Fold> {
  return {
    ...CARD_FOLDS,
    [CARD_ADMITTED]: (db, event) => foldAdmitted(bus, db, event),
    [CARD_STARTED]: (db, event) => foldStarted(bus, db, event),
    [CARD_ANSWERED]: (db, event) => foldAnswered(db, event, prs),
    [CARD_CLOSED]: (db, event) => foldClosed(bus, db, event, prs),
    [CARD_MOVED]: (db, event) => foldMoved(db, event, prs),
  }
}

export function appendedOnCard(bus: BusContract, db: DatabaseSync, event: BusEventDraft): boolean {
  const current = bus.lastEventId(db)
  const appended = bus.appendEvent(db, event)
  if (bus.watermarkOf(db, CARDS_PROJECTION.table) === 0)
    bus.markReduced(db, CARDS_PROJECTION.table, current)
  bus.reduceProjection(db, CARDS_PROJECTION)
  return appended
}

export const CARD_MOVES: readonly string[] = [CARD_ADMITTED, CARD_STARTED, CARD_CLOSED, CARD_STOPPED, CARD_DROPPED]

export interface QueuedLife {
  cardId: number
  admittedAt: number
  started: boolean
  closed: boolean
}

export interface CardSettling {
  merged: ReadonlySet<number>
  latestStartOrClose: ReadonlyMap<number, number>
  latestMove: ReadonlyMap<number, number>
  projectedQueuedSince: ReadonlyMap<number, number>
  answeredInASession: ReadonlySet<number>
}

export interface Settled {
  merged: ReadonlySet<number>
  latestStartOrClose: ReadonlyMap<number, number>
  requeued: ReadonlySet<number>
  queuedBy: ReadonlyMap<number, number>
}

export function settledOf(settling: CardSettling): Settled {
  const movedLast = (cardId: number): number => Math.max(settling.latestMove.get(cardId) ?? 0, settling.latestStartOrClose.get(cardId) ?? 0)
  const queuedBy = new Map([...settling.projectedQueuedSince].filter(([cardId, since]) => since > movedLast(cardId) && !settling.answeredInASession.has(since)))
  return { merged: settling.merged, latestStartOrClose: settling.latestStartOrClose, requeued: new Set(queuedBy.keys()), queuedBy }
}

export function generationQueuedBy(bus: BusContract, db: DatabaseSync, generation: string, settled: Settled, cardId: number): string {
  const since = settled.queuedBy.get(cardId)
  const queuing = since === undefined ? null : bus.byId(db, since)
  const decisionId = queuing?.type === DECISION_RECORDED ? queuing.data?.decision_id : undefined
  return typeof decisionId === 'number' ? `${generation}:decision-${decisionId}` : generation
}

function admittedAndUntouched(life: QueuedLife, settled: Settled): boolean {
  return !life.started && !life.closed && (settled.latestStartOrClose.get(life.cardId) ?? 0) <= life.admittedAt
}

export function isQueued(life: QueuedLife | undefined, settled: Settled): boolean {
  return life !== undefined && !settled.merged.has(life.cardId) && (settled.requeued.has(life.cardId) || admittedAndUntouched(life, settled))
}
