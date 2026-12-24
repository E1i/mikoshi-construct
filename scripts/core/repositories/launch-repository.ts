import type { DatabaseSync } from 'node:sqlite'
import type { BusContract, BusEventDraft, BusEventRow, BusEventsQuery } from '../bus-contract.js'
import type { DependencyReadings, DependencySources, Settled, UnsatisfiedDependencies } from '../card-automaton.js'
import type { HoldReads } from '../card-hold.js'
import type { ByCard, CardBusTask, CardBusTaskFilter, CardEventReads, CardReads, EitherJournal } from '../card-reads.js'
import type { EventType, PayloadKey } from '../events.js'
import type { PrRow } from '../pr-readings.js'
import { dependencyReadings, generationQueuedBy, unsatisfiedDependencies } from '../card-automaton.js'
import { bodyNotFoldedYet, cardBodyText, pathsOutsideTheBody } from '../card-bodies.js'
import { cardReadsOf } from '../card-reads.js'
import { OPEN_PLAN } from '../events.js'
import { busNameOfDb } from '../machine-sessions.js'
import { plans, releases } from '../plan-readings.js'
import * as prs from '../pr-readings.js'

export interface LaunchEventsQuery extends Omit<BusEventsQuery, 'legacy'> {
  head?: string
  since?: number
  keys?: readonly string[]
  withCard?: boolean
  legacy?: boolean | EitherJournal
}

export interface LaunchTask extends CardBusTask {
  id: number
}

export interface LaneAssignment {
  id: number
  lane: unknown
  reason: unknown
  after: string | null
}

export interface LaunchSliceRow<K extends string> {
  id: number
  card: number | null
  fields: { readonly [P in K]?: unknown }
}

export interface LaunchSlices {
  where: (filter: { card?: number | 'any', from?: number }) => LaunchSlices
  slice: <T extends EventType, K extends PayloadKey<T>>(type: T, fields: readonly K[], take?: 'all' | 'last' | 'last-per-card') => LaunchSliceRow<K>[]
}

export interface CursorFoldOf<S> {
  cursorOf: (db: DatabaseSync) => number
  of: (db: DatabaseSync) => S
}

export interface CursorFoldParts<S> {
  start: () => S
  advance: (db: DatabaseSync, state: S, after: number, through: number) => void
}

type EndedState = 'merged' | 'closed' | 'dropped'

export interface LaunchReads extends BusContract {
  BY_CARD: ByCard
  EITHER_JOURNAL: EitherJournal
  CursorFold: new <S>(projection: CursorFoldParts<S>) => CursorFoldOf<S>
  events: (db: DatabaseSync, query?: LaunchEventsQuery) => BusEventRow[]
  latest: (db: DatabaseSync, query: LaunchEventsQuery) => BusEventRow | null
  lastPer: (db: DatabaseSync, key: ByCard, query: LaunchEventsQuery) => BusEventRow[]
  slicesOf: (db: DatabaseSync) => LaunchSlices
  cardReads: (db: DatabaseSync) => CardEventReads & Pick<HoldReads, 'events' | 'tasksOfCard' | 'tasksOfQueue'>
  tasksOfCard: (db: DatabaseSync, cardId: number, filter?: CardBusTaskFilter) => LaunchTask[]
  tasksOfQueue: (db: DatabaseSync, queue: string) => LaunchTask[]
  allTasks: (db: DatabaseSync) => LaunchTask[]
  currentLane: (db: DatabaseSync, cardId: number) => string | null
  latestAssignment: (db: DatabaseSync, cardId: number) => LaneAssignment | undefined
  archivedInState: (db: DatabaseSync, state?: EndedState) => number[]
  legacyHistory: DependencySources['journal']
}

type GenerationOfKey = (key: string, task: { queue: 'launch', cardId: number, pr?: number, head?: string }) => string | undefined

export interface LaunchTaskWrites {
  STOPPED: string
  inTransaction: <T>(db: DatabaseSync, work: () => T) => T
  generationOfKey: GenerationOfKey
  appendedAndReduced: (db: DatabaseSync, event: BusEventDraft) => boolean
}

export interface LaunchDecision {
  decisionId: number
  text: string
}

export interface LaunchDecisionReads {
  inForceDecisions: (db: DatabaseSync) => readonly LaunchDecision[]
  decisionRecordedAfter: (db: DatabaseSync, decisionId: number, eventId: number) => boolean
}

export interface LaunchPort extends LaunchReads, LaunchTaskWrites, LaunchDecisionReads {}

export interface LaunchFold<S> {
  start: () => S
  advance: (launches: LaunchRepository, state: S, after: number, through: number) => void
}

export interface FoldedLaunches<S> {
  cursor: () => number
  state: () => S
}

export interface AssignedLane {
  id: number
  reason: unknown
  after: number[]
}

export type LaunchCardReads = Pick<CardReads, 'admittedBodyOf' | 'cardsWithAState' | 'closedWaitsOfCard' | 'openOwnerWaits' | 'openWaitPrsOf' | 'stateEventsOfCardsIn'>

export interface LaunchRepository {
  events: (query: LaunchEventsQuery) => BusEventRow[]
  latest: (query: LaunchEventsQuery) => BusEventRow | null
  lastPerCard: (query: LaunchEventsQuery) => BusEventRow[]
  slices: () => LaunchSlices
  fold: <S>(fold: LaunchFold<S>) => FoldedLaunches<S>
  append: (event: BusEventDraft) => boolean
  appendReduced: (event: BusEventDraft) => boolean
  inTransaction: <T>(work: () => T) => T
  cards: () => LaunchCardReads
  holds: () => HoldReads
  stoppedState: string
  generationOfKey: GenerationOfKey
  tasksOfQueue: (queue: string) => LaunchTask[]
  allTasks: () => LaunchTask[]
  currentLane: (cardId: number) => string | null
  assignedLane: (cardId: number) => AssignedLane | undefined
  archivedInState: (state?: EndedState) => number[]
  pullRequests: () => PrRow[]
  mergedCards: () => readonly number[]
  dependencyReadings: () => DependencyReadings
  unsatisfiedDependencies: () => UnsatisfiedDependencies
  generationQueuedBy: (generation: string, settled: Settled, cardId: number) => string
  bodyNotFoldedYet: (cardId: number) => boolean
  bodyText: (cardId: number) => string | null
  releaseOf: (cardId: number) => string | null
  planStateOf: (cardId: number) => string | null
  cardsOfOpenReleases: () => number[]
  inForceDecisions: () => readonly LaunchDecision[]
  decisionRecordedAfter: (decisionId: number, eventId: number) => boolean
  busName: () => string
}

export interface LaunchBinding {
  launches: (db: DatabaseSync) => LaunchRepository
}

const FOLDS_OF_THE_PORT = new WeakMap<LaunchPort, WeakMap<object, CursorFoldOf<unknown>>>()

function foldOnThePort<S>(port: LaunchPort, fold: LaunchFold<S>): CursorFoldOf<S> {
  const folds = FOLDS_OF_THE_PORT.get(port) ?? new WeakMap<object, CursorFoldOf<unknown>>()
  FOLDS_OF_THE_PORT.set(port, folds)
  const known = folds.get(fold) as CursorFoldOf<S> | undefined
  if (known !== undefined)
    return known
  const made = new port.CursorFold<S>({ start: fold.start, advance: (db, state, after, through) => fold.advance(launchRepositoryOf(db, port), state, after, through) })
  folds.set(fold, made)
  return made
}

function cardNumbers(after: string | null): number[] {
  const named = after === null ? [] : JSON.parse(after) as unknown
  return Array.isArray(named) ? named.filter(each => typeof each === 'number') : []
}

function assignedLaneOf(assignment: LaneAssignment | undefined): AssignedLane | undefined {
  return assignment === undefined ? undefined : { id: assignment.id, reason: assignment.reason, after: cardNumbers(assignment.after) }
}

export function launchRepositoryOf(db: DatabaseSync, port: LaunchPort): LaunchRepository {
  const cards = (): LaunchCardReads => cardReadsOf(db, port.cardReads(db))
  const readings = (): DependencyReadings => dependencyReadings(db, { pullRequests: prs.all, archivedInState: port.archivedInState, journal: port.legacyHistory })
  return {
    events: query => port.events(db, query),
    latest: query => port.latest(db, query),
    lastPerCard: query => port.lastPer(db, port.BY_CARD, query),
    slices: () => port.slicesOf(db),
    fold: (fold) => {
      const folded = foldOnThePort(port, fold)
      return { cursor: () => folded.cursorOf(db), state: () => folded.of(db) }
    },
    append: event => port.appendEvent(db, event),
    appendReduced: event => port.appendedAndReduced(db, event),
    inTransaction: work => port.inTransaction(db, work),
    cards,
    holds: () => ({ ...port.cardReads(db), closedWaitsOfCard: cards().closedWaitsOfCard, pathsOutsideTheBody: (cardId, named) => pathsOutsideTheBody(db, cardId, named) }),
    stoppedState: port.STOPPED,
    generationOfKey: port.generationOfKey,
    tasksOfQueue: queue => port.tasksOfQueue(db, queue),
    allTasks: () => port.allTasks(db),
    currentLane: cardId => port.currentLane(db, cardId),
    assignedLane: cardId => assignedLaneOf(port.latestAssignment(db, cardId)),
    archivedInState: state => port.archivedInState(db, state),
    pullRequests: () => prs.all(db),
    mergedCards: () => prs.mergedCards(db),
    dependencyReadings: readings,
    unsatisfiedDependencies: () => unsatisfiedDependencies(port, db, readings()),
    generationQueuedBy: (generation, settled, cardId) => generationQueuedBy(port, db, generation, settled, cardId),
    bodyNotFoldedYet: cardId => bodyNotFoldedYet(port, db, cardId),
    bodyText: cardId => cardBodyText(db, cardId),
    releaseOf: cardId => releases.ofCard(db, cardId),
    planStateOf: cardId => plans.ofCard(db, cardId)?.state ?? null,
    cardsOfOpenReleases: () => releases.ofPlansIn(db, OPEN_PLAN).map(member => member.card),
    inForceDecisions: () => port.inForceDecisions(db),
    decisionRecordedAfter: (decisionId, eventId) => port.decisionRecordedAfter(db, decisionId, eventId),
    busName: () => busNameOfDb(db),
  }
}
