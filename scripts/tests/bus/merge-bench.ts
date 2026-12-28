import type { OnAConnection } from '../../core/card/card-wait-rows.js'
import type { InboxLine } from '../../core/decisions/inbox.js'
import type { EventType } from '../../core/events/events.js'
import type { Fold, StoredEvent } from '../../core/events/stored-event.js'
import type { OverlapDeclarations } from '../../core/order/overlap.js'
import type { BusQueueSource } from '../../core/ports/bus-contract.js'
import type { DecisionPort, DecisionRepository } from '../../core/repositories/decision-repository.js'
import type { RoundJournal, StalledRoundCards, StalledRounds } from '../../core/repositories/round-repository.js'
import type { CardWaitParts, OwnerWaitParts } from '../../supervisor/card-waits.js'
import type { HoldingCardTransitions } from './answer-detection.js'
import type { FakeStoreProjections, Lease } from './bus-fake.js'
import type { MergeOutcome } from './merge-detection.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { blocksJsonOfLine } from '../../../src/card/grammar.js'
import { goalOf } from '../../../src/commands/board/goal.js'
import { appendedOnCard, cardFolds, cardLinkObserved, cardPrMerged, cardPrOpened, CARDS_PROJECTION, cardsAnswered, CLOSED_CARD, DROPPED_CARD, MERGED_CARD } from '../../core/card/card-automaton.js'
import { backfillPendingSliceParents, cardOfBranch, foldCardBody } from '../../core/card/card-bodies.js'
import { registerCardFunctions } from '../../core/card/card-functions.js'
import { cardReadsOf } from '../../core/card/card-reads.js'
import { foldsOver, waitRowsOf } from '../../core/card/card-wait-rows.js'
import { reviewsTheCardDecisionReopens } from '../../core/decisions/card-decisions.js'
import { amendLeavesTheWidenOfTheWaitUncoveredOn, CARD_BLOCKS, OWNER, ownerInboxOn, ownerQuestionAnsweredOn, runInboxOn } from '../../core/decisions/inbox.js'
import { CARD_PLANNED, CARD_UNPLANNED, CARD_VERIFIED, DECISION_EXPIRED, DECISION_RECORDED, DECISIONS_IMPORTED, DECISIONS_PROJECTED, PLAN_BACKFILLED, PLAN_CLOSED, PLAN_ITEM_ADDED, PLAN_ITEM_LINKED, PLAN_ITEM_REMOVED, PLAN_OPENED, PR_OBSERVED, PR_OPENED, REDUCED, REVIEW_RECORDED, SHARD_USED, SLICE_PARENTS_BACKFILLED } from '../../core/events/events.js'
import { payloadOf, Rejection } from '../../core/events/stored-event.js'
import { readDeclarations } from '../../core/layout/declarations.js'
import { overlapDeclarationsOf, overlaps } from '../../core/order/overlap.js'
import { orderEventsFrom, PrOrderTick } from '../../core/order/turn.js'
import { plans as planReadings } from '../../core/plan/plan-readings.js'
import { linkRefusalOn, openedPrOf, prFolds } from '../../core/pr/pr-folds.js'
import { mergedCards, ofPr as pullOf, all as pullRequests, ofCard as pullsOfCard } from '../../core/pr/pr-readings.js'
import { MUTATION_FOLDS } from '../../core/quality/mutation-rows.js'
import { decisionRepositoryOf } from '../../core/repositories/decision-repository.js'
import { planRepositoryOf } from '../../core/repositories/plan-repository.js'
import { roundJournalOf, stalledRoundsOf } from '../../core/repositories/round-repository.js'
import { windowBoardRepositoryOf } from '../../core/repositories/window-board-repository.js'
import { TICK_MS } from '../../core/session/cadence.js'
import { CHAINS_PROJECTION } from '../../core/session/chain.js'
import { rolesProjection } from '../../core/session/roles.js'
import { DECISION_FOLDS } from '../../policy/decisions/index.js'
import { answersOfTheDecisions } from '../../policy/decisions/wait-folds.js'
import { RECUT_ACTOR } from '../../policy/round-limit-decision.js'
import { isFullSha, prOf } from '../../ports/identifier-shapes.js'
import { MAIN_FILES_CAP } from '../../ports/snapshot.js'
import { CARD_WAIT_FOLDS, closeTheWaitsOfAClosedPr, closeWaitsOfAnEndedCardOn, OWNER_WAIT_FOLDS, windowDecisionOfTheCard } from '../../supervisor/card-waits.js'
import { causeGoneSource, derivedQueues, downgradeParkedSource, dueAgainSource, noCardTreeSource, restartSource, settleSource, stopNoLongerHoldsSource } from '../../supervisor/derive-queues.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { foldPlanEvent } from '../../window/plan-folds.js'
import { releasingTakeoverOnPush } from '../../window/takeover-push-release.js'
import { ANSWER_BUS, ANSWER_QUEUE_SOURCE } from './answer-detection.js'
import { busOnFakeStore, closeOpenWaitsOfCardOnFakeStore, decisionRequestsOnFakeStore, FAKE_OWNER_QUESTION_ANSWERED, FAKE_REVIEW_ROUNDS, latestStoredEvent, LEASE_MS, leaseHolderReadsOnFakeStore, registerFakeQueueFunctions, slicesOnFakeStore, taskFoldsOnFakeStore } from './bus-fake.js'
import { Clock, FakeGitHub, sha } from './github-fake.js'
import { LAUNCH_SOURCE } from './launch-detection.js'
import { candidatesOnTheFake, cardBusOnTheFake, contract, decisionReadsOnTheCard, detectMerge, journalOf, MERGE_SOURCE, mergeCandidatesOf, mergeExecutorOf, queuePassOnTheFake, QUEUES, queuesOnTheFake } from './merge-detection.js'
import { benchNetWatch } from './net-watch-bench.js'
import { detectReview, reviewCandidatesOf } from './review-detection.js'
import { activeWindowShards } from './rules-on.js'
import { UPDATE_SOURCE, updateCandidatesOf } from './update-detection.js'
import { WITNESS_SOURCE } from './witness-detection.js'

export { LAUNCH_BUS } from './launch-detection.js'
export { BUS_CONTRACT, cardBusOnTheFake } from './merge-detection.js'

const { appendEvent, leaseNext, openBus, reduce } = busOnFakeStore(DatabaseSync, Rejection)
const { events: eventsIn } = decisionRequestsOnFakeStore(Rejection)
export const WINDOW_BOARD_PARTS = { cardsOf: cardBusOnTheFake, repositoryOf: windowBoardRepositoryOf, goalOf, windowShardsOf: activeWindowShards }
const slicesOf = slicesOnFakeStore(Rejection)
const MERGED = 'merged'

export function cardTransitionsOnTheFake(): HoldingCardTransitions & StalledRoundCards & { busOf: typeof cardBusOnTheFake } {
  return { bus: ANSWER_BUS, appendedOnCard: (db, event) => appendedOnCard(contract, db, event), busOf: cardBusOnTheFake }
}

export function stalledRoundsOnTheFake(db: DatabaseSync): StalledRounds {
  return stalledRoundsOf(db, cardTransitionsOnTheFake())
}

const ROUND_PORT = leaseHolderReadsOnFakeStore(Rejection)

export function roundsOnTheFake(db: DatabaseSync): RoundJournal {
  return roundJournalOf(db, ROUND_PORT)
}

function mergedAt(db: DatabaseSync, cardId: number): number[] {
  return pullsOfCard(db, cardId).filter(row => row.state === MERGED).map(row => row.event_id)
}

function registerBusFunctions(db: DatabaseSync): void {
  registerCardFunctions(db, CARD_BLOCKS, blocksJsonOfLine)
  registerFakeQueueFunctions(Rejection, db, mergedCards)
  db.function(FAKE_OWNER_QUESTION_ANSWERED, stop => stop === null ? 0 : Number(ownerQuestionAnsweredOn(cardBusOnTheFake(db), Number(stop), cardId => mergedAt(db, cardId))))
}

export const RUN = '/shift/run-1'

export interface MergeBench {
  db: DatabaseSync
  busPath: string
  gitHub: FakeGitHub
  clock: Clock
  tick: () => void
  lease: (actor?: string) => Lease | null
  merge: (lease: Lease) => MergeOutcome
  issueShard: () => void
  close: () => void
}

type Intake = (db: DatabaseSync, clock: Clock) => () => void

type LiveNodes = (bench: Pick<MergeBench, 'db' | 'gitHub' | 'clock'>) => void

const NO_NODES: LiveNodes = () => {}

function reviewAndMergeNodes(bench: Pick<MergeBench, 'db' | 'gitHub' | 'clock'>): void {
  detectReview(bench)
  detectMerge(bench)
}

export function liveBench(intake?: Intake): MergeBench {
  return mergeBench(intake, reviewAndMergeNodes)
}

export const BENCH_DECLARATIONS: OverlapDeclarations = overlapDeclarationsOf(readDeclarations())

export function benchOverlaps(pr: readonly string[], main: readonly string[]): boolean {
  return overlaps(pr, main, BENCH_DECLARATIONS)
}

export function benchOrderTick(db: DatabaseSync, clock: Clock): PrOrderTick {
  const events = orderEventsFrom((type, fields, after) => slicesOf(db).where({ from: after + 1 }).slice(type as EventType, fields as never))
  return new PrOrderTick(contract, db, events, () => clock.now().toISOString(), () => BENCH_DECLARATIONS, '', () => cardReadsOf(db, journalOf(db)).openOwnerWaits())
}

const PR_FIELDS = { isFullSha, prOf }
const PR_STATE = { stateOf: (db: DatabaseSync, pr: number) => pullOf(db, pr)?.state ?? null }
const PLAN_EVENTS = [PLAN_OPENED, PLAN_ITEM_ADDED, PLAN_ITEM_LINKED, PLAN_ITEM_REMOVED, PLAN_CLOSED, CARD_PLANNED, CARD_UNPLANNED, PLAN_BACKFILLED]
const ENDED_CARD_STATES: readonly (string | null)[] = [MERGED_CARD, CLOSED_CARD, DROPPED_CARD]
const NETWATCH_ACTOR = 'netwatch'

type Folds = Record<string, Fold>

const decisionReads: DecisionPort = {
  actorOf: (db, eventId) => contract.byId(db, eventId)?.actor ?? null,
  projectedBefore: (db, eventId) => eventsIn(db, { types: [DECISIONS_PROJECTED], legacy: 'either', limit: 1, ...(eventId === undefined ? {} : { before: eventId }) }).length > 0,
  expiredDecisionIds: (db, before) => eventsIn(db, { types: [DECISION_EXPIRED], legacy: 'either', before }).map(event => event.data?.decision_id),
  importedDecisionIds: db => eventsIn(db, { types: [DECISIONS_IMPORTED], legacy: 'either' }).flatMap(({ data }) => Array.isArray(data?.decisions) ? (data.decisions as { decision_id: unknown }[]).map(entry => entry.decision_id) : []),
  recordedByTheOwner: (db, query = {}) => eventsIn(db, { ...query, types: [DECISION_RECORDED] }).filter(event => event.actor === OWNER),
  plansInState: (db, state) => planReadings.inState(db, state).map(plan => plan.id),
  tsOf: (db, eventIds) => new Map(eventsIn(db, { ids: eventIds, legacy: 'either' }).map(event => [event.id, event.ts])),
  cardEnded: state => ENDED_CARD_STATES.includes(state),
  waitIdsAmong: (db, ids) => [...cardReadsOf(db, journalOf(db)).waitStatesAmong(ids).keys()],
  appendEvent,
  netwatch: NETWATCH_ACTOR,
  cardStates: db => new Map(cardReadsOf(db, journalOf(db)).cardsWithTheirLines().map(card => [card.id, card.state] as const)),
  reducePending: (db, projections) => void reduce(db, 'pending', projections),
}

const decisionsOnTheFake = (db: DatabaseSync): DecisionRepository => decisionRepositoryOf(db, decisionReads)

function followedBy(first: Folds, second: Folds): Folds {
  const joined = Object.entries(second).map(([type, fold]): [string, Fold] => [type, (db, event) => {
    first[type]?.(db, event)
    fold(db, event)
  }])
  return { ...first, ...Object.fromEntries(joined) }
}

function linkTheCardOfThePr(db: DatabaseSync, event: StoredEvent, pr: number, link: typeof cardLinkObserved): void {
  const bus = cardBusOnTheFake(db)
  const cardId = bus.prOf(pr)?.card_id ?? event.card_id
  if (cardId !== null)
    link(db, cardId, pr, linkRefusalOn(bus, cardId), event.id)
}

const cardLinkFolds: Folds = {
  [PR_OBSERVED]: (db, event) => {
    if (event.pr !== null)
      linkTheCardOfThePr(db, event, event.pr, cardLinkObserved)
  },
  [PR_OPENED]: (db, event) => linkTheCardOfThePr(db, event, openedPrOf(event, PR_FIELDS), (...link) => cardPrOpened(contract, ...link)),
}

function releaseTheCardsTheDecisionsAnswer(db: DatabaseSync, event: StoredEvent): void {
  for (const answer of answersOfTheDecisions(decisionsOnTheFake(db), event.id))
    cardsAnswered(contract, db, JSON.parse(answer.scope) as number[], answer.named, event.id, PR_STATE)
}

function closeWaitsOfAnEndedCard(db: DatabaseSync, cardId: number | null, eventId: number): void {
  closeWaitsOfAnEndedCardOn({
    cardStatesAmong: cardIds => cardReadsOf(db, journalOf(db)).cardStatesAmong(cardIds),
    closeOpenWaitsOfCard: (card, answer, closing) => closeOpenWaitsOfCardOnFakeStore(db, card, answer, closing),
  }, cardId, eventId)
}

export function projectionsOnTheFake(): FakeStoreProjections {
  const roles = rolesProjection(LEASE_MS)
  const tasks = { table: 'tasks', folds: taskFoldsOnFakeStore(Rejection) }
  const cards = cardFolds(contract, PR_STATE)
  const waitParts: OnAConnection<CardWaitParts> = db => ({
    waits: waitRowsOf(db),
    prRow: pr => pullOf(db, pr) ?? undefined,
    prsOfCard: cardId => pullsOfCard(db, cardId).map(row => row.pr),
    foldCard: event => cards[event.type]!(db, event),
    foldCardBody: event => foldCardBody(db, event),
    amendLeavesTheWidenOfTheWaitUncovered: (cardId, waitOpened, amend) => amendLeavesTheWidenOfTheWaitUncoveredOn(cardBusOnTheFake(db), cardId, waitOpened, amend),
    closeWaitsOfAnEndedCard: (cardId, eventId) => closeWaitsOfAnEndedCard(db, cardId, eventId),
  })
  const pulls = followedBy(prFolds({ transitions: { prMerged: cardPrMerged }, fields: PR_FIELDS, cardOfBranch, links: cardBusOnTheFake, closed: (db, event) => closeTheWaitsOfAClosedPr(waitParts(db), event) }), cardLinkFolds)
  const decisions = followedBy(foldsOver(DECISION_FOLDS, decisionsOnTheFake), { [DECISION_RECORDED]: releaseTheCardsTheDecisionsAnswer, [DECISIONS_IMPORTED]: releaseTheCardsTheDecisionsAnswer })
  const ownerWaitParts: OnAConnection<OwnerWaitParts> = db => ({
    waits: waitRowsOf(db),
    foldDecision: event => decisions[event.type]!(db, event),
    answersOfTheDecisions: eventId => answersOfTheDecisions(decisionsOnTheFake(db), eventId),
    closeWaitsOfAnEndedCard: (cardId, eventId) => closeWaitsOfAnEndedCard(db, cardId, eventId),
    eventsOf: query => eventsIn(db, query),
    latestIdOf: type => contract.latest(db, { types: [type] })?.id ?? null,
    endAfterTheWaitOpened: () => null,
    waitClosedBefore: () => false,
  })
  const waits = foldsOver(OWNER_WAIT_FOLDS, ownerWaitParts)
  const plans = Object.fromEntries(PLAN_EVENTS.map((type): [string, Fold] => [type, (db, event) => foldPlanEvent(planRepositoryOf(db, contract), event, { owner: OWNER, recut: RECUT_ACTOR, payloadOf })]))
  return {
    folds: [releasingTakeoverOnPush(pulls, [PR_OBSERVED, PR_OPENED], slicesOf, cardBusOnTheFake), tasks.folds, CHAINS_PROJECTION.folds, roles.folds, decisions, cards, waits, plans, foldsOver(CARD_WAIT_FOLDS, waitParts), MUTATION_FOLDS],
    incremental: [roles, tasks, CHAINS_PROJECTION, CARDS_PROJECTION],
  }
}

function reducedOnTheFake(db: DatabaseSync, ts: string): void {
  const before = reduce(db, 'pending', projectionsOnTheFake())
  const through = latestStoredEvent(db).id
  const after = reduce(db, 'pending', projectionsOnTheFake())
  appendEvent(db, { ts, type: REDUCED, actor: 'reducer', cardId: null, pr: null, head: null, dedupeKey: `${REDUCED}:${ts}`, payload: { through_event_id: through, applied: before.applied + after.applied, rejected: before.rejected + after.rejected }, legacy: false })
}

function benchBusTick(db: DatabaseSync, gitHub: FakeGitHub, clock: Clock): () => void {
  registerBusFunctions(db)
  const netWatch = benchNetWatch(db, gitHub.client, clock.now)
  return () => {
    if (netWatch.poll()?.kind !== 'ticked')
      return
    const ts = clock.now().toISOString()
    reducedOnTheFake(db, ts)
    queuesDerivedOnTheFake(db, ts)
  }
}

const questionAnswered = (stop: string): string => `(${FAKE_OWNER_QUESTION_ANSWERED}(${stop}.id) = 1)`

export function taskRowOnTheFake(db: DatabaseSync, key: string): { state: string, event_id: number } | undefined {
  return db.prepare('SELECT * FROM tasks WHERE task_key = ?').get(key) as { state: string, event_id: number } | undefined
}

const QUEUE_SOURCES: readonly BusQueueSource[] = [
  noCardTreeSource(queuesOnTheFake),
  WITNESS_SOURCE,
  MERGE_SOURCE,
  downgradeParkedSource(queuesOnTheFake),
  dueAgainSource(queuesOnTheFake, (db, ts) => [...mergeCandidatesOf(db, ts), ...updateCandidatesOf(db, ts)]),
  UPDATE_SOURCE,
  causeGoneSource(queuesOnTheFake, (db, ts) => reviewsTheCardDecisionReopens(decisionReadsOnTheCard(db, ts), reviewCandidatesOf(db, ts), QUEUES.keyOf, key => taskRowOnTheFake(db, key))),
  stopNoLongerHoldsSource(queuesOnTheFake, questionAnswered),
  settleSource(queuesOnTheFake),
  restartSource(queuesOnTheFake, candidatesOnTheFake),
  ANSWER_QUEUE_SOURCE,
  LAUNCH_SOURCE,
]

function queuesDerivedOnTheFake(db: DatabaseSync, ts: string): void {
  if (slicesOf(db).slice(SLICE_PARENTS_BACKFILLED, [], 'last').length === 0)
    backfillPendingSliceParents(contract, db, ts)
  derivedQueues(queuePassOnTheFake(db, QUEUE_SOURCES), ts)
}

export function mergeBench(intake: Intake = () => () => {}, liveNodes: LiveNodes = NO_NODES): MergeBench {
  const root = mkdtempSync(path.join(tmpdir(), 'bus-merge-'))
  const busPath = path.join(root, 'bus.db')
  const bench = benchOver({ root, busPath, db: openBus(busPath), gitHub: new FakeGitHub(), clock: new Clock() }, intake, liveNodes)
  bench.tick()
  return bench
}

export function forkOfALiveBench(bench: MergeBench): MergeBench {
  const root = mkdtempSync(path.join(tmpdir(), 'bus-fork-'))
  const busPath = path.join(root, 'bus.db')
  bench.db.prepare('VACUUM INTO ?').run(busPath)
  return benchOver({ root, busPath, db: openBus(busPath), gitHub: bench.gitHub.fork(), clock: new Clock(bench.clock.ms) }, () => () => {}, reviewAndMergeNodes)
}

interface BenchWorld extends Pick<MergeBench, 'busPath' | 'db' | 'gitHub' | 'clock'> {
  root: string
}

function benchOver({ root, busPath, db, gitHub, clock }: BenchWorld, intake: Intake, liveNodes: LiveNodes): MergeBench {
  const busTick = benchBusTick(db, gitHub, clock)
  const seed = intake(db, clock)
  const executor = mergeExecutorOf({ cards: cardTransitionsOnTheFake(), silentMs: SILENT_MS, db, gitHub: gitHub.client, put: gitHub.put, publish: gitHub.publish, clock: clock.now, run: RUN, overlaps: benchOverlaps, windowDecision: windowDecisionOfTheCard })
  const order = benchOrderTick(db, clock)
  const tick = (): void => {
    seed()
    busTick()
    order.step()
    liveNodes({ db, gitHub, clock })
    clock.advance(TICK_MS)
  }
  return {
    db,
    busPath,
    gitHub,
    clock,
    tick,
    lease: (actor = 'worker:merge:worker-1') => leaseNext(db, pullRequests(db), clock.now().toISOString(), 'merge', actor),
    merge: lease => executor.merge(lease),
    issueShard: () => {
      appendEvent(db, { ts: clock.now().toISOString(), type: SHARD_USED, actor: 'owner', cardId: null, pr: null, head: null, dedupeKey: `${SHARD_USED}:shard-1`, payload: { id: 'shard-1', run: RUN }, legacy: false })
    },
    close: () => {
      db.close()
      rmSync(root, { recursive: true, force: true })
    },
  }
}

const MAINS_PAST_EVERY_PR = ['5', '6', '7', '8', '9'].map(sha)

export function mainMovesPastEveryPr(bench: Pick<MergeBench, 'gitHub' | 'tick'>): string {
  const next = MAINS_PAST_EVERY_PR.find(main => main > bench.gitHub.main)!
  bench.gitHub.mainFiles[next] = Array.from({ length: MAIN_FILES_CAP }, (_, at) => `docs/moved/${next.slice(0, 1)}-${at}.md`)
  bench.gitHub.main = next
  bench.tick()
  return next
}

export function cardVerified(db: DatabaseSync, ts: string, cardId: number, pr: number, verification = 'run'): void {
  appendEvent(db, { ts, type: CARD_VERIFIED, actor: 'worker:task-close:window', cardId, pr, head: null, dedupeKey: `${CARD_VERIFIED}:${cardId}:${pr}:${verification}`, payload: { path: 'cheap', pr, verification }, legacy: false })
}

export function spendReviewRounds(bench: MergeBench, pr: number, head: string, cardId = pr + 100): void {
  for (let round = 1; round <= FAKE_REVIEW_ROUNDS; round += 1) {
    const reviewed = round === FAKE_REVIEW_ROUNDS ? head : sha(String(round))
    appendEvent(bench.db, { ts: bench.clock.now().toISOString(), type: REVIEW_RECORDED, actor: `worker:review:session-${round}`, cardId, pr, head: reviewed, dedupeKey: `${REVIEW_RECORDED}:round-${round}`, payload: { head: reviewed, verdict: 'changes', reviewer_session: `session-${round}`, findings: [] }, legacy: false })
  }
}

export function ownerInbox(db: DatabaseSync): InboxLine[] {
  return ownerInboxOn(cardBusOnTheFake(db), cardId => mergedAt(db, cardId))
}

export function runInbox(db: DatabaseSync, out: (line: string) => void): number {
  return runInboxOn(cardBusOnTheFake(db), cardId => mergedAt(db, cardId), out)
}

export function eventsOf(db: DatabaseSync, type: string): Record<string, unknown>[] {
  return db.prepare('SELECT payload FROM events WHERE type = ? ORDER BY id').all(type).map(row => JSON.parse(String(row.payload)) as Record<string, unknown>)
}

export function eventCount(db: DatabaseSync): number {
  return Number((db.prepare('SELECT count(*) AS n FROM events').get() as { n: number }).n)
}

export function taskState(db: DatabaseSync, key: string): { state: string, lease_gen: number, failures: number } {
  return db.prepare('SELECT state, lease_gen, failures FROM tasks WHERE task_key = ?').get(key) as { state: string, lease_gen: number, failures: number }
}
