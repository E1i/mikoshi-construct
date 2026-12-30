import type { DatabaseSync } from 'node:sqlite'
import type { CardEvent } from '../../../src/card/grammar.js'
import type { WitnessField } from '../../../src/card/witness-fields.js'
import type { ClosedPr } from '../../ports/snapshot.js'
import type { HoldBus, QueueTaskRow } from '../card/card-hold.js'
import type { ByCard, CardBusEvent, CardBusEventsQuery, CardBusTask, CardEventReads, CardReads, EitherJournal } from '../card/card-reads.js'
import type { ShardPort, ShardRules, WitnessRecordRules } from '../decisions/rule-reads.js'
import type { EventType, PayloadKey } from '../events/events.js'
import type { StoredEvent, WaitLift } from '../events/stored-event.js'
import type { BusContract, BusEventDraft, BusWaitAsk } from '../ports/bus-contract.js'
import type { PrRow } from '../pr/pr-readings.js'
import type { AnswerCardReads, AnswerPullReads, AnswerScopeReads } from './answer-repository.js'
import type { LaunchBinding, LaunchReads, LaunchRepository } from './launch-repository.js'
import type { PullRequestRecords, PullRequestRecordsPort } from './pull-request-repository.js'
import { appendCardEvent, bodyNotFoldedYet, cardBodyText, laid } from '../card/card-bodies.js'
import { cardReadsOf } from '../card/card-reads.js'
import { CARD_SESSION_ENDED, CARD_STARTED, WINDOW_HEARTBEAT } from '../events/events.js'
import { recordMove, recordSuspension } from '../order/turn.js'
import { plans } from '../plan/plan-readings.js'
import * as prs from '../pr/pr-readings.js'
import { answerCardReadsOf, answerPullReadsOf, answerScopeReadsOf } from './answer-repository.js'
import { pullRequestRecordsOf } from './pull-request-repository.js'

export interface RequestEventsQuery extends CardBusEventsQuery {
  actorPrefix?: string
  present?: readonly string[]
  valid?: boolean
  withHead?: boolean
}

export interface RequestSliceRow<K extends string> {
  id: number
  pr: number | null
  head: string | null
  fields: { readonly [P in K]?: unknown }
}

export interface RequestSlices {
  where: (filter: { card?: number, from?: number }) => RequestSlices
  slice: <T extends EventType, K extends PayloadKey<T>>(type: T, fields: readonly K[]) => RequestSliceRow<K>[]
}

export interface ReviewedBodies {
  prBody: string
  cardBody: string | null
}

export interface RequestedTask {
  queue: 'answer' | 'launch' | 'merge' | 'review'
  cardId: number
  pr?: number
  head?: string
  generation?: string
  cardBody?: string
  prBody?: string
  decision?: number
  input?: ReviewedBodies
}

export type RequestedWait = BusWaitAsk & { request: number, lift: WaitLift }

export interface RequestTask extends CardBusTask {
  id: number
}

export interface OpenOwnerStop {
  id: number
  payload: string
}

export interface ArchivedCardEvents {
  state: string
  events: readonly CardBusEvent[]
}

export interface AnsweredKey {
  prefix: string
  suffix: string
}

export type BaseWitnessesOfCards = (witnesses: readonly { card: number, field: WitnessField }[], repository: string) => string | null

export type ClosedPathsOfCard = (cardId: number, writes: { touches: readonly string[], creates: readonly string[] }) => readonly string[]

export interface WindowRequestReads {
  holdsOf: (db: DatabaseSync) => HoldBus
  cardsOf: (db: DatabaseSync) => CardReads
  slicesOf: (db: DatabaseSync) => RequestSlices
  events: (db: DatabaseSync, query?: RequestEventsQuery) => CardBusEvent[]
  latest: (db: DatabaseSync, query: RequestEventsQuery) => CardBusEvent | null
  byId: (db: DatabaseSync, id: number) => CardBusEvent | null
  storedByKey: (db: DatabaseSync, dedupeKey: string) => StoredEvent | undefined
  unanswered: (db: DatabaseSync, type: string, answer: AnsweredKey) => CardBusEvent[]
  cardIdsInEvents: (db: DatabaseSync) => number[]
  archivedCardOf: (db: DatabaseSync, cardId: number) => ArchivedCardEvents | null
  tasksOfCard: (db: DatabaseSync, cardId: number) => RequestTask[]
  taskOf: (db: DatabaseSync, taskKey: string) => RequestTask | null
  cardBodyShaOfCard: (db: DatabaseSync, cardId: number) => string | null
  openOwnerStopOf: (db: DatabaseSync, cardId: number | null) => OpenOwnerStop | undefined
  reviewInputOf: (prBody: string | null, cardBody: string | null) => ReviewedBodies | undefined
  cardTree: (env: NodeJS.ProcessEnv, busPath: string, card: string) => string
  latestAnswerOf: (db: DatabaseSync, cardId: number) => QueueTaskRow & { state: string } | null
  latestTurnIdOf: (db: DatabaseSync, cardId: number) => number | null
  unspentShardRows: ShardPort['unspentShardRows']
  queues: readonly string[]
  failuresToStop: number
  launch: LaunchReads & LaunchBinding
  windowActor: string
}

export interface RequestOwnerWaits {
  openOwnerWait: (db: DatabaseSync, ts: string, actor: string, wait: RequestedWait) => string
  closeOwnerWait: (db: DatabaseSync, ts: string, actor: string, id: string, answer: string, request: number) => boolean
}

export interface WindowRequestWrites {
  open: (busPath: string) => DatabaseSync
  inTransaction: <T>(db: DatabaseSync, work: () => T) => T
  appendEvent: (db: DatabaseSync, event: BusEventDraft) => boolean
  appendedAndReduced: (db: DatabaseSync, event: BusEventDraft) => boolean
  queueTask: (db: DatabaseSync, ts: string, task: RequestedTask) => boolean
  queueTaskWithin: (db: DatabaseSync, ts: string, task: RequestedTask) => boolean
  withdrawLaunchWithin: (db: DatabaseSync, ts: string, task: RequestTask, reason: string) => boolean
  ownerWaits: RequestOwnerWaits
  closedPrEvent: (db: DatabaseSync, ts: string, closed: ClosedPr) => BusEventDraft
  baseWitnesses: BaseWitnessesOfCards
  closedPaths: ClosedPathsOfCard
}

export interface RequestDecision {
  decisionId: number
  text: string
  cards: number[]
}

export interface RequestOwnerWords {
  decisionId: number
  words: string
  cards: readonly number[]
  written: boolean
}

export interface RequestShard {
  id: string
  by: string
  scope: string
  until: string
}

export interface RoundedTask {
  queue: string
  pr: number | null
  head: string | null
}

export interface CleanUpdateHeads {
  from: string
  to: string
}

export interface WindowRequestRules {
  reviewRounds: number
  decisionsInForceAt: (db: DatabaseSync, now: Date) => RequestDecision[]
  ownerWordsInForce: (db: DatabaseSync) => readonly RequestOwnerWords[]
  changesRoundsOf: (db: DatabaseSync, pr: number) => number
  cleanUpdatesOf: (db: DatabaseSync, pr: number) => CleanUpdateHeads[]
  observedHeadsOf: (db: DatabaseSync, pr: number) => string[]
  closedByRounds: (db: DatabaseSync, ts: string, task: RoundedTask) => boolean
  windowShardsAt: (db: DatabaseSync, now: Date) => RequestShard[]
  decisionsShardAt: (db: DatabaseSync, now: Date) => RequestShard | null
  witnessRecordsOf: (db: DatabaseSync) => WitnessRecordRules
}

export type WindowRequestPort = WindowRequestReads & WindowRequestWrites & BusContract & { rules: WindowRequestRules }

export interface SessionStartRepository {
  events: (query: CardBusEventsQuery) => CardBusEvent[]
  byId: (id: number) => CardBusEvent | null
  pullRequestsOf: (cardId: number) => PrRow[]
}

export interface SessionTurnRepository extends SessionStartRepository {
  latestTurnIdOf: (cardId: number) => number | null
}

export interface WindowRequestRepository extends AnswerPullReads, SessionTurnRepository {
  holds: () => HoldBus
  cards: () => CardReads
  slices: () => RequestSlices
  events: (query?: RequestEventsQuery) => CardBusEvent[]
  latest: (query: RequestEventsQuery) => CardBusEvent | null
  storedByKey: (dedupeKey: string) => StoredEvent | undefined
  unanswered: (type: string, answer: AnsweredKey) => CardBusEvent[]
  cardIdsInEvents: () => number[]
  archivedCardOf: (cardId: number) => ArchivedCardEvents | null
  archivedCards: () => readonly number[]
  tasksOfCard: (cardId: number) => RequestTask[]
  taskOf: (taskKey: string) => RequestTask | null
  cardBodyShaOfCard: (cardId: number) => string | null
  bodyOf: (cardId: number) => string | null
  bodyNotFoldedYet: (cardId: number) => boolean
  openOwnerStopOf: (cardId: number | null) => OpenOwnerStop | undefined
  reviewInputOf: WindowRequestReads['reviewInputOf']
  latestAnswerOf: (cardId: number) => QueueTaskRow & { state: string } | null
  answerScope: () => AnswerScopeReads
  launches: () => LaunchRepository
  linkedCardsOf: (plan: string) => number[]
  pullRequestOf: (pr: number) => PrRow | null
  openPullRequests: () => PrRow[]
  unspentShardRows: ShardRules['unspentShardRows']
  queues: readonly string[]
  failuresToStop: number
  windowActor: string
  inTransaction: <T>(work: () => T) => T
  appendEvent: (event: BusEventDraft) => boolean
  appendedAndReduced: (event: BusEventDraft) => boolean
  appendCardEvent: (actor: string, event: CardEvent) => boolean
  queueTask: (ts: string, task: RequestedTask) => boolean
  queueTaskWithin: (ts: string, task: RequestedTask) => boolean
  withdrawLaunchWithin: (ts: string, task: RequestTask, reason: string) => boolean
  openOwnerWait: (ts: string, actor: string, wait: RequestedWait) => string
  closeOwnerWait: (ts: string, actor: string, id: string, answer: string, request: number) => boolean
  closedPrEvent: (ts: string, closed: ClosedPr) => BusEventDraft
  recordMove: (ts: string, actor: string, request: number, pr: number, before: number | null) => boolean
  recordSuspension: (ts: string, actor: string, request: number, pair: readonly [number, number], area: string | null) => boolean
  baseWitnesses: BaseWitnessesOfCards
  closedPaths: ClosedPathsOfCard
  reviewRounds: number
  decisionsInForceAt: (now: Date) => RequestDecision[]
  ownerWordsInForce: () => readonly RequestOwnerWords[]
  changesRoundsOf: (pr: number) => number
  cleanUpdatesOf: (pr: number) => CleanUpdateHeads[]
  observedHeadsOf: (pr: number) => string[]
  closedByRounds: (ts: string, task: RoundedTask) => boolean
  windowShardsAt: (now: Date) => RequestShard[]
  decisionsShardAt: (now: Date) => RequestShard | null
  witnessRecords: () => WitnessRecordRules
}

export interface SessionEndPort {
  busCardReads: (db: DatabaseSync) => CardEventReads
  events: (db: DatabaseSync, query: CardBusEventsQuery) => CardBusEvent[]
  BY_CARD: ByCard
  lastPer: (db: DatabaseSync, key: ByCard, query: CardBusEventsQuery) => CardBusEvent[]
  appendEvent: (db: DatabaseSync, event: BusEventDraft) => boolean
}

export interface SessionEndRepository {
  cardStates: () => Map<number, string>
  lastStarts: () => CardBusEvent[]
  lastEnds: () => CardBusEvent[]
  beatsMentioning: (session: string) => CardBusEvent[]
  append: (event: BusEventDraft) => boolean
}

export type RequestToolsPort = Pick<WindowRequestReads, 'cardsOf' | 'cardTree'> & BusContract & PullRequestRecordsPort

export interface RequestToolRecords {
  pullRequests: PullRequestRecords
  cardReads: AnswerCardReads
  branchOf: (cardId: number) => string | null
  cardTree: WindowRequestReads['cardTree']
}

export const EITHER_JOURNAL: EitherJournal = 'either'

export function openOwnerStopOf(db: DatabaseSync, cardId: number | null, stopOfCard: string): OpenOwnerStop | undefined {
  return db.prepare(stopOfCard).get(cardId) as OpenOwnerStop | undefined
}

export function latestTurnIdOf(db: DatabaseSync, cardId: number, turnOf: (card: string) => string): number | null {
  return (db.prepare(`SELECT ${turnOf('?')} AS id`).get(cardId) as { id: number | null }).id
}

function requestReadsOf(db: DatabaseSync, port: WindowRequestPort) {
  return {
    ...answerPullReadsOf(db),
    holds: () => port.holdsOf(db),
    cards: () => port.cardsOf(db),
    slices: () => port.slicesOf(db),
    events: query => port.events(db, query),
    latest: query => port.latest(db, query),
    byId: id => port.byId(db, id),
    storedByKey: dedupeKey => port.storedByKey(db, dedupeKey),
    unanswered: (type, answer) => port.unanswered(db, type, answer),
    cardIdsInEvents: () => port.cardIdsInEvents(db),
    archivedCardOf: cardId => port.archivedCardOf(db, cardId),
    archivedCards: () => port.launch.archivedInState(db),
    tasksOfCard: cardId => port.tasksOfCard(db, cardId),
    taskOf: taskKey => port.taskOf(db, taskKey),
    cardBodyShaOfCard: cardId => port.cardBodyShaOfCard(db, cardId),
    bodyOf: cardId => cardBodyText(db, cardId),
    bodyNotFoldedYet: cardId => bodyNotFoldedYet(port, db, cardId),
    openOwnerStopOf: cardId => port.openOwnerStopOf(db, cardId),
    reviewInputOf: port.reviewInputOf,
    latestAnswerOf: cardId => port.latestAnswerOf(db, cardId),
    latestTurnIdOf: cardId => port.latestTurnIdOf(db, cardId),
    answerScope: () => answerScopeReadsOf(db, port),
    launches: () => port.launch.launches(db),
    linkedCardsOf: plan => plans.linkedCards(db, plan),
    pullRequestOf: pr => prs.ofPr(db, pr),
    openPullRequests: () => prs.open(db),
    unspentShardRows: (cardId, pr) => port.unspentShardRows(db, cardId, pr),
    queues: port.queues,
    failuresToStop: port.failuresToStop,
    windowActor: port.windowActor,
  } satisfies Partial<WindowRequestRepository>
}

function requestWritesOf(db: DatabaseSync, port: WindowRequestPort) {
  return {
    inTransaction: work => port.inTransaction(db, work),
    appendEvent: event => port.appendEvent(db, event),
    appendedAndReduced: event => port.appendedAndReduced(db, event),
    appendCardEvent: (actor, event) => appendCardEvent(port, db, actor, laid(db, event)),
    queueTask: (ts, task) => port.queueTask(db, ts, task),
    queueTaskWithin: (ts, task) => port.queueTaskWithin(db, ts, task),
    withdrawLaunchWithin: (ts, task, reason) => port.withdrawLaunchWithin(db, ts, task, reason),
    openOwnerWait: (ts, actor, wait) => port.ownerWaits.openOwnerWait(db, ts, actor, { ...wait, lift: wait.lift }),
    closeOwnerWait: (ts, actor, id, answer, request) => port.ownerWaits.closeOwnerWait(db, ts, actor, id, answer, request),
    closedPrEvent: (ts, closed) => port.closedPrEvent(db, ts, closed),
    recordMove: (ts, actor, request, pr, before) => recordMove(port, db, ts, actor, request, pr, before),
    recordSuspension: (ts, actor, request, pair, area) => recordSuspension(port, db, ts, actor, request, pair, area),
    baseWitnesses: port.baseWitnesses,
    closedPaths: port.closedPaths,
  } satisfies Partial<WindowRequestRepository>
}

function requestRulesOf(db: DatabaseSync, { rules }: WindowRequestPort) {
  return {
    reviewRounds: rules.reviewRounds,
    decisionsInForceAt: now => rules.decisionsInForceAt(db, now),
    ownerWordsInForce: () => rules.ownerWordsInForce(db),
    changesRoundsOf: pr => rules.changesRoundsOf(db, pr),
    cleanUpdatesOf: pr => rules.cleanUpdatesOf(db, pr),
    observedHeadsOf: pr => rules.observedHeadsOf(db, pr),
    closedByRounds: (ts, task) => rules.closedByRounds(db, ts, task),
    windowShardsAt: now => rules.windowShardsAt(db, now),
    decisionsShardAt: now => rules.decisionsShardAt(db, now),
    witnessRecords: () => rules.witnessRecordsOf(db),
  } satisfies Partial<WindowRequestRepository>
}

export function windowRequestRepositoryOf(db: DatabaseSync, port: WindowRequestPort): WindowRequestRepository {
  return { ...requestReadsOf(db, port), ...requestWritesOf(db, port), ...requestRulesOf(db, port) }
}

export function sessionEndRepositoryOf(db: DatabaseSync, port: SessionEndPort): SessionEndRepository {
  return {
    cardStates: () => cardReadsOf(db, port.busCardReads(db)).cardsWithAState(),
    lastStarts: () => port.lastPer(db, port.BY_CARD, { types: [CARD_STARTED], withCard: true }),
    lastEnds: () => port.lastPer(db, port.BY_CARD, { types: [CARD_SESSION_ENDED] }),
    beatsMentioning: session => port.events(db, { types: [WINDOW_HEARTBEAT], mentions: session }),
    append: event => port.appendEvent(db, event),
  }
}

export function requestToolRecordsOf(db: DatabaseSync, port: RequestToolsPort): RequestToolRecords {
  return {
    pullRequests: pullRequestRecordsOf(db, port),
    cardReads: answerCardReadsOf(db, port),
    branchOf: cardId => port.cardsOf(db).bodyLineOf(cardId)?.branch ?? null,
    cardTree: port.cardTree,
  }
}
