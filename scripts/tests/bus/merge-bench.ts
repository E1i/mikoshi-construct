import type { BusCardVersion, BusContract, BusQueueSource } from '../../core/bus-contract.js'
import type { CardDecisionReads } from '../../core/card-decisions.js'
import type { CardBus } from '../../core/card-reads.js'
import type { EventType } from '../../core/events.js'
import type { InboxLine } from '../../core/inbox.js'
import type { OverlapDeclarations } from '../../core/order/overlap.js'
import type { Fold, StoredEvent } from '../../core/stored-event.js'
import type { AnswerParts } from '../../nodes/answer/answer-candidates.js'
import type { MergeRules } from '../../nodes/merge/merge-candidates.js'
import type { MergeOutcome } from '../../nodes/merge/merge-executor.js'
import type { UpdateBus } from '../../nodes/update/update-candidates.js'
import type { DecisionEventReads } from '../../policy/decisions/index.js'
import type { CardWaitParts } from '../../supervisor/card-waits.js'
import type { QueueRules } from '../../supervisor/derive-queues.js'
import type { FakeStoreProjections, Lease } from './bus-fake.js'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { registerCardFunctions } from '../../../src/card/grammar.js'
import { PRIORITIES, WINDOW_WHO } from '../../../src/card/parking.js'
import { witnessesOf } from '../../../src/card/witness-fields.js'
import { readAttachRecord } from '../../../src/commands/attach/record.js'
import { TICK_MS } from '../../core/cadence.js'
import { appendedOnCard, cardFolds, cardLinkObserved, cardPrMerged, cardPrOpened, CARDS_PROJECTION, cardsAnswered, CLOSED_CARD, DROPPED_CARD, MERGED_CARD } from '../../core/card-automaton.js'
import { backfillPendingSliceParents, cardOfBranch, pathsOutsideTheBody } from '../../core/card-bodies.js'
import { cardDecisionReads, reviewedUnderTheCardDecision, reviewsTheCardDecisionReopens, withDecidedContinuations } from '../../core/card-decisions.js'
import { cardReadsOf } from '../../core/card-reads.js'
import { CHAINS_PROJECTION } from '../../core/chain.js'
import { readDeclarations } from '../../core/declarations.js'
import { messageOf } from '../../core/errors.js'
import { CARD_PLANNED, CARD_UNPLANNED, CARD_VERIFIED, DECISION_EXPIRED, DECISION_RECORDED, DECISIONS_IMPORTED, DECISIONS_PROJECTED, PLAN_BACKFILLED, PLAN_CLOSED, PLAN_ITEM_ADDED, PLAN_ITEM_LINKED, PLAN_ITEM_REMOVED, PLAN_OPENED, PR_OBSERVED, PR_OPENED, REDUCED, REVIEW_RECORDED, SHARD_USED, SLICE_PARENTS_BACKFILLED, writtenBeforeHistoryEnds } from '../../core/events.js'
import { amendLeavesTheWidenOfTheWaitUncoveredOn, CARD_BLOCKS, OWNER, ownerInboxOn, ownerQuestionAnsweredOn, runInboxOn } from '../../core/inbox.js'
import { overlapDeclarationsOf, overlaps } from '../../core/order/overlap.js'
import { orderEventsFrom, PrOrderTick } from '../../core/order/turn.js'
import { ownerWaitCommand } from '../../core/owner-commands.js'
import { linkRefusalOn, openedPrOf, prFolds } from '../../core/pr-folds.js'
import { mainsSinceLastMechanics, mergedCards, ofPr as pullOf, all as pullRequests, ofCard as pullsOfCard } from '../../core/pr-readings.js'
import { payloadOf, Rejection } from '../../core/stored-event.js'
import { answerSource } from '../../nodes/answer/answer-candidates.js'
import { launchSource } from '../../nodes/launch/launch-candidates.js'
import { mergeCandidates, mergeSource } from '../../nodes/merge/merge-candidates.js'
import { MergeExecutor } from '../../nodes/merge/merge-executor.js'
import { rolesProjection } from '../../nodes/restart/role.js'
import { updateCandidates, updateSource } from '../../nodes/update/update-candidates.js'
import { witnessSource } from '../../nodes/witness/witness-candidates.js'
import { archiveSpentDecisions, decidedOnTheCardAfter, decisionFolds } from '../../policy/decisions/index.js'
import { answersOfTheDecisions } from '../../policy/decisions/wait-folds.js'
import { mayRequeueUnderTheRounds, mergeDecidedPastRoundLimit, outOfRounds, RECUT_ACTOR } from '../../policy/round-limit-decision.js'
import { decisionsInForceAt, withDecisionsHeldAt } from '../../policy/shards.js'
import { isFullSha, prOf } from '../../ports/identifier-shapes.js'
import { MAIN_FILES_CAP, requiredCheckOf } from '../../ports/snapshot.js'
import { cardWaitFolds, closeWaitsOfAnEndedCardOn, closingTheWaitsOfAClosedPr, ownerWaitFolds, windowDecisionOfTheCard } from '../../supervisor/card-waits.js'
import { causeGoneSource, derivedQueues, downgradeParkedSource, dueAgainSource, noCardTreeSource, restartSource, reviewCandidates, settleSource, stopNoLongerHoldsSource } from '../../supervisor/derive-queues.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { foldPlanEvent } from '../../window/plan-folds.js'
import { releasingTakeoverOnPush } from '../../window/takeover-push-release.js'
import { fastLaneOnTheBus } from '../../window/window-prs.js'
import { answerBusOnFakeStore, busOnFakeStore, cardJournalOnFakeStore, cardOpsOnFakeStore, closeOpenWaitsOfCardOnFakeStore, continuationReadsOnFakeStore, contractOnFakeStore, decisionRequestsOnFakeStore, FAKE_LATER_SHARDS, FAKE_OWNER_QUESTION_ANSWERED, FAKE_REVIEW_ROUNDS, FAKE_REVIEWS_OF_A_PR, latestStoredEvent, launchReadsOnFakeStore, LEASE_MS, mergeExecutorBusOnFakeStore, mergeReadsOnFakeStore, queueBusOnFakeStore, registerFakeQueueFunctions, roundReadsOnFakeStore, slicesOnFakeStore, taskFoldsOnFakeStore, updateBusOnFakeStore, witnessBusOnFakeStore } from './bus-fake.js'
import { Clock, FakeGitHub, sha } from './github-fake.js'
import { detectMerge } from './merge-detection.js'
import { benchNetWatch } from './net-watch-bench.js'
import { detectReview } from './review-detection.js'

const { appendEvent, leaseNext, openBus, reduce } = busOnFakeStore(DatabaseSync, Rejection)
const journalOf = cardJournalOnFakeStore(Rejection)
const { events: eventsIn } = decisionRequestsOnFakeStore(Rejection)
const slicesOf = slicesOnFakeStore(Rejection)
const MERGED = 'merged'
const CARD_CONTRACT = path.resolve(import.meta.dirname, '../../../contract/factory/card.json')
const UNRECORDED_CARD_VERSION = 1

function cardVersionOfTheContract(): BusCardVersion {
  const { cardVersion } = JSON.parse(readFileSync(CARD_CONTRACT, 'utf8')) as { cardVersion: number }
  return {
    current: cardVersion,
    of: (payload) => {
      const recorded = payload === null ? undefined : (JSON.parse(payload) as Record<string, unknown>).cardVersion
      return typeof recorded === 'number' ? recorded : UNRECORDED_CARD_VERSION
    },
  }
}

const contract: BusContract = contractOnFakeStore(Rejection, { openReadOnly: file => new DatabaseSync(file, { readOnly: true }), cardVersion: cardVersionOfTheContract() })
const executorBus = mergeExecutorBusOnFakeStore(Rejection, contract, { messageOf, openDecisionWaitsOfCard: (db, cardId) => cardReadsOf(db, journalOf(db)).openDecisionWaitsOfCard(cardId) })

function decisionsAt(db: DatabaseSync, ts: string): ReturnType<typeof decisionsInForceAt> {
  return decisionsInForceAt(db, new Date(ts))
}

function cardBusOnTheFake(db: DatabaseSync): CardBus {
  const journal = journalOf(db)
  return {
    ...cardReadsOf(db, journal),
    ...journal,
    ...cardOpsOnFakeStore(Rejection, db, {
      blocksFunction: CARD_BLOCKS,
      mergedCards: () => mergedCards(db),
      prOf: pr => pullOf(db, pr),
      pathsOutsideTheBody: (cardId, text) => pathsOutsideTheBody(db, cardId, text),
      decidedOnTheCardAfter: (eventId, cardId) => decidedOnTheCardAfter(db, eventId, cardId),
    }),
  }
}

function mergedAt(db: DatabaseSync, cardId: number): number[] {
  return pullsOfCard(db, cardId).filter(row => row.state === MERGED).map(row => row.event_id)
}

function registerBusFunctions(db: DatabaseSync): void {
  registerCardFunctions(db, CARD_BLOCKS)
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

const decisionReads: DecisionEventReads = {
  actorOf: (db, eventId) => contract.byId(db, eventId)?.actor ?? null,
  projectedBefore: (db, eventId) => eventsIn(db, { types: [DECISIONS_PROJECTED], legacy: 'either', limit: 1, ...(eventId === undefined ? {} : { before: eventId }) }).length > 0,
  expiredDecisionIds: db => eventsIn(db, { types: [DECISION_EXPIRED], legacy: 'either' }).map(event => event.data?.decision_id),
  recordedByTheOwner: db => eventsIn(db, { types: [DECISION_RECORDED] }).filter(event => event.actor === OWNER),
  tsOf: (db, eventIds) => new Map(eventsIn(db, { ids: eventIds, legacy: 'either' }).map(event => [event.id, event.ts])),
  cardEnded: state => ENDED_CARD_STATES.includes(state),
  waitIdsAmong: (db, ids) => [...cardReadsOf(db, journalOf(db)).waitStatesAmong(ids).keys()],
  appendEvent,
  netwatch: NETWATCH_ACTOR,
  cardStates: db => new Map(cardReadsOf(db, journalOf(db)).cardsWithTheirLines().map(card => [card.id, card.state] as const)),
  reducePending: (db, projections) => void reduce(db, 'pending', projections),
  openBus,
}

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
  for (const answer of answersOfTheDecisions(db, event.id, decisionReads))
    cardsAnswered(contract, db, JSON.parse(answer.scope) as number[], answer.named, event.id, PR_STATE)
}

function closeWaitsOfAnEndedCard(db: DatabaseSync, cardId: number | null, eventId: number): void {
  closeWaitsOfAnEndedCardOn({
    cardStatesAmong: cardIds => cardReadsOf(db, journalOf(db)).cardStatesAmong(cardIds),
    closeOpenWaitsOfCard: (card, answer, closing) => closeOpenWaitsOfCardOnFakeStore(db, card, answer, closing),
  }, cardId, eventId)
}

function projectionsOnTheFake(): FakeStoreProjections {
  const roles = rolesProjection(LEASE_MS)
  const tasks = { table: 'tasks', folds: taskFoldsOnFakeStore(Rejection) }
  const cards = cardFolds(contract, PR_STATE)
  const waitParts: CardWaitParts = {
    archiveSpentDecisions: db => archiveSpentDecisions(db, decisionReads),
    prRow: (db, pr) => pullOf(db, pr) ?? undefined,
    prsOfCard: (db, cardId) => pullsOfCard(db, cardId).map(row => row.pr),
    cardFolds: cards,
    amendLeavesTheWidenOfTheWaitUncovered: (db, cardId, waitOpened, amend) => amendLeavesTheWidenOfTheWaitUncoveredOn(cardBusOnTheFake(db), cardId, waitOpened, amend),
    closeWaitsOfAnEndedCard,
  }
  const pulls = followedBy(prFolds({ transitions: { prMerged: cardPrMerged }, fields: PR_FIELDS, cardOfBranch, links: cardBusOnTheFake, closed: closingTheWaitsOfAClosedPr(waitParts) }), cardLinkFolds)
  const decisions = followedBy(decisionFolds(decisionReads), { [DECISION_RECORDED]: releaseTheCardsTheDecisionsAnswer, [DECISIONS_IMPORTED]: releaseTheCardsTheDecisionsAnswer })
  const waits = ownerWaitFolds({
    commandOf: ownerWaitCommand,
    decisionFolds: decisions,
    answersOfTheDecisions: (db, eventId) => answersOfTheDecisions(db, eventId, decisionReads),
    closeWaitsOfAnEndedCard,
    eventsOf: eventsIn,
    latestIdOf: (db, type) => contract.latest(db, { types: [type] })?.id ?? null,
  })
  const plans = Object.fromEntries(PLAN_EVENTS.map((type): [string, Fold] => [type, (db, event) => foldPlanEvent(db, event, { owner: OWNER, recut: RECUT_ACTOR, payloadOf, actorOf: (bus, planned) => contract.byId(bus, planned.id)?.actor ?? null })]))
  return {
    folds: [releasingTakeoverOnPush(pulls, [PR_OBSERVED, PR_OPENED], slicesOf, cardBusOnTheFake), tasks.folds, CHAINS_PROJECTION.folds, roles.folds, decisions, cards, waits, plans, cardWaitFolds(waitParts)],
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

function latestDecisionOnTheCard(decisions: readonly { decisionId: number, cards: readonly number[] }[], cardId: number): number | undefined {
  return decisions.filter(decision => decision.cards.includes(cardId)).map(decision => decision.decisionId).sort((a, b) => a - b).at(-1)
}

const ROUNDS = roundReadsOnFakeStore(Rejection)
const QUEUES = queueBusOnFakeStore(Rejection, contract, db => cardReadsOf(db, journalOf(db)))
const PRS = { all: pullRequests, ofPr: pullOf, mainsSinceLastMechanics }

function decisionReadsOnTheCard(db: DatabaseSync, ts: string): CardDecisionReads {
  const { storedByKey } = decisionRequestsOnFakeStore(Rejection)
  return cardDecisionReads(db, decisionsAt(db, ts), { reviewsOfAPr: FAKE_REVIEWS_OF_A_PR, storedByKey, latestOnCard: latestDecisionOnTheCard, reopens: 'card_decision' })
}

function mergeRulesOnTheFake(): MergeRules & QueueRules {
  const rules: QueueRules = {
    queues: QUEUES,
    prs: pullRequests,
    mergedCards,
    decisionsAt,
    mayRequeue: (db, ts, task) => mayRequeueUnderTheRounds(db, ROUNDS, ts, task),
    mergeDecided: (db, ts, pr, head) => mergeDecidedPastRoundLimit(db, ROUNDS, ts, pr, head),
    outOfRounds: (db, queue, pr) => outOfRounds(db, ROUNDS, queue, pr),
    reviewedUnderTheCardDecision: (db, ts) => reviewedUnderTheCardDecision(decisionReadsOnTheCard(db, ts)),
  }
  return { ...rules, fastLane: fastLaneOnTheBus(contract.latest), bus: mergeReadsOnFakeStore(Rejection, journalOf, rules) }
}

const RULES = mergeRulesOnTheFake()
const UPDATE = { bus: updateBusOnFakeStore(Rejection, contract, journalOf, RULES) as UpdateBus, topPriority: PRIORITIES[0] }
const WITNESS = { bus: witnessBusOnFakeStore(Rejection, contract, RULES), namesWitnesses: (row: { text?: unknown }) => typeof row.text === 'string' && witnessesOf(row.text).length > 0 }
const CONTINUATIONS = continuationReadsOnFakeStore(Rejection, (db, cardId) => pullsOfCard(db, cardId).filter(row => row.state === 'open').at(-1) ?? null)
const questionAnswered = (stop: string): string => `(${FAKE_OWNER_QUESTION_ANSWERED}(${stop}.id) = 1)`
const ANSWER: AnswerParts = {
  bus: answerBusOnFakeStore(Rejection, db => cardReadsOf(db, journalOf(db))),
  rules: RULES,
  answered: questionAnswered,
  continuations: (db, planned, how) => withDecidedContinuations(db, planned, how, CONTINUATIONS),
  windowWho: WINDOW_WHO,
  nobodyHolds: cardBusOnTheFake,
}

const QUEUE_SOURCES: readonly BusQueueSource[] = [
  noCardTreeSource(QUEUES, PRS),
  witnessSource(WITNESS),
  mergeSource({ rules: RULES, laterShards: FAKE_LATER_SHARDS }),
  downgradeParkedSource(QUEUES, PRS),
  dueAgainSource(QUEUES, PRS, (db, ts) => [...mergeCandidates(db, ts, RULES), ...updateCandidates(db, ts, UPDATE)]),
  updateSource(UPDATE),
  causeGoneSource(QUEUES, PRS, (db, ts) => reviewsTheCardDecisionReopens(decisionReadsOnTheCard(db, ts), reviewCandidates(db, ts, RULES), QUEUES.keyOf, key => UPDATE.bus.taskRow(db, key))),
  stopNoLongerHoldsSource(QUEUES, PRS, questionAnswered, cardBusOnTheFake),
  settleSource(QUEUES, PRS, cardBusOnTheFake),
  restartSource(PRS, RULES),
  answerSource(ANSWER),
  launchSource(launchReadsOnFakeStore(Rejection, contract, writtenBeforeHistoryEnds)),
]

function queuesDerivedOnTheFake(db: DatabaseSync, ts: string): void {
  if (slicesOf(db).slice(SLICE_PARENTS_BACKFILLED, [], 'last').length === 0)
    backfillPendingSliceParents(contract, db, ts)
  derivedQueues(db, ts, { queues: QUEUES, prs: PRS, sources: QUEUE_SOURCES, mayRequeue: RULES.mayRequeue, decisionsAt, held: (bus, at, work) => withDecisionsHeldAt(bus, new Date(at), work), cardBus: cardBusOnTheFake })
}

export function mergeBench(intake: Intake = () => () => {}, liveNodes: LiveNodes = NO_NODES): MergeBench {
  const root = mkdtempSync(path.join(tmpdir(), 'bus-merge-'))
  const busPath = path.join(root, 'bus.db')
  const db = openBus(busPath)
  const gitHub = new FakeGitHub()
  const clock = new Clock()
  const busTick = benchBusTick(db, gitHub, clock)
  const seed = intake(db, clock)
  const executor = new MergeExecutor({ bus: executorBus, cards: { appendedOnCard: (bus, event) => appendedOnCard(contract, bus, event), busOf: cardBusOnTheFake }, rules: RULES, silentMs: SILENT_MS, db, gitHub: gitHub.client, put: gitHub.put, publish: gitHub.publish, clock: clock.now, run: RUN, overlaps: benchOverlaps, requiredCheck: () => requiredCheckOf(readAttachRecord), windowDecision: windowDecisionOfTheCard })
  const order = benchOrderTick(db, clock)
  const tick = (): void => {
    seed()
    busTick()
    order.step()
    liveNodes({ db, gitHub, clock })
    clock.advance(TICK_MS)
  }
  tick()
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

export function spendReviewRounds(bench: MergeBench, pr: number, head: string): void {
  for (let round = 1; round <= FAKE_REVIEW_ROUNDS; round += 1) {
    const reviewed = round === FAKE_REVIEW_ROUNDS ? head : sha(String(round))
    appendEvent(bench.db, { ts: bench.clock.now().toISOString(), type: REVIEW_RECORDED, actor: `worker:review:session-${round}`, cardId: pr + 100, pr, head: reviewed, dedupeKey: `${REVIEW_RECORDED}:round-${round}`, payload: { head: reviewed, verdict: 'changes', reviewer_session: `session-${round}`, findings: [] }, legacy: false })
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
