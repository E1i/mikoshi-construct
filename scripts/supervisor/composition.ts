import type { CardsOfTheBus } from '../../src/commands/intake/numbers.js'
import type { CardAutomaton, CardCondition } from '../ci/card-automaton.js'
import type { BoundReadOnlyBus, OwnerWaitNeed } from '../core/bus-readings.js'
import type { Understood } from '../core/bus-version.js'
import type { CardPrReadings } from '../core/card/card-automaton.js'
import type { SliceParentsBackfill } from '../core/card/card-bodies.js'
import type { CardBus, CardReads, OpenDecisionWait } from '../core/card/card-reads.js'
import type { OnAConnection } from '../core/card/card-wait-rows.js'
import type { CardDecisionSources } from '../core/decisions/card-decisions.js'
import type { ScopedDecision } from '../core/decisions/decision-tables.js'
import type { InboxPrReadings } from '../core/decisions/inbox.js'
import type { EventType } from '../core/events/events.js'
import type { CardTransitions, HolderStart, Lease, PullHead } from '../core/lease.js'
import type { ComposedNodeSupply, DetectionMode, NodeDeclaration, NodeKind, ProcessIdentity, Scope, WorkerIdentity } from '../core/node.js'
import type { PrOrderTick } from '../core/order/turn.js'
import type { Derived, MayRequeue, QueuedTask, QueueSource } from '../core/queue.js'
import type { Projections } from '../core/reducer.js'
import type { DecisionJournal, DecisionPort, DecisionRepository } from '../core/repositories/decision-repository.js'
import type { PullRequestObservationPort } from '../core/repositories/pull-request-observation-repository.js'
import type { CardsSelected, NodeCandidates, QueueBus, QueuePass, QueuePort, QueueRules, QueuesOf } from '../core/repositories/queue-repository.js'
import type { RoundPort } from '../core/repositories/round-repository.js'
import type { RuleRepository } from '../core/repositories/rule-repository.js'
import type { WaitPort, WaitRepository } from '../core/repositories/wait-repository.js'
import type { ReportBus } from '../core/session/report.js'
import type { Fold, StoredEvent } from '../core/stored.js'
import type { CardBodyReader } from '../intake/parking-reads.js'
import type { AnswerParts } from '../nodes/answer/answer-candidates.js'
import type { SlotFiller } from '../nodes/launch/filler.js'
import type { MergeParts, MergeRules } from '../nodes/merge/merge-candidates.js'
import type { DriftWatch } from '../nodes/merge/weights-drift.js'
import type { UpdateSourceParts } from '../nodes/update/update-candidates.js'
import type { DerivedHolds, ThresholdSet } from '../nodes/update/update-executor.js'
import type { WitnessParts } from '../nodes/witness/witness-candidates.js'
import type { ClientAdapter, Refusal, Role } from '../ports/client/contract.js'
import type { GhCaller } from '../ports/gh.js'
import type { GitHub } from '../ports/github.js'
import type { NetWatchBus } from '../ports/netwatch.js'
import type { BoardReads } from '../window/board.js'
import type { PlanParts } from '../window/plan-folds.js'
import type { RequestBusReads, RequestBusWrites, WindowRequestBus } from '../window/window-requests.js'
import type { DetachedLaunch } from './bg.js'
import type { CardWaitParts, EndedCardBus, OwnerWaitParts } from './card-waits.js'
import type { DeadEndEvents, DeadEndParts } from './dead-ends.js'
import type { SpoolPlaces } from './gate-run-spool.js'
import type { SessionMeasure } from './heartbeat.js'
import type { ReleaseWaits } from './release-waits.js'
import type { MergeReadingParts, WaitLiftParts } from './wait-lifts.js'
import { randomUUID } from 'node:crypto'
import process from 'node:process'
import { blocksJsonOfLine } from '../../src/card/grammar.js'
import { WINDOW_WHO } from '../../src/card/parking.js'
import { readAttachRecord } from '../../src/commands/attach/record.js'
import { goalOf } from '../../src/commands/board/goal.js'
import { automatonOf, selectingNodes } from '../ci/card-automaton.js'
import { GATE_RUN_SPOOL } from '../ci/gate-runs.js'
import { ANSWER_BUS_PARTS, appendedAndFolded, ARCHIVE_READINGS, BUS_CONTRACT, LEASE_HOLDERS, SUPERVISOR_DB } from '../core/bus-adapter.js'
import { ANY, BusRead } from '../core/bus-read/index.js'
import { blocksOfCardLine, busCardReads, CARDS, latestOfEachType, OPEN_OWNER_STOP_OF_CARD, OWNER_QUESTION_ANSWERED, OWNER_WAITS, readCurrent, readLastReduced, readOnlyBusAt } from '../core/bus-readings.js'
import { BUS_VERSION, BUS_VERSION_RECORD } from '../core/bus-version.js'
import { appendedOnCard, cardFolds, cardLinkObserved, cardPrMerged, cardPrOpened, CARDS_PROJECTION, cardsAnswered, CHANGES_CARD, CLOSED_CARD, DEFERRED_CARD, DROPPED_CARD, FALLEN_CARD, IN_REVIEW_CARD, MERGED_CARD, QUEUED_CARD, READY_CARD, RUNNING_CARD, STOPPED_CARD } from '../core/card/card-automaton.js'
import { admittedCardVersion, backfillPendingSliceParents, cardOfBranch, foldCardBody, pathsOutsideTheBody } from '../core/card/card-bodies.js'
import { registerCardFunctions } from '../core/card/card-functions.js'
import { cardReadsOf } from '../core/card/card-reads.js'
import { closeOpenWaitsOfCard, foldsOver, followedBy, waitClosedBefore, waitRowsOf } from '../core/card/card-wait-rows.js'
import { ownerWaitCommand, shardRenewalCommand } from '../core/command-registry/owner-commands.js'
import { appendEvent, BOARD_STALE_TICKS, BOARD_TIMER_PERIOD_MS, closeOwnerWait, currentHeadOf, defaultBusPath, headPassed, inTransaction, lastBoardBeat, liftHeldAtOpen, mergeOfPr, openBoardBeatWriter, openBus as openBusFile, openBusWait, openOwnerWait, OWNER_ANSWER_LIFT, recordBeat, retirePreviousGeneration, schemaIsLeftToMain } from '../core/db.js'
import { cardDecisionReads, reviewedUnderTheCardDecision } from '../core/decisions/card-decisions.js'
import { amendLeavesTheWidenOfTheWaitUncoveredOn, CARD_BLOCKS, OWNER, ownerQuestionAnsweredOn } from '../core/decisions/inbox.js'
import { all, bodiesAdmittedBySource, bodiesAdmittedBySourceForAPr, BY_CARD, BY_PR, byId, cardIdsInEvents, countOf, EITHER_JOURNAL, eventLog, events, eventsSince, lastEventId, lastMainSha, lastPer, lastPrLifecycleEvent, lastStatusSetOnHead, lastTsPerActor, latest, latestPrInTheBus, latestTs, mergeRecordOf, ofCard, ofPr, openPrsAmong, processBeats, REVIEWS_OF_A_PR, reviewsOfPr, shardUsedByRun, signStampsSince, unanswered, unendedWindowShardRows, unspentShardRows } from '../core/events-query.js'
import { CARD_DEFERRED, CARD_MOVED, CARD_PLANNED, CARD_STOPPED, CARD_UNPLANNED, DECISION_EXPIRED, DECISION_RECORDED, DECISIONS_IMPORTED, DECISIONS_PROJECTED, MERGE_DONE, OWNER_WAIT_CLOSED, OWNER_WAIT_OPENED, PLAN_BACKFILLED, PLAN_CLOSED, PLAN_ITEM_ADDED, PLAN_ITEM_LINKED, PLAN_ITEM_REMOVED, PLAN_OPENED, PR_OBSERVED, PR_OPENED, SHARD_EXPIRED, SLICE_PARENTS_BACKFILLED, TASK_ENQUEUED, TASK_REQUEUED } from '../core/events/events.js'
import { A_CARD_DECISION_REOPENS, generationOfKey, HEAVY_RUNS, latestCardDecision, prOf, QUEUES, REVIEW_ROUNDS, reviewInputOf, tasksTheHeadOrTheCardDecisionSupersedes } from '../core/identifiers.js'
import { FACTORY_WORKERS } from '../core/layout/factory-paths.js'
import { closeDrain, expireLeases, grantOrder, HEARTBEAT_QUEUES, judgeHolders, LEASE_FOLDS, leasedOn, leaseNext, leasesHeldBy, openDrain, queueHeldByGeneration, retireHolders, retiringPids } from '../core/lease.js'
import { DRY_RUN_ACTOR, foreignVersion, instanceOf, LIVE_REVIEWER, moveCursor, NodeRefused, openCursor, provenIdentity, recordWorkerIdentity, SWITCH_FLAG, UNHANDED, WINDOW_ACTOR } from '../core/node.js'
import { closedKey, failuresOfTheLastObservation, NETWATCH, pathsOfTheLastObservation, prClosed, previousObservationOf, reopeningOf } from '../core/observations.js'
import { orderEventsFrom, prOrderTickAt } from '../core/order/turn.js'
import { plans } from '../core/plan/plan-readings.js'
import { shardTermQuestion } from '../core/ports/bus-questions.js'
import { cardsNobodyHoldsOn } from '../core/pr/cards-nobody-holds.js'
import { linkRefusalOn, openedPrOf, prFolds } from '../core/pr/pr-folds.js'
import * as prs from '../core/pr/pr-readings.js'
import { MUTATION_FOLDS } from '../core/quality/mutation-rows.js'
import { answersOfAnOldCardBody, appendedAndReduced, cardBodyShaOfCard, closeCandidateRows, COMPLETED, deriveQueues, DOWNGRADE_WAIT_OPEN, FAILURES_TO_STOP, FAULT, identityOfRow, inPrOrder, keyOf, latestTurnOf, LAUNCH_STOP_WITH_NO_PULL_REQUEST, LEASE_MS, LEASED, LIVE_STATES, mergeCandidateRows, onTheHead as onTheReviewedHead, openCandidates, queueTask, queueTaskWithin, reviewTasks, STOPPED, SUPERSEDED, supersedeTask, TASK_FOLDS, TASKS_PROJECTION, UNDER_A_PR_BODY, unmergedDependenciesOf, withdrawTask, withdrawTaskWithin, withTheCardBody } from '../core/queue.js'
import { PROJECTION_KEYS, projectionDump, reduce, reducedThrough } from '../core/reducer.js'
import { answerCardReadsOf } from '../core/repositories/answer-repository.js'
import { cardBodiesOn, cardBodyReadsOf } from '../core/repositories/card-body-repository.js'
import { decisionJournalOf, decisionRepositoryOf, dropTheStateOfAnEarlierVersion, endDecisionsArchivedByAnEarlierVersion } from '../core/repositories/decision-repository.js'
import { nodeRepositoryOf } from '../core/repositories/node-repository.js'
import { ownerAnswerRepositoryOf } from '../core/repositories/owner-answer-repository.js'
import { planRepositoryOf } from '../core/repositories/plan-repository.js'
import { candidateRepositoryOf, nodeCandidatesOn, queuePassOf, queueRepositoryOf } from '../core/repositories/queue-repository.js'
import { roundReadsOf, roundRepositoryOf } from '../core/repositories/round-repository.js'
import { decisionsInForceOn, ruleRepositoryOf } from '../core/repositories/rule-repository.js'
import { sessionBeatRepositoryOf, sessionBeatsAt } from '../core/repositories/session-beat-repository.js'
import { waitRepositoryOf } from '../core/repositories/wait-repository.js'
import { windowBoardRepositoryOf } from '../core/repositories/window-board-repository.js'
import { latestTurnIdOf, openOwnerStopOf } from '../core/repositories/window-request-repository.js'
import { CHECK_MS, TICK_MS } from '../core/session/cadence.js'
import { CHAINS_PROJECTION } from '../core/session/chain.js'
import { ghInRepositoryOf } from '../core/session/places.js'
import { rolesProjection } from '../core/session/roles.js'
import { payloadOf, storedByKey } from '../core/stored.js'
import * as tasks from '../core/tasks-query.js'
import { busHeldCards } from '../intake/bus-intake.js'
import { cardContract } from '../intake/card-contract.js'
import { INTAKE_BUS, windowBaseWitnessesOn } from '../intake/intake-ports.js'
import { intakeRepositoryOf } from '../intake/intake-repository.js'
import { cardBodyReaderOf } from '../intake/parking-reads.js'
import { faultedAnswerLift, isFaultedAnswerWaitText } from '../nodes/answer/answer-executor.js'
import { relaunchesOnItsAnswer } from '../nodes/answer/answered-stop-route.js'
import { cardTreeReading, realCardTrees, recordedTreeOf } from '../nodes/answer/card-tree.js'
import { EMPTY_ROUND_LIFTS, isEmptyRoundWaitText } from '../nodes/answer/duties/source.js'
import { launchGenerationOf } from '../nodes/launch/card-lives.js'
import { mainCheckoutOf } from '../nodes/launch/lane-assign.js'
import { pathsClosedToSessions } from '../nodes/launch/launch-starter.js'
import { BusDecisions, DECISION_FOLDS } from '../policy/decisions/index.js'
import { answersOfTheDecisions } from '../policy/decisions/wait-folds.js'
import { mayRequeueUnderTheRounds, mergeDecidedPastRoundLimit, outOfRounds, RECUT_ACTOR } from '../policy/round-limit-decision.js'
import { activeWindowShards, cardDecisionCommand, decisionsInForceAt, expiredWindowShards, SHARD_NOTICE_HOURS, WINDOW_SHARD_HOURS, windowShardEnded, withDecisionsHeldAt } from '../policy/shards.js'
import { cardAllowancesIn } from '../policy/touch-scope.js'
import { claudeAdapterWith } from '../ports/client/claude/adapter.js'
import { execGh } from '../ports/gh.js'
import { isFullSha } from '../ports/identifier-shapes.js'
import { settingsFlag, shiftSettings } from '../ports/shift-settings.js'
import { requiredCheckOf } from '../ports/snapshot.js'
import { busWorktreeHome, cardTree, cardTreeRoots } from '../ports/worktree-home.js'
import { clientPortOf } from '../window/loop.js'
import { foldPlanEvent } from '../window/plan-folds.js'
import { releasingTakeoverOnPush } from '../window/takeover-push-release.js'
import { fastLaneOnTheBus } from '../window/window-prs.js'
import { PREFIX } from './bg.js'
import { CARD_WAIT_FOLDS, closeTheWaitsOfAClosedPr, closeWaitsOfAnEndedCardOn, closeWaitsOpenedBeforeTheEndOn, OWNER_WAIT_FOLDS } from './card-waits.js'
import { ANSWER_BUS as ANSWER_NODE_BUS, answerParts as answerPartsWith, answerQueueRow, downgradeParkedRow, noCardTreeRow, stopNoLongerHoldsRow } from './composition-answer.js'
import { closeCardsSelected, closesDue } from './composition-close.js'
import { LAUNCH_BUS, launchQueueRow, mutationFiller as mutationFillerOver, packVerdicts } from './composition-launch.js'
import { MERGE_BUS as MERGE_NODE_BUS, mergeCardsSelected, mergeParts as mergePartsUnder, mergeQueueRow, mergeReadsUnder, mergesDue, mutationSurvivorsWatch as mutationSurvivorsWatchOver, weightsDriftWatch as weightsDriftWatchOver } from './composition-merge.js'
import { REVIEW_BUS as REVIEW_NODE_BUS, reviewCardsSelected, reviewQueueRow, reviewsDue } from './composition-review.js'
import { derivedHolds as derivedHoldsUnder, ratchetThresholdSets as ratchetThresholdSetsIn, UPDATE_BUS as UPDATE_NODE_BUS, updateParts as updatePartsUnder, updateQueueRow, updatesDue } from './composition-update.js'
import { witnessParts as witnessPartsUnder, witnessQueueRow } from './composition-witness.js'
import { derivedQueues, dueAgainSource, restartSource, settleSource } from './derive-queues.js'
import { unendedStarts } from './expected-time.js'
import { busSessionPulseOn, ownStart, recordProcessHeartbeatOn, stillSilent } from './heartbeat.js'
import { SILENT_MS } from './liveness-sites.js'
import { recordedAdapterOf, recordedClientOf, recordedProcessesOf, storedMachineIdentities } from './machine-table.js'
import { mergeOnGitHub } from './merge-on-github.js'
import { releaseWaitsTick, unreleasedMainShas } from './release-waits.js'
import { slotsOf, slotsVariable } from './scheduler.js'
import { namesNoticeOf, namesTermEndOf, SHARD_TERM_ACTOR, ShardTerm } from './shard-term.js'
import { signal } from './signal-sent.js'
import { closeStandingWaits, UnrecordedMerges, WaitLifts } from './wait-lifts.js'
import { FACTORY_MODES } from './workers.js'

export type { HolderProcess, HolderStart, ProcessStartOf } from '../core/lease.js'
export { sessionOfAnyClient } from '../ports/client/index.js'
export { windowDecisionOfTheCard as windowDecisionOfTheBus } from './card-waits.js'
export { CONTINUATION_READS } from './composition-answer.js'
export { CLOSE_BUS } from './composition-close.js'
export { LAUNCH_BUS, launchSessionEnv } from './composition-launch.js'
export { mainOverlapAt } from './composition-merge.js'
export { cardSessionMeasure } from './composition-review.js'
export { WITNESS_BUS, witnessChildIdentity } from './composition-witness.js'
export type BusConnection = ReturnType<typeof openBusFile>

function openBus(...bus: Parameters<typeof openBusFile>): BusConnection {
  const db = openBusFile(...bus)
  endDecisionsArchivedByAnEarlierVersion(db, { appendEvent, netwatch: NETWATCH, inTransaction, reduceTheEnds: bus => void reduce(bus, 'pending', busProjections()) }, new Date())
  if (!schemaIsLeftToMain(...bus))
    dropTheStateOfAnEarlierVersion(db, { inTransaction })
  return db
}

export const SESSION_BUS = { openBus, appendEvent, inTransaction, recordBeat, storedByKey, busCardReads, BY_CARD, EITHER_JOURNAL, events, eventLog, lastPer, latest, processBeats, allTasks: tasks.all, HEAVY_RUNS, LEASE_FOLDS, TASK_FOLDS, projectionKeys: () => PROJECTION_KEYS, projectionDump, reduce, reducedThrough, watermarkOf: BUS_CONTRACT.watermarkOf, archivedInState: BUS_CONTRACT.archivedInState } as const
export const LEASE_HOLDER_BUS = { ...LEASE_HOLDERS, heartbeats: SESSION_BUS, cardsWithAState: (db: BusConnection) => cardReadsOfTheBus(db).cardsWithAState() } as const
export const SUPERVISOR_BUS = { ...LEASE_HOLDER_BUS, ...SUPERVISOR_DB, reducedThrough, openBus, defaultBusPath, appendEvent, events, latest, reduce, reduceProjections: (db: BusConnection, scope: Parameters<typeof reduce>[1]) => reduce(db, scope, busProjections()), EITHER_JOURNAL, closeDrain, judgeHolders, leasesHeldBy, openDrain, queueHeldByGeneration, retireHolders, retirePreviousGeneration, retiringPids } as const
export type SupervisorBus = typeof SUPERVISOR_BUS
export const ANSWER_BUS = { ...ANSWER_NODE_BUS, heartbeats: SESSION_BUS, cardsOf: cardReadsOfTheBus, read: LEASE_HOLDER_BUS.read } as const
export const WINDOW_SESSION_BUS = { ...SESSION_BUS, portAt: busPortAt, openStore: openBoardBeatWriter, slicesOf: (db: BusConnection) => new BusRead(db), byId, BY_PR, lastEventId, eventsSince, readCurrent, CARDS, OWNER_WAITS, tasksOfQueue: tasks.ofQueue, lastBoardBeat, BOARD_STALE_TICKS, BOARD_TIMER_PERIOD_MS, HEARTBEAT_QUEUES, windowActor: WINDOW_ACTOR, cardTree, busWorktreeHome } as const
const LIVE_VERDICT_BUS = { events, LIVE_REVIEWER, DRY_RUN_ACTOR, NodeRefused } as const
export const STATUS_BUS = { events, lastStatusSetOnHead, appendEvent, openCursor, moveCursor } as const
export const FACTORY_BUS = { version: BUS_VERSION, versionRecord: BUS_VERSION_RECORD, open: openBus } as const
export const MERGE_BUS = { ...LIVE_VERDICT_BUS, ...MERGE_NODE_BUS } as const
export const UPDATE_BUS = { ...LIVE_VERDICT_BUS, ...UPDATE_NODE_BUS } as const
export const ROLE_BUS = { ...BUS_CONTRACT, processBeats, signStampsSince, windowActor: WINDOW_ACTOR, ownerAnswerLift: OWNER_ANSWER_LIFT, leaseMs: LEASE_MS, reduceRoles } as const
export const RESTART_BUS = { ...ROLE_BUS, cardReads: busCardReads, expireLeases, leaseNext, recordWorkerIdentity } as const
const WAIT_BUS: WaitPort = { events, appendEvent, cards: cardReadsOfTheBus, openOwnerWait, closeOwnerWait, currentHeadOf, headPassed, mergeOfPr, inTransaction, queueTask }
export const sessionBeatsOfTheBus = (db: BusConnection): ReturnType<typeof sessionBeatRepositoryOf> => sessionBeatRepositoryOf(db, SESSION_BUS)

export function waitsOfTheBus(db: BusConnection): WaitRepository {
  return waitRepositoryOf(db, WAIT_BUS)
}

export function releaseWaitsOfTheBus(db: BusConnection): ReleaseWaits {
  return { ...waitsOfTheBus(db), slices: () => new BusRead(db), ownerAnswerLift: OWNER_ANSWER_LIFT }
}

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

export function workerIdentity(worker: string, start: HolderStart, env: NodeJS.ProcessEnv, own: () => ProcessIdentity | null): WorkerIdentity {
  return { worker, pid: start.pid, started: start.started, ...instanceOf(env), ...provenIdentity(start, own()) }
}

export function recordOwnStart(db: BusConnection, kind: string, env: NodeJS.ProcessEnv, own: () => ProcessIdentity | null): boolean {
  try {
    const { instance } = instanceOf(env)
    const worker = `worker:${kind}:${instance === UNHANDED ? randomUUID() : instance}`
    return recordWorkerIdentity(db, new Date().toISOString(), workerIdentity(worker, ownStart(Date.now), env, own))
  }
  catch {
    return false
  }
}

export function requiredCheckAt(root?: string): string {
  return requiredCheckOf(readAttachRecord, root)
}

export function nodeLiveness(): NodeLiveness {
  return { silentMs: SILENT_MS }
}

export type { SessionMeasure as CardSessionMeasure, DetectionMode, NodeDeclaration, Scope }

export function refusesForeignCard(db: BusConnection, lease: Lease, understands: Understood): string | null {
  const version = admittedCardVersion(BUS_CONTRACT, db, lease.cardId)
  return version === null ? null : foreignVersion(understands, 'card', version, `card #${lease.cardId} (${lease.taskKey})`)
}

export const RULE_READS = { all, ofCard, ofPr, reviewsOfPr, mergeRecordOf, bodiesAdmittedBySource, bodiesAdmittedBySourceForAPr, unendedWindowShardRows, unspentShardRows, shardUsedByRun, reviewRounds: REVIEW_ROUNDS } as const
export const rulesOf = (db: BusConnection): RuleRepository => ruleRepositoryOf(db, RULE_READS)
const PR_WRITES = { EITHER_JOURNAL, closedKey, latestPrInTheBus, leasedOn, reopeningOf } as const
export const REVIEW_BUS = { ...REVIEW_NODE_BUS, ...RULE_READS, ...PR_WRITES, cardsOf: cardReadsOfTheBus } as const
const REQUEST_READS: Omit<RequestBusReads, 'holdsOf' | 'cardsOf' | keyof typeof BUS_CONTRACT> = { ...RULE_READS, latestAnswerOf: ANSWER_BUS_PARTS.latestAnswerOf, storedByKey, unanswered, cardIdsInEvents, taskOf: tasks.byKey, cardBodyShaOfCard, openOwnerStopOf: (db, cardId) => openOwnerStopOf(db, cardId, OPEN_OWNER_STOP_OF_CARD), reviewInputOf, cardTree: (env, busPath, card) => cardTree(env, busPath, card), latestTurnIdOf: (db, cardId) => latestTurnIdOf(db, cardId, latestTurnOf), queues: QUEUES, failuresToStop: FAILURES_TO_STOP, launch: LAUNCH_BUS, windowActor: WINDOW_ACTOR }
const REQUEST_WRITES: Omit<RequestBusWrites, keyof typeof BUS_CONTRACT> & typeof PR_WRITES = { ...PR_WRITES, appendedAndReduced, queueTask, queueTaskWithin, withdrawLaunchWithin: (db, ts, task, reason) => withdrawTaskWithin(db, ts, identityOfRow({ ...task, queue: 'launch' }), reason), ownerWaits: { openOwnerWait, closeOwnerWait }, closedPrEvent: (db, ts, closed) => prClosed(ts, closed, reopeningOf(db)(closed.pr)), baseWitnesses: (witnesses, repository) => windowBaseWitnessesOn(signal)(witnesses, repository), closedPaths: pathsClosedToSessions }

export function windowRequestBus(): typeof BUS_CONTRACT & typeof PR_WRITES & WindowRequestBus {
  return { ...BUS_CONTRACT, holdsOf: cardBusOfTheBus, cardsOf: cardReadsOfTheBus, ...REQUEST_READS, ...REQUEST_WRITES }
}

export function busPortAt(busPath: string): BoundReadOnlyBus {
  return readOnlyBusAt(busPath, BUS_CONTRACT.openReadOnly)
}

export function cardStatesOfTheBus(db: BusConnection): CardsOfTheBus {
  return busHeldCards(intakeRepositoryOf(db, INTAKE_BUS))
}

export function cardReadsOfTheBus(db: BusConnection): CardReads<OwnerWaitNeed> {
  return cardReadsOf<OwnerWaitNeed>(db, busCardReads(db))
}

export function boardReadsOfTheBus(db: BusConnection): BoardReads {
  const [reads, cards] = [busCardReads(db), cardReadsOfTheBus(db)]
  return {
    ...reads,
    ...windowBoardRepositoryOf(db, reads),
    cards,
    slices: new BusRead(db),
    goalAt: now => goalOf(db, now, { busReads: () => reads, cardReads: () => cards }),
    windowShardsAt: now => activeWindowShards(rulesOf(db), now),
    countOf: query => countOf(db, query),
    latestTs: query => latestTs(db, query),
    lastTsPerActor: () => lastTsPerActor(db),
    stillSilent: () => stillSilent(sessionBeatsOfTheBus(db)),
    inGrantOrder: (pulls, orders) => QUEUES.map(queue => ({ queue, waiting: grantOrder(db, pulls, queue, orders[queue]) })),
  }
}

export function cardBusOfTheBus(db: BusConnection): CardBus<OwnerWaitNeed> {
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
    decidedOnTheCardAfter: decisionsOfTheBus(db).decidedOnTheCardAfter,
    waitClosedBefore: (id, eventId) => waitClosedBefore(db, id, eventId),
  }
}

function statesWithTheArchive(db: BusConnection, cardIds: readonly number[]): Map<number, string | null> {
  return ARCHIVE_READINGS.withArchivedStates(db, cardIds, cardReadsOfTheBus(db).cardStatesAmong(cardIds))
}

function endedCardBusOf(db: BusConnection): EndedCardBus {
  return { cardStatesAmong: cardIds => statesWithTheArchive(db, cardIds), closeOpenWaitsOfCard: (cardId, answer, eventId) => closeOpenWaitsOfCard(db, cardId, answer, eventId) }
}

const COMPOSED_BUS_CONTRACT = { ...BUS_CONTRACT, ...RULE_READS, openDecisionWaitsOfCard: (db: BusConnection, cardId: number): OpenDecisionWait[] => cardReadsOfTheBus(db).openDecisionWaitsOfCard(cardId) }
export { PROCESS_ENVIRONMENT } from './environment-root.js'
export { liveMachineTable, liveThenStoredMachineTable } from './machine-table.js'

export function busContract(): typeof COMPOSED_BUS_CONTRACT {
  return COMPOSED_BUS_CONTRACT
}

export type CardTransitionsOfTheBus = CardTransitions & { bus: typeof ANSWER_BUS, busOf: (db: BusConnection) => CardBus<OwnerWaitNeed> }

export function cardBodiesAt(busPath: string): CardBodyReader {
  return cardBodyReaderOf(cardBodiesOn(readOnlyBusAt(busPath, BUS_CONTRACT.openReadOnly)))
}

export function cardTreesAt(busPath: string, env: NodeJS.ProcessEnv): (cardId: number) => string {
  return cardId => cardTree(env, busPath, String(cardId))
}

export function cardTransitions(): CardTransitionsOfTheBus {
  return { bus: ANSWER_BUS, appendedOnCard: (db, event) => appendedOnCard(BUS_CONTRACT, db, event), busOf: cardBusOfTheBus }
}

export function pullRequests(db: BusConnection): readonly PullHead[] {
  return prs.all(db)
}

export const NETWATCH_BUS: PullRequestObservationPort & NetWatchBus = {
  ...BUS_CONTRACT,
  inTransaction,
  failuresOfTheLastObservation,
  pathsOfTheLastObservation,
  prClosed,
  recordProcessBeat: recordProcessHeartbeatOn,
  reopeningOf,
  knownOpenPrs: db => openPrsAmong(db, pullRequests(db).map(row => row.pr)),
  lastMainSha,
  lastObservation: (db, pr) => {
    const row = lastPrLifecycleEvent(db, pr)
    return row === null ? null : previousObservationOf({ ...row })
  },
  unreleasedMainShas: db => unreleasedMainShas(releaseWaitsOfTheBus(db)),
}

export function nodeSupply(): ComposedNodeSupply {
  return {
    repositoryOf: nodeRepositoryOf,
    cards: cardTransitions(),
    cadence: { checkMs: CHECK_MS, tickMs: TICK_MS },
    recordProcessHeartbeat: (db: BusConnection, ts: string, name: string, capacity?: Parameters<typeof recordProcessHeartbeatOn>[3]) => recordProcessHeartbeatOn(sessionBeatsOfTheBus(db), ts, name, capacity),
    slotsOf: (kind: NodeKind, env: NodeJS.ProcessEnv) => slotsOf(kind, env),
    ownStart: () => ownStart(Date.now),
    ...storedMachineIdentities(),
    refuses: refusesForeignCard,
    pullRequests,
  }
}

export function withSlots(kind: NodeKind, env: NodeJS.ProcessEnv, slots: number): NodeJS.ProcessEnv {
  return { ...env, [slotsVariable(kind)]: String(slots) }
}

export const clientAdapterOfTheBus = (role: Role): ClientAdapter | Refusal => recordedAdapterOf(claudeAdapterWith({ shiftSettings, settingsFlag }), role)
export const windowClientOfTheBus = (): ClientAdapter | Refusal => clientPortOf(claudeAdapterWith({ shiftSettings, settingsFlag })).windowAdapterIn(mainCheckoutOf(process.cwd()))
export const recordedClientOfTheBus = (role: Role): ReturnType<typeof recordedClientOf> => recordedClientOf(claudeAdapterWith({ shiftSettings, settingsFlag }), role)
export const clientProcessesOfTheBus = (): ReturnType<typeof recordedProcessesOf> => recordedProcessesOf(claudeAdapterWith({ shiftSettings, settingsFlag }))

export function cardSessionPulse(busPath: string, clock: () => Date, measure: SessionMeasure): ReturnType<typeof busSessionPulseOn> {
  return busSessionPulseOn(sessionBeatsAt(SESSION_BUS), busPath, clock, measure)
}

const PLAN_PARTS: PlanParts = { owner: OWNER, recut: RECUT_ACTOR, payloadOf }

function foldPlanByItsActors(db: BusConnection, event: StoredEvent): void {
  foldPlanEvent(planRepositoryOf(db, { byId }), event, PLAN_PARTS)
}

function planFolds(): Record<string, Fold> {
  return Object.fromEntries([PLAN_OPENED, PLAN_ITEM_ADDED, PLAN_ITEM_LINKED, PLAN_ITEM_REMOVED, PLAN_CLOSED, CARD_PLANNED, CARD_UNPLANNED, PLAN_BACKFILLED].map(type => [type, foldPlanByItsActors]))
}

export function ratchetThresholdSets(db: BusConnection): (cardId: number) => ThresholdSet[] {
  return ratchetThresholdSetsIn(new BusRead(db))
}

export function cardAllowances(db: BusConnection): (cardId: number) => string[] {
  return cardId => cardAllowancesIn(new BusDecisions(decisionsOfTheBus(db)), cardId)
}

export function derivedHolds(db: BusConnection, env: NodeJS.ProcessEnv, now: () => number, readTree: (db: BusConnection, cardId: number) => ReturnType<typeof cardTreeReading> = (bus, cardId) => cardTreeReading(recordedTreeOf(answerCardReadsOf(bus, BUS_CONTRACT)), cardId, realCardTrees(cardTree, env, now))): DerivedHolds {
  return derivedHoldsUnder(cardAllowances(db), cardId => readTree(db, cardId))
}

const CARD_PR_READINGS: CardPrReadings = { stateOf: (db, pr) => prs.ofPr(db, pr)?.state ?? null }

export function busCardFolds(): Record<string, Fold> {
  return cardFolds(BUS_CONTRACT, CARD_PR_READINGS)
}

const CARD_DECISION_SOURCES: CardDecisionSources = { reviewsOfAPr: REVIEWS_OF_A_PR, storedByKey, latestOnCard: latestCardDecision, reopens: A_CARD_DECISION_REOPENS }
const [PROJECTED_DECISIONS, EXPIRED_DECISIONS, IMPORTED_DECISIONS, RECORDED_DECISIONS, MERGE_RECORDS, SHARD_TERM_WAITS] = [[DECISIONS_PROJECTED], [DECISION_EXPIRED], [DECISIONS_IMPORTED], [DECISION_RECORDED], [MERGE_DONE], [OWNER_WAIT_OPENED]]
const ENDED_CARD_STATES: readonly (string | null)[] = [MERGED_CARD, CLOSED_CARD, DROPPED_CARD]

export const DECISION_EVENT_READS: DecisionPort = {
  actorOf: (db, eventId) => byId(db, eventId)?.actor ?? null,
  projectedBefore: (db, eventId) => events(db, { types: PROJECTED_DECISIONS, legacy: EITHER_JOURNAL, limit: 1, ...(eventId === undefined ? {} : { before: eventId }) }).length > 0,
  expiredDecisionIds: (db, before) => events(db, { types: EXPIRED_DECISIONS, legacy: EITHER_JOURNAL, before }).map(event => event.data?.decision_id),
  importedDecisionIds: db => events(db, { types: IMPORTED_DECISIONS, legacy: EITHER_JOURNAL }).flatMap(event => Array.isArray(event.data?.decisions) ? event.data.decisions.map((entry: { decision_id?: unknown } | null) => entry?.decision_id) : []),
  recordedByTheOwner: (db, query) => events(db, { ...query, types: RECORDED_DECISIONS }).filter(event => event.actor === OWNER),
  plansInState: (db, state) => plans.inState(db, state).map(plan => plan.id),
  tsOf: (db, eventIds) => new Map(events(db, { ids: eventIds, legacy: EITHER_JOURNAL }).map(event => [event.id, event.ts])),
  cardEnded: state => ENDED_CARD_STATES.includes(state),
  waitIdsAmong: (db, ids) => [...cardReadsOfTheBus(db).waitStatesAmong(ids).keys()],
  appendEvent,
  netwatch: NETWATCH,
  cardStates: statesWithTheArchive,
  reducePending: (db, projections) => void reduce(db, 'pending', projections),
}

const decisionsInTheFolds = (db: BusConnection): DecisionRepository => decisionRepositoryOf(db, DECISION_EVENT_READS)
export function decisionsOfTheBus(db: BusConnection): DecisionJournal {
  return decisionJournalOf(db, DECISION_EVENT_READS)
}

function cardWaitParts(): OnAConnection<CardWaitParts> {
  const folds = busCardFolds()
  return db => ({
    waits: waitRowsOf(db),
    prRow: pr => cardBusOfTheBus(db).prOf(pr) ?? undefined,
    prsOfCard: cardId => prs.ofCard(db, cardId).map(row => row.pr),
    foldCard: event => folds[event.type]!(db, event),
    foldCardBody: event => foldCardBody(db, event),
    amendLeavesTheWidenOfTheWaitUncovered: (cardId, waitOpened, amend) => amendLeavesTheWidenOfTheWaitUncoveredOn(cardBusOfTheBus(db), cardId, waitOpened, amend),
    closeWaitsOfAnEndedCard: (cardId, eventId) => closeWaitsOfAnEndedCardOn(endedCardBusOf(db), cardId, eventId),
  })
}

const PR_FIELDS = { isFullSha, prOf }

type CardLink = (db: BusConnection, cardId: number, pr: number, refusal: string | null, eventId: number) => void

function linkTheCardOfThePr(db: BusConnection, event: StoredEvent, pr: number, link: CardLink): void {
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

function releaseTheCardsTheDecisionsAnswer(db: BusConnection, event: StoredEvent): void {
  for (const answer of answersOfTheDecisions(decisionsOfTheBus(db), event.id))
    cardsAnswered(BUS_CONTRACT, db, JSON.parse(answer.scope) as number[], answer.named, event.id, CARD_PR_READINGS)
}

export function busCardReleaseFolds(): Record<string, Fold> {
  return {
    [DECISION_RECORDED]: releaseTheCardsTheDecisionsAnswer,
    [DECISIONS_IMPORTED]: releaseTheCardsTheDecisionsAnswer,
  }
}

export function busPrFolds(): Record<string, Fold> {
  const partsOf = cardWaitParts()
  return followedBy(prFolds({
    transitions: { prMerged: cardPrMerged },
    fields: PR_FIELDS,
    cardOfBranch,
    links: cardBusOfTheBus,
    closed: (db, event) => closeTheWaitsOfAClosedPr(partsOf(db), event),
  }), busCardLinkFolds())
}

export const decisionFoldsOfTheBus = (): Record<string, Fold> => foldsOver(DECISION_FOLDS, decisionsInTheFolds)

export function busDecisionFolds(): Record<string, Fold> {
  return followedBy(decisionFoldsOfTheBus(), busCardReleaseFolds())
}

function ownerWaitParts(): OnAConnection<OwnerWaitParts> {
  const folds = busDecisionFolds()
  return db => ({
    waits: waitRowsOf(db),
    commandOf: ownerWaitCommand,
    foldDecision: event => folds[event.type]!(db, event),
    answersOfTheDecisions: eventId => answersOfTheDecisions(decisionsOfTheBus(db), eventId),
    closeWaitsOfAnEndedCard: (cardId, eventId) => closeWaitsOfAnEndedCardOn(endedCardBusOf(db), cardId, eventId),
    eventsOf: query => events(db, query),
    latestIdOf: type => latestOfEachType(db, [type as EventType])[0]?.latest ?? null,
    endAfterTheWaitOpened: wait => ARCHIVE_READINGS.endAfterTheWaitOpened(db, wait),
    waitClosedBefore: (id, eventId) => waitClosedBefore(db, id, eventId),
  })
}

export function busOwnerWaitFolds(): Record<string, Fold> {
  return foldsOver(OWNER_WAIT_FOLDS, ownerWaitParts())
}

function reportBusOf(projections: Projections): ReportBus {
  return { ...SESSION_BUS, pullRequests, reducePending: db => void reduce(db, 'pending', projections) }
}

export function busProjections(): Projections & { report: ReportBus } {
  const roles = rolesProjection(LEASE_MS)
  const ownerWaits = ownerWaitParts()
  const projections: Projections = {
    folds: [releasingTakeoverOnPush(busPrFolds(), [PR_OBSERVED, PR_OPENED], db => new BusRead(db), cardBusOfTheBus), TASKS_PROJECTION.folds, CHAINS_PROJECTION.folds, roles.folds, busDecisionFolds(), busCardFolds(), busOwnerWaitFolds(), planFolds(), foldsOver(CARD_WAIT_FOLDS, cardWaitParts()), MUTATION_FOLDS],
    incremental: [roles, TASKS_PROJECTION, CHAINS_PROJECTION, CARDS_PROJECTION],
    settle: db => closeWaitsOpenedBeforeTheEndOn(ownerWaits(db)),
  }
  return { ...projections, report: reportBusOf(projections) }
}

function reduceRoles(db: BusConnection): void {
  for (const projection of busProjections().incremental.filter(each => each.table === 'roles'))
    BUS_CONTRACT.reduceProjection(db, projection)
}

const decisionsAt = (db: BusConnection, ts: string): ScopedDecision[] => decisionsInForceAt(decisionsInForceOn(db), new Date(ts))

const MERGED_PR_STATE = 'merged'

export const INBOX_PR_READINGS: InboxPrReadings = { mergedAt: (db, cardId) => prs.ofCard(db, cardId).filter(row => row.state === MERGED_PR_STATE).map(row => row.event_id) }

export const ownerAnswersOfTheBus = (db: BusConnection): ReturnType<typeof ownerAnswerRepositoryOf> => ownerAnswerRepositoryOf(db, { cardBusOf: cardBusOfTheBus, prs: INBOX_PR_READINGS })

export function composeBus(db: BusConnection): BusConnection {
  registerCardFunctions(db, CARD_BLOCKS, blocksJsonOfLine)
  db.function(OWNER_QUESTION_ANSWERED, stop => stop === null ? 0 : Number(ownerQuestionAnsweredOn(cardBusOfTheBus(db), Number(stop), cardId => INBOX_PR_READINGS.mergedAt(db, cardId))))
  return db
}

export function openComposedBus(file: string = defaultBusPath()): BusConnection {
  return composeBus(openBus(file))
}

export const QUEUE_BUS: QueueBus = { events, byId, latest, appendEvent, inTransaction, openOwnerWait, allTasks: tasks.all, tasksOfQueue: tasks.ofQueue, cards: cardReadsOfTheBus, reviewTasks, withTheCardBody, openCandidates, mergeCandidateRows, closeCandidateRows, answersOfAnOldCardBody, deriveQueues, supersedeTask, withdrawTask, identityOfRow, keyOf, inPrOrder, onTheHead: onTheReviewedHead, reviewInputOf, supersededByTheHeadOrTheCardDecision: tasksTheHeadOrTheCardDecisionSupersedes, states: { leased: LEASED, completed: COMPLETED, stopped: STOPPED, superseded: SUPERSEDED, fault: FAULT }, liveStates: LIVE_STATES, underAPrBody: UNDER_A_PR_BODY, failuresToStop: FAILURES_TO_STOP, downgradeWaitOpen: DOWNGRADE_WAIT_OPEN, launchStopKey: LAUNCH_STOP_WITH_NO_PULL_REQUEST }
const QUEUE_PORT: QueuePort = { queues: QUEUE_BUS, prs, cardBus: cardBusOfTheBus }

export const queuesOfTheBus: QueuesOf = db => queueRepositoryOf(db, QUEUE_PORT)

export function candidateRules(): QueueRules & MergeRules {
  const rules: QueueRules = {
    queues: QUEUE_BUS,
    prs: prs.all,
    mayRequeue: mayRequeue(),
    decisionsAt,
    mergeDecided: (db, ts, pr, head) => mergeDecidedPastRoundLimit(rulesOf(db), ts, pr, head),
    outOfRounds: (db, queue, pr) => outOfRounds(rulesOf(db), queue, pr),
    reviewedUnderTheCardDecision: (db, ts) => reviewedUnderTheCardDecision(cardDecisionReads(db, decisionsAt(db, ts), CARD_DECISION_SOURCES)),
    mergedCards: prs.mergedCards,
  }
  return { ...rules, fastLane: fastLaneOnTheBus(latest), bus: mergeReadsUnder(rules) }
}

export function reviewCandidatesOfTheBus(db: BusConnection, ts: string): QueuedTask[] {
  return reviewsDue(candidateRules())(db, ts)
}

export function closeCandidatesOfTheBus(db: BusConnection, ts: string): QueuedTask[] {
  return closesDue(candidateRules())(db, ts)
}

export function mayRequeue(): MayRequeue {
  return (db, ts, task) => mayRequeueUnderTheRounds(rulesOf(db), ts, task)
}

export const witnessParts = (): WitnessParts => witnessPartsUnder(candidateRules())
export const mergeParts = (): MergeParts => mergePartsUnder(candidateRules())
export const answerParts = (): AnswerParts => answerPartsWith({ bus: ANSWER_BUS, rules: candidateRules(), windowWho: WINDOW_WHO, nobodyHolds: cardBusOfTheBus })
export const updateParts = (): UpdateSourceParts => updatePartsUnder(candidateRules())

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
    { node: 'answer', source: noCardTreeRow(QUEUE_PORT) },
    { node: 'witness', source: witnessQueueRow(rules) },
    { node: 'merge', source: mergeQueueRow(rules) },
    { node: 'answer', source: downgradeParkedRow(QUEUE_PORT) },
    { node: 'merge', source: dueAgainSource(queuesOfTheBus, (db, ts) => [...mergesDue(rules)(db, ts), ...updatesDue(rules)(db, ts)]) },
    { node: 'update', source: updateQueueRow(rules) },
    { node: 'review', source: reviewQueueRow(rules, QUEUE_PORT, CARD_DECISION_SOURCES) },
    { node: 'answer', source: stopNoLongerHoldsRow(QUEUE_PORT) },
    { node: 'window', source: settleSource(queuesOfTheBus) },
    { node: 'restart', source: restartSource(queuesOfTheBus, db => candidateRepositoryOf(db, rules)) },
    { node: 'answer', source: answerQueueRow(answerParts()) },
    { node: 'launch', source: launchQueueRow() },
  ]
}

export function queueSources(): QueueSource[] {
  return namedQueueSources().map(named => named.source)
}

function sourceSelects(source: QueueSource): CardsSelected {
  return (db, ts) => [...(source.requeue?.(db, ts) ?? []).map(row => row.card_id), ...(source.enqueue?.(db, ts) ?? []).map(task => task.cardId)]
}

function openOwnerWaitCards(db: BusConnection): number[] {
  const read = new BusRead(db)
  const closed = new Set(read.slice(OWNER_WAIT_CLOSED, ['id']).map(event => event.fields.id))
  return read.where({ card: ANY }).slice(OWNER_WAIT_OPENED, ['id']).filter(event => !closed.has(event.fields.id)).map(event => event.card!)
}

function cardsDeferredByTheOwner(db: BusConnection): number[] {
  const read = new BusRead(db).where({ card: ANY })
  const movedLast = new Map(read.slice(CARD_MOVED, [], 'last-per-card').map(event => [event.card!, event.id]))
  return read.slice(CARD_DEFERRED, [], 'last-per-card').filter(event => (movedLast.get(event.card!) ?? 0) < event.id).map(event => event.card!)
}

export function nodeCandidates(sources: readonly NamedQueueSource[] = namedQueueSources()): NodeCandidates[] {
  const rules = candidateRules()
  return [
    ...sources.map(named => ({ node: named.node, selects: sourceSelects(named.source) })),
    { node: 'review', selects: reviewCardsSelected(rules) },
    { node: 'merge', selects: mergeCardsSelected(rules) },
    { node: 'close', selects: closeCardsSelected(rules) },
    { node: 'supervisor', selects: db => unendedStarts(roundReadsOf(db, LEASE_HOLDER_BUS)).map(start => start.card_id) },
    { node: OWNER, selects: db => [...openOwnerWaitCards(db), ...cardsDeferredByTheOwner(db)] },
  ]
}

const TASK_KEY_NAMED_BY = [TASK_ENQUEUED, TASK_REQUEUED] as const
const TASK_KEY_FIELD = ['task_key'] as const

export const DEAD_END_BUS: RoundPort = { appendEvent, inTransaction, byId, events, ofCard, currentHeadOf, liftHeldAtOpen, openOwnerWait, tasksOfCard: (db, card) => tasks.ofCard(db, card), cards: cardReadsOfTheBus, ownerWaitsReduced: (db, read) => readLastReduced(db, [OWNER_WAITS], read), leased: LEASED, read: LEASE_HOLDER_BUS.read }

export function deadEndEvents(db: BusConnection): DeadEndEvents {
  const read = new BusRead(db)
  return {
    rounds: roundRepositoryOf(db, DEAD_END_BUS),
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
    routedByADecision: card => decisionsInForceAt(decisionsInForceOn(db), new Date()).some(decision => decision.cards.includes(card)),
    unmergedDependencies: card => unmergedDependenciesOf(db, prs.mergedCards(db), card),
  }
}

export function deadEndParts(db: BusConnection, candidates: readonly NodeCandidates[] = nodeCandidates()): DeadEndParts {
  return { decisionCommandOf: cardDecisionCommand, selecting: (card, ts) => selectingNodes(nodeCandidatesOn(db, candidates), ts, card), events: deadEndEvents(db), relaunchesOnItsAnswer }
}

export function queuePass(): QueuePass {
  return { ...QUEUE_PORT, sources: queueSources(), mayRequeue: mayRequeue(), decisionsAt, held: (db, ts, work) => withDecisionsHeldAt(decisionsInForceOn(db), new Date(ts), work) }
}

export function sliceParentsOnce(db: BusConnection, ts: string): SliceParentsBackfill | null {
  if (new BusRead(db).slice(SLICE_PARENTS_BACKFILLED, [], 'last').length > 0)
    return null
  return backfillPendingSliceParents(BUS_CONTRACT, db, ts)
}

export function deriveQueuesOfTheBus(db: BusConnection, ts: string): Derived {
  sliceParentsOnce(db, ts)
  return derivedQueues(queuePassOf(db, queuePass()), ts)
}

export function gateRunSpoolPlaces(env: NodeJS.ProcessEnv, busPath: string, repo: string): SpoolPlaces {
  return { homes: cardTreeRoots(env, busPath, repo).homes, spool: GATE_RUN_SPOOL }
}

export function weightsDriftWatch(gitHub: GitHub, busPath: string): (db: BusConnection) => DriftWatch {
  return weightsDriftWatchOver(gitHub, busPath)
}

export function mutationSurvivorsWatch(root: string): ReturnType<typeof mutationSurvivorsWatchOver> {
  return mutationSurvivorsWatchOver(root, packVerdicts)
}

export function mutationFiller(gitHub: GitHub, root: string): (db: BusConnection) => SlotFiller {
  return mutationFillerOver(gitHub, root)
}

export function busOrderTick(db: BusConnection, root: string): PrOrderTick {
  return prOrderTickAt(BUS_CONTRACT, db, root, PREFIX, orderEventsFrom((type, fields, after) => new BusRead(db, { from: after + 1 }).slice(type as EventType, fields as never)), () => cardReadsOfTheBus(db).openOwnerWaits(), card => cardContract(cardBodyReadsOf(db), cardReadsOfTheBus(db), card)?.touches ?? null)
}

const BEFORE_ANY_SHARD_MS = 0

export function shardTermTick(db: BusConnection, ended: () => string | null): ShardTerm {
  return new ShardTerm({
    noticeHours: SHARD_NOTICE_HOURS,
    renewal: shardRenewalCommand(WINDOW_SHARD_HOURS, FACTORY_MODES[1]),
    active: now => activeWindowShards(rulesOf(db), now),
    expired: (now) => {
      const ended = new Set(expiredWindowShards(rulesOf(db), now, SHARD_TERM_ACTOR).map(each => each.payload.id))
      return activeWindowShards(rulesOf(db), new Date(BEFORE_ANY_SHARD_MS)).filter(shard => ended.has(shard.id))
    },
    noticed: id => events(db, { types: SHARD_TERM_WAITS, actorPrefix: SHARD_TERM_ACTOR }).some(opened => namesNoticeOf(String(opened.data?.text ?? ''), id)),
    termEnd: { ended, asked: since => events(db, { types: SHARD_TERM_WAITS, actorPrefix: SHARD_TERM_ACTOR }).some(opened => namesTermEndOf(String(opened.data?.text ?? ''), since)), ready: () => mergeCandidateRows(db, prs.all(db), prs.mergedCards(db)).length },
    ask: (wait, now, expiring, closingOlder) => inTransaction(db, () => {
      closeStandingWaits(waitsOfTheBus(db), now, SHARD_TERM_ACTOR, closingOlder)
      if (expiring !== null)
        appendEvent(db, windowShardEnded(SHARD_EXPIRED, SHARD_TERM_ACTOR, expiring, now))
      return openBusWait(db, cardReadsOfTheBus(db).closedWaitIds(), now.toISOString(), SHARD_TERM_ACTOR, { need: 'command', question: shardTermQuestion(wait.text), command: wait.command, lift: OWNER_ANSWER_LIFT })
    }),
    retire: (id, now) => void appendEvent(db, windowShardEnded(SHARD_EXPIRED, SHARD_TERM_ACTOR, id, now)),
  }, () => new Date(), PREFIX)
}

function unliftedWaitRowsOfTheAnswerNode(): WaitLiftParts['unliftedWaitRows'] {
  return [
    { recognises: wait => isEmptyRoundWaitText(wait.text, wait.card), lift: { on: EMPTY_ROUND_LIFTS } },
    { recognises: wait => isFaultedAnswerWaitText(wait.text), lift: faultedAnswerLift(null) },
  ]
}

export function waitLiftParts(db: BusConnection, clock: () => Date): WaitLiftParts {
  return {
    waits: waitsOfTheBus(db),
    decidedForTheCardSince: (card, eventId) => {
      const recorded = new BusRead(db, { from: eventId + 1 }).slice(DECISION_RECORDED, ['decision_id']).map(each => Number(each.fields.decision_id))
      return decisionsInForceAt(decisionsInForceOn(db), clock()).some(each => each.cards.includes(card) && recorded.includes(each.decisionId))
    },
    unmergedDependencies: card => unmergedDependenciesOf(db, prs.mergedCards(db), card),
    unliftedWaitRows: unliftedWaitRowsOfTheAnswerNode(),
    cardMerged: card => prs.mergedCards(db).includes(card) || events(db, { types: MERGE_RECORDS, card, limit: 1 }).length > 0,
    pathsOutsideTheTouches: (card, paths) => pathsOutsideTheBody(db, card, paths),
    launchGenerationOf: card => launchGenerationOf(LAUNCH_BUS.launches(db), card),
    holds: cardBusOfTheBus(db),
    liveShards: () => activeWindowShards(rulesOf(db), clock()),
  }
}

const UNENDED_STATES: readonly string[] = ['queued', 'stopped']

export function mergeReadingParts(db: BusConnection, gh: GhCaller): MergeReadingParts {
  return {
    waits: waitsOfTheBus(db),
    unendedCards: () => [...cardReadsOfTheBus(db).cardsWithAState()].flatMap(([card, state]) => UNENDED_STATES.includes(state) ? [card] : []),
    branchOf: card => cardContract(cardBodyReadsOf(db), cardReadsOfTheBus(db), card)?.branch ?? null,
    mergeOnGitHub: ask => mergeOnGitHub(gh, ask),
    recordMerge: (ts, seen) => appendEvent(db, prClosed(ts, { pr: seen.pr, cardId: seen.card, branch: seen.branch, merged: true, commit: seen.commit, mergedBy: seen.mergedBy, mergedAt: seen.mergedAt })),
  }
}

export function waitLiftsTick(db: BusConnection, clock: () => Date = () => new Date(), gh: GhCaller | null = null): { step: () => string[] } {
  const merges = gh === null ? null : new UnrecordedMerges(clock, mergeReadingParts(db, gh))
  const lifts = new WaitLifts(clock, waitLiftParts(db, clock))
  return { step: () => [...merges?.step() ?? [], ...lifts.step()].map(line => `${PREFIX}${line}`) }
}

const prefixed = (tick: { step: () => string[] }): { step: () => string[] } => ({ step: () => tick.step().map(line => `${PREFIX}${line}`) })

export function orderAndShardTermTicks(db: BusConnection, root: string, endedTerm: () => string | null): { step: () => string[] } {
  const ticks = [busOrderTick(db, root), shardTermTick(db, endedTerm), waitLiftsTick(db, () => new Date(), ghInRepositoryOf(root, execGh)), prefixed(releaseWaitsTick(releaseWaitsOfTheBus(db), () => new Date()))]
  return { step: () => ticks.flatMap(tick => tick.step()) }
}
