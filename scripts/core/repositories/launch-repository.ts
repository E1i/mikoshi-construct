import type { DatabaseSync } from 'node:sqlite'
import type { DependencyReadings, DependencySources, Settled, UnsatisfiedDependencies } from '../card/card-automaton.js'
import type { AdmittedBody } from '../card/card-bodies.js'
import type { HoldReads } from '../card/card-hold.js'
import type { ByCard, CardBusTask, CardBusTaskFilter, CardEventReads, CardReads, EitherJournal } from '../card/card-reads.js'
import type { EventType, PayloadKey } from '../events/events.js'
import type { OwnerWaitNeed, WaitLift } from '../events/stored-event.js'
import type { OverlapDeclarations } from '../order/overlap.js'
import type { BusAfterFailure, BusCardTransitions, BusContract, BusEventDraft, BusEventRow, BusEventsQuery, BusFailure, BusIdentityReader, BusInstanceOf, BusLease, BusProcessIdentity } from '../ports/bus-contract.js'
import type { Question } from '../ports/question.js'
import type { PrRow } from '../pr/pr-readings.js'
import { dependencyReadings, generationQueuedBy, unsatisfiedDependencies } from '../card/card-automaton.js'
import { admittedBodies, admittedBodyText, bodyNotFoldedYet, cardBodyText, cardOfBranch, pathsOutsideTheBody } from '../card/card-bodies.js'
import { cardReadsOf } from '../card/card-reads.js'
import { CARD_CONTINUED, CARD_STARTED, CARD_STOPPED, CARD_WAITING, OPEN_PLAN, PR_OBSERVED, PR_OPENED, TASK_LEASED } from '../events/events.js'
import { plans, releases } from '../plan/plan-readings.js'
import * as prs from '../pr/pr-readings.js'
import { busNameOfDb } from '../quality/machine-sessions.js'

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

export type LaunchLease = BusLease<'launch'>

export interface ChildRun {
  actor: string
  taskKey: string
  kind: string
  tree: string | null
}

export interface ChildJournal {
  started: (run: ChildRun, pid: number) => boolean
  ended: (run: ChildRun, pid: number, exit: number | null, signal: string | null) => boolean
}

export interface StartedChild extends BusProcessIdentity {
  mode: 'child'
  kind: string
  taskKey: string
  tree: string | null
}

export interface EndedChild {
  pid: number
  taskKey: string
  exit: number | null
  signal: string | null
}

export interface LaunchWaitAsk {
  need: OwnerWaitNeed
  question: Question
  lift?: WaitLift
  command?: string
  card?: number
  decision?: string
}

export interface LaunchTaskWrites {
  LEASED: string
  STOPPED: string
  STALE_ADMISSION: 'stale_admission'
  StaleLease: new (why: string) => Error
  ChildLog: new (write: <T>(write: (db: DatabaseSync) => T) => T, identity: BusIdentityReader, clock?: () => Date, env?: NodeJS.ProcessEnv) => ChildJournal
  inTransaction: <T>(db: DatabaseSync, work: () => T) => T
  generationOfKey: GenerationOfKey
  replacingAdmission: (db: DatabaseSync, cardId: number, generation: string | undefined) => string | null
  appendedAndReduced: (db: DatabaseSync, event: BusEventDraft) => boolean
  appendTask: (db: DatabaseSync, event: BusEventDraft) => boolean
  assertHeld: (db: DatabaseSync, lease: LaunchLease) => void
  completeTask: (db: DatabaseSync, cards: BusCardTransitions, ts: string, lease: LaunchLease, outcome: BusEventDraft[], stillDue?: (db: DatabaseSync) => void) => void
  failTask: (db: DatabaseSync, cards: BusCardTransitions, ts: string, lease: LaunchLease, failure: BusFailure, silentMs: number, context?: BusEventDraft[]) => BusAfterFailure
  releaseTask: (db: DatabaseSync, cards: BusCardTransitions, ts: string, lease: LaunchLease, reason: string, context?: BusEventDraft[]) => void
  instanceOf: (env: NodeJS.ProcessEnv) => BusInstanceOf
  recordChildStarted: (db: DatabaseSync, ts: string, actor: string, child: BusInstanceOf & StartedChild) => boolean
  recordChildEnded: (db: DatabaseSync, ts: string, actor: string, ended: Pick<BusInstanceOf, 'instance'> & EndedChild) => boolean
  ownerWait: (db: DatabaseSync, ts: string, actor: string, ask: LaunchWaitAsk) => string
}

export interface LaunchDecision {
  decisionId: number
  text: string
}

export interface LaunchDecisionReads {
  inForceDecisions: (db: DatabaseSync) => readonly LaunchDecision[]
  decisionRecordedAfter: (db: DatabaseSync, decisionId: number, eventId: number) => boolean
}

export class LaunchMemory {
  private readonly folds = new WeakMap<object, CursorFoldOf<unknown>>()
  private declarationsRead: OverlapDeclarations | undefined

  constructor(private readonly readDeclarations: () => OverlapDeclarations) {}

  overlapDeclarations(): OverlapDeclarations {
    this.declarationsRead ??= this.readDeclarations()
    return this.declarationsRead
  }

  foldMadeOnce<S>(fold: LaunchFold<S>, make: () => CursorFoldOf<S>): CursorFoldOf<S> {
    const known = this.folds.get(fold) as CursorFoldOf<S> | undefined
    if (known !== undefined)
      return known
    const made = make()
    this.folds.set(fold, made)
    return made
  }
}

export interface LaunchPort extends LaunchReads, LaunchTaskWrites, LaunchDecisionReads {
  memory: LaunchMemory
}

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

export type LaunchCardReads = Pick<CardReads, 'admittedBodyOf' | 'cardsWithAState' | 'closedWaitsOfCard' | 'lastHeartbeat' | 'openOwnerWaits' | 'openWaitPrsOf' | 'stateEventsOfCardsIn'>

export type UnstartedLease = Pick<LaunchTask, 'task_key' | 'card_id' | 'lease_gen'> & { leased_at: string }

export interface LaunchRepository {
  events: (query: LaunchEventsQuery) => BusEventRow[]
  latest: (query: LaunchEventsQuery) => BusEventRow | null
  lastPerCard: (query: LaunchEventsQuery) => BusEventRow[]
  slices: () => LaunchSlices
  fold: <S>(fold: LaunchFold<S>) => FoldedLaunches<S>
  append: (event: BusEventDraft) => boolean
  appendReduced: (event: BusEventDraft) => boolean
  appendTask: (event: BusEventDraft) => boolean
  appendOnCard: (cards: BusCardTransitions, event: BusEventDraft) => boolean
  inTransaction: <T>(work: () => T) => T
  cards: () => LaunchCardReads
  holds: () => HoldReads
  stoppedState: string
  staleAdmission: LaunchTaskWrites['STALE_ADMISSION']
  generationOfKey: GenerationOfKey
  replacingAdmission: (cardId: number, generation: string | undefined) => string | null
  assertHeld: (lease: LaunchLease) => void
  isStaleLease: (error: unknown) => boolean
  completeTask: (cards: BusCardTransitions, ts: string, lease: LaunchLease, outcome: BusEventDraft[], noLongerDue: () => string | null) => void
  failTask: (cards: BusCardTransitions, ts: string, lease: LaunchLease, failure: BusFailure, silentMs: number, context?: BusEventDraft[]) => BusAfterFailure
  releaseTask: (cards: BusCardTransitions, ts: string, lease: LaunchLease, reason: string, context?: BusEventDraft[]) => void
  childJournal: (identity: BusIdentityReader, env: NodeJS.ProcessEnv) => ChildJournal
  recordChildStarted: (ts: string, actor: string, env: NodeJS.ProcessEnv, child: StartedChild) => boolean
  recordChildEnded: (ts: string, actor: string, env: NodeJS.ProcessEnv, ended: EndedChild) => boolean
  ownerWait: (ts: string, actor: string, ask: LaunchWaitAsk) => string
  taskOfCard: (cardId: number) => LaunchTask | undefined
  unstartedLeases: () => UnstartedLease[]
  stoppedSince: (cardId: number, since: number) => boolean
  pullRequestSince: (cardId: number, since: number) => boolean
  continuationsOf: (cardId: number, waitPrefix: string) => number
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
  admittedBodies: (cardId: number) => AdmittedBody[]
  admittedBodyText: (cardId: number) => string | null
  pathsOutsideTheBody: (cardId: number, named: string | readonly string[]) => string[]
  cardOfBranch: (branch: string) => number | null
  releaseOf: (cardId: number) => string | null
  planStateOf: (cardId: number) => string | null
  cardsOfOpenReleases: () => number[]
  inForceDecisions: () => readonly LaunchDecision[]
  decisionRecordedAfter: (decisionId: number, eventId: number) => boolean
  busName: () => string
  overlapDeclarations: () => OverlapDeclarations
}

export interface LaunchBinding {
  launches: (db: DatabaseSync) => LaunchRepository
}

export interface LaunchRules {
  COMPLETED: string
  LAUNCH_STOP_WITH_NO_PULL_REQUEST: string
  MACHINE_OVERLOADED: string
  machineOverloadedLine: (cardId: number, question: string, gate: string) => string
  timeoutUnderLoadOutside: (question: string, outsideTouches: (paths: readonly string[]) => readonly string[], gate: string) => boolean
}

export interface LaunchBus extends LaunchReads, LaunchTaskWrites, LaunchBinding, LaunchRules {
  openExisting: (busPath: string) => DatabaseSync
}

const SESSION_STARTS = [CARD_STARTED, CARD_CONTINUED]
const PULL_REQUEST_SEEN = [PR_OPENED, PR_OBSERVED]

function foldOnThePort<S>(port: LaunchPort, fold: LaunchFold<S>): CursorFoldOf<S> {
  return port.memory.foldMadeOnce(fold, () => new port.CursorFold<S>({ start: fold.start, advance: (db, state, after, through) => fold.advance(launchRepositoryOf(db, port), state, after, through) }))
}

function cardNumbers(after: string | null): number[] {
  const named = after === null ? [] : JSON.parse(after) as unknown
  return Array.isArray(named) ? named.filter(each => typeof each === 'number') : []
}

function assignedLaneOf(assignment: LaneAssignment | undefined): AssignedLane | undefined {
  return assignment === undefined ? undefined : { id: assignment.id, reason: assignment.reason, after: cardNumbers(assignment.after) }
}

function anyEvent(db: DatabaseSync, port: LaunchReads, query: LaunchEventsQuery): boolean {
  return port.events(db, { ...query, limit: 1 }).length > 0
}

function unstartedLeases(db: DatabaseSync, port: LaunchPort): UnstartedLease[] {
  return port.tasksOfQueue(db, 'launch').filter(task => task.state === port.LEASED).sort((a, b) => a.id - b.id).flatMap((task) => {
    const leased = port.events(db, { keys: [`${TASK_LEASED}:${task.task_key}:${task.lease_gen}`], legacy: port.EITHER_JOURNAL })[0]
    return leased === undefined || anyEvent(db, port, { card: task.card_id, since: leased.id, types: SESSION_STARTS }) ? [] : [{ task_key: task.task_key, card_id: task.card_id, lease_gen: task.lease_gen, leased_at: leased.ts }]
  })
}

function continuationsOf(db: DatabaseSync, port: LaunchReads, cardId: number, waitPrefix: string): number {
  const lastStart = port.latest(db, { card: cardId, types: [CARD_STARTED] })?.id ?? 0
  const waits = new Set(port.events(db, { card: cardId, types: [CARD_WAITING], legacy: port.EITHER_JOURNAL }).map(wait => wait.dedupe_key))
  return port.events(db, { card: cardId, types: [CARD_CONTINUED], since: lastStart }).filter(continued => !waits.has(`${waitPrefix}${continued.dedupe_key.slice(CARD_CONTINUED.length + 1)}`)).length
}

function stillDueOr(port: LaunchTaskWrites, noLongerDue: () => string | null): () => void {
  return () => {
    const why = noLongerDue()
    if (why !== null)
      throw new port.StaleLease(why)
  }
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
    appendTask: event => port.appendTask(db, event),
    appendOnCard: (transitions, event) => transitions.appendedOnCard(db, event),
    inTransaction: work => port.inTransaction(db, work),
    cards,
    holds: () => ({ ...port.cardReads(db), closedWaitsOfCard: cards().closedWaitsOfCard, pathsOutsideTheBody: (cardId, named) => pathsOutsideTheBody(db, cardId, named) }),
    stoppedState: port.STOPPED,
    staleAdmission: port.STALE_ADMISSION,
    generationOfKey: port.generationOfKey,
    replacingAdmission: (cardId, generation) => port.replacingAdmission(db, cardId, generation),
    assertHeld: lease => port.assertHeld(db, lease),
    isStaleLease: error => error instanceof port.StaleLease,
    completeTask: (transitions, ts, lease, outcome, noLongerDue) => port.completeTask(db, transitions, ts, lease, outcome, stillDueOr(port, noLongerDue)),
    failTask: (transitions, ts, lease, failure, silentMs, context) => port.failTask(db, transitions, ts, lease, failure, silentMs, context),
    releaseTask: (transitions, ts, lease, reason, context) => port.releaseTask(db, transitions, ts, lease, reason, context),
    childJournal: (identity, env) => new port.ChildLog(write => write(db), identity, () => new Date(), env),
    recordChildStarted: (ts, actor, env, child) => port.recordChildStarted(db, ts, actor, { ...child, ...port.instanceOf(env) }),
    recordChildEnded: (ts, actor, env, ended) => port.recordChildEnded(db, ts, actor, { ...ended, instance: port.instanceOf(env).instance }),
    ownerWait: (ts, actor, ask) => port.ownerWait(db, ts, actor, ask),
    taskOfCard: cardId => port.tasksOfCard(db, cardId, { queue: 'launch' }).sort((a, b) => b.id - a.id)[0],
    unstartedLeases: () => unstartedLeases(db, port),
    stoppedSince: (cardId, since) => anyEvent(db, port, { card: cardId, since, types: [CARD_STOPPED] }),
    pullRequestSince: (cardId, since) => anyEvent(db, port, { card: cardId, since, types: PULL_REQUEST_SEEN, legacy: port.EITHER_JOURNAL }),
    continuationsOf: (cardId, waitPrefix) => continuationsOf(db, port, cardId, waitPrefix),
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
    admittedBodies: cardId => admittedBodies(port, db, cardId),
    admittedBodyText: cardId => admittedBodyText(port, db, cardId),
    pathsOutsideTheBody: (cardId, named) => pathsOutsideTheBody(db, cardId, named),
    cardOfBranch: branch => cardOfBranch(db, branch),
    releaseOf: cardId => releases.ofCard(db, cardId),
    planStateOf: cardId => plans.ofCard(db, cardId)?.state ?? null,
    cardsOfOpenReleases: () => releases.ofPlansIn(db, OPEN_PLAN).map(member => member.card),
    inForceDecisions: () => port.inForceDecisions(db),
    decisionRecordedAfter: (decisionId, eventId) => port.decisionRecordedAfter(db, decisionId, eventId),
    busName: () => busNameOfDb(db),
    overlapDeclarations: () => port.memory.overlapDeclarations(),
  }
}
