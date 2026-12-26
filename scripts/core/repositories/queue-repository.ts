import type { DatabaseSync } from 'node:sqlite'
import type { BusBoundDecision, BusCandidate, BusCandidatePr, BusCandidateRules, BusContract, BusDerived, BusEventDraft, BusEventRow, BusEventsOf, BusEventsWhere, BusInTransaction, BusMayRequeue, BusOpenOwnerWait, BusQueuedTask, BusQueueName, BusQueueRow, BusQueueSource, BusReviewInput, BusReviewTaskRow, BusStoredTask } from '../bus-contract.js'
import type { HoldBus } from '../card-hold.js'
import type { CardBus, CardReads } from '../card-reads.js'
import type { LiftedWaitAsk } from './wait-repository.js'
import { EITHER_JOURNAL } from '../bus-contract.js'
import { CLOSED_CARD, DROPPED_CARD, endedSinceAdmitted } from '../card-automaton.js'
import { CARD_ADMITTED, CARD_CLOSED, CARD_DROPPED } from '../events.js'

export type QuestionAnswered = (stop: string) => string

export interface QueueStates {
  leased: string
  completed: string
  stopped: string
  superseded: string
  fault: string
}

export interface QueueWords {
  identityOfRow: (row: BusQueueRow) => BusQueuedTask
  keyOf: (task: BusQueuedTask) => string
  inPrOrder: <Pr extends { pr: number }>(prs: readonly Pr[]) => Pr[]
  onTheHead: (task: { pr: number | null, head: string | null }, pr: { pr: number, head: string | null }) => boolean
  reviewInputOf: (prBody: string | null, cardBody: unknown) => BusReviewInput | undefined
  supersededByTheHeadOrTheCardDecision: <Row extends { head_moved: unknown }>(rows: readonly Row[], decisions: readonly BusBoundDecision[], identityOf: (row: Row) => { queue: BusQueueName, cardId: number, decision?: number }) => Row[]
  states: QueueStates
  liveStates: readonly string[]
  underAPrBody: string
  failuresToStop: number
  downgradeWaitOpen: string
  launchStopKey: string
}

type QueueCardReads = Pick<CardReads, 'openWaitEventsByCard' | 'cardsAmong' | 'waitStatesAmong'>

export interface QueueBus extends QueueWords {
  events: BusEventsOf
  byId: (db: DatabaseSync, id: number) => BusEventRow | null
  latest: (db: DatabaseSync, query: BusEventsWhere) => BusEventRow | null
  appendEvent: BusContract['appendEvent']
  inTransaction: BusInTransaction
  openOwnerWait: BusOpenOwnerWait
  allTasks: (db: DatabaseSync) => BusStoredTask[]
  tasksOfQueue: (db: DatabaseSync, queue: string) => BusStoredTask[]
  cards: (db: DatabaseSync) => QueueCardReads
  reviewTasks: (db: DatabaseSync) => BusReviewTaskRow[]
  withTheCardBody: <Row extends { card_id: number }>(db: DatabaseSync, row: Row) => Row & { card_body: string | null }
  openCandidates: (db: DatabaseSync, ts: string, queue: BusQueueName, rows: BusCandidate[], rules: BusCandidateRules) => BusQueuedTask[]
  mergeCandidateRows: (db: DatabaseSync, prs: readonly BusCandidatePr[], mergedCards: readonly number[]) => BusCandidate[]
  closeCandidateRows: (db: DatabaseSync, prs: readonly BusCandidatePr[]) => BusCandidate[]
  answersOfAnOldCardBody: (db: DatabaseSync) => BusQueueRow[]
  deriveQueues: (db: DatabaseSync, ts: string, sources: readonly BusQueueSource[], mayRequeue: BusMayRequeue) => BusDerived
  supersedeTask: (db: DatabaseSync, ts: string, task: BusQueuedTask) => boolean
  withdrawTask: (db: DatabaseSync, ts: string, task: BusQueuedTask, reason?: string) => boolean
}

export interface QueueRules extends BusCandidateRules {
  queues: QueueBus
}

export type SkipsReview = (db: DatabaseSync, row: BusCandidate) => boolean

export interface ReviewRules extends QueueRules {
  fastLane?: SkipsReview
}

export type CardsSelected = (db: DatabaseSync, ts: string) => readonly (number | null)[]

export interface NodeCandidates {
  node: string
  selects: CardsSelected
}

export interface BoundNodeCandidates {
  node: string
  selects: (ts: string) => readonly (number | null)[]
}

export function nodeCandidatesOn(db: DatabaseSync, candidates: readonly NodeCandidates[]): BoundNodeCandidates[] {
  return candidates.map(({ node, selects }) => ({ node, selects: ts => selects(db, ts) }))
}

export interface QueuePr {
  pr: number
  card_id: number | null
  head: string | null
  state: string | null
  ci: string | null
  verdict_on_head: string | null
  body_sha: string | null
}

export interface MainsSinceMechanics {
  mechanics: string
  shas: ReadonlySet<string>
}

export interface QueuePrs {
  all: (db: DatabaseSync) => QueuePr[]
  ofPr: (db: DatabaseSync, pr: number) => QueuePr | null
  mainsSinceLastMechanics: (db: DatabaseSync) => MainsSinceMechanics | null
}

export type QueueCardBus = HoldBus & Pick<CardBus, 'standingStopOf'>

export interface QueuePort {
  queues: QueueBus
  prs: QueuePrs
  cardBus: (db: DatabaseSync) => QueueCardBus
}

export interface QueuePass extends QueuePort {
  sources: readonly BusQueueSource[]
  mayRequeue: BusMayRequeue
  decisionsAt: (db: DatabaseSync, ts: string) => readonly BusBoundDecision[]
  held: <T>(db: DatabaseSync, ts: string, work: () => T) => T
}

export interface ChainOnACard {
  card_id: number
  sha: string
  state: string
}

export interface ReviewReadings extends QueueWords {
  reviewTasks: () => BusReviewTaskRow[]
  withTheCardBody: <Row extends { card_id: number }>(row: Row) => Row & { card_body: string | null }
}

export interface CandidateRepository extends ReviewReadings {
  prs: () => readonly BusCandidatePr[]
  reviewedUnderTheCardDecision: (ts: string) => (row: { card_id: number, pr: number | null }) => boolean
  skipsReview: (row: BusCandidate) => boolean
  cardEnded: (cardId: number) => boolean
  mergeCandidateRows: (prs: readonly BusCandidatePr[]) => BusCandidate[]
  closeCandidateRows: (prs: readonly BusCandidatePr[]) => BusCandidate[]
  openCandidates: (ts: string, queue: BusQueueName, rows: BusCandidate[]) => BusQueuedTask[]
}

export interface QueueRepository extends ReviewReadings {
  events: (query?: BusEventsWhere) => BusEventRow[]
  byId: (id: number) => BusEventRow | null
  latest: (query: BusEventsWhere) => BusEventRow | null
  append: (event: BusEventDraft) => boolean
  inTransaction: <T>(work: () => T) => T
  openOwnerWait: (ts: string, actor: string, ask: LiftedWaitAsk) => string
  allTasks: () => BusStoredTask[]
  tasksOfQueue: (queue: string) => BusStoredTask[]
  answersOfAnOldCardBody: () => BusQueueRow[]
  supersedeTask: (ts: string, task: BusQueuedTask) => boolean
  withdrawTask: (ts: string, task: BusQueuedTask, reason?: string) => boolean
  cards: () => QueueCardReads
  cardBus: () => QueueCardBus
  prs: () => QueuePr[]
  prOf: (pr: number) => QueuePr | null
  mainsSinceLastMechanics: () => MainsSinceMechanics | null
  chains: () => ChainOnACard[]
  questionsUnder: (answered: QuestionAnswered) => (stop: number) => boolean
}

export type QueuesOf = (db: DatabaseSync) => QueueRepository

export type CandidatesOf = (db: DatabaseSync) => CandidateRepository

export interface QueuePassRepository extends QueueRepository {
  decisionsAt: (ts: string) => readonly BusBoundDecision[]
  held: <T>(ts: string, work: () => T) => T
  deriveQueues: (ts: string) => BusDerived
}

const CHAINS = 'SELECT card_id, sha, state FROM chains ORDER BY dir'

function chainsOnCards(db: DatabaseSync): ChainOnACard[] {
  return (db.prepare(CHAINS).all() as unknown as ChainOnACard[]).map(({ card_id, sha, state }) => ({ card_id: Number(card_id), sha: String(sha), state }))
}

function questionsUnder(db: DatabaseSync, answered: QuestionAnswered): (stop: number) => boolean {
  const query = db.prepare(`SELECT ${answered('stop')} AS answered FROM (SELECT ? AS id) AS stop`)
  return stop => (query.get(stop) as { answered: number | null }).answered === 1
}

function reviewReadingsOf(db: DatabaseSync, bus: QueueBus): ReviewReadings {
  const { identityOfRow, keyOf, inPrOrder, onTheHead, reviewInputOf, supersededByTheHeadOrTheCardDecision, states, liveStates, underAPrBody, failuresToStop, downgradeWaitOpen, launchStopKey } = bus
  return {
    identityOfRow,
    keyOf,
    inPrOrder,
    onTheHead,
    reviewInputOf,
    supersededByTheHeadOrTheCardDecision,
    states,
    liveStates,
    underAPrBody,
    failuresToStop,
    downgradeWaitOpen,
    launchStopKey,
    reviewTasks: () => bus.reviewTasks(db),
    withTheCardBody: row => bus.withTheCardBody(db, row),
  }
}

const ENDED_STATES: ReadonlySet<string | null | undefined> = new Set([CLOSED_CARD, DROPPED_CARD])

function cardEnded(db: DatabaseSync, bus: QueueBus, card: number): boolean {
  return ENDED_STATES.has(bus.cards(db).cardsAmong([card]).get(card)?.state)
    || endedSinceAdmitted(bus.events(db, { types: [CARD_CLOSED, CARD_DROPPED], card, legacy: EITHER_JOURNAL }), bus.events(db, { types: [CARD_ADMITTED], card }))
}

export function candidateRepositoryOf(db: DatabaseSync, rules: ReviewRules): CandidateRepository {
  const bus = rules.queues
  return {
    ...reviewReadingsOf(db, bus),
    prs: () => rules.prs(db),
    reviewedUnderTheCardDecision: ts => rules.reviewedUnderTheCardDecision(db, ts),
    skipsReview: row => rules.fastLane?.(db, row) ?? false,
    cardEnded: cardId => cardEnded(db, bus, cardId),
    mergeCandidateRows: prs => bus.mergeCandidateRows(db, prs, rules.mergedCards(db)),
    closeCandidateRows: prs => bus.closeCandidateRows(db, prs),
    openCandidates: (ts, queue, rows) => bus.openCandidates(db, ts, queue, rows, rules),
  }
}

export function queueRepositoryOf(db: DatabaseSync, { queues, prs, cardBus }: QueuePort): QueueRepository {
  return {
    ...reviewReadingsOf(db, queues),
    events: query => queues.events(db, query),
    byId: id => queues.byId(db, id),
    latest: query => queues.latest(db, query),
    append: event => queues.appendEvent(db, event),
    inTransaction: work => queues.inTransaction(db, work),
    openOwnerWait: (ts, actor, ask) => queues.openOwnerWait(db, ts, actor, { ...ask, lift: ask.lift }),
    allTasks: () => queues.allTasks(db),
    tasksOfQueue: queue => queues.tasksOfQueue(db, queue),
    answersOfAnOldCardBody: () => queues.answersOfAnOldCardBody(db),
    supersedeTask: (ts, task) => queues.supersedeTask(db, ts, task),
    withdrawTask: (ts, task, reason) => queues.withdrawTask(db, ts, task, reason),
    cards: () => queues.cards(db),
    cardBus: () => cardBus(db),
    prs: () => prs.all(db),
    prOf: pr => prs.ofPr(db, pr),
    mainsSinceLastMechanics: () => prs.mainsSinceLastMechanics(db),
    chains: () => chainsOnCards(db),
    questionsUnder: answered => questionsUnder(db, answered),
  }
}

export function queuePassOf(db: DatabaseSync, pass: QueuePass): QueuePassRepository {
  return {
    ...queueRepositoryOf(db, pass),
    decisionsAt: ts => pass.decisionsAt(db, ts),
    held: (ts, work) => pass.held(db, ts, work),
    deriveQueues: ts => pass.queues.deriveQueues(db, ts, pass.sources, pass.mayRequeue),
  }
}
