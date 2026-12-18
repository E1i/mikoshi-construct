import type { DatabaseSync } from 'node:sqlite'
import type { CardsOfTheBus } from '../../src/commands/intake/numbers.js'
import type { CardAutomaton, CardCondition, CardsSelected, NodeCandidates } from '../ci/card-automaton.js'
import type { OwnerWaitNeed } from '../core/bus-readings.js'
import type { Understood } from '../core/bus-version.js'
import type { CardPrReadings } from '../core/card-automaton.js'
import type { SliceParentsBackfill } from '../core/card-bodies.js'
import type { CardDecisionSources, ContinuationReads } from '../core/card-decisions.js'
import type { CardBus, CardReads, OpenDecisionWait } from '../core/card-reads.js'
import type { BusEvent, WaitLift } from '../core/db.js'
import type { EventType } from '../core/events.js'
import type { InboxPrReadings } from '../core/inbox.js'
import type { CardTransitions, HolderStart, Lease, PullHead } from '../core/lease.js'
import type { DetectionMode, IdentityReader, NodeDeclaration, NodeKind, NodeSupply, ProcessIdentity, Scope, WorkerIdentity } from '../core/node.js'
import type { PrOrderTick } from '../core/order/turn.js'
import type { PlanOfCard } from '../core/plan-readings.js'
import type { CandidateRules, Derived, MayRequeue, QueuedTask, QueueSource, RequeueRow } from '../core/queue.js'
import type { Projections } from '../core/reducer.js'
import type { Fold, StoredEvent } from '../core/stored.js'
import type { BusPort, CardBodyReader } from '../intake/parking-reads.js'
import type { AnswerParts } from '../nodes/answer/answer-candidates.js'
import type { MergeBusReads, MergeParts, MergeRules } from '../nodes/merge/merge-candidates.js'
import type { DriftWatch } from '../nodes/merge/weights-drift.js'
import type { RoleToOwner } from '../nodes/restart/role.js'
import type { UpdateBus, UpdateSourceParts } from '../nodes/update/update-candidates.js'
import type { DerivedHolds, ThresholdSet } from '../nodes/update/update-executor.js'
import type { WitnessParts, WitnessReads } from '../nodes/witness/witness-candidates.js'
import type { DecisionEventReads, InForceDecision } from '../policy/decisions/index.js'
import type { ClientAdapter } from '../ports/client/contract.js'
import type { GhCaller, PullRequestState } from '../ports/gh.js'
import type { GitHub } from '../ports/github.js'
import type { PrHistory } from '../ports/netwatch.js'
import type { BoardReads } from '../window/board.js'
import type { PlanParts } from '../window/plan-folds.js'
import type { OpenOwnerStop, RequestBusReads, RequestBusWrites, WindowRequestBus } from '../window/window-requests.js'
import type { DetachedLaunch } from './bg.js'
import type { CardWaitParts, EndedCardBus } from './card-waits.js'
import type { DeadEndBus, DeadEndEvents, DeadEndParts } from './dead-ends.js'
import type { QueueBus, QueuePass, QueueRules } from './derive-queues.js'
import type { SpoolPlaces } from './gate-run-spool.js'
import type { SessionMeasure } from './heartbeat.js'
import type { ReleaseWaitBus } from './release-waits.js'
import type { ReviewBgBus } from './review-bg-process.js'
import type { RunBus } from './run-process.js'
import type { SupervisorProcessBus } from './supervisor-process.js'
import type { LiftedStop, MergeAsk, MergeReadingParts, MergeSeen, UnliftedWait, WaitLiftBus, WaitLiftParts } from './wait-lifts.js'
import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import process from 'node:process'
import { registerCardFunctions } from '../../src/card/grammar.js'
import { PRIORITIES, WINDOW_WHO } from '../../src/card/parking.js'
import { witnessesOf } from '../../src/card/witness-fields.js'
import { readAttachRecord } from '../../src/commands/attach/record.js'
import { automatonOf, selectingNodes } from '../ci/card-automaton.js'
import { GATE_RUN_SPOOL } from '../ci/gate-runs.js'
import { driftOfRun } from '../ci/weights-law.js'
import { ANSWER_BUS_PARTS, BUS_CONTRACT, LEASE_HOLDERS, SUPERVISOR_DB } from '../core/bus-adapter.js'
import { ANY, BusRead } from '../core/bus-read/index.js'
import { blocksOfCardLine, busCardReads, CARDS, closeOpenWaitsOfCard, currentLane, latestAssignment, latestOfEachType, OPEN_OWNER_STOP_OF_CARD, OWNER_QUESTION_ANSWERED, OWNER_WAITS, ownerQuestionAnswered, readCurrent, readLastReduced, readOnlyBusAt } from '../core/bus-readings.js'
import { BUS_VERSION, BUS_VERSION_RECORD } from '../core/bus-version.js'
import { CHECK_MS, TICK_MS } from '../core/cadence.js'
import { appendedOnCard, cardFolds, cardLinkObserved, cardPrMerged, cardPrOpened, CARDS_PROJECTION, cardsAnswered, CHANGES_CARD, CLOSED_CARD, DEFERRED_CARD, DROPPED_CARD, FALLEN_CARD, IN_REVIEW_CARD, MERGED_CARD, QUEUED_CARD, READY_CARD, RUNNING_CARD, STOPPED_CARD } from '../core/card-automaton.js'
import { admittedCardVersion, backfillPendingSliceParents, cardOfBranch, pathsOutsideTheBody } from '../core/card-bodies.js'
import { cardDecisionReads, reviewedUnderTheCardDecision, reviewsTheCardDecisionReopens, withDecidedContinuations } from '../core/card-decisions.js'
import { cardReadsOf } from '../core/card-reads.js'
import { cardsNobodyHoldsOn } from '../core/cards-nobody-holds.js'
import { CHAINS_PROJECTION } from '../core/chain.js'
import { appendEvent, BOARD_STALE_TICKS, BOARD_TIMER_PERIOD_MS, closeOwnerWait, currentHeadOf, defaultBusPath, headPassed, inTransaction, lastBoardBeat, liftHeldAtOpen, mergeOfPr, openBoardBeatWriter, openBus, openBusWait, openOwnerWait, OWNER_ANSWER_LIFT, recordBeat, retirePreviousGeneration } from '../core/db.js'
import { all, anEventWhere, bodiesAdmittedBySource, bodiesAdmittedBySourceForAPr, BY_CARD, BY_PR, byId, cardIdsInEvents, countOf, EITHER_JOURNAL, eventLog, events, eventsSince, eventsWhere, lastEventId, lastMainSha, lastPer, lastPrLifecycleEvent, lastStatusSetOnHead, lastTsPerActor, latest, latestEventIdWhere, latestPrInTheBus, latestTs, mergeRecordOf, ofCard, ofPr, openPrsAmong, processBeats, REVIEWS_OF_A_PR, reviewsOfPr, shardUsedByRun, signStampsSince, unanswered, unendedWindowShardRows, unspentShardRows, unspentShardsOf, WINDOW_SHARDS_LIVE_AT } from '../core/events-query.js'
import { CARD_DEFERRED, CARD_MOVED, CARD_PLANNED, CARD_STOPPED, CARD_UNPLANNED, DECISION_EXPIRED, DECISION_RECORDED, DECISIONS_IMPORTED, DECISIONS_PROJECTED, MERGE_DONE, OWNER_WAIT_CLOSED, OWNER_WAIT_OPENED, PLAN_BACKFILLED, PLAN_CLOSED, PLAN_ITEM_ADDED, PLAN_ITEM_LINKED, PLAN_ITEM_REMOVED, PLAN_OPENED, PR_OBSERVED, PR_OPENED, RATCHET_THRESHOLD_SET, SHARD_EXPIRED, SLICE_PARENTS_BACKFILLED, TASK_ENQUEUED, TASK_REQUEUED } from '../core/events.js'
import { FACTORY_WORKERS } from '../core/factory-paths.js'
import { A_CARD_DECISION_REOPENS, cardDecisionKeyOf, generationOfKey, HEAVY_RUNS, latestCardDecision, prOf, QUEUES, REVIEW_ROUNDS, reviewInputOf, reviewInputOfKey, taskKey, tasksTheHeadOrTheCardDecisionSupersedes } from '../core/identifiers.js'
import { amendLeavesTheWidenOfTheWaitUncoveredOn, CARD_BLOCKS, OWNER, ownerQuestionAnsweredOn } from '../core/inbox.js'
import { closeDrain, expireLeases, grantOrder, HEARTBEAT_QUEUES, judgeHolders, LEASE_FOLDS, leasedOn, leaseNext, leaseQueued, leasesHeldBy, openDrain, queueHeldByGeneration, RENEW_MS, renewLease, retireHolders, retiringPids, StaleLease, supersedeLease } from '../core/lease.js'
import { busWriteAt, ChildLog, DRY_RUN_ACTOR, foreignVersion, instanceOf, LIVE_REVIEWER, moveCursor, Node, NodeRefused, openCursor, provenIdentity, recordChildEnded, recordChildStarted, recordWorkerIdentity, runNode, SWITCH_FLAG, TREE_LEFT, UNDERSTOOD_NOW, UNHANDED, WINDOW_ACTOR } from '../core/node.js'
import { closedKey, MACHINE_OVERLOADED, machineOverloadedLine, NETWATCH, pathsOfTheLastObservation, prClosed, previousObservationOf, reopeningOf, rerunDueOn, timeoutUnderLoadOutside, withTheHeadsARerunIsDueOn } from '../core/observations.js'
import { orderDeclarationsAt, overlaps } from '../core/order/overlap.js'
import { orderEventsFrom, prOrderTickAt } from '../core/order/turn.js'
import { ownerWaitCommand, shardRenewalCommand } from '../core/owner-commands.js'
import { ghInRepositoryOf } from '../core/places.js'
import { plans } from '../core/plan-readings.js'
import { linkRefusalOn, openedPrOf, prFolds } from '../core/pr-folds.js'
import * as prs from '../core/pr-readings.js'
import { A_DEPENDENCY_UPDATE_DUE, A_MERGE_SENT_TO_UPDATE_ON_THE_HEAD, aMergeCandidate, answersOfAnOldCardBody, appendedAndReduced, aTaskInFlight, baseOfKey, candidateRows, cardBodyShaOf, cardBodyShaOfCard, closeCandidateRows, COMPLETED, decidedPastRoundLimit, deriveQueues, DOWNGRADE_WAIT_OPEN, FAILURES_TO_STOP, FAULT, holdsTheTurn, identityOfRow, inPrOrder, keyOf, latestTurnOf, LAUNCH_STOP_WITH_NO_PULL_REQUEST, LEASE_MS, LEASED, LIVE_STATES, MERGE_REFUSED, mergeCandidateRows, mergeCandidateRowsWithoutPass, noTurnHeldBeside, onTheHead as onTheReviewedHead, openCandidates, QUESTION_OPEN, queueTask, queueTaskWithin, recordedOrder, replacingAdmission, reviewTasks, STALE_ADMISSION, STOPPED, SUPERSEDED, supersedeTask, TASK_FOLDS, taskRow, TASKS_PROJECTION, UNDER_A_PR_BODY, unmergedDependenciesOf, WITHDRAWN, withdrawTask, withdrawTaskWithin, withTheCardBody } from '../core/queue.js'
import { PROJECTION_KEYS, projectionDump, reduce, reducedThrough } from '../core/reducer.js'
import { payloadOf, storedByKey } from '../core/stored.js'
import * as tasks from '../core/tasks-query.js'
import { busHeldCards } from '../intake/bus-intake.js'
import { cardContract } from '../intake/card-contract.js'
import { BusWeightsRecompute } from '../intake/intake.js'
import { cardBodyReaderOf } from '../intake/parking-reads.js'
import { answerSource } from '../nodes/answer/answer-candidates.js'
import { faultedAnswerLift, isFaultedAnswerWaitText } from '../nodes/answer/answer-executor.js'
import { relaunchesOnItsAnswer } from '../nodes/answer/answered-stop-route.js'
import { EMPTY_ROUND_LIFTS, isEmptyRoundWaitText } from '../nodes/answer/duties/source.js'
import { launchGenerationOf, launchSource } from '../nodes/launch/launch-candidates.js'
import { handFile } from '../nodes/launch/launch-starter.js'
import { mergeCandidates, mergeSource } from '../nodes/merge/merge-candidates.js'
import { RUNS_LOOKED_BACK, vitestShardsOf, WeightsDriftWatch } from '../nodes/merge/weights-drift.js'
import { rolesProjection, roleToOwner } from '../nodes/restart/role.js'
import { updateCandidates, updateSource } from '../nodes/update/update-candidates.js'
import { witnessSource } from '../nodes/witness/witness-candidates.js'
import { archiveSpentDecisions, BusDecisions, decidedOnTheCardAfter, decisionFolds, recordDecision as recordDecisionWith } from '../policy/decisions/index.js'
import { answersOfTheDecisions } from '../policy/decisions/wait-folds.js'
import { mayRequeueUnderTheRounds, mergeDecidedPastRoundLimit, outOfRounds, RECUT_ACTOR } from '../policy/round-limit-decision.js'
import { activeWindowShards, decisionsInForceAt, expiredWindowShards, SHARD_NOTICE_HOURS, WINDOW_SHARD_HOURS, windowShardEnded, withDecisionsHeldAt } from '../policy/shards.js'
import { cardAllowancesIn, derivedHoldOf } from '../policy/touch-scope.js'
import { cardTreeReading, realCardTrees } from '../ports/card-tree.js'
import { GhCiRuns } from '../ports/ci-reading.js'
import { claudeAdapterWith } from '../ports/client/claude/adapter.js'
import { execGh, isMerged, mergedPullRequestsOfBranch, mergeOfTheCard, pullRequestState } from '../ports/gh.js'
import { isFullSha } from '../ports/identifier-shapes.js'
import { settingsFlag, shiftSettings } from '../ports/shift-settings.js'
import { requiredCheckOf } from '../ports/snapshot.js'
import { launchDirOf } from '../ports/tree-publish.js'
import { busWorktreeHome, cardTree, cardTreeRoots } from '../ports/worktree-home.js'
import { THRESHOLDS } from '../window/eddies-measure.js'
import { foldPlanEvent } from '../window/plan-folds.js'
import { releasingTakeoverOnPush } from '../window/takeover-push-release.js'
import { fastLaneOnTheBus } from '../window/window-prs.js'
import { PREFIX } from './bg.js'
import { cardWaitFolds, closeWaitsOfAnEndedCardOn, closingTheWaitsOfAClosedPr, ownerWaitFolds } from './card-waits.js'
import { DEAD_END_ACTOR, DEAD_END_LIFTS } from './dead-ends.js'
import { causeGoneSource, closeCandidates, derivedQueues, downgradeParkedSource, dueAgainSource, noCardTreeSource, restartSource, reviewCandidates, settleSource, stopNoLongerHoldsSource } from './derive-queues.js'
import { unendedStarts } from './expected-time.js'
import { busSessionPulseOn, heartbeatEnv, measureCardSession, ownStart, recordProcessHeartbeatOn, stillSilent } from './heartbeat.js'
import { SILENT_MS } from './liveness-sites.js'
import { detachedChildIdentity, ownIdentity, snapshotIdentities } from './recorded-worker.js'
import { releaseWaitsTick, unreleasedMainShas } from './release-waits.js'
import { busShadowProblemsOn, startReviewWorkerOn } from './review-bg-process.js'
import { slotsOf, slotsVariable } from './scheduler.js'
import { namesNoticeOf, SHARD_TERM_ACTOR, ShardTerm } from './shard-term.js'
import { UnrecordedMerges, WaitLifts } from './wait-lifts.js'
import { FACTORY_MODES } from './workers.js'

export type { HolderProcess, HolderStart, ProcessStartOf } from '../core/lease.js'
export const SESSION_BUS = { openBus, appendEvent, inTransaction, recordBeat, storedByKey, busCardReads, BY_CARD, EITHER_JOURNAL, events, eventLog, lastPer, latest, processBeats, allTasks: tasks.all, HEAVY_RUNS, LEASE_FOLDS, TASK_FOLDS, projectionKeys: () => PROJECTION_KEYS, projectionDump, reduce, reducedThrough, watermarkOf: BUS_CONTRACT.watermarkOf, archivedInState: BUS_CONTRACT.archivedInState } as const
export const LEASE_HOLDER_BUS = { ...LEASE_HOLDERS, heartbeats: SESSION_BUS, cardsWithAState: (db: DatabaseSync) => cardReadsOfTheBus(db).cardsWithAState() } as const
export const SUPERVISOR_BUS = { ...LEASE_HOLDER_BUS, ...SUPERVISOR_DB, reducedThrough, openBus, defaultBusPath, appendEvent, events, latest, reduce, EITHER_JOURNAL, closeDrain, judgeHolders, leasesHeldBy, openDrain, queueHeldByGeneration, retireHolders, retirePreviousGeneration, retiringPids } as const
export type SupervisorBus = typeof SUPERVISOR_BUS
export const ANSWER_BUS = { ...ANSWER_BUS_PARTS, heartbeats: SESSION_BUS, cardsOf: cardReadsOfTheBus, cardTree, read: LEASE_HOLDER_BUS.read } as const
export const WINDOW_SESSION_BUS = { ...SESSION_BUS, portAt: busPortAt, openStore: openBoardBeatWriter, slicesOf: (db: DatabaseSync) => new BusRead(db), byId, BY_PR, lastEventId, eventsSince, readCurrent, CARDS, OWNER_WAITS, tasksOfQueue: tasks.ofQueue, lastBoardBeat, BOARD_STALE_TICKS, BOARD_TIMER_PERIOD_MS, HEARTBEAT_QUEUES, windowActor: WINDOW_ACTOR, cardTree, busWorktreeHome } as const
export const LAUNCH_BUS = { ...BUS_CONTRACT, heartbeats: SESSION_BUS, BY_CARD, EITHER_JOURNAL, LEASED, COMPLETED, STOPPED, STALE_ADMISSION, LAUNCH_STOP_WITH_NO_PULL_REQUEST, MACHINE_OVERLOADED, StaleLease, ChildLog, Node, runNode, understands: UNDERSTOOD_NOW, lastPer, slicesOf: (db: DatabaseSync) => new BusRead(db), cardReads: busCardReads, tasksOfQueue: tasks.ofQueue, allTasks: tasks.all, currentLane, latestAssignment, generationOfKey, replacingAdmission, appendTask: appendedAndFolded, appendedAndReduced, instanceOf, recordChildStarted, recordChildEnded, ownerWait: openOwnerWait, machineOverloadedLine, timeoutUnderLoadOutside, cardTree } as const
const LIVE_VERDICT_BUS = { events, LIVE_REVIEWER, DRY_RUN_ACTOR, NodeRefused } as const
export const STATUS_BUS = { events, lastStatusSetOnHead, appendEvent, openCursor, moveCursor } as const
export const FACTORY_BUS = { version: BUS_VERSION, versionRecord: BUS_VERSION_RECORD, open: openBus } as const
export const NETWATCH_BUS = { open: openBus, heartbeats: SESSION_BUS, appendEvent, inTransaction, pathsOfTheLastObservation, prClosed, reopeningOf } as const
export const MERGE_BUS = { ...LIVE_VERDICT_BUS, Node, runNode, understands: UNDERSTOOD_NOW, appendEvent, defaultBusPath } as const
export const UPDATE_BUS = { ...LIVE_VERDICT_BUS, Node, runNode, understands: UNDERSTOOD_NOW, cardTree, defaultBusPath } as const
export const WITNESS_BUS = { ...BUS_CONTRACT, Node, runNode, understands: UNDERSTOOD_NOW, baseOfKey, instanceOf, recordChildStarted, recordChildEnded, witnessBudgetMs: LEASE_MS - RENEW_MS } as const
export const ROLE_BUS = { ...BUS_CONTRACT, processBeats, signStampsSince, windowActor: WINDOW_ACTOR, ownerAnswerLift: OWNER_ANSWER_LIFT, leaseMs: LEASE_MS, reduceRoles } as const
export const RESTART_BUS = { ...ROLE_BUS, cardReads: busCardReads, expireLeases, leaseNext, recordWorkerIdentity } as const
export const RELEASE_WAIT_BUS: ReleaseWaitBus = { slicesOf: db => new BusRead(db), inTransaction, openOwnerWait, ownerAnswerLift: OWNER_ANSWER_LIFT }

export const REVIEW_PREFIX = '[bus:review:bg] '
export const REVIEW_SCRIPT = 'bus:review'
export const REVIEW_LOG = 'review.log'
export const REVIEW_INSTANCE_FILE = 'bus-review.pid'
export const REVIEW_START_LOCK = 'bus-review-bg.lock'
export const REVIEW_WORKER_MARKERS = [`${FACTORY_WORKERS.review} ${SWITCH_FLAG}`, `--silent ${REVIEW_SCRIPT} ${SWITCH_FLAG}`] as const

export function reviewLaunch(preflight: () => string[]): DetachedLaunch {
  return { prefix: REVIEW_PREFIX, script: REVIEW_SCRIPT, args: Array.of(SWITCH_FLAG), markers: REVIEW_WORKER_MARKERS, instanceFile: REVIEW_INSTANCE_FILE, startLock: REVIEW_START_LOCK, log: REVIEW_LOG, preflight }
}

export interface NodeLiveness {
  silentMs: number
}

export function workerIdentity(worker: string, start: HolderStart, env: NodeJS.ProcessEnv = process.env, own: () => ProcessIdentity | null = ownIdentity): WorkerIdentity {
  return { worker, pid: start.pid, started: start.started, ...instanceOf(env), ...provenIdentity(start, own()) }
}

export function recordOwnStart(db: DatabaseSync, kind: string, env: NodeJS.ProcessEnv = process.env, own: () => ProcessIdentity | null = ownIdentity): boolean {
  try {
    const { instance } = instanceOf(env)
    const worker = `worker:${kind}:${instance === UNHANDED ? randomUUID() : instance}`
    return recordWorkerIdentity(db, new Date().toISOString(), workerIdentity(worker, ownStart(), env, own))
  }
  catch {
    return false
  }
}

export function mainOverlapAt(root: string): (pr: readonly string[], main: readonly string[]) => boolean {
  return (pr, main) => overlaps(pr, main, orderDeclarationsAt(root))
}

export function requiredCheckAt(root?: string): string {
  return requiredCheckOf(readAttachRecord, root)
}

export function nodeLiveness(): NodeLiveness {
  return { silentMs: SILENT_MS }
}

export type { SessionMeasure as CardSessionMeasure, DetectionMode, NodeDeclaration, Scope }

export function refusesForeignCard(db: DatabaseSync, lease: Lease, understands: Understood): string | null {
  const version = admittedCardVersion(BUS_CONTRACT, db, lease.cardId)
  return version === null ? null : foreignVersion(understands, 'card', version, `card #${lease.cardId} (${lease.taskKey})`)
}

export const RULE_READS = { all, ofCard, ofPr, reviewsOfPr, mergeRecordOf, bodiesAdmittedBySource, bodiesAdmittedBySourceForAPr, unendedWindowShardRows, unspentShardRows, shardUsedByRun, reviewRounds: REVIEW_ROUNDS } as const
const PR_WRITES = { EITHER_JOURNAL, closedKey, latestPrInTheBus, leasedOn, reopeningOf } as const
export const REVIEW_BUS = { ...BUS_CONTRACT, ...RULE_READS, ...PR_WRITES, cardsOf: cardReadsOfTheBus, Node, runNode, UNDERSTOOD_NOW, DRY_RUN_ACTOR, LEASED, TREE_LEFT, RENEW_MS, ChildLog, busWriteAt, cardBodyShaOfCard, expireLeases, leaseNext, leaseQueued, renewLease, supersedeLease, reviewInputOf, reviewInputOfKey, taskKey, slicesOf: (db: DatabaseSync) => new BusRead(db), tasksOfQueue: tasks.ofQueue, cardTree } as const
const REQUEST_READS: Omit<RequestBusReads, 'holdsOf' | 'cardsOf' | keyof typeof BUS_CONTRACT> = { ...RULE_READS, latestAnswerOf: ANSWER_BUS_PARTS.latestAnswerOf, storedByKey, unanswered, cardIdsInEvents, taskOf: tasks.byKey, cardBodyShaOfCard, openOwnerStopOf: (db, cardId) => db.prepare(OPEN_OWNER_STOP_OF_CARD).get(cardId) as OpenOwnerStop | undefined, reviewInputOf, cardTree: (env, busPath, card) => cardTree(env, busPath, card), latestTurnIdOf: (db, cardId) => (db.prepare(`SELECT ${latestTurnOf('?')} AS id`).get(cardId) as { id: number | null }).id, failuresToStop: FAILURES_TO_STOP, launch: LAUNCH_BUS, windowActor: WINDOW_ACTOR }
const REQUEST_WRITES: Omit<RequestBusWrites, keyof typeof BUS_CONTRACT> & typeof PR_WRITES = { ...PR_WRITES, appendedAndReduced, queueTask, queueTaskWithin, withdrawLaunchWithin: (db, ts, task, reason) => withdrawTaskWithin(db, ts, identityOfRow({ ...task, queue: 'launch' }), reason), ownerWaits: { openOwnerWait, closeOwnerWait }, closedPrEvent: (db, ts, closed) => prClosed(ts, closed, reopeningOf(db)(closed.pr)) }

export function windowRequestBus(): typeof BUS_CONTRACT & typeof PR_WRITES & WindowRequestBus {
  return { ...BUS_CONTRACT, holdsOf: cardBusOfTheBus, cardsOf: cardReadsOfTheBus, ...REQUEST_READS, ...REQUEST_WRITES }
}

export function busPortAt(busPath: string): BusPort {
  return readOnlyBusAt(busPath, BUS_CONTRACT.openReadOnly)
}

export function planOfCard(db: DatabaseSync, cardId: number): PlanOfCard | null {
  return plans.ofCard(db, cardId)
}

export function cardStatesOfTheBus(db: DatabaseSync): CardsOfTheBus {
  return busHeldCards(db, { cards: cardReadsOfTheBus(db), cardIdsInEvents: () => cardIdsInEvents(db), slicesOf: BUS_CONTRACT.slicesOf })
}

export function cardReadsOfTheBus(db: DatabaseSync): CardReads<OwnerWaitNeed> {
  return cardReadsOf<OwnerWaitNeed>(db, busCardReads(db))
}

export function boardReadsOfTheBus(db: DatabaseSync): BoardReads {
  return {
    ...busCardReads(db),
    db,
    cards: cardReadsOfTheBus(db),
    slices: new BusRead(db),
    shardRows: RULE_READS,
    countOf: query => countOf(db, query),
    latestTs: query => latestTs(db, query),
    lastTsPerActor: () => lastTsPerActor(db),
    stillSilent: () => stillSilent(SESSION_BUS, db),
    inGrantOrder: (pulls, orders) => QUEUES.map(queue => ({ queue, waiting: grantOrder(db, pulls, queue, orders[queue]) })),
  }
}

function appendedAndFolded(db: DatabaseSync, event: BusEvent): boolean {
  const appended = appendEvent(db, event)
  if (appended)
    TASK_FOLDS[event.type]!(db, storedByKey(db, event.dedupeKey))
  return appended
}

export function cardBusOfTheBus(db: DatabaseSync): CardBus<OwnerWaitNeed> {
  const reads = busCardReads(db)
  return {
    ...cardReadsOf<OwnerWaitNeed>(db, reads),
    ...reads,
    generationOfKey: (key, task) => generationOfKey(key, task as Parameters<typeof generationOfKey>[1]),
    append: event => appendEvent(db, event),
    appendTask: event => appendedAndFolded(db, event),
    mergedCards: () => prs.mergedCards(db),
    prOf: pr => prs.ofPr(db, pr),
    pathsOutsideTheBody: (cardId, text) => pathsOutsideTheBody(db, cardId, text),
    blocksOfCardLine: line => blocksOfCardLine(db, CARD_BLOCKS, line),
    decidedOnTheCardAfter: (eventId, cardId) => decidedOnTheCardAfter(db, eventId, cardId),
  }
}

function endedCardBusOf(db: DatabaseSync): EndedCardBus {
  return { cardStatesAmong: cardIds => cardReadsOfTheBus(db).cardStatesAmong(cardIds), closeOpenWaitsOfCard: (cardId, answer, eventId) => closeOpenWaitsOfCard(db, cardId, answer, eventId) }
}

const COMPOSED_BUS_CONTRACT = { ...BUS_CONTRACT, ...RULE_READS, openDecisionWaitsOfCard: (db: DatabaseSync, cardId: number): OpenDecisionWait[] => cardReadsOfTheBus(db).openDecisionWaitsOfCard(cardId) }

export { windowDecisionOfTheCard as windowDecisionOfTheBus } from './card-waits.js'

export function busContract(): typeof COMPOSED_BUS_CONTRACT {
  return COMPOSED_BUS_CONTRACT
}

export type CardTransitionsOfTheBus = CardTransitions & { bus: typeof ANSWER_BUS, busOf: (db: DatabaseSync) => CardBus<OwnerWaitNeed> }

export function cardBodiesAt(busPath: string): CardBodyReader {
  return cardBodyReaderOf(readOnlyBusAt(busPath, BUS_CONTRACT.openReadOnly))
}

export function cardTransitions(): CardTransitionsOfTheBus {
  return { bus: ANSWER_BUS, appendedOnCard: (db, event) => appendedOnCard(BUS_CONTRACT, db, event), busOf: cardBusOfTheBus }
}

export function pullRequests(db: DatabaseSync): readonly PullHead[] {
  return prs.all(db)
}

export const PR_HISTORY: PrHistory = {
  knownOpenPrs: db => openPrsAmong(db, pullRequests(db).map(row => row.pr)),
  lastMainSha,
  lastObservation: (db, pr) => {
    const row = lastPrLifecycleEvent(db, pr)
    return row === null ? null : previousObservationOf({ ...row })
  },
  unreleasedMainShas: db => unreleasedMainShas(RELEASE_WAIT_BUS, db),
}

export function nodeSupply(): NodeSupply {
  return {
    cards: cardTransitions(),
    cadence: { checkMs: CHECK_MS, tickMs: TICK_MS },
    recordProcessHeartbeat: (db: DatabaseSync, ts: string, name: string, capacity?: Parameters<typeof recordProcessHeartbeatOn>[4]) => recordProcessHeartbeatOn(SESSION_BUS, db, ts, name, capacity),
    slotsOf: (kind: NodeKind, env: NodeJS.ProcessEnv) => slotsOf(kind, env),
    ownStart,
    ...snapshotIdentities(),
    refuses: refusesForeignCard,
    pullRequests,
  }
}

export function withSlots(kind: NodeKind, env: NodeJS.ProcessEnv, slots: number): NodeJS.ProcessEnv {
  return { ...env, [slotsVariable(kind)]: String(slots) }
}

export function clientAdapterOfTheBus(): ClientAdapter {
  return claudeAdapterWith({ shiftSettings, settingsFlag })
}

export function cardSessionPulse(busPath: string, clock: () => Date, measure: SessionMeasure): (lease: Lease, session: string) => string {
  return busSessionPulseOn(SESSION_BUS, busPath, clock, measure)
}

export function cardSessionMeasure(client: ClientAdapter): SessionMeasure {
  return measureCardSession(client)
}

export function launchSessionEnv(cardId: number): Record<string, string> {
  return heartbeatEnv({ cardId, pr: null, head: null, queue: 'launch' })
}

const PLAN_PARTS: PlanParts = { owner: OWNER, recut: RECUT_ACTOR, payloadOf, actorOf: (db, event) => byId(db, event.id)?.actor ?? null }

function foldPlanByItsActors(db: DatabaseSync, event: StoredEvent): void {
  foldPlanEvent(db, event, PLAN_PARTS)
}

function planFolds(): Record<string, Fold> {
  return Object.fromEntries([PLAN_OPENED, PLAN_ITEM_ADDED, PLAN_ITEM_LINKED, PLAN_ITEM_REMOVED, PLAN_CLOSED, CARD_PLANNED, CARD_UNPLANNED, PLAN_BACKFILLED].map(type => [type, foldPlanByItsActors]))
}

export function ratchetThresholdSets(db: DatabaseSync): (cardId: number) => ThresholdSet[] {
  const read = new BusRead(db)
  return cardId => read.where({ card: cardId }).slice(RATCHET_THRESHOLD_SET, ['decision', 'row', 'to']).flatMap(({ fields: { decision, row, to } }) =>
    typeof decision === 'string' && typeof row === 'string' && typeof to === 'number' ? [{ decision, row, to }] : [])
}

export function cardAllowances(db: DatabaseSync): (cardId: number) => string[] {
  return cardId => cardAllowancesIn(new BusDecisions(db), cardId)
}

export function derivedHolds(db: DatabaseSync, readTree: (db: DatabaseSync, cardId: number) => ReturnType<typeof cardTreeReading> = (bus, cardId) => cardTreeReading(BUS_CONTRACT, bus, cardId, realCardTrees(cardTree))): DerivedHolds {
  const allowances = cardAllowances(db)
  return (cardId, scope, files) => derivedHoldOf(scope, files, () => readTree(db, cardId), () => allowances(cardId))
}

const CARD_PR_READINGS: CardPrReadings = { stateOf: (db, pr) => prs.ofPr(db, pr)?.state ?? null }

export function busCardFolds(): Record<string, Fold> {
  return cardFolds(BUS_CONTRACT, CARD_PR_READINGS)
}

const CARD_DECISION_SOURCES: CardDecisionSources = { reviewsOfAPr: REVIEWS_OF_A_PR, storedByKey, latestOnCard: latestCardDecision, reopens: A_CARD_DECISION_REOPENS }
const [PROJECTED_DECISIONS, EXPIRED_DECISIONS, RECORDED_DECISIONS, MERGE_RECORDS, SHARD_TERM_WAITS] = [[DECISIONS_PROJECTED], [DECISION_EXPIRED], [DECISION_RECORDED], [MERGE_DONE], [OWNER_WAIT_OPENED]]
const ENDED_CARD_STATES: readonly (string | null)[] = [MERGED_CARD, CLOSED_CARD, DROPPED_CARD]

export const DECISION_EVENT_READS: DecisionEventReads = {
  actorOf: (db, eventId) => byId(db, eventId)?.actor ?? null,
  projectedBefore: (db, eventId) => events(db, { types: PROJECTED_DECISIONS, legacy: EITHER_JOURNAL, limit: 1, ...(eventId === undefined ? {} : { before: eventId }) }).length > 0,
  expiredDecisionIds: db => events(db, { types: EXPIRED_DECISIONS, legacy: EITHER_JOURNAL }).map(event => event.data?.decision_id),
  recordedByTheOwner: db => events(db, { types: RECORDED_DECISIONS }).filter(event => event.actor === OWNER),
  tsOf: (db, eventIds) => new Map(events(db, { ids: eventIds, legacy: EITHER_JOURNAL }).map(event => [event.id, event.ts])),
  cardEnded: state => ENDED_CARD_STATES.includes(state),
  waitIdsAmong: (db, ids) => [...cardReadsOfTheBus(db).waitStatesAmong(ids).keys()],
  appendEvent,
  netwatch: NETWATCH,
  cardStates: db => new Map(cardReadsOfTheBus(db).cardsWithTheirLines().map(card => [card.id, card.state] as const)),
  reducePending: (db, projections) => void reduce(db, 'pending', projections),
  openBus,
}

export function recordDecision(db: DatabaseSync, decision: Parameters<typeof recordDecisionWith>[1]): void {
  recordDecisionWith(db, decision, DECISION_EVENT_READS)
}

function cardWaitParts(): CardWaitParts {
  return {
    archiveSpentDecisions: db => archiveSpentDecisions(db, DECISION_EVENT_READS),
    prRow: (db, pr) => cardBusOfTheBus(db).prOf(pr) ?? undefined,
    prsOfCard: (db, cardId) => prs.ofCard(db, cardId).map(row => row.pr),
    cardFolds: busCardFolds(),
    amendLeavesTheWidenOfTheWaitUncovered: (db, cardId, waitOpened, amend) => amendLeavesTheWidenOfTheWaitUncoveredOn(cardBusOfTheBus(db), cardId, waitOpened, amend),
    closeWaitsOfAnEndedCard: (db, cardId, eventId) => closeWaitsOfAnEndedCardOn(endedCardBusOf(db), cardId, eventId),
  }
}

const PR_FIELDS = { isFullSha, prOf }

function sequenced(first: Fold, second: Fold): Fold {
  return (db, event) => {
    first(db, event)
    second(db, event)
  }
}

function followedBy(first: Readonly<Record<string, Fold>>, second: Readonly<Record<string, Fold>>): Record<string, Fold> {
  return {
    ...first,
    ...Object.fromEntries(Object.entries(second).map(([type, fold]) => {
      const before = first[type]
      return [type, before === undefined ? fold : sequenced(before, fold)]
    })),
  }
}

type CardLink = (db: DatabaseSync, cardId: number, pr: number, refusal: string | null, eventId: number) => void

function linkTheCardOfThePr(db: DatabaseSync, event: StoredEvent, pr: number, link: CardLink): void {
  const bus = cardBusOfTheBus(db)
  const cardId = bus.prOf(pr)?.card_id ?? event.card_id
  if (cardId !== null)
    link(db, cardId, pr, linkRefusalOn(bus, cardId), event.id)
}

export function busCardLinkFolds(): Record<string, Fold> {
  return {
    [PR_OBSERVED]: (db, event) => {
      if (event.pr !== null)
        linkTheCardOfThePr(db, event, event.pr, cardLinkObserved)
    },
    [PR_OPENED]: (db, event) => linkTheCardOfThePr(db, event, openedPrOf(event, PR_FIELDS), (...link) => cardPrOpened(BUS_CONTRACT, ...link)),
  }
}

function releaseTheCardsTheDecisionsAnswer(db: DatabaseSync, event: StoredEvent): void {
  for (const answer of answersOfTheDecisions(db, event.id, DECISION_EVENT_READS))
    cardsAnswered(BUS_CONTRACT, db, JSON.parse(answer.scope) as number[], answer.named, event.id, CARD_PR_READINGS)
}

export function busCardReleaseFolds(): Record<string, Fold> {
  return {
    [DECISION_RECORDED]: releaseTheCardsTheDecisionsAnswer,
    [DECISIONS_IMPORTED]: releaseTheCardsTheDecisionsAnswer,
  }
}

export function busPrFolds(): Record<string, Fold> {
  return followedBy(prFolds({
    transitions: { prMerged: cardPrMerged },
    fields: PR_FIELDS,
    cardOfBranch,
    links: cardBusOfTheBus,
    closed: closingTheWaitsOfAClosedPr(cardWaitParts()),
  }), busCardLinkFolds())
}

export function decisionFoldsOfTheBus(): Record<string, Fold> {
  return decisionFolds(DECISION_EVENT_READS)
}

export function busDecisionFolds(): Record<string, Fold> {
  return followedBy(decisionFoldsOfTheBus(), busCardReleaseFolds())
}

export function busOwnerWaitFolds(): Record<string, Fold> {
  return ownerWaitFolds({ commandOf: ownerWaitCommand, decisionFolds: busDecisionFolds(), answersOfTheDecisions: (db, eventId) => answersOfTheDecisions(db, eventId, DECISION_EVENT_READS), closeWaitsOfAnEndedCard: (db, cardId, eventId) => closeWaitsOfAnEndedCardOn(endedCardBusOf(db), cardId, eventId), eventsOf: (db, query) => events(db, query), latestIdOf: (db, type) => latestOfEachType(db, [type as EventType])[0]?.latest ?? null })
}

export function busProjections(): Projections {
  const roles = rolesProjection(LEASE_MS)
  return {
    folds: [releasingTakeoverOnPush(busPrFolds(), [PR_OBSERVED, PR_OPENED], db => new BusRead(db), cardBusOfTheBus), TASKS_PROJECTION.folds, CHAINS_PROJECTION.folds, roles.folds, busDecisionFolds(), busCardFolds(), busOwnerWaitFolds(), planFolds(), cardWaitFolds(cardWaitParts())],
    incremental: [roles, TASKS_PROJECTION, CHAINS_PROJECTION, CARDS_PROJECTION],
  }
}

function reduceRoles(db: DatabaseSync): void {
  for (const projection of busProjections().incremental.filter(each => each.table === 'roles'))
    BUS_CONTRACT.reduceProjection(db, projection)
}

const decisionsAt = (db: DatabaseSync, ts: string): InForceDecision[] => decisionsInForceAt(db, new Date(ts))

const [MERGED_PR_STATE, OPEN_PR_STATE, ANSWER_QUEUE] = ['merged', 'open', 'answer']

export const INBOX_PR_READINGS: InboxPrReadings = { mergedAt: (db, cardId) => prs.ofCard(db, cardId).filter(row => row.state === MERGED_PR_STATE).map(row => row.event_id) }

export const CONTINUATION_READS: ContinuationReads = {
  events,
  taskOf: tasks.byKey,
  answersOfCard: (db, cardId) => tasks.ofCard(db, cardId, { queue: ANSWER_QUEUE }),
  answers: db => tasks.ofQueue(db, ANSWER_QUEUE),
  openPrOf: (db, cardId) => prs.ofCard(db, cardId).filter(row => row.state === OPEN_PR_STATE).at(-1) ?? null,
}

export function composeBus(db: DatabaseSync): DatabaseSync {
  registerCardFunctions(db, CARD_BLOCKS)
  db.function(OWNER_QUESTION_ANSWERED, stop => stop === null ? 0 : Number(ownerQuestionAnsweredOn(cardBusOfTheBus(db), Number(stop), cardId => INBOX_PR_READINGS.mergedAt(db, cardId))))
  return db
}

export function openComposedBus(file: string = defaultBusPath()): DatabaseSync {
  return composeBus(openBus(file))
}

const mergeReadsUnder = (rules: CandidateRules): MergeBusReads => ({ eitherJournal: EITHER_JOURNAL, withdrawn: WITHDRAWN, questionOpen: QUESTION_OPEN, cardReads: busCardReads, byId, events, tasksOfQueue: tasks.ofQueue, recordedOrder, holdsTheTurn, noTurnHeldBeside, rowsWithAPass: mergeCandidateRows, rowsWithoutAPass: mergeCandidateRowsWithoutPass, decidedPastRoundLimit: (db, ts) => decidedPastRoundLimit(db, ts, rules), openMerges: (db, ts, rows) => openCandidates(db, ts, 'merge', rows, rules) })
const updateBusUnder = (rules: CandidateRules): UpdateBus => ({ ...BUS_CONTRACT, cardReads: busCardReads, taskRow, decisionKeyOf: (db, ts, cardId) => cardDecisionKeyOf('update', cardId, () => rules.decisionsAt(db, ts)), recordedOrder, holdsTheTurn, noTurnHeldBeside, rerunDueOn, withTheHeadsARerunIsDueOn, aMergeCandidate: (db, ts) => aMergeCandidate(db, ts, rules), decidedPastRoundLimit: (db, ts) => decidedPastRoundLimit(db, ts, rules), rowsAdmitted: (db, query, admits) => candidateRows(db, query, admits, rules.mergedCards(db)), openUpdates: (db, ts, rows) => openCandidates(db, ts, 'update', rows, rules), aDependencyUpdateDue: A_DEPENDENCY_UPDATE_DUE, aMergeSentToUpdate: A_MERGE_SENT_TO_UPDATE_ON_THE_HEAD, aTaskInFlight, completed: COMPLETED, mergeRefused: MERGE_REFUSED })
const witnessBusUnder = (rules: CandidateRules): WitnessReads => ({ cardBodyShaOf, anEventWhere, eventsWhere, latestEventIdWhere, events, allTasks: tasks.all, rowsAdmitted: (db, query, admits) => candidateRows(db, query, admits, rules.mergedCards(db)), openWitnesses: (db, ts, rows) => openCandidates(db, ts, 'witness', rows, rules) })

export const QUEUE_BUS: QueueBus = { events, byId, latest, appendEvent, inTransaction, openOwnerWait, allTasks: tasks.all, tasksOfQueue: tasks.ofQueue, cards: cardReadsOfTheBus, reviewTasks, withTheCardBody, openCandidates, mergeCandidateRows, closeCandidateRows, answersOfAnOldCardBody, deriveQueues, supersedeTask, withdrawTask, identityOfRow, keyOf, inPrOrder, onTheHead: onTheReviewedHead, reviewInputOf, supersededByTheHeadOrTheCardDecision: tasksTheHeadOrTheCardDecisionSupersedes, states: { leased: LEASED, completed: COMPLETED, stopped: STOPPED, superseded: SUPERSEDED, fault: FAULT }, liveStates: LIVE_STATES, underAPrBody: UNDER_A_PR_BODY, failuresToStop: FAILURES_TO_STOP, downgradeWaitOpen: DOWNGRADE_WAIT_OPEN, launchStopKey: LAUNCH_STOP_WITH_NO_PULL_REQUEST }

export function candidateRules(): QueueRules & MergeRules {
  const rules: QueueRules = {
    queues: QUEUE_BUS,
    prs: prs.all,
    mayRequeue: mayRequeue(),
    decisionsAt,
    mergeDecided: (db, ts, pr, head) => mergeDecidedPastRoundLimit(db, RULE_READS, ts, pr, head),
    outOfRounds: (db, queue, pr) => outOfRounds(db, RULE_READS, queue, pr),
    reviewedUnderTheCardDecision: (db, ts) => reviewedUnderTheCardDecision(cardDecisionReads(db, decisionsAt(db, ts), CARD_DECISION_SOURCES)),
    mergedCards: prs.mergedCards,
  }
  return { ...rules, fastLane: fastLaneOnTheBus(latest), bus: mergeReadsUnder(rules) }
}

export function reviewCandidatesOfTheBus(db: DatabaseSync, ts: string): QueuedTask[] {
  return reviewCandidates(db, ts, candidateRules())
}

export function closeCandidatesOfTheBus(db: DatabaseSync, ts: string): QueuedTask[] {
  return closeCandidates(db, ts, candidateRules())
}

export function roleToOwnerAtTheThresholds(db: DatabaseSync, ts: string, actor: string): RoleToOwner | null {
  return roleToOwner(ROLE_BUS, db, ts, actor, THRESHOLDS)
}

export function mayRequeue(): MayRequeue {
  return (db, ts, task) => mayRequeueUnderTheRounds(db, RULE_READS, ts, task)
}

export const witnessParts = (): WitnessParts => ({ bus: witnessBusUnder(candidateRules()), namesWitnesses: row => typeof row.text === 'string' && witnessesOf(row.text).length > 0 })
export const witnessChildIdentity = (): IdentityReader => detachedChildIdentity()
export const mergeParts = (): MergeParts => ({ rules: candidateRules(), laterShards: { named: unspentShardsOf('tasks.card_id', 'tasks.pr'), window: WINDOW_SHARDS_LIVE_AT } })
export const answerParts = (): AnswerParts => ({ bus: ANSWER_BUS, rules: candidateRules(), answered: ownerQuestionAnswered, continuations: (db, planned, how) => withDecidedContinuations(db, planned, how, CONTINUATION_READS), windowWho: WINDOW_WHO, nobodyHolds: cardBusOfTheBus })
export const updateParts = (): UpdateSourceParts => ({ bus: updateBusUnder(candidateRules()), topPriority: PRIORITIES[0] })

function reopenedReviews(rules: QueueRules): (db: DatabaseSync, ts: string) => RequeueRow[] {
  return (db, ts) => reviewsTheCardDecisionReopens(cardDecisionReads(db, decisionsAt(db, ts), CARD_DECISION_SOURCES), reviewCandidates(db, ts, rules), keyOf, key => taskRow(db, key))
}

export const CARD_CONDITIONS: readonly CardCondition[] = [
  { state: QUEUED_CARD, condition: 'admitted' },
  { state: RUNNING_CARD, condition: 'session launched' },
  { state: RUNNING_CARD, condition: 'session started by hand' },
  { state: IN_REVIEW_CARD, condition: 'pull request open' },
  { state: IN_REVIEW_CARD, condition: 'ci red' },
  { state: CHANGES_CARD, condition: 'verdict changes' },
  { state: READY_CARD, condition: 'verdict pass' },
  { state: MERGED_CARD, condition: 'pull request merged' },
  { state: FALLEN_CARD, condition: 'fell' },
  { state: DEFERRED_CARD, condition: 'deferred by the owner' },
  { state: STOPPED_CARD, condition: 'stopped on an owner question' },
  { state: STOPPED_CARD, condition: 'stopped on an agent question' },
]

export function cardAutomaton(): CardAutomaton {
  return automatonOf([QUEUED_CARD, RUNNING_CARD, IN_REVIEW_CARD, CHANGES_CARD, READY_CARD, MERGED_CARD, CLOSED_CARD, FALLEN_CARD, STOPPED_CARD, DROPPED_CARD, DEFERRED_CARD], [CLOSED_CARD, DROPPED_CARD], CARD_CONDITIONS)
}

export interface NamedQueueSource {
  node: string
  source: QueueSource
}

export function namedQueueSources(): NamedQueueSource[] {
  const rules = candidateRules()
  return [
    { node: 'answer', source: noCardTreeSource(QUEUE_BUS, prs) },
    { node: 'witness', source: witnessSource(witnessParts()) },
    { node: 'merge', source: mergeSource(mergeParts()) },
    { node: 'answer', source: downgradeParkedSource(QUEUE_BUS, prs) },
    { node: 'merge', source: dueAgainSource(QUEUE_BUS, prs, (db, ts) => [...mergeCandidates(db, ts, rules), ...updateCandidates(db, ts, updateParts())]) },
    { node: 'update', source: updateSource(updateParts()) },
    { node: 'review', source: causeGoneSource(QUEUE_BUS, prs, reopenedReviews(rules)) },
    { node: 'answer', source: stopNoLongerHoldsSource(QUEUE_BUS, prs, ownerQuestionAnswered, cardBusOfTheBus) },
    { node: 'window', source: settleSource(QUEUE_BUS, prs, cardBusOfTheBus) },
    { node: 'restart', source: restartSource(prs, rules) },
    { node: 'answer', source: answerSource(answerParts()) },
    { node: 'launch', source: launchSource(LAUNCH_BUS) },
  ]
}

export function queueSources(): QueueSource[] {
  return namedQueueSources().map(named => named.source)
}

function sourceSelects(source: QueueSource): CardsSelected {
  return (db, ts) => [
    ...(source.requeue?.(db, ts) ?? []).map(row => row.card_id),
    ...(source.enqueue?.(db, ts) ?? []).map(task => task.cardId),
  ]
}

function openOwnerWaitCards(db: DatabaseSync): number[] {
  const read = new BusRead(db)
  const closed = new Set(read.slice(OWNER_WAIT_CLOSED, ['id']).map(event => event.fields.id))
  return read.where({ card: ANY }).slice(OWNER_WAIT_OPENED, ['id']).filter(event => !closed.has(event.fields.id)).map(event => event.card!)
}

function cardsDeferredByTheOwner(db: DatabaseSync): number[] {
  const read = new BusRead(db).where({ card: ANY })
  const movedLast = new Map(read.slice(CARD_MOVED, [], 'last-per-card').map(event => [event.card!, event.id]))
  return read.slice(CARD_DEFERRED, [], 'last-per-card').filter(event => (movedLast.get(event.card!) ?? 0) < event.id).map(event => event.card!)
}

export function nodeCandidates(sources: readonly NamedQueueSource[] = namedQueueSources()): NodeCandidates[] {
  const rules = candidateRules()
  return [
    ...sources.map(named => ({ node: named.node, selects: sourceSelects(named.source) })),
    { node: 'review', selects: (db, ts) => reviewCandidates(db, ts, rules).map(task => task.cardId) },
    { node: 'merge', selects: (db, ts) => mergeCandidates(db, ts, rules).map(task => task.cardId) },
    { node: 'close', selects: (db, ts) => closeCandidates(db, ts, rules).map(task => task.cardId) },
    { node: 'supervisor', selects: db => unendedStarts(LEASE_HOLDER_BUS, db).map(start => start.card_id) },
    { node: OWNER, selects: db => [...openOwnerWaitCards(db), ...cardsDeferredByTheOwner(db)] },
  ]
}

const TASK_KEY_NAMED_BY = [TASK_ENQUEUED, TASK_REQUEUED] as const
const TASK_KEY_FIELD = ['task_key'] as const

export const DEAD_END_BUS: DeadEndBus = { appendEvent, inTransaction, byId, events, ofCard, currentHeadOf, liftHeldAtOpen, openOwnerWait, tasksOfCard: (db, card) => tasks.ofCard(db, card), cards: cardReadsOfTheBus, ownerWaitsReduced: (db, read) => readLastReduced(db, [OWNER_WAITS], read), leased: LEASED, read: LEASE_HOLDER_BUS.read }

export function deadEndEvents(db: DatabaseSync): DeadEndEvents {
  const read = new BusRead(db)
  return {
    bus: DEAD_END_BUS,
    lastStopReason: (card) => {
      const reason = read.where({ card }).slice(CARD_STOPPED, ['reason'], 'last')[0]?.fields.reason
      return typeof reason === 'string' ? reason : null
    },
    cardsOfUnclosedOwnerWaits: () => openOwnerWaitCards(db),
    cardsNobodyHolds: (heldElsewhere, ignoredActor) => cardsNobodyHoldsOn(cardBusOfTheBus(db), heldElsewhere, ignoredActor),
    holds: cardBusOfTheBus(db),
    latestTaskKey: (card) => {
      const named = TASK_KEY_NAMED_BY.flatMap(type => read.where({ card, present: TASK_KEY_FIELD }).slice(type, TASK_KEY_FIELD, 'last'))
      const key = named.sort((a, b) => b.id - a.id)[0]?.fields.task_key
      return typeof key === 'string' ? key : null
    },
    routedByADecision: card => decisionsInForceAt(db, new Date()).some(decision => decision.cards.includes(card)),
    unmergedDependencies: card => unmergedDependenciesOf(db, prs.mergedCards(db), card),
  }
}

export function deadEndParts(db: DatabaseSync, candidates: readonly NodeCandidates[] = nodeCandidates()): DeadEndParts {
  return { selecting: (card, ts) => selectingNodes(db, ts, candidates, card), events: deadEndEvents(db), relaunchesOnItsAnswer }
}

export function queuePass(): QueuePass {
  return { queues: QUEUE_BUS, prs, sources: queueSources(), mayRequeue: mayRequeue(), decisionsAt, held: (db, ts, work) => withDecisionsHeldAt(db, new Date(ts), work), cardBus: cardBusOfTheBus }
}

export function sliceParentsOnce(db: DatabaseSync, ts: string): SliceParentsBackfill | null {
  if (new BusRead(db).slice(SLICE_PARENTS_BACKFILLED, [], 'last').length > 0)
    return null
  return backfillPendingSliceParents(BUS_CONTRACT, db, ts)
}

export function deriveQueuesOfTheBus(db: DatabaseSync, ts: string): Derived {
  sliceParentsOnce(db, ts)
  return derivedQueues(db, ts, queuePass())
}

export function gateRunSpoolPlaces(env: NodeJS.ProcessEnv, busPath: string, repo: string): SpoolPlaces {
  return { homes: cardTreeRoots(env, busPath, repo).homes, spool: GATE_RUN_SPOOL }
}

export function weightsDriftWatch(gitHub: GitHub, busPath: string): (db: DatabaseSync) => DriftWatch {
  const ci = new GhCiRuns()
  return db => new WeightsDriftWatch({
    latestRuns: () => ci.successfulRunsOnMain(RUNS_LOOKED_BACK),
    shards: (run) => {
      const jobs = ci.jobsOfRun(run.databaseId)
      return jobs.kind === 'failed' ? { kind: 'unread', reason: jobs.reason } : vitestShardsOf(jobs.value.jobs)
    },
    measure: run => driftOfRun((id, artifact) => ci.downloadArtifact(id, artifact), gitHub, run),
    ledger: new BusWeightsRecompute({ bus: BUS_CONTRACT, cardStates: cardStatesOfTheBus, db, gitHub, hand: (cardId, file, text) => handFile(launchDirOf(homedir(), busPath), cardId, file, text), clock: () => new Date() }),
  })
}

export function busOrderTick(db: DatabaseSync, root: string): PrOrderTick {
  return prOrderTickAt(BUS_CONTRACT, db, root, PREFIX, orderEventsFrom((type, fields, after) => new BusRead(db, { from: after + 1 }).slice(type as EventType, fields as never)), () => cardReadsOfTheBus(db).openOwnerWaits(), card => cardContract(db, cardReadsOfTheBus(db), card)?.touches ?? null)
}

const BEFORE_ANY_SHARD_MS = 0

export function shardTermTick(db: DatabaseSync): ShardTerm {
  return new ShardTerm({
    noticeHours: SHARD_NOTICE_HOURS,
    renewal: shardRenewalCommand(WINDOW_SHARD_HOURS, FACTORY_MODES[1]),
    active: now => activeWindowShards(db, RULE_READS, now),
    expired: (now) => {
      const ended = new Set(expiredWindowShards(db, RULE_READS, now, SHARD_TERM_ACTOR).map(each => each.payload.id))
      return activeWindowShards(db, RULE_READS, new Date(BEFORE_ANY_SHARD_MS)).filter(shard => ended.has(shard.id))
    },
    noticed: id => events(db, { types: SHARD_TERM_WAITS, actorPrefix: SHARD_TERM_ACTOR }).some(opened => namesNoticeOf(String(opened.data?.text ?? ''), id)),
    ask: (wait, now, expiring) => inTransaction(db, () => {
      if (expiring !== null)
        appendEvent(db, windowShardEnded(SHARD_EXPIRED, SHARD_TERM_ACTOR, expiring, now))
      return openBusWait(db, cardReadsOfTheBus(db).closedWaitIds(), now.toISOString(), SHARD_TERM_ACTOR, { need: 'command', ...wait, lift: OWNER_ANSWER_LIFT })
    }),
    retire: (id, now) => void appendEvent(db, windowShardEnded(SHARD_EXPIRED, SHARD_TERM_ACTOR, id, now)),
  }, () => new Date(), PREFIX)
}

export const WAIT_LIFT_BUS: WaitLiftBus = { events, cards: cardReadsOfTheBus, closeOwnerWait, currentHeadOf, headPassed, mergeOfPr, inTransaction, queueTask }

export function waitLiftParts(db: DatabaseSync, clock: () => Date): WaitLiftParts {
  return {
    bus: WAIT_LIFT_BUS,
    decidedForTheCardSince: (card, eventId) => {
      const recorded = new BusRead(db, { from: eventId + 1 }).slice(DECISION_RECORDED, ['decision_id']).map(each => Number(each.fields.decision_id))
      return decisionsInForceAt(db, clock()).some(each => each.cards.includes(card) && recorded.includes(each.decisionId))
    },
    unmergedDependencies: card => unmergedDependenciesOf(db, prs.mergedCards(db), card),
    liftOfAnUnliftedWait: liftOfAWaitOpenedBeforeLifts,
    cardMerged: card => prs.mergedCards(db).includes(card) || events(db, { types: MERGE_RECORDS, card, limit: 1 }).length > 0,
    pathsOutsideTheTouches: (card, paths) => pathsOutsideTheBody(db, card, paths.join('\n')),
    taskAfterALiftedStop: stop => taskAfterALiftedStop(db, stop),
    holds: cardBusOfTheBus(db),
    liveShards: () => activeWindowShards(db, RULE_READS, clock()),
  }
}

const STATES_A_LIFTED_STOP_QUEUES: readonly string[] = ['stopped', 'queued']

const ANSWER_ACTOR_PREFIX = 'worker:answer:'

function taskAfterALiftedStop(db: DatabaseSync, stop: LiftedStop): QueuedTask | null {
  if (!STATES_A_LIFTED_STOP_QUEUES.includes(cardReadsOfTheBus(db).cardsWithAState().get(stop.card) ?? ''))
    return null
  if (stop.actor?.startsWith(ANSWER_ACTOR_PREFIX) === true) {
    const head = stop.pr === null ? null : currentHeadOf(db, stop.pr)
    return { queue: 'answer', cardId: stop.card, ...(stop.pr === null ? {} : { pr: stop.pr }), ...(head === null ? {} : { head }), stop: stop.event }
  }
  const generation = launchGenerationOf(LAUNCH_BUS, db, stop.card)
  return generation === null ? null : { queue: 'launch', cardId: stop.card, generation }
}

export function liftOfAWaitOpenedBeforeLifts(wait: UnliftedWait): WaitLift | null {
  if (wait.actor === DEAD_END_ACTOR)
    return { on: DEAD_END_LIFTS }
  if (isEmptyRoundWaitText(wait.text, wait.card))
    return { on: EMPTY_ROUND_LIFTS }
  if (isFaultedAnswerWaitText(wait.text))
    return faultedAnswerLift(null)
  return null
}

const UNENDED_STATES: readonly string[] = ['queued', 'stopped']

function mergeSeenOf(pull: PullRequestState, card: number | null): MergeSeen {
  const commit = pull.mergeCommit?.oid ?? null
  return { pr: pull.number, card, branch: pull.headRefName, commit: isFullSha(commit) ? commit : null, mergedBy: pull.mergedBy?.login ?? null, mergedAt: pull.mergedAt }
}

function mergeOnGitHub(gh: GhCaller, ask: MergeAsk): MergeSeen | null {
  if (ask.pr !== null) {
    const read = pullRequestState(gh, ask.pr)
    return read.kind === 'read' && isMerged(read.value) ? mergeSeenOf(read.value, ask.card) : null
  }
  if (ask.card === null || ask.branch === null)
    return null
  const read = mergedPullRequestsOfBranch(gh, ask.branch)
  const pull = read.kind === 'read' ? mergeOfTheCard(read.value, ask.card, ask.admittedAt) : null
  return pull === null ? null : mergeSeenOf(pull, ask.card)
}

export function mergeReadingParts(db: DatabaseSync, gh: GhCaller): MergeReadingParts {
  return {
    bus: WAIT_LIFT_BUS,
    unendedCards: () => [...cardReadsOfTheBus(db).cardsWithAState()].flatMap(([card, state]) => UNENDED_STATES.includes(state) ? [card] : []),
    branchOf: card => cardContract(db, cardReadsOfTheBus(db), card)?.branch ?? null,
    mergeOnGitHub: ask => mergeOnGitHub(gh, ask),
    recordMerge: (ts, seen) => appendEvent(db, prClosed(ts, { pr: seen.pr, cardId: seen.card, branch: seen.branch, merged: true, commit: seen.commit, mergedBy: seen.mergedBy, mergedAt: seen.mergedAt })),
  }
}

export function waitLiftsTick(db: DatabaseSync, clock: () => Date = () => new Date(), gh: GhCaller | null = null): { step: () => string[] } {
  const merges = gh === null ? null : new UnrecordedMerges(db, clock, mergeReadingParts(db, gh))
  const lifts = new WaitLifts(db, clock, waitLiftParts(db, clock))
  return { step: () => [...merges?.step() ?? [], ...lifts.step()].map(line => `${PREFIX}${line}`) }
}

const prefixed = (tick: { step: () => string[] }): { step: () => string[] } => ({ step: () => tick.step().map(line => `${PREFIX}${line}`) })

export function runBusParts(): Omit<RunBus<Projections>, 'windowRequests' | 'netWatchOf' | 'pollLine' | 'boardTimer'> {
  return {
    supervisor: SUPERVISOR_BUS,
    dirOf: BUS_CONTRACT.dirOf,
    holders: LEASE_HOLDER_BUS,
    ownerWait: (db, ts, text, command) => BUS_CONTRACT.openOwnerWait(db, cardReadsOfTheBus(db).closedWaitIds(), ts, BUS_CONTRACT.queueActor, { need: 'command', text, command, lift: { on: ['owner-answer'] } }),
    cardReads: cardReadsOfTheBus,
    endedCardBus: cardBusOfTheBus,
    compose: composeBus,
    projections: busProjections,
    deriveQueues: deriveQueuesOfTheBus,
    statusBus: STATUS_BUS,
    client: clientAdapterOfTheBus,
    cards: cardTransitions,
    deadEndParts: db => deadEndParts(db),
    boardThread: BUS_CONTRACT.boardTimerProcess,
    boardPeriodMs: BOARD_TIMER_PERIOD_MS,
  }
}

export function reviewBgBusOf(shadowProblems: ReviewBgBus['shadowProblems']): ReviewBgBus {
  return { openBus: SUPERVISOR_BUS.openBus, shadowProblems, holders: LEASE_HOLDER_BUS, reviewProcess: SUPERVISOR_BUS.reviewProcess, instanceFile: REVIEW_INSTANCE_FILE, markers: REVIEW_WORKER_MARKERS }
}

export function supervisorProcessBusOf(review: ReviewBgBus): SupervisorProcessBus {
  return {
    supervisor: SUPERVISOR_BUS,
    cards: cardTransitions,
    review: reviewLaunch(() => busShadowProblemsOn(review, SUPERVISOR_BUS.defaultBusPath())),
    startReviewWorker: (launch, busDir, env, processes) => startReviewWorkerOn(review, launch, busDir, env, processes),
  }
}

export function orderAndShardTermTicks(db: DatabaseSync, root: string): { step: () => string[] } {
  const ticks = [busOrderTick(db, root), shardTermTick(db), waitLiftsTick(db, () => new Date(), ghInRepositoryOf(root, execGh)), prefixed(releaseWaitsTick(RELEASE_WAIT_BUS, db, () => new Date()))]
  return { step: () => ticks.flatMap(tick => tick.step()) }
}
