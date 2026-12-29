import type { DatabaseSync } from 'node:sqlite'
import type { HoldBus, QueueTaskRow } from '../card/card-hold.js'
import type { CardBus, CardBusTask, CardReads, EitherJournal, EventsWhere } from '../card/card-reads.js'
import type { EventType, PayloadKey } from '../events/events.js'
import type { WaitLift, WaitLiftKind } from '../events/stored-event.js'
import type { BusAfterFailure, BusCardTransitions, BusCarriedTree, BusContract, BusDelay, BusEventDraft, BusEventRow, BusEventsQuery, BusFailure, BusLease, BusOwnerAsk, BusQueued } from '../ports/bus-contract.js'
import type { NobodyHoldsBus } from '../pr/cards-nobody-holds.js'
import type { PrRow } from '../pr/pr-readings.js'
import type { AnsweredCause, AnsweredTask } from './answered-cause.js'
import { cardBodyText, cardSessionsIn, pathsOutsideTheBody } from '../card/card-bodies.js'
import { notACardOf } from '../card/card-reads.js'
import { MAIN_SETTLED, OWNER_WAIT_CLOSED, PR_OBSERVED, REVIEW_RECORDED } from '../events/events.js'
import * as prs from '../pr/pr-readings.js'
import { answeredCauseOf } from './answered-cause.js'

const ANSWER_QUEUE = 'answer'
const CHANGES_VERDICT = 'changes'
const RED_CI = 'red'
const EITHER_JOURNAL: EitherJournal = 'either'

export type AnswerLease = BusLease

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
}

export interface AnswerSourceBus extends BusContract {
  events: (db: DatabaseSync, query?: AnswerEventsQuery) => BusEventRow[]
  latest: (db: DatabaseSync, query: AnswerEventsQuery) => BusEventRow | null
  cardsOf: (db: DatabaseSync) => CardReads
  decisionOfKey: (key: unknown) => number | undefined
}

export type AnswerTaskRow = QueueTaskRow & { state: string }

export interface AnswerTaskBus {
  assertHeld: (db: DatabaseSync, lease: AnswerLease) => void
  completeTask: (db: DatabaseSync, cards: BusCardTransitions, ts: string, lease: AnswerLease, outcome: BusEventDraft[], inTheSameCommit?: (db: DatabaseSync) => void) => void
  delayTask: (db: DatabaseSync, cards: BusCardTransitions, ts: string, lease: AnswerLease, wait: BusDelay) => BusQueued
  failTask: (db: DatabaseSync, cards: BusCardTransitions, ts: string, lease: AnswerLease, failure: BusFailure, silentMs: number, context?: BusEventDraft[]) => BusAfterFailure
  releaseTask: (db: DatabaseSync, cards: BusCardTransitions, ts: string, lease: AnswerLease, reason: string, context?: BusEventDraft[], tree?: BusCarriedTree) => void
  supersedeLease: (db: DatabaseSync, cards: BusCardTransitions, ts: string, lease: AnswerLease, context?: BusEventDraft[]) => BusAfterFailure
  cutByRestart: (db: DatabaseSync, lease: AnswerLease) => boolean
  isStaleLease: (error: unknown) => boolean
  restartCut: string
}

export interface AnswerWaitBus {
  inTransaction: <T>(db: DatabaseSync, work: () => T) => T
  openOwnerWait: (db: DatabaseSync, closedWaits: readonly string[], ts: string, actor: string, ask: AnswerWaitAsk) => string
  liftHeldAtOpen: (db: DatabaseSync, ask: Pick<AnswerWaitAsk, 'lift' | 'pr'>) => WaitLiftKind | null
  slicesOf: (db: DatabaseSync) => AnswerSlices
  unmergedDependenciesOf: (db: DatabaseSync, mergedCards: readonly number[], cardId: number) => number[]
  treeCarrierQueue: string
}

export type DowngradeWaitOpen = 'downgrade_wait_open'

export interface AnswerRoundBus extends AnswerSourceBus, AnswerTaskBus, AnswerWaitBus {
  answers: (db: DatabaseSync) => AnswerReadings
  answerOnAnOldCardBody: (db: DatabaseSync, task: { taskKey: string, cardId: number }) => boolean
  latestAnswerOf: (db: DatabaseSync, cardId: number) => AnswerTaskRow | null
  latestReleaseOf: (db: DatabaseSync, cardId: number) => { id: number, request: number | null } | null
  latestWidenStopOf: (db: DatabaseSync, cardId: number) => { id: number, detail: unknown, widen: string[] } | null
  supersededAnswerWithinItsLease: (db: DatabaseSync, cardId: number, ts: string) => boolean
  downgradeWaitOpen: DowngradeWaitOpen
  reviewRounds: number
  failuresToStop: number
}

export interface AnswerRoundCards extends BusCardTransitions {
  bus: AnswerRoundBus
  busOf: (db: DatabaseSync) => HoldBus
}

export interface AnswerShard {
  id: string
  by: string
  scope: string
  until: string
}

export interface AnswerRoundParts {
  cards: AnswerRoundCards
  decisionsShardAt: (db: DatabaseSync, now: Date) => AnswerShard | null
}

export interface AnswerBusFile {
  open: (busPath: string) => DatabaseSync
}

export interface AnswerDecision {
  decisionId: number
  text: string
  cards: readonly number[]
}

export interface AnswerDecisionReads {
  decisionsInForceAt: (db: DatabaseSync, now: Date) => readonly AnswerDecision[]
  cardDecisionLines: (db: DatabaseSync, cardId: number, now: Date) => string[]
  decisionRecordedAfter: (db: DatabaseSync, decisionId: number, eventId: number) => boolean
}

export interface AnswerReadPort extends AnswerSourceBus, AnswerWaitBus, AnswerDecisionReads {}

export interface AnswerPullReads {
  pullRequestsOf: (cardId: number) => PrRow[]
  headOf: (pr: number) => string | null
}

export interface AnswerCardReads extends AnswerPullReads {
  events: (query: BusEventsQuery) => BusEventRow[]
  latest: (query: BusEventsQuery) => BusEventRow | null
  sessionsOf: (cardId: number) => string[]
}

export interface AnswerScopeReads extends AnswerCardReads {
  cards: () => CardReads
}

export interface AnswerReadings extends AnswerScopeReads {
  events: (query: AnswerEventsQuery) => BusEventRow[]
  latest: (query: AnswerEventsQuery) => BusEventRow | null
  slices: () => AnswerSlices
  pullRequestOf: (pr: number) => PrRow | null
  unmergedDependenciesOf: (cardId: number, mergedCards?: readonly number[]) => number[]
  failsOnlyWithMain: (pr: number, head: string) => boolean
  decisionOfKey: (key: unknown) => number | undefined
  decisionsInForceAt: (now: Date) => readonly AnswerDecision[]
  decisionLinesOf: (cardId: number, now: Date) => string[]
  decisionRecordedAfter: (decisionId: number, eventId: number) => boolean
  treeCarrierQueue: string
  inTransaction: <T>(work: () => T) => T
  append: (event: BusEventDraft) => boolean
  liftHeldAtOpen: (ask: Pick<AnswerWaitAsk, 'lift' | 'pr'>) => WaitLiftKind | null
  openOwnerWait: (ts: string, actor: string, ask: AnswerWaitAsk) => string
}

export interface LiftedWait {
  stop: number
  text: string
  answer: string
}

export interface AnswerRounds extends AnswerReadings {
  holds: () => HoldBus
  bodyOf: (cardId: number) => string | null
  pathsOutsideTheBodyOf: (cardId: number, named: string) => string[]
  decisionsShardAt: (now: Date) => AnswerShard | null
  onAnOldCardBody: (task: { taskKey: string, cardId: number }) => boolean
  answeredCauseOf: (task: AnsweredTask, now: Date) => AnsweredCause | null
  latestAnswerOf: (cardId: number) => AnswerTaskRow | null
  latestReleaseOf: (cardId: number) => { id: number, request: number | null } | null
  latestWidenStopOf: (cardId: number) => { id: number, detail: unknown, widen: string[] } | null
  supersededWithinItsLease: (cardId: number, ts: string) => boolean
  changesRecordedOn: (cardId: number, head: string | null) => boolean
  assertHeld: (lease: AnswerLease) => void
  isStaleLease: (error: unknown) => boolean
  cutByRestart: (lease: AnswerLease) => boolean
  completeTask: (ts: string, lease: AnswerLease, outcome: BusEventDraft[], dutyInTheSameCommit?: () => void) => void
  delayTask: (ts: string, lease: AnswerLease, wait: BusDelay) => void
  failTask: (ts: string, lease: AnswerLease, failure: BusFailure, silentMs: number, context?: BusEventDraft[]) => BusAfterFailure
  releaseTask: (ts: string, lease: AnswerLease, reason: string, context?: BusEventDraft[], tree?: BusCarriedTree) => void
  supersedeLease: (ts: string, lease: AnswerLease, context?: BusEventDraft[]) => BusAfterFailure
  recordGateRuns: (runs: readonly BusEventDraft[]) => void
  closeLiftedWaits: (ts: () => string, actor: string, cardId: number, lifted: LiftedWait) => string[]
  restartCut: string
  downgradeWaitOpen: DowngradeWaitOpen
  reviewRounds: number
  failuresToStop: number
}

export interface AnswerCandidate {
  pr: number | null
  card_id: number
  head: string | null
  action?: string
  stop?: number | null
  card_body?: unknown
}

export interface AnswerTask {
  queue: typeof ANSWER_QUEUE
  cardId: number
  pr?: number
  head?: string
  stop?: number
  cardBody?: string
  action?: string
  decision?: number
}

export interface BoundDecision {
  decisionId: number
  cards: readonly number[]
}

export interface AnswerRules {
  prs: (db: DatabaseSync) => readonly Omit<PrRow, 'auto_merge' | 'event_id'>[]
  mayRequeue: (db: DatabaseSync, ts: string, task: { queue: typeof ANSWER_QUEUE, pr: number | null, head: string | null }) => boolean
  decisionsAt: (db: DatabaseSync, ts: string) => readonly BoundDecision[]
  mergeDecided: (db: DatabaseSync, ts: string, pr: number | null, head: string | null) => number | null
  outOfRounds: (db: DatabaseSync, queue: typeof ANSWER_QUEUE, pr: number | null) => boolean
  reviewedUnderTheCardDecision: (db: DatabaseSync, ts: string) => (row: { card_id: number, pr: number | null }) => boolean
  mergedCards: (db: DatabaseSync) => readonly number[]
}

export type QuestionAnswered = (stop: string) => string

export interface AnswerSql {
  eventsWhere: EventsWhere
  latestEventIdWhere: (alias: string, condition: string) => string
  anOpenQuestion: (answered: QuestionAnswered) => string
  cardBodyShaOf: (card: string) => string
  latestTurnOf: (card: string) => string
  answerCardBodyOf: (row: { card_body?: unknown }) => string | undefined
  keyOf: (task: AnswerTask) => string
  aRerunDue: string
  heldByADependency: string
  launchStopKey: string
  mergeRefused: string
}

export interface AnswerCandidateBus extends AnswerSql, Pick<AnswerRoundBus, 'cardsOf' | 'slicesOf' | 'unmergedDependenciesOf'> {
  cardJournal: (db: DatabaseSync) => Pick<CardBus, 'events' | 'lastPer'>
  cardBodyShaOfCard: (db: DatabaseSync, cardId: number) => string | null
  dependencyUpdateDueOn: (db: DatabaseSync, mergedCards: readonly number[], head: { card: number, pr: number, head: string }) => boolean
  rowsOf: (db: DatabaseSync, query: string, mergedCards: readonly number[]) => AnswerCandidate[]
  openAnswers: (db: DatabaseSync, ts: string, rows: AnswerCandidate[], rules: AnswerRules) => AnswerTask[]
  tasksOfQueue: (db: DatabaseSync, queue: string) => CardBusTask[]
}

export interface CardSqlParts {
  cardBody: (card: string) => string
  latestTurn: (card: string) => string
  notAWindowCard: (card: string) => string
  downgradeWaitOpenOn: (card: string) => string
}

export interface Continuing {
  decisions: readonly BoundDecision[]
  sql: CardSqlParts
  pastTheLimit: (pr: number, head: string | null) => boolean
  cardBodyOf: (turn: { card_body: unknown }) => string | undefined
}

export type DecidedContinuer = (db: DatabaseSync, planned: readonly AnswerTask[], how: Continuing) => AnswerTask[]

export interface AnswerPort extends AnswerReadPort, Omit<AnswerCandidateBus, keyof AnswerReadPort> {
  rules: AnswerRules
  continuations: DecidedContinuer
  nobodyHolds: (db: DatabaseSync) => NobodyHoldsBus
}

export interface AnswerRepository extends AnswerReadings {
  journal: () => Pick<CardBus, 'events' | 'lastPer'>
  mergedCards: () => readonly number[]
  dependencyUpdateDueOn: (mergedCards: readonly number[], head: { card: number, pr: number, head: string }) => boolean
  bodyShaOf: (cardId: number) => string | null
  shiftCardBodyOf: (cardId: number, windowWho: string) => { card_body: unknown } | null
  candidatesOf: (query: string, mergedCards: readonly number[]) => AnswerCandidate[]
  openAnswers: (ts: string, rows: AnswerCandidate[]) => AnswerTask[]
  answerTasks: () => CardBusTask[]
  nobodyHolds: () => NobodyHoldsBus
  decisionsAt: (ts: string) => readonly BoundDecision[]
  outOfRounds: (pr: number) => boolean
  mergeDecided: (ts: string, pr: number, head: string | null) => number | null
  continued: (planned: readonly AnswerTask[], how: Continuing) => AnswerTask[]
}

export interface AnswerBinding {
  answers: (db: DatabaseSync) => AnswerRepository
}

function shiftCardBodyQuery(cardBodyShaOf: AnswerSql['cardBodyShaOf'], windowWho: string): string {
  return `SELECT ${notACardOf(windowWho)(':card')} AS shift, ${cardBodyShaOf(':card')} AS card_body`
}

export function answerPullReadsOf(db: DatabaseSync): AnswerPullReads {
  return { pullRequestsOf: cardId => prs.ofCard(db, cardId), headOf: pr => prs.headOf(db, pr) }
}

export function answerCardReadsOf(db: DatabaseSync, bus: BusContract): AnswerCardReads {
  return {
    ...answerPullReadsOf(db),
    events: query => bus.events(db, query),
    latest: query => bus.latest(db, query),
    sessionsOf: cardId => cardSessionsIn(bus, db, cardId),
  }
}

export function answerScopeReadsOf(db: DatabaseSync, bus: BusContract & Pick<AnswerSourceBus, 'cardsOf'>): AnswerScopeReads {
  return { ...answerCardReadsOf(db, bus), cards: () => bus.cardsOf(db) }
}

function failuresOf(event: BusEventRow | null): unknown[] {
  return event?.data?.ci === RED_CI && Array.isArray(event.data.failures) ? event.data.failures : []
}

function failsOnlyWithMain(db: DatabaseSync, port: Pick<AnswerSourceBus, 'latest'>, pr: number, head: string): boolean {
  const pull = prs.ofPr(db, pr)
  if (pull?.head !== head || pull.ci !== RED_CI)
    return false
  const failures = failuresOf(port.latest(db, { types: [PR_OBSERVED], pr, head }))
  const ofMain = new Set(failuresOf(port.latest(db, { types: [MAIN_SETTLED] })))
  return failures.length > 0 && failures.every(failure => ofMain.has(failure))
}

export function answerReadingsOf(db: DatabaseSync, port: AnswerReadPort): AnswerReadings {
  return {
    ...answerScopeReadsOf(db, port),
    events: query => port.events(db, query),
    latest: query => port.latest(db, query),
    slices: () => port.slicesOf(db),
    pullRequestOf: pr => prs.ofPr(db, pr),
    unmergedDependenciesOf: (cardId, mergedCards = prs.mergedCards(db)) => port.unmergedDependenciesOf(db, mergedCards, cardId),
    failsOnlyWithMain: (pr, head) => failsOnlyWithMain(db, port, pr, head),
    decisionOfKey: port.decisionOfKey,
    decisionsInForceAt: now => port.decisionsInForceAt(db, now),
    decisionLinesOf: (cardId, now) => port.cardDecisionLines(db, cardId, now),
    decisionRecordedAfter: (decisionId, eventId) => port.decisionRecordedAfter(db, decisionId, eventId),
    treeCarrierQueue: port.treeCarrierQueue,
    inTransaction: work => port.inTransaction(db, work),
    append: event => port.appendEvent(db, event),
    liftHeldAtOpen: ask => port.liftHeldAtOpen(db, ask),
    openOwnerWait: (ts, actor, ask) => port.openOwnerWait(db, port.cardsOf(db).closedWaitIds(), ts, actor, { ...ask, lift: ask.lift }),
  }
}

function closeLiftedWaits(answers: Pick<AnswerReadings, 'cards' | 'append'>, ts: () => string, actor: string, cardId: number, { stop, text, answer }: LiftedWait): string[] {
  const waits = answers.cards().openDecisionWaitsOfCard(cardId).filter(wait => wait.text === text)
  for (const wait of waits)
    answers.append({ ts: ts(), type: OWNER_WAIT_CLOSED, actor, cardId, pr: null, head: null, dedupeKey: `${OWNER_WAIT_CLOSED}:${wait.id}:widened-${stop}`, payload: { id: wait.id, answer }, legacy: false })
  return waits.map(wait => wait.id)
}

export function answerRoundsOf(db: DatabaseSync, { cards, decisionsShardAt }: AnswerRoundParts): AnswerRounds {
  const { bus } = cards
  const readings = bus.answers(db)
  return {
    ...readings,
    holds: () => cards.busOf(db),
    bodyOf: cardId => cardBodyText(db, cardId),
    pathsOutsideTheBodyOf: (cardId, named) => pathsOutsideTheBody(db, cardId, named),
    decisionsShardAt: now => decisionsShardAt(db, now),
    onAnOldCardBody: task => bus.answerOnAnOldCardBody(db, task),
    answeredCauseOf: (task, now) => answeredCauseOf(readings, task, now),
    latestAnswerOf: cardId => bus.latestAnswerOf(db, cardId),
    latestReleaseOf: cardId => bus.latestReleaseOf(db, cardId),
    latestWidenStopOf: cardId => bus.latestWidenStopOf(db, cardId),
    supersededWithinItsLease: (cardId, ts) => bus.supersededAnswerWithinItsLease(db, cardId, ts),
    changesRecordedOn: (cardId, head) => head !== null && readings.events({ types: [REVIEW_RECORDED], card: cardId, head, legacy: EITHER_JOURNAL }).some(review => review.data?.verdict === CHANGES_VERDICT),
    assertHeld: lease => bus.assertHeld(db, lease),
    isStaleLease: bus.isStaleLease,
    cutByRestart: lease => bus.cutByRestart(db, lease),
    completeTask: (ts, lease, outcome, dutyInTheSameCommit = () => {}) => bus.completeTask(db, cards, ts, lease, outcome, () => dutyInTheSameCommit()),
    delayTask: (ts, lease, wait) => void bus.delayTask(db, cards, ts, lease, wait),
    failTask: (ts, lease, failure, silentMs, context) => bus.failTask(db, cards, ts, lease, failure, silentMs, context),
    releaseTask: (ts, lease, reason, context, tree) => bus.releaseTask(db, cards, ts, lease, reason, context, tree),
    supersedeLease: (ts, lease, context) => bus.supersedeLease(db, cards, ts, lease, context),
    recordGateRuns: runs => runs.forEach(run => readings.append(run)),
    closeLiftedWaits: (ts, actor, cardId, lifted) => closeLiftedWaits(readings, ts, actor, cardId, lifted),
    restartCut: bus.restartCut,
    downgradeWaitOpen: bus.downgradeWaitOpen,
    reviewRounds: bus.reviewRounds,
    failuresToStop: bus.failuresToStop,
  }
}

export function answerRepositoryOf(db: DatabaseSync, port: AnswerPort): AnswerRepository {
  const { rules } = port
  return {
    ...answerReadingsOf(db, port),
    journal: () => port.cardJournal(db),
    mergedCards: () => rules.mergedCards(db),
    dependencyUpdateDueOn: (mergedCards, head) => port.dependencyUpdateDueOn(db, mergedCards, head),
    bodyShaOf: cardId => port.cardBodyShaOfCard(db, cardId),
    shiftCardBodyOf: (cardId, windowWho) => {
      const row = db.prepare(shiftCardBodyQuery(port.cardBodyShaOf, windowWho)).get({ card: cardId }) as { shift: number, card_body: unknown }
      return row.shift === 1 ? { card_body: row.card_body } : null
    },
    candidatesOf: (query, mergedCards) => port.rowsOf(db, query, mergedCards),
    openAnswers: (ts, rows) => port.openAnswers(db, ts, rows, rules),
    answerTasks: () => port.tasksOfQueue(db, ANSWER_QUEUE),
    nobodyHolds: () => port.nobodyHolds(db),
    decisionsAt: ts => rules.decisionsAt(db, ts),
    outOfRounds: pr => rules.outOfRounds(db, ANSWER_QUEUE, pr),
    mergeDecided: (ts, pr, head) => rules.mergeDecided(db, ts, pr, head),
    continued: (planned, how) => port.continuations(db, planned, how),
  }
}
