import type { ShiftTask } from '../../../src/card/task-file.js'
import type { BusPorts } from '../../../src/command-tree.js'
import type { BusHolderProcess } from '../../core/bus-contract.js'
import type { BusEvent } from '../../core/db.js'
import type { EventRow, EventsQuery } from '../../core/events-query.js'
import type { NodeDeclaration } from '../../core/node.js'
import type { Projections, ReduceCount, ReduceScope } from '../../core/reducer.js'
import type { RolePort } from '../../core/roles.js'
import type { WaitLift, WaitLiftKind } from '../../core/stored-event.js'
import type { Fold, StoredEvent } from '../../core/stored.js'
import type { LadderSteps } from '../../ladder/ladder-starter.js'
import type { AnswerRun } from '../../nodes/answer/answer-worker.js'
import type { FreedArtifact } from '../../nodes/close/artifact-lifetimes.js'
import type { CloseNodeParts } from '../../nodes/close/close-worker.js'
import type { CardStarter, StartedCard } from '../../nodes/launch/launch-executor.js'
import type { ShiftCardStarter, StarterPorts } from '../../nodes/launch/launch-starter.js'
import type { LaunchNodeParts } from '../../nodes/launch/launch-worker.js'
import type { MergeNodeParts } from '../../nodes/merge/merge-worker.js'
import type { RestartRun, RestartStep } from '../../nodes/restart/restart-worker.js'
import type { ReviewRun, WorkerParts } from '../../nodes/review/review-worker.js'
import type { Review, ReviewedTree, TreeState, TreeTools } from '../../nodes/review/reviewer.js'
import type { RunningProcess } from '../../supervisor/bg.js'
import type { HeartbeatBus } from '../../supervisor/heartbeat.js'
import type { BusOnFakeStore, FakeFold, Lease, QueuedTask } from './bus-fake.js'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { runMain } from 'citty'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readBodyCard, registerCardFunctions } from '../../../src/card/grammar.js'
import { parkingFileText, parseParkingFile, WINDOW_WHO } from '../../../src/card/parking.js'
import { textSha } from '../../../src/card/text-sha.js'
import { witnessesOf } from '../../../src/card/witness-fields.js'
import { createMain } from '../../../src/command-tree.js'
import { readAttachRecord } from '../../../src/commands/attach/record.js'
import { GATE_RUN_SPOOL } from '../../ci/gate-runs.js'
import { BOARD_PAGE_BUS as REAL_BOARD } from '../../cli/board-page/board-bus.js'
import { busIntakePorts, runBusIntake } from '../../cli/intake-root.js'
import { USAGE as MEASURES_USAGE, runMeasures } from '../../cli/measures-root.js'
import { TASK_START_FLAGS } from '../../cli/task-start-root.js'
import { measureLines, measures as measuresOn } from '../../conveyor/measures.js'
import { archivedInState } from '../../core/archive.js'
import { archivePathOf, BUS_DB_VARIABLE, busDirOf, busWorktreeHome, defaultBusPath, machineBusPath } from '../../core/bus-path.js'
import { IN_ORDER_MARK } from '../../core/bus-readings.js'
import * as versionModule from '../../core/bus-version.js'
import { CHECK_MS, TICK_MS } from '../../core/cadence.js'
import { NOT_MINE, notMine } from '../../core/card-automaton.js'
import { admittedCardVersion, bodyNotFoldedYet } from '../../core/card-bodies.js'
import { CARD_DECISIONS_HEADING, reviewsTheCardDecisionReopens, withCardDecisions, withDecidedContinuations } from '../../core/card-decisions.js'
import * as cardHold from '../../core/card-hold.js'
import { cardReadsOf } from '../../core/card-reads.js'
import { chainRepositoryOf } from '../../core/chain.js'
import { appendEvent, closeOwnerWait, HEARTBEATS, liftHeldAtOpen, openBus, openBusWait, recordBoardBeat, RETIRED_FIELD } from '../../core/db.js'
import { all, byId, EITHER_JOURNAL, events, latest, ofCard, ofPr, perCard } from '../../core/events-query.js'
import { ARTIFACT_REMOVED, BOARD_ALARM, CARD_ADMITTED, CARD_ANSWERED, CARD_CLOSED, CARD_DEFERRED, CARD_HELD, CARD_PLANNED, CARD_PULSE, CARD_STARTED, CARD_STOPPED, CARD_VERIFIED, CHILD_ENDED, CHILD_STARTED, DECISION_RECORDED, DECISIONS_IMPORTED, EVENT_PAYLOADS, GATE_RUN, GENERATION_ENDED, GHOST_LINE, LEASES_DRAINING, MERGE_DONE, NODE_DETECTED, NODE_EQUIVALENCE, NUMBERS_FOREIGN, OWNER_WAIT_CLOSED, OWNER_WAIT_OPENED, PLAN_OPENED, POLICY_DENIED, PR_CLOSED, PR_OBSERVED, PR_STATUS_REFUSED, PR_STATUS_SET, PROCESS_HEARTBEAT, PROCESS_JUDGED, QUESTION_OWNER, REJECTED, RESTARTED, REVIEW_RECORDED, SESSION_HEARTBEAT, SIGNAL_SENT, TASK_COMPLETED, TASK_ENQUEUED, TASK_EXPIRED, TASK_FAILED, TASK_LEASED, TASK_RELEASED, TASK_RENEWED, TASK_REQUEUED, TASK_WITHDRAWN, UPDATE_DONE, WITNESS_RECORDED, WORKER_RETIRING, WORKER_STARTED, writtenBeforeHistoryEnds } from '../../core/events.js'
import { FACTORY_WORKERS } from '../../core/factory-paths.js'
import { HANDOFF_DIR_VARIABLE, handoffDirOf } from '../../core/handoff-dir.js'
import { HANDOFF_FIELDS } from '../../core/handoff-fields.js'
import * as handoverModule from '../../core/handover.js'
import { answerDecisionOfKey, decisionOfKey, decisionSegment, taskKey } from '../../core/identifiers.js'
import { CARD_BLOCKS, ownerQuestionAnsweredOn } from '../../core/inbox.js'
import { ghostJournalAt, recordGhostLine } from '../../core/journal.js'
import * as leaseModule from '../../core/lease.js'
import { MACHINE_DIR_VARIABLE, machineDir, machineQuiet, MachineSessions } from '../../core/machine-sessions.js'
import { DERIVE_EVERY_TICKS, eventsIn, ForeignVersion, NODE_CURSORS, nodeProcess, NodeRefused, UNDERSTOOD_NOW } from '../../core/node.js'
import { eddiesJournalPath, exitCodePath, reportPath, treeReportPath } from '../../core/places.js'
import { firstLiveVerdict, noLiveVerdictLine } from '../../core/pr-live-verdict.js'
import * as prReadings from '../../core/pr-readings.js'
import { headOf, ofCard as prsOfCard, all as pullRequests } from '../../core/pr-readings.js'
import { setStepStatuses, STATUS_CURSOR } from '../../core/pr-status.js'
import { PROJECTION_TYPES } from '../../core/projection-types.js'
import * as queueModule from '../../core/queue.js'
import { keyOf } from '../../core/queue.js'
import { projectionDump, reduce, reducedThrough } from '../../core/reducer.js'
import { replayDifferences, shadowReading } from '../../core/report.js'
import { roleRepositoryOf, rolesProjection } from '../../core/roles.js'
import { reject, Rejection, storedByKey } from '../../core/stored.js'
import * as mustWaitModule from '../../core/task-must-wait.js'
import { watermarkOf } from '../../core/watermark.js'
import * as intakeModule from '../../intake/bus-intake.js'
import { cardContract } from '../../intake/card-contract.js'
import { approvalSha256, canonicalImplementText } from '../../ladder/approval.js'
import { briefBody, briefPathOf, ladderStep, reviewBody, tasksFilePathOf, tasksFileText } from '../../ladder/ladder.js'
import { reviewOf } from '../../ladder/verdict.js'
import { answerCandidates, answerSource } from '../../nodes/answer/answer-candidates.js'
import { AnswerExecutor } from '../../nodes/answer/answer-executor.js'
import { AnswerNode, answerNodeOf } from '../../nodes/answer/answer-root.js'
import { answerSourceOf } from '../../nodes/answer/answer-source.js'
import { AMEND_NOT_FOLDED, answerLeaseOrderAmong, answerScopeOf, answerStepLine, STALE_ANSWER_HEAD, VERDICT_NOT_RECORDED } from '../../nodes/answer/answer-worker.js'
import { alarmOverBudget, HOME_OVER_BUDGET, recordFreedArtifacts } from '../../nodes/close/artifact-lifetimes.js'
import { cardClosed, CloseExecutor, probeClosingCardIds } from '../../nodes/close/close-executor.js'
import { CloseNode } from '../../nodes/close/close-root.js'
import { closeScopeOf } from '../../nodes/close/close-worker.js'
import { recordEndedTrees } from '../../nodes/close/ended-card-trees.js'
import { builtHandoff, continuationRefusal, CONTINUE_PROMPT, eddiesEvidence, sessionWrittenPart } from '../../nodes/launch/continuation.js'
import { launchWaitsOf } from '../../nodes/launch/lane-assign.js'
import { launchSource } from '../../nodes/launch/launch-candidates.js'
import { admissionIn, busAdmission, CARD_TEXT_HEADING, continuedOnCardText, eddiesWarned, handoffBuilder, handoffLadderSteps, handoffWrittenSince, hasCommitsAhead, LaunchNode, launchNodeBuilder, launchPlaces, publishedTreePr, readTreeFile, realStarterPorts, repoHandoffEnv, repoLadderSteps, reportCollector, reportResultLine, reportSince, reportWrittenSince, runWithdrawLegacy, shiftLaunchRun, takingParts } from '../../nodes/launch/launch-root.js'
import { gitChangedPaths, SessionTaking, spawnDetached } from '../../nodes/launch/launch-starter.js'
import { LEGACY_REASON, withdrawLegacyLaunchTasks } from '../../nodes/launch/launch-withdraw.js'
import { LaunchDuty } from '../../nodes/launch/launch-worker.js'
import { renderPrompt } from '../../nodes/launch/prompt.js'
import { collectReport, missingReportDetail, recordedExitCode } from '../../nodes/launch/report-collect.js'
import { mergeCandidates, mergeSource } from '../../nodes/merge/merge-candidates.js'
import { MergeExecutor } from '../../nodes/merge/merge-executor.js'
import { MergeNode } from '../../nodes/merge/merge-root.js'
import { mergeScopeOf } from '../../nodes/merge/merge-worker.js'
import { REPOSITORY_OF_THE_CHECKOUT, statusesPath, VERSION_SMOKE_DUTY, VersionHeadWatch, VersionSmoke } from '../../nodes/merge/version-smoke.js'
import { driftLine } from '../../nodes/merge/weights-drift.js'
import { ANSWER_NODE, CLOSE_NODE, LAUNCH_NODE, MERGE_NODE, REVIEW_NODE } from '../../nodes/node-rows.js'
import { RestartExecutor } from '../../nodes/restart/restart-executor.js'
import { restartRepositoriesOf, restartStepLine, RestartWorker, runRestartWorker } from '../../nodes/restart/restart-root.js'
import * as roleModule from '../../nodes/restart/role.js'
import { fullReview } from '../../nodes/review/review-depth.js'
import { recordLeftovers, ReviewExecutor } from '../../nodes/review/review-executor.js'
import { busReviewPulse, ReviewNode, ReviewWorker, runReview, sessionsUnderLiveLeases, sparingLiveLeases, startReviewWorkers } from '../../nodes/review/review-root.js'
import * as reviewWorkerModule from '../../nodes/review/review-worker.js'
import { ReviewFailed } from '../../nodes/review/reviewer.js'
import { updateCandidates, updateSource } from '../../nodes/update/update-candidates.js'
import { UpdateNode } from '../../nodes/update/update-root.js'
import { witnessSource } from '../../nodes/witness/witness-candidates.js'
import { BusDecisions } from '../../policy/decisions/index.js'
import { cardAllowancesIn } from '../../policy/touch-scope.js'
import { GENERATION_VARIABLE, INSTANCE_VARIABLE, LIVE_FLAG, SWITCH_FLAG } from '../../ports/bus-process-flags.js'
import { carryTranscript, clientLastSteps, transcriptFile } from '../../ports/client/claude/adapter.js'
import { processGit } from '../../ports/git.js'
import { fixedThermal } from '../../ports/host-thermal.js'
import { cardIdOfDescription, prBodySha } from '../../ports/identifier-shapes.js'
import { readyForSession } from '../../ports/prepare-tree.js'
import { promptsDirOf } from '../../ports/prompt-store.js'
import { cardSessionOverlay, cardSizeIn, EXIT_REQUEST_VARIABLE, LOOP_PID_VARIABLE, sessionEnv, WINDOW_VARIABLE } from '../../ports/session.js'
import { requiredCheckOf } from '../../ports/snapshot.js'
import { HTTPS_ORIGIN_ENV, launchDirOf } from '../../ports/tree-publish.js'
import { cardTree, WORKTREE_HOME_VARIABLE, worktreeHome } from '../../ports/worktree-home.js'
import { builtEntryOf, BUS_FLAG } from '../../supervisor/bg.js'
import { windowDecisionOfTheCard } from '../../supervisor/card-waits.js'
import { ANSWER_BUS, busContract, busProjections, cardAutomaton, cardBusOfTheBus, cardReadsOfTheBus, cardStatesOfTheBus, cardTransitions, CLOSE_BUS, composeBus, gateRunSpoolPlaces, LAUNCH_BUS, namedQueueSources, nodeCandidates, nodeSupply, openComposedBus, queuePass, queueSources, recordOwnStart, REVIEW_BUS, reviewLaunch, ROLE_BUS, RULE_READS, SESSION_BUS, STATUS_BUS, SUPERVISOR_BUS, WINDOW_SESSION_BUS, windowRequestBus, workerIdentity } from '../../supervisor/composition.js'
import { causeGoneSource, closeCandidates, downgradeParkedSource, dueAgainSource, noCardTreeSource, restartSource, reviewCandidates, settleSource, stopNoLongerHoldsSource } from '../../supervisor/derive-queues.js'
import { unendedStarts } from '../../supervisor/expected-time.js'
import { busSessionPulseOn, heartbeatEnv, lastHeartbeatOn, lastProcessBeatsOn, ownStart, recordHeartbeatOn, recordProcessHeartbeatOn, stillSilent } from '../../supervisor/heartbeat.js'
import { eventsNotifier } from '../../supervisor/reducer-loop.js'
import { busShadowProblemsOn, reviewBgBusOf, startReviewWorkerOn } from '../../supervisor/review-bg-process.js'
import { busShadowProblems, startReviewWorker } from '../../supervisor/review-bg.js'
import { holdRunLockOn } from '../../supervisor/run-process.js'
import { holdRunLock } from '../../supervisor/run.js'
import { slotsOf, slotsVariable } from '../../supervisor/scheduler.js'
import { THRESHOLDS } from '../../window/eddies-measure.js'
import { busMerged, busOpenQuestion } from '../../window/handoff-write-root.js'
import { errorLine } from '../../window/handoff-write.js'
import { holdsReadBy } from '../../window/watch-holds.js'
import { ownerAnswersOfWaits } from '../../window/watch-owner-answer.js'
import { productionDeps } from '../../window/watch-root.js'
import * as watchStore from '../../window/watch-store.js'
import * as watchModule from '../../window/watch.js'
import * as windowHeartbeat from '../../window/window-heartbeat.js'
import * as windowPrs from '../../window/window-prs.js'
import { STARTER_ACTOR } from '../../window/window-prs.js'
import { openWindowQuestion, requestActor } from '../../window/window-requests.js'
import { windowOf } from '../../window/window.js'
import { claudeClient } from '../client/claude-client.js'
import { BOARD_PAGE_BUS as FAKE_BOARD } from './board-on-fake.js'
import * as fakeModule from './bus-fake.js'
import { BusFake, BusFakeStore, busOnFakeStore, busWorktreeHomeOf, FakeStaleLease } from './bus-fake.js'
import { cardBody, Clock, FakeGitHub, sha } from './github-fake.js'
import { benchOverlaps, cardBusOnTheFake, cardTransitionsOnTheFake, cardVerified, BUS_CONTRACT as FAKE_CONTRACT, LAUNCH_BUS as FAKE_LAUNCH, liveBench, mergeBench, projectionsOnTheFake } from './merge-bench.js'
import { decisionReadsOnTheCard, QUEUES as FAKE_QUEUES, RULES as FAKE_RULES } from './merge-detection.js'
import { UPDATE as FAKE_UPDATE } from './update-detection.js'

const HEAD = '0123456789abcdef0123456789abcdef01234567'
const WORKER = 'worker:launch:s1'
const NOW = '2026-11-22T10:00:00.000Z'
const START = Date.parse(NOW)

const at = (minutes: number): string => new Date(START + minutes * 60_000).toISOString()

interface Subject {
  append: (event: BusEvent) => boolean
  events: (query?: EventsQuery) => EventRow[]
  all: (types?: readonly string[], query?: Omit<EventsQuery, 'types'>) => EventRow[]
  ofCard: (card: number, query?: Omit<EventsQuery, 'card'>) => EventRow[]
  ofPr: (pr: number, query?: Omit<EventsQuery, 'pr'>) => EventRow[]
  byId: (id: number) => EventRow | null
  latest: (query: EventsQuery) => EventRow | null
  perCard: (query?: Omit<EventsQuery, 'card'>) => Map<number, EventRow[]>
  reduce: (scope: ReduceScope, folds: Record<string, FakeFold>) => ReduceCount
  close: () => void
}

function realBus(): Subject {
  const db = openBus(':memory:')
  const foldsOf = (folds: Record<string, FakeFold>): Record<string, Fold> =>
    Object.fromEntries(Object.entries(folds).map(([type, fold]) => [type, (_db: unknown, event: StoredEvent) => fold({ ...event })]))
  return {
    append: event => appendEvent(db, event),
    events: query => events(db, query),
    all: (types, query) => all(db, types, query),
    ofCard: (card, query) => ofCard(db, card, query),
    ofPr: (pr, query) => ofPr(db, pr, query),
    byId: id => byId(db, id),
    latest: query => latest(db, query),
    perCard: query => perCard(db, query),
    reduce: (scope, folds) => reduce(db, scope, { folds: [foldsOf(folds)], incremental: [] }),
    close: () => db.close(),
  }
}

function fakeBus(): Subject {
  const fake = new BusFake({ isRejection: error => error instanceof Rejection })
  return {
    append: event => fake.append(event),
    events: query => fake.events(query),
    all: (types, query) => fake.all(types, query),
    ofCard: (card, query) => fake.ofCard(card, query),
    ofPr: (pr, query) => fake.ofPr(pr, query),
    byId: id => fake.byId(id),
    latest: query => fake.latest(query),
    perCard: query => fake.perCard(query),
    reduce: (scope, folds) => fake.reduce(scope, { folds: [folds] }),
    close: () => {},
  }
}

function event(fields: Partial<BusEvent> & Pick<BusEvent, 'dedupeKey'>): BusEvent {
  return { ts: NOW, type: CARD_STARTED, actor: WORKER, cardId: null, pr: null, head: null, payload: {}, legacy: false, ...fields }
}

function seedMixedLog(bus: Subject): void {
  bus.append(event({ dedupeKey: 'a', cardId: 7, payload: { task_key: 'launch:7' } }))
  bus.append(event({ dedupeKey: 'b', type: CARD_PULSE, cardId: 7, pr: 40, head: HEAD, actor: 'netwatch' }))
  bus.append(event({ dedupeKey: 'c', type: GATE_RUN, cardId: 3, pr: 41, ts: '2026-11-22T11:00:00.000Z', payload: { task_key: 5 } }))
  bus.append(event({ dedupeKey: 'd', cardId: 3, ts: '2026-11-21T09:30:00.000Z', payload: 'not json' }))
  bus.append(event({ dedupeKey: 'e', type: CARD_PULSE, legacy: true, actor: null, ts: null, cardId: 7 }))
  bus.append(event({ dedupeKey: 'f', type: GATE_RUN, actor: 'worker:review:s2', payload: [1, 2] }))
  bus.append(event({ dedupeKey: 'g', cardId: 12, pr: 40, actor: 'owner', payload: { task_key: 'launch:7', note: 'again' } }))
}

const QUERIES: Readonly<Record<string, EventsQuery>> = {
  'everything': {},
  'by types': { types: [CARD_PULSE, GATE_RUN] },
  'no types': { types: [] },
  'by card': { card: 7 },
  'by pr': { pr: 40 },
  'with no pr': { pr: null },
  'by task': { task: 'launch:7' },
  'by a numeric task key': { task: '5' },
  'since': { since: 2 },
  'before': { before: 4 },
  'by ids': { ids: [1, 5, 6, 99] },
  'no ids': { ids: [] },
  'by keys': { keys: ['b', 'e', 'z'] },
  'no keys': { keys: [] },
  'by ts': { ts: '2026-11-22T11:00:00.000Z' },
  'by actor prefix': { actorPrefix: 'worker:' },
  'by an empty actor prefix': { actorPrefix: '' },
  'by key prefix': { keyPrefix: 'b' },
  'from a time': { from: '2026-11-22T10:30:00.000Z' },
  'but one actor': { exceptActor: WORKER },
  'with a head': { withHead: true },
  'with a valid payload': { valid: true },
  'legacy only': { legacy: true },
  'either journal': { legacy: EITHER_JOURNAL },
  'newest first': { newestFirst: true },
  'limit': { limit: 2 },
  'negative limit': { limit: -1 },
  'fractional limit': { limit: 1.7 },
  'combined': { types: [CARD_STARTED], since: 1, newestFirst: true, limit: 1, legacy: EITHER_JOURNAL },
}

function attempt(work: () => unknown): unknown {
  try {
    return work()
  }
  catch {
    return 'throws'
  }
}

type Scenario = (bus: Subject) => unknown

const SCENARIOS: Readonly<Record<string, Scenario>> = {
  'an append is kept once per dedupe key and numbered in order': (bus) => {
    const appended = [
      bus.append(event({ dedupeKey: 'one' })),
      bus.append(event({ dedupeKey: 'one', type: GATE_RUN })),
      bus.append(event({ dedupeKey: 'two', payload: 'raw text' })),
    ]
    return { appended, rows: bus.events({ legacy: EITHER_JOURNAL }) }
  },
  'an invalid event is refused and leaves the log as it was': (bus) => {
    const tries = [
      event({ dedupeKey: 'no-type', type: '' }),
      event({ dedupeKey: '' }),
      event({ dedupeKey: 'bad-actor', actor: 'someone' }),
      event({ dedupeKey: 'worker-without-kind', actor: 'worker::s1' }),
      event({ dedupeKey: 'worker-with-a-space', actor: 'worker:launch:a b' }),
      event({ dedupeKey: 'worker-in-capitals', actor: 'worker:Launch:s1' }),
      event({ dedupeKey: 'no-payload', payload: undefined }),
      event({ dedupeKey: 'no-actor', actor: null }),
      event({ dedupeKey: 'no-ts', ts: null }),
      event({ dedupeKey: 'zero-pr', pr: 0 }),
      event({ dedupeKey: 'fractional-pr', pr: 1.5 }),
      event({ dedupeKey: 'short-head', head: 'abc123' }),
      event({ dedupeKey: 'long-head', head: `${HEAD}0` }),
      event({ dedupeKey: 'prefixed-head', head: `x${HEAD}` }),
      event({ dedupeKey: 'legacy', legacy: true, actor: null, ts: null }),
      event({ dedupeKey: 'after', pr: 3, head: HEAD }),
    ].map(each => attempt(() => bus.append(each)))
    return { tries, rows: bus.events({ legacy: EITHER_JOURNAL }) }
  },
  'every query filter selects the same rows': (bus) => {
    seedMixedLog(bus)
    return Object.fromEntries(Object.entries(QUERIES).map(([name, query]) => [name, bus.events(query)]))
  },
  'the query helpers answer the same': (bus) => {
    seedMixedLog(bus)
    return {
      all: bus.all([GATE_RUN]),
      allUntyped: bus.all(undefined, { card: 3 }),
      ofCard: bus.ofCard(7, { legacy: EITHER_JOURNAL }),
      ofPr: bus.ofPr(40, { newestFirst: true }),
      legacyById: bus.byId(5),
      missingById: bus.byId(99),
      latest: bus.latest({ card: 7 }),
      noLatest: bus.latest({ card: 404 }),
      perCard: [...bus.perCard()],
      perCardEither: [...bus.perCard({ legacy: EITHER_JOURNAL })],
    }
  },
  'a pending reduce folds each new event once, in order': (bus) => {
    const seen: StoredEvent[] = []
    const folds = { [CARD_STARTED]: (stored: StoredEvent) => seen.push(stored), [GATE_RUN]: (stored: StoredEvent) => seen.push(stored) }
    seedMixedLog(bus)
    const first = bus.reduce('pending', folds)
    bus.append(event({ dedupeKey: 'later', type: GATE_RUN, cardId: 9 }))
    bus.append(event({ dedupeKey: 'later-legacy', legacy: true, actor: null, ts: null }))
    const second = bus.reduce('pending', folds)
    const third = bus.reduce('pending', folds)
    return { first, second, third, seen, rows: bus.events({ legacy: EITHER_JOURNAL }) }
  },
  'a rebuild folds the whole log again': (bus) => {
    const seen: number[] = []
    const folds = { [CARD_STARTED]: (stored: StoredEvent) => seen.push(stored.id) }
    seedMixedLog(bus)
    const pending = bus.reduce('pending', folds)
    const rebuild = bus.reduce('rebuild', folds)
    return { pending, rebuild, seen }
  },
  'a rejected event is counted and recorded once': (bus) => {
    const seen: number[] = []
    const folds = {
      [CARD_STARTED]: (stored: StoredEvent) => {
        if (stored.card_id === 3)
          reject(`card ${stored.card_id} is refused`)
        seen.push(stored.id)
      },
      [REJECTED]: (stored: StoredEvent) => seen.push(-stored.id),
    }
    seedMixedLog(bus)
    const first = bus.reduce('pending', folds)
    const second = bus.reduce('pending', folds)
    const rebuild = bus.reduce('rebuild', folds)
    return { first, second, rebuild, seen, rejected: bus.all([REJECTED]) }
  },
  'a fold that fails without a rejection stops the reduce': (bus) => {
    seedMixedLog(bus)
    const brokenFold = (): void => {
      throw new Error('broken fold')
    }
    const failed = attempt(() => bus.reduce('pending', { [GATE_RUN]: brokenFold }))
    const seen: number[] = []
    const after = bus.reduce('pending', { [GATE_RUN]: (stored: StoredEvent) => seen.push(stored.id) })
    return { failed, after, seen, rows: bus.events() }
  },
}

interface StoreSubject {
  db: DatabaseSync
  append: (event: BusEvent) => boolean
  reduce: (scope: ReduceScope, projections?: Projections) => ReduceCount
  dump: () => string
}

function realStore(): StoreSubject {
  const db = openBus(':memory:')
  return { db, append: event => appendEvent(db, event), reduce: (scope, projections = busProjections()) => reduce(db, scope, projections), dump: () => projectionDump(db) }
}

function fakeStore(): StoreSubject {
  const store = new BusFakeStore(new DatabaseSync(':memory:'), Rejection)
  return { db: store.db, append: event => store.append(event), reduce: (scope, projections = busProjections()) => store.reduce(scope, projections), dump: () => store.dump() }
}

const DECIDED_CARD = 7
const LAUNCH_TASK = { queue: 'launch', cardId: DECIDED_CARD, generation: 'g1' } as const

function decision(id: number, scope: number[], fields: Record<string, unknown> = {}): BusEvent {
  return event({ dedupeKey: `${DECISION_RECORDED}:${id}`, type: DECISION_RECORDED, actor: 'owner', payload: { decision_id: id, text: `decision ${id}.`, scope, source: 'owner', ...fields } })
}

const ADMISSION_AND_TASK: readonly BusEvent[] = [
  event({ dedupeKey: 'admitted', type: CARD_ADMITTED, actor: 'netwatch', cardId: DECIDED_CARD }),
  event({ dedupeKey: 'enqueued', type: TASK_ENQUEUED, actor: 'policy', cardId: DECIDED_CARD, payload: { task_key: keyOf(LAUNCH_TASK), queue: LAUNCH_TASK.queue, generation: LAUNCH_TASK.generation } }),
  event({ dedupeKey: 'observed', type: PR_OBSERVED, actor: 'netwatch', cardId: 8, pr: 41, head: HEAD, payload: { base: 'main', head: HEAD, mergeable: 'clean', ci: 'green', auto_merge: false, draft: false } }),
]

const STORE_STEPS: Readonly<Record<string, readonly BusEvent[]>> = {
  'an admission, a queued task and an observed pull request': ADMISSION_AND_TASK,
  'decisions, one superseding another, and a forged one': [decision(1, []), decision(2, [DECIDED_CARD], { supersedes: [1] }), { ...decision(3, []), actor: 'policy' }],
  'a stop on the owner, its wait and the decision that answers them': [
    event({ dedupeKey: 'stopped', type: CARD_STOPPED, cardId: 9, payload: { reason: QUESTION_OWNER, detail: 'may it?' } }),
    event({ dedupeKey: `${OWNER_WAIT_OPENED}:Q1`, type: OWNER_WAIT_OPENED, actor: 'policy', cardId: 9, payload: { id: 'Q1', need: 'decision', text: 'may it?', command: 'construct answer #9', card: 9 } }),
    decision(4, [9]),
  ],
  'an import that leaves recorded decisions out': [event({ dedupeKey: 'imported', type: DECISIONS_IMPORTED, actor: 'netwatch', payload: { decisions: [{ decision_id: 5, text: 'only in the file.', scope: [] }] } })],
  'a merge that spends a decision of its card': [decision(6, [DECIDED_CARD]), event({ dedupeKey: 'merged', type: MERGE_DONE, actor: 'worker:merge:s1', cardId: DECIDED_CARD, pr: 40, head: HEAD })],
}

function schemaOf(db: DatabaseSync): unknown[] {
  return db.prepare(`SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY type, name`).all()
}

function storedEvents(db: DatabaseSync): unknown[] {
  return events(db, { legacy: EITHER_JOURNAL })
}

describe('the projection store of the fake holds the tables of the real bus, folded by the real folds', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(NOW))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  function onBoth(work: (real: StoreSubject, fake: StoreSubject) => void): void {
    const [real, fake] = [realStore(), fakeStore()]
    try {
      work(real, fake)
    }
    finally {
      real.db.close()
      fake.db.close()
    }
  }

  it('every table, trigger and index is the one the real bus opens with', () => {
    onBoth((real, fake) => {
      expect(schemaOf(real.db).length).toBeGreaterThan(0)
      expect(schemaOf(fake.db)).toEqual(schemaOf(real.db))
    })
  })

  it('after every step the store counts, projects and journals as the real bus does', () => {
    onBoth((real, fake) => {
      for (const [name, step] of Object.entries(STORE_STEPS)) {
        expect(step.map(fake.append), name).toEqual(step.map(real.append))
        expect(fake.reduce('pending'), name).toEqual(real.reduce('pending'))
        expect(fake.dump(), name).toBe(real.dump())
        expect(fake.reduce('pending'), name).toEqual(real.reduce('pending'))
        expect(storedEvents(fake.db), name).toEqual(storedEvents(real.db))
        expect(reducedThrough(fake.db), name).toBe(reducedThrough(real.db))
      }
      const projected = JSON.parse(fake.dump()) as Record<string, unknown[]>
      for (const table of ['cards', 'prs', 'tasks', 'decisions', 'owner_waits'])
        expect(projected[table], table).not.toEqual([])
      expect(fake.reduce('rebuild')).toEqual(real.reduce('rebuild'))
      expect(fake.dump()).toBe(real.dump())
    })
  })

  it('every watermark the real reduce leaves stands at the same event', () => {
    onBoth((real, fake) => {
      for (const subject of [real, fake]) {
        ADMISSION_AND_TASK.forEach(subject.append)
        subject.reduce('pending')
      }
      const marks = (real.db.prepare('SELECT projection FROM projection_watermarks ORDER BY projection').all() as { projection: string }[]).map(row => row.projection)
      expect(marks).not.toEqual([])
      expect(marks.map(mark => [mark, watermarkOf(fake.db, mark)])).toEqual(marks.map(mark => [mark, watermarkOf(real.db, mark)]))
    })
  })

  it('a row written past the journal leaves the store at the next reduce, as it leaves the real bus', () => {
    onBoth((real, fake) => {
      for (const subject of [real, fake]) {
        ADMISSION_AND_TASK.forEach(subject.append)
        subject.reduce('pending')
        subject.db.prepare('UPDATE cards SET state = NULL').run()
        subject.append(decision(1, []))
        subject.reduce('pending')
      }
      expect(fake.dump()).toBe(real.dump())
    })
  })

  it('a real reduce after a reduce of the store on one database keeps every decision', () => {
    onBoth((real, fake) => {
      const reduceFakeForReal = (): ReduceCount => reduce(fake.db, 'pending', busProjections())
      for (const [id, reduceFake] of [[1, reduceFakeForReal], [2, () => fake.reduce('pending')], [3, reduceFakeForReal]] as const) {
        real.append(decision(id, []))
        fake.append(decision(id, []))
        real.reduce('pending')
        reduceFake()
        expect(fake.dump(), `after decision ${id}`).toBe(real.dump())
      }
      expect(fake.db.prepare('SELECT decision_id FROM decisions ORDER BY decision_id').all().map(row => row.decision_id)).toEqual([1, 2, 3])
    })
  })

  it('a repeated dedupe key is refused and the first event stays', () => {
    onBoth((real, fake) => {
      for (const subject of [real, fake])
        expect([subject.append(decision(1, [])), subject.append(decision(1, [DECIDED_CARD])), subject.append(decision(2, []))]).toEqual([true, false, true])
      expect(storedEvents(fake.db)).toEqual(storedEvents(real.db))
    })
  })

  it('what a fold wrote before it rejected its event does not stay', () => {
    const writesThenRejects: Projections = {
      folds: [{
        [CARD_STARTED]: (db, stored) => {
          db.prepare('INSERT INTO cards (card_id, state, event_id) VALUES (?, ?, ?)').run(stored.card_id, 'running', stored.id)
          if (stored.card_id === DECIDED_CARD)
            reject('refused after the write')
        },
      }],
      incremental: [],
    }
    onBoth((real, fake) => {
      for (const subject of [real, fake]) {
        subject.append(event({ dedupeKey: 'rejected', cardId: DECIDED_CARD }))
        subject.append(event({ dedupeKey: 'kept', cardId: 8 }))
        expect(subject.reduce('pending', writesThenRejects)).toEqual({ applied: 1, rejected: 1 })
        expect(subject.db.prepare('SELECT card_id FROM cards').all().map(row => row.card_id)).toEqual([8])
      }
      expect(fake.dump()).toBe(real.dump())
    })
  })

  it('a reduce with no new event folds nothing, so a row written past the journal is still there', () => {
    onBoth((real, fake) => {
      for (const subject of [real, fake]) {
        ADMISSION_AND_TASK.forEach(subject.append)
        subject.reduce('pending')
        subject.db.prepare('UPDATE cards SET state = NULL').run()
        expect(subject.reduce('pending')).toEqual({ applied: 0, rejected: 0 })
        expect(subject.db.prepare('SELECT DISTINCT state FROM cards').all().map(row => row.state)).toEqual([null])
      }
      expect(fake.dump()).toBe(real.dump())
    })
  })

  it('a legacy event is stored as legacy and folds into no projection', () => {
    onBoth((real, fake) => {
      for (const subject of [real, fake]) {
        subject.append({ ...decision(1, []), legacy: true })
        subject.append(event({ dedupeKey: 'unsigned', type: CARD_ADMITTED, cardId: DECIDED_CARD, legacy: true, actor: null, ts: null }))
        subject.append(decision(2, []))
        expect(subject.reduce('pending')).toEqual({ applied: 1, rejected: 0 })
        expect(subject.db.prepare('SELECT dedupe_key FROM events WHERE legacy = 1 ORDER BY id').all().map(row => row.dedupe_key)).toEqual([`${DECISION_RECORDED}:1`, 'unsigned'])
      }
      expect(storedEvents(fake.db)).toEqual(storedEvents(real.db))
      expect(fake.dump()).toBe(real.dump())
    })
  })

  it('the bus functions over the store answer as the functions of the real bus', () => {
    const real = { openBus, appendEvent, reduce, projectionDump }
    const answersOf = (bus: typeof real): unknown => {
      const db = bus.openBus(':memory:')
      try {
        const appended = [decision(1, []), decision(1, []), decision(2, [DECIDED_CARD])].map(each => bus.appendEvent(db, each))
        return { appended, reduced: bus.reduce(db, 'pending', busProjections()), again: bus.reduce(db, 'pending', busProjections()), rebuilt: bus.reduce(db, 'rebuild', busProjections()), dump: bus.projectionDump(db), events: storedEvents(db) }
      }
      finally {
        db.close()
      }
    }
    expect(answersOf(busOnFakeStore(DatabaseSync, Rejection))).toEqual(answersOf(real))
  })

  it('a fold that fails without a rejection leaves the store unreduced', () => {
    const store = new BusFakeStore(new DatabaseSync(':memory:'), Rejection)
    store.append(decision(1, []))
    const brokenFold = (): void => {
      throw new Error('broken fold')
    }
    expect(() => store.reduce('pending', { folds: [{ [DECISION_RECORDED]: brokenFold }], incremental: [] })).toThrow('broken fold')
    expect(reducedThrough(store.db)).toBe(0)
    expect(store.reduce('pending', busProjections())).toEqual({ applied: 1, rejected: 0 })
    store.db.close()
  })
})

describe('the decision id in an answer task key', () => {
  it('an answer task carries its decision as the key segment, and the segment reads back', () => {
    expect(decisionSegment({ queue: 'answer', decision: 378 })).toBe(':decision-378')
    expect(decisionSegment({ queue: 'answer' })).toBe('')
    expect(decisionOfKey('answer:1719:pr-900:card-body-af19faa6:decision-378')).toBe(378)
    expect(decisionOfKey('answer:1719:pr-900:card-body-af19faa6')).toBeUndefined()
    expect(decisionOfKey(undefined)).toBeUndefined()
  })

  it('only an answer task carries a decision id, and only a positive integer one', () => {
    expect(() => decisionSegment({ queue: 'review', decision: 378 })).toThrow('only an answer task carries a decision id')
    expect(() => decisionSegment({ queue: 'answer', decision: 0 })).toThrow('only an answer task carries a decision id')
    expect(answerDecisionOfKey('review', 'review:1719:decision-378')).toBeUndefined()
    expect(answerDecisionOfKey('answer', 'answer:1719:decision-378')).toBe(378)
  })
})

describe('the in-memory bus fake answers the bus contract like the real bus', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(NOW))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it.each(Object.entries(SCENARIOS))('%s', (_name, scenario) => {
    const real = realBus()
    const fake = fakeBus()
    try {
      const expected = scenario(real)
      expect(expected).not.toEqual({})
      expect(scenario(fake)).toEqual(expected)
    }
    finally {
      real.close()
      fake.close()
    }
  })

  it('a bus version is stamped, read and refused as the real bus does', () => {
    const answersOf = (versions: Pick<typeof versionModule, 'busVersionOf' | 'stampBusVersion'>): unknown[] => {
      const db = new DatabaseSync(':memory:')
      const stamped = [null, versionModule.BUS_VERSION, 0, -1, 1.5].map((version) => {
        const refusal = version === null ? undefined : attempt(() => versions.stampBusVersion(db, version))
        return [refusal, versions.busVersionOf(db)]
      })
      db.exec(`${versionModule.BUS_VERSION_RECORD} = -1`)
      const answers = [...stamped, versions.busVersionOf(db)]
      db.close()
      return answers
    }
    expect(answersOf(fakeModule)).toEqual(answersOf(versionModule))
    expect(() => versionModule.stampBusVersion(new DatabaseSync(':memory:'), 0)).toThrow('positive integer')
    expect(() => fakeModule.stampBusVersion(new DatabaseSync(':memory:'), 0)).toThrow('positive integer')
    expect([fakeModule.BUS_VERSION_RECORD, fakeModule.UNRECORDED_VERSION]).toEqual([versionModule.BUS_VERSION_RECORD, versionModule.UNRECORDED_VERSION])
  })

  it('the fake names the tables a node and a process beat write as the real bus names them', () => {
    expect([fakeModule.HEARTBEATS, fakeModule.NODE_CURSORS]).toEqual([HEARTBEATS, NODE_CURSORS])
    expect(nodeProcess('merge')).toBe('bus:merge')
    expect(fakeModule.nodeProcess('answer')).toBe(nodeProcess('answer'))
    expect([fakeModule.RETIRED_FIELD, fakeModule.RETIRED_UNSTARTED]).toEqual([RETIRED_FIELD, handoverModule.RETIRED_UNSTARTED])
  })

  it('a bus file of the fake is open to a second process as the real one is', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'bus-fake-file-'))
    const settingsOf = (open: (file: string) => DatabaseSync, file: string): unknown[] => {
      const db = open(path.join(root, file))
      try {
        return ['journal_mode', 'busy_timeout', 'foreign_keys'].map(name => db.prepare(`PRAGMA ${name}`).get())
      }
      finally {
        db.close()
      }
    }
    try {
      expect(settingsOf(busOnFakeStore(DatabaseSync, Rejection).openBus, 'fake.db')).toEqual(settingsOf(openBus, 'real.db'))
    }
    finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('what the live executors hold is read from their records as the real bus reads it', () => {
    const run = (fields: Record<string, unknown>): Record<string, unknown> => ({ mode: 'child', instance: 'i1', pid: 21, lstart: NOW, kind: 'answer', task_key: 'answer:7:-:-', tree: '/trees/7', ...fields })
    const records: [string, unknown][] = [
      [CHILD_STARTED, run({})],
      [CHILD_STARTED, run({ pid: 22, task_key: 'launch:8:g1', kind: 'launch', tree: null })],
      [CHILD_STARTED, run({ pid: 23, task_key: `update:9:40:${HEAD}`, kind: 'update', tree: 'pr:40' })],
      [CHILD_STARTED, run({ pid: 24, task_key: 'close:9:-:-', kind: 'close' })],
      [CHILD_STARTED, run({ pid: 25, task_key: `witness:10:41:${HEAD}`, kind: 'witness' })],
      [CHILD_STARTED, run({ pid: 26, task_key: 'answer:nowhere', tree: 7 })],
      [CHILD_STARTED, run({ pid: 27, lstart: at(1) })],
      [CHILD_STARTED, run({ pid: 'x' })],
      [CHILD_STARTED, run({ pid: 28, lstart: null })],
      [CHILD_STARTED, run({ pid: 29, task_key: null })],
      [CHILD_STARTED, 'not json'],
      [CHILD_STARTED, run({ pid: 22, task_key: 'launch:8:g1', kind: 'launch', tree: '/trees/8' })],
      [CHILD_ENDED, run({ instance: 'i2' })],
      [CHILD_ENDED, run({ pid: 25, task_key: `witness:10:41:${HEAD}` })],
    ]
    const db = openBus(':memory:')
    records.forEach(([type, payload], index) => appendEvent(db, event({ type, dedupeKey: `record:${index}`, payload })))
    const read = eventsIn(db)
    const readers = [undefined, () => null, () => ({ lstart: NOW }), (pid: number) => pid % 2 === 0 ? { lstart: at(0) } : null, () => ({ lstart: new Date(START + 1_999).toISOString() }), () => ({ lstart: new Date(START + 2_000).toISOString() })]
    const heldOf = ({ aliveBy, heldByLiveExecutors }: Pick<typeof handoverModule, 'aliveBy' | 'heldByLiveExecutors'>): unknown[] => readers.map(startOf => heldByLiveExecutors(read, aliveBy(startOf)))
    const held = heldOf(handoverModule)
    expect(heldOf(fakeModule)).toEqual(held)
    expect(new Set(held.map(each => JSON.stringify(each))).size).toBeGreaterThan(3)
    expect([null, 40].map(fakeModule.prTree)).toEqual([null, 40].map(handoverModule.prTree))
    expect(fakeModule.renewedByTheSupervisorFor(21)).toBe(leaseModule.renewedByTheSupervisorFor(21))
    db.close()
  })

  it('an error that makes a task wait is told from any other as the real bus tells it', () => {
    const errors = [{ taskMustWait: true, retryAfterSeconds: 9 }, { taskMustWait: false, retryAfterSeconds: 9 }, { taskMustWait: true }, { retryAfterSeconds: 9 }, { taskMustWait: true, retryAfterSeconds: '9' }, {}].map(fields => Object.assign(new Error('waits'), fields))
    const told = [...errors, { taskMustWait: true, retryAfterSeconds: 9 }, null, 'waits']
    expect(told.map(fakeModule.mustWait)).toEqual(told.map(mustWaitModule.mustWait))
    expect(told.filter(fakeModule.mustWait)).toEqual([errors[0]])
    const messages = ['GitHub answered 429; retry after 42 s', 'retry after s', 'no term', 'retry after 0 s']
    expect(messages.map(fakeModule.retryAfterSecondsIn)).toEqual(messages.map(mustWaitModule.retryAfterSecondsIn))
  })

  it('the fake names the in-order mark of a reduce as the real bus names it', () => {
    expect(fakeModule.IN_ORDER_MARK).toBe(IN_ORDER_MARK)
  })

  it('the latest stored event of the fake is the last event under the columns the real bus stores', () => {
    const db = openBus(':memory:')
    for (const id of [1, 2])
      appendEvent(db, decision(id, []))
    expect(fakeModule.latestStoredEvent(db)).toEqual(storedByKey(db, `${DECISION_RECORDED}:2`))
    db.close()
  })

  it('the fake names the bus worktree home the real bus names for every bus path', () => {
    const busPaths = ['/b/bus.db', '/Users/someone/.construct/bus.db', 'relative/bus.db', '/bus.db', 'bus.db']
    expect(busPaths.map(busWorktreeHomeOf)).toEqual(busPaths.map(busWorktreeHome))
  })

  it('the fake imports no bus file but the types of its contract', () => {
    const folder = new URL('./fake/', import.meta.url)
    const sources = readdirSync(folder).map(file => readFileSync(new URL(file, folder), 'utf8'))
    const imports = sources.flatMap(source => source.split('\n').filter(line => line.startsWith('import ')))
    expect(imports.filter(line => line.startsWith('import type ')).length).toBeGreaterThan(0)
    expect(imports.filter(line => !line.startsWith('import type ') && !/ from '\.\/[\w-]+\.js'$/.test(line))).toEqual([])
  })
})

const { StaleLease } = leaseModule
const REAL_TASK_BUS: BusOnFakeStore = { openBus, appendEvent, reduce: (db, scope, projections) => reduce(db, scope, projections as Projections), projectionDump, recordBoardBeat, liftHeldAtOpen, eventsIn, ...queueModule, ...handoverModule, ...leaseModule }
const FAKE_TASK_BUS = busOnFakeStore(DatabaseSync, Rejection, { staleLease: StaleLease, archivedMerged: db => archivedInState(db, 'merged') })
const CARDS = cardTransitions()
const SILENT_MS = 20 * 60_000
const OTHER_HEAD = 'f'.repeat(40)
const THIRD_HEAD = 'd'.repeat(40)
const BODY = 'abcdef0123456789'
const TREE = { path: '/trees/mc-7', head: HEAD, localCommits: [], dirty: true }
const ACTOR = 'worker:merge:w1'
const OUTSIDE_RED = 'outside the change: a/b.test.ts > holds — Test timed out in 5000ms.; CI judges'
const GATES = ['', OUTSIDE_RED, `- ${OUTSIDE_RED}\noutside the change: a/c.test.ts > holds — EPERM: operation not permitted; CI judges`, `${OUTSIDE_RED}\nfailed: a/c.test.ts > holds — AssertionError`]
const QUESTIONS_ON_A_RED = ['', 'a/b.test.ts timed out under load', 'b: timeout; may the bus push?', `b is red in the sandbox\nno PR\nverification: run`, 'may the bus push?', 'a/b.test.ts and a/d.test.ts timed out', 'b timed out; does the owner want the flag renamed?', 'b timed out, and does the owner want the flag renamed?', 'may I b a flag?', 'b a timeout test?', 'PR #2540 changes b; which should hold?', 'b: timeout\naction: may I delete it?', 'b timed out and the witnesses are red', `${OUTSIDE_RED}\nmay the bus push the tree anyway?`, 'таймаут под нагрузкой: a/b.test.ts, свидетели зелёные']
const NOT_ONLY_ABOUT_THE_RED: readonly (readonly [string, string])[] = [
  ['check-matrix', 'PR #2540 changes the same function; which of the two should hold?'],
  ['check-matrix', 'no PR yet: does the owner want the flag renamed?'],
  ['check-matrix', 'action: may I delete the released decisions?'],
  ['check-matrix', 'check-matrix timed out, and does the owner want the flag renamed?'],
  ['check-matrix', 'check-matrix timed out. Should the package be published without a changeset?'],
  ['check-matrix', 'check-matrix timed out and W2 fails on its assertion; may the bus push?'],
  ['check-matrix', 'check-matrix timed out; may the bus push?\nPR #2540 changes the same function and the owner has to choose which of the two holds.'],
  ['check-matrix', 'check-matrix timed out; may the bus push?\naction: delete the released decisions before the push'],
  ['check-matrix', 'check-matrix timed out; may the bus push?\ncontract: the /v1 field is removed, the owner has to accept the break'],
  ['check-matrix', 'check-matrix timed out; may the bus push?\nno PR until the owner names the flag.'],
  ['check-matrix', 'check-matrix timed out; may the bus push?\nexpect: the owner renames the flag'],
  ['check-matrix', 'check-matrix timed out; may the bus push?\nresult: half of the migration is written'],
  ['check-matrix', 'check-matrix timed out; may the bus push?\nverification: the owner opens the page'],
  ['gate', 'gate: may the bus push?'],
  ['pre-push', 'may the bus push the tree under a pre-push timeout?'],
  ['add', 'May I add a new runtime dependency?'],
  ['select', 'Which option should the owner select for the flag name?'],
]
const REFUSED_RED = 'outside the change: scripts/tests/ci/check-matrix.test.ts > holds — Error: EPERM: operation not permitted, mkdir; CI judges'
const ONLY_ABOUT_THE_RED = [
  'check-matrix is red on EPERM: operation not permitted, mkdir',
  'check-matrix is red, outside the touches',
  'check-matrix is red, outside the change of this card',
  'check-matrix is red; the witnesses are green',
  'check-matrix is red; all witnesses stay green',
  'check-matrix is red; CI judges',
  'check-matrix timed out at 600 s',
]
const OTHER_ACTOR = 'worker:merge:w2'

const open = (pr: number, head = HEAD): leaseModule.PullHead => ({ pr, state: 'open', head })
const merged = (pr: number, head = HEAD): leaseModule.PullHead => ({ pr, state: 'merged', head })
const task = (queue: QueuedTask['queue'], cardId: number, fields: Partial<QueuedTask> = {}): QueuedTask => ({ queue, cardId, ...fields })
const onPr = (queue: QueuedTask['queue'], cardId: number, pr: number, fields: Partial<QueuedTask> = {}): QueuedTask => task(queue, cardId, { pr, head: HEAD, ...fields })

type ExecutorFields = Parameters<typeof handoverModule.recordChildStarted>[3]
const executor = (fields: Partial<ExecutorFields>): ExecutorFields => ({ mode: 'child', instance: 'i1', generation: 'g1', pid: 21, pgid: 21, lstart: NOW, kind: 'merge', taskKey: 'merge:7:-:-', tree: null, ...fields })

interface TaskBench {
  bus: BusOnFakeStore
  db: DatabaseSync
  append: (type: string, key: string, fields?: Partial<BusEvent>) => boolean
  taskEvent: (type: string, of: QueuedTask, key: string, payload?: Record<string, unknown>, fields?: Partial<BusEvent>) => boolean
  states: () => unknown[]
}

function taskBench(bus: BusOnFakeStore): TaskBench {
  const db = bus.openBus(':memory:')
  return {
    bus,
    db,
    append: (type, key, fields = {}) => bus.appendEvent(db, event({ type, dedupeKey: key, ...fields })),
    taskEvent: (type, of, key, payload = {}, fields = {}) => bus.appendedAndReduced(db, event({
      type,
      dedupeKey: key,
      actor: 'policy',
      cardId: of.cardId,
      pr: of.pr ?? null,
      head: of.head ?? null,
      payload: { task_key: keyOf(of), queue: of.queue, ...(of.generation === undefined ? {} : { generation: of.generation }), ...payload },
      ...fields,
    })),
    states: () => db.prepare('SELECT task_key, state, lease_gen, lease_until, failures, event_id FROM tasks ORDER BY id').all(),
  }
}

function answerOf(work: () => unknown): unknown {
  try {
    return work()
  }
  catch (error) {
    return { thrown: (error as Error).constructor.name, message: (error as Error).message }
  }
}

function leasedInTurn({ bus, db }: TaskBench, count: number, ...rest: leaseNextRest): (string | null)[] {
  return Array.from({ length: count }, () => bus.leaseNext(db, ...rest)?.taskKey ?? null)
}

type leaseNextRest = BusOnFakeStore['leaseNext'] extends (db: DatabaseSync, ...rest: infer Rest) => unknown ? Rest : never

function ofStates(bench: TaskBench, type: string, of: QueuedTask, payload: Record<string, unknown> = {}): unknown {
  const { bus, db } = bench
  const key = keyOf(of)
  const tried = (state: string): unknown => ({ state, appended: bench.taskEvent(type, of, `${type}:${state}`, payload), after: bench.states() })
  const answers = [tried('never queued')]
  bus.queueTask(db, NOW, of)
  answers.push(tried('queued'))
  const lease = bus.leaseQueued(db, at(1), key, ACTOR)
  answers.push(tried('leased'))
  if (lease !== null)
    answers.push(answerOf(() => bus.completeTask(db, CARDS, at(2), lease, [])), tried('completed'))
  bus.supersedeTask(db, at(3), of)
  answers.push(tried('superseded'))
  bus.withdrawTask(db, at(4), of)
  answers.push(tried('withdrawn'))
  return answers
}

const TASK_SCENARIOS: Readonly<Record<string, (bench: TaskBench) => unknown>> = {
  'a task is queued once, superseded once and withdrawn with its reason': ({ bus, db, states }) => {
    const review = onPr('review', 7, 40, { input: { prBody: BODY, cardBody: null } })
    const launch = task('launch', 7, { generation: 'g1' })
    return [
      bus.queueTask(db, NOW, review),
      bus.queueTask(db, at(1), review),
      bus.queueTaskWithin(db, at(1), launch),
      states(),
      bus.supersedeTask(db, at(2), review),
      bus.supersedeTask(db, at(2), review),
      bus.withdrawTask(db, at(3), launch, 'legacy'),
      bus.withdrawTask(db, at(4), launch),
      bus.withdrawTask(db, at(4), onPr('merge', 8, 41)),
      bus.supersedeTask(db, at(4), onPr('merge', 8, 41)),
      states(),
    ]
  },
  'a key of every kind is queued and read back from its event': ({ bus, db, states }) => {
    const tasks = [
      onPr('answer', 7, 40, { cardBody: BODY, action: 'verdict-9', decision: 5, stop: 9 }),
      onPr('answer', 7, 40, { cardBody: BODY, action: 'verdict-9', decision: 5 }),
      onPr('answer', 7, 40, { cardBody: BODY, action: 'verdict-9', stop: 9 }),
      task('answer', 7, { stop: 3 }),
      onPr('merge', 7, 40, { prBody: BODY, decision: 5 }),
      onPr('update', 7, 40, { action: 'rerun', decision: 5 }),
      onPr('witness', 7, 40, { cardBody: BODY, base: OTHER_HEAD }),
      onPr('close', 7, 40, { cardBody: BODY }),
      onPr('review', 7, 40, { input: { prBody: BODY, cardBody: BODY } }),
      task('quality', 7, { generation: 'run:stop-3' }),
      task('restart', 7, { head: HEAD }),
    ]
    return [tasks.map(each => [bus.queueTask(db, NOW, each), bus.leaseQueued(db, at(1), keyOf(each), ACTOR)]), states()]
  },
  'an event whose key is not the key of its task is rejected with the reason': ({ append, bus, db, states }) => {
    const tries: [string, Partial<BusEvent>][] = [
      ['no card', { payload: { task_key: 'x', queue: 'merge' } }],
      ['unknown queue', { cardId: 7, payload: { task_key: 'x', queue: 'nowhere' } }],
      ['another key', { cardId: 7, payload: { task_key: 'x', queue: 'merge' } }],
      ['a stop on a merge', { cardId: 7, pr: 40, head: HEAD, payload: { task_key: `merge:7:40:${HEAD}:stop-9`, queue: 'merge' } }],
      ['a decision on a review', { cardId: 7, pr: 40, head: HEAD, payload: { task_key: `review:7:40:${HEAD}:decision-9`, queue: 'review' } }],
      ['a review input with no head', { cardId: 7, payload: { task_key: `review:7:-:-:pr-body-${BODY}:card-body--`, queue: 'review' } }],
      ['a list', { cardId: 7, payload: [1] }],
      ['no json', { cardId: 7, payload: 'not json' }],
    ]
    const tried = tries.flatMap(([name, fields]) => [TASK_ENQUEUED, TASK_LEASED].map(type => bus.appendedAndReduced(db, event({ type, dedupeKey: `${type}:${name}`, actor: 'policy', ...fields }))))
    return [tried, append(TASK_ENQUEUED, 'legacy', { legacy: true, cardId: 7 }), states()]
  },
  'a requeue takes an answer from every state but the live ones': bench => ofStates(bench, TASK_REQUEUED, onPr('answer', 7, 40)),
  'a requeue takes a merge from no completed state': bench => ofStates(bench, TASK_REQUEUED, onPr('merge', 7, 40)),
  'a requeue takes a completed review only by the card decision': bench => ofStates(bench, TASK_REQUEUED, onPr('review', 7, 40), { cause: 'card_decision' }),
  'a requeue after a fault keeps counting the failures': bench => ofStates(bench, TASK_REQUEUED, onPr('update', 7, 40), { fault: true }),
  'a withdrawal takes only an unfinished task': bench => ofStates(bench, TASK_WITHDRAWN, onPr('close', 7, 40)),
  'a lease event follows the queued state and the last generation': bench => ofStates(bench, TASK_LEASED, onPr('merge', 7, 40), { lease_gen: 2 }),
  'a completion under another lease generation is rejected': bench => ofStates(bench, TASK_COMPLETED, onPr('merge', 7, 40), { lease_gen: 2 }),
  'a renewal with no lease generation is rejected': bench => ofStates(bench, TASK_RENEWED, onPr('merge', 7, 40), { lease_gen: 0 }),
  'a failure that names no next state is rejected': bench => ofStates(bench, TASK_FAILED, onPr('merge', 7, 40), { lease_gen: 1, next: 'nowhere' }),
  'a requeue of a task of a replaced admission is rejected': ({ append, bus, db, states, taskEvent }) => {
    const first = task('launch', 7, { generation: 'admission-1' })
    const ofADecision = task('launch', 7, { generation: 'admission-1:decision-3' })
    const unknown = task('launch', 7, { generation: 'by-hand' })
    const second = task('launch', 7, { generation: 'card.admitted:7:b' })
    append(CARD_ADMITTED, 'card.admitted:7:a', { cardId: 7, payload: { admission: 'admission-1' } })
    for (const each of [first, ofADecision, unknown, second]) {
      bus.queueTask(db, NOW, each)
      bus.withdrawTask(db, at(1), each)
    }
    taskEvent(TASK_REQUEUED, first, 'before')
    const before = states()
    bus.withdrawTask(db, at(2), first)
    append(CARD_ADMITTED, 'card.admitted:7:b', { cardId: 7, payload: { admission: '' } })
    append(CARD_ADMITTED, 'card.admitted:8:a', { cardId: 8, payload: { admission: 'admission-9' } })
    for (const each of [first, ofADecision, unknown, second])
      taskEvent(TASK_REQUEUED, each, `after:${keyOf(each)}`)
    return [before, states()]
  },
  'the next lease goes to an owner task, then to a first card, then by arrival': (bench) => {
    const { bus, db } = bench
    for (const generation of ['a', 'b'])
      bus.queueTask(db, NOW, task('launch', generation === 'a' ? 7 : 8, { generation }))
    bus.queueTask(db, NOW, task('launch', 9, { generation: 'c' }))
    bus.queueTask(db, NOW, task('launch', 10, { generation: 'owner-1' }))
    return [leasedInTurn(bench, 5, [], at(1), 'launch', ACTOR, { onePerCard: false, firstCards: [9] }), bench.states()]
  },
  'a requeued review goes to the back, another queue keeps its place': (bench) => {
    const { bus, db } = bench
    const order = (['review', 'update'] as const).map((queue) => {
      for (const [card, pr] of [[7, 40], [8, 41]] as const)
        bus.queueTask(db, NOW, onPr(queue, card, pr))
      const lease = bus.leaseNext(db, [open(40), open(41)], at(1), queue, ACTOR)!
      bus.releaseTask(db, CARDS, at(2), lease, 'handed over')
      return leasedInTurn(bench, 3, [open(40), open(41)], at(3), queue, ACTOR)
    })
    return order
  },
  'a lease needs its pull request open on the head, a close needs it merged': (bench) => {
    const { bus, db } = bench
    for (const queue of ['merge', 'close'] as const)
      bus.queueTask(db, NOW, onPr(queue, 7, 40))
    bus.queueTask(db, NOW, task('merge', 8, { pr: 41 }))
    const pulls = [[], [open(40, OTHER_HEAD)], [merged(40, OTHER_HEAD)], [{ pr: 40, state: 'open', head: null }], [{ pr: 41, state: 'open', head: null }], [open(41)]]
    return (['merge', 'close'] as const).map(queue => [...pulls, queue === 'merge' ? [merged(40)] : [open(40)], queue === 'merge' ? [open(40)] : [merged(40)]].map(each => bus.leaseNext(db, each, at(1), queue, ACTOR)))
  },
  'one task per card waits for the leased one, and so does a task a live executor holds': (bench) => {
    const { bus, db } = bench
    const onePerCard = { onePerCard: true, firstCards: [] }
    for (const stop of [1, 2])
      bus.queueTask(db, NOW, task('answer', 7, { stop }))
    bus.queueTask(db, NOW, task('answer', 8, { stop: 3 }))
    bus.queueTask(db, NOW, onPr('merge', 9, 40))
    const held = [{ tasks: [keyOf(task('answer', 7, { stop: 1 }))], cards: [], prs: [] }, { tasks: [], cards: [7, 8], prs: [] }, { tasks: [], cards: [9], prs: [40] }]
    return [
      bus.leaseNext(db, [open(40)], at(1), 'answer', ACTOR, undefined, held[1]),
      bus.leaseNext(db, [open(40)], at(1), 'merge', ACTOR, undefined, held[2]),
      bus.leaseNext(db, [open(40)], at(1), 'answer', ACTOR, undefined, held[0]),
      leasedInTurn(bench, 3, [], at(1), 'answer', ACTOR, onePerCard),
      leasedInTurn(bench, 2, [], at(1), 'answer', ACTOR),
      bus.leaseNext(db, [open(40)], at(1), 'merge', ACTOR, undefined, { tasks: [], cards: [9], prs: [41] }),
    ]
  },
  'a lease is taken while a slot is free, and the count follows': ({ bus, db, states }) => {
    const [first, second] = [onPr('merge', 7, 40), onPr('merge', 8, 41)]
    const lease = bus.leaseWhileFree(db, NOW, first, ACTOR, 1)
    const answers = [lease, bus.leasedCount(db, 'merge'), bus.leaseWhileFree(db, at(1), second, ACTOR, 1), states(), bus.leaseWhileFree(db, at(1), first, ACTOR, 2)]
    bus.completeTask(db, CARDS, at(2), lease!, [])
    return [...answers, bus.leaseWhileFree(db, at(3), second, ACTOR, 1), bus.leasedCount(db, 'merge'), bus.leasedCount(db, 'review'), answerOf(() => bus.leaseWhileFree(db, at(3), onPr('merge', 9, 42, { decision: 4 }), ACTOR, 9)), states()]
  },
  'a lease the journal already holds is not given, and the board hears of it': (bench) => {
    const { append, bus, db } = bench
    for (const [card, pr] of [[7, 40], [8, 41]] as const)
      bus.queueTask(db, NOW, onPr('merge', card, pr))
    append(TASK_LEASED, `${TASK_LEASED}:${keyOf(onPr('merge', 7, 40))}:1`, { legacy: true })
    return [bus.leaseNext(db, [open(40), open(41)], at(1), 'merge', ACTOR), bus.leaseQueued(db, at(1), keyOf(onPr('merge', 7, 40)), ACTOR), bus.leaseQueued(db, at(1), 'merge:nowhere', ACTOR), bench.states()]
  },
  'a retiring worker is given nothing': ({ append, bus, db }) => {
    bus.queueTask(db, NOW, onPr('merge', 7, 40))
    append(WORKER_RETIRING, `${WORKER_RETIRING}:${ACTOR}`, { payload: { worker: ACTOR } })
    return [ACTOR, OTHER_ACTOR].map(actor => [bus.workerRetiring(db, actor), bus.leaseNext(db, [open(40)], at(1), 'merge', actor)])
  },
  'only the lease in force is held, renewed and completed, with its outcome': ({ bus, db, states }) => {
    const of = onPr('merge', 7, 40)
    const lease = bus.leaseWhileFree(db, NOW, of, ACTOR, 1)!
    const outcome = [event({ type: MERGE_DONE, dedupeKey: 'merged', actor: ACTOR, cardId: 7, pr: 40, head: HEAD })]
    const stale: Lease = { ...lease, leaseGen: 2 }
    const refused = [stale, { ...lease, taskKey: 'merge:nowhere' }].flatMap(each => [() => bus.assertHeld(db, each), () => bus.renewLease(db, at(1), each), () => bus.completeTask(db, CARDS, at(1), each, outcome), () => bus.waitTask(db, CARDS, at(1), each, { reason: 'r', until: at(9) })].map(answerOf))
    const noLongerDue = answerOf(() => bus.completeTask(db, CARDS, at(1), lease, outcome, () => {
      throw new Error('no longer due')
    }))
    bus.assertHeld(db, lease)
    bus.renewLease(db, at(5), lease)
    const renewed = states()
    bus.completeTask(db, CARDS, at(6), lease, outcome)
    return [refused, noLongerDue, renewed, states(), answerOf(() => bus.assertHeld(db, lease))]
  },
  'the third failure in a row stops the task and its card': ({ bus, db, states }) => {
    const of = onPr('merge', 7, 40)
    bus.queueTask(db, NOW, of)
    return [1, 2, 3].map((minute) => {
      const lease = bus.leaseQueued(db, at(minute), keyOf(of), ACTOR)!
      const context = [event({ type: 'policy.denied', dedupeKey: `denied:${minute}`, actor: 'policy', cardId: 7, pr: 40, head: HEAD, payload: { detail: 'red' } })]
      return [bus.failTask(db, CARDS, at(minute), lease, { reason: 'github_error', withdraw: false, tree: TREE }, SILENT_MS, context), states()]
    })
  },
  'a failure withdraws, supersedes or waits by its reason': ({ bus, db, states }) => {
    const limited = [event({ type: 'policy.denied', dedupeKey: 'limited', actor: 'policy', cardId: 7, payload: { detail: 'rate limited, retry after 90 s' } })]
    const cases = [
      [{ reason: 'not_mine', withdraw: true }, []],
      [{ reason: 'stale_head', withdraw: false }, []],
      [{ reason: 'stale_head', withdraw: true }, []],
      [{ reason: 'github_error', withdraw: false, tree: TREE }, limited],
      [{ reason: 'github_error', withdraw: true }, [{ ...limited[0]!, dedupeKey: 'limited-withdrawn' }]],
    ] as const
    return cases.map(([failure, context], index) => {
      const of = onPr('merge', 7 + index, 40 + index)
      const lease = bus.leaseWhileFree(db, NOW, of, ACTOR, 9)!
      const next = bus.failTask(db, CARDS, at(1), lease, failure, SILENT_MS, [...context])
      return [next, bus.leaseQueued(db, at(2), keyOf(of), ACTOR), bus.leaseQueued(db, at(3), keyOf(of), ACTOR), states()]
    })
  },
  'a merge behind its base is not counted while an update of the head is due': ({ bus, db, states }) => {
    const failure = { reason: 'not_mergeable', withdraw: false, behind: true }
    const failedOnce = (of: QueuedTask, minute: number): unknown => bus.failTask(db, CARDS, at(minute), bus.leaseWhileFree(db, at(minute), of, ACTOR, 9)!, failure, SILENT_MS)
    const counted = failedOnce(onPr('merge', 7, 40), 1)
    bus.queueTask(db, at(2), onPr('update', 7, 40))
    const uncounted = failedOnce(onPr('merge', 7, 40), 3)
    bus.queueTask(db, at(4), task('merge', 9, { pr: 42 }))
    bus.queueTask(db, at(4), task('update', 9, { pr: 42 }))
    return [counted, uncounted, failedOnce(task('merge', 9, { pr: 42 }), 5), states()]
  },
  'a task whose session still beats waits instead of stopping': ({ append, bus, db, states }) => {
    const beat = (key: string, ts: string, payload: Record<string, unknown>): boolean => append(SESSION_HEARTBEAT, key, { ts, cardId: 7, payload })
    const failedThrice = (of: QueuedTask, minute: number): unknown => {
      bus.queueTask(db, at(minute), of)
      return [1, 2, 3].map(failure => bus.failTask(db, CARDS, at(minute + failure), bus.leaseQueued(db, at(minute + failure), keyOf(of), ACTOR)!, { reason: 'left_nothing', withdraw: false }, SILENT_MS))
    }
    beat('plain', at(2), { step: 'answer' })
    const ofTheCardSession = failedThrice(task('answer', 7, { stop: 1 }), 0)
    const ofAnotherQueue = failedThrice(onPr('review', 7, 40), 4)
    beat('named', at(8), { task_key: keyOf(onPr('merge', 7, 40)), lease_gen: 1 })
    const named = failedThrice(onPr('merge', 7, 40), 8)
    return [ofTheCardSession, ofAnotherQueue, named, failedThrice(task('answer', 7, { stop: 2 }), 40), states()]
  },
  'a released answer holds its update back until the tree it carries is taken': ({ bus, db }) => {
    const [answer, update] = [onPr('answer', 7, 40), onPr('update', 7, 40)]
    bus.queueTask(db, NOW, answer)
    bus.queueTask(db, NOW, update)
    const tried = (minute: number): unknown => {
      const lease = bus.leaseNext(db, [open(40)], at(minute), 'update', ACTOR)
      if (lease !== null)
        bus.releaseTask(db, CARDS, at(minute), lease, 'tried')
      return lease
    }
    const answered = (minute: number): Lease => bus.leaseQueued(db, at(minute), keyOf(answer), ACTOR)!
    bus.releaseTask(db, CARDS, at(1), answered(1), 'restart_cut')
    const noTree = tried(2)
    bus.releaseTask(db, CARDS, at(3), answered(3), 'restart_cut', [], TREE)
    const carried = tried(4)
    bus.failTask(db, CARDS, at(5), answered(5), { reason: 'fault', withdraw: false, tree: TREE }, SILENT_MS)
    const failedWithTheTree = tried(6)
    bus.releaseTask(db, CARDS, at(7), answered(7), 'restart_cut')
    const stillCarried = tried(8)
    bus.completeTask(db, CARDS, at(9), answered(9), [])
    return [noTree, carried, failedWithTheTree, stillCarried, tried(10)]
  },
  'a waiting task is leased again once its time has come': ({ bus, db, states }) => {
    const of = onPr('merge', 7, 40)
    const lease = bus.leaseWhileFree(db, NOW, of, ACTOR, 1)!
    const waited = bus.waitTask(db, CARDS, at(1), lease, { reason: 'ci pending', until: at(10) }, [event({ type: 'policy.denied', dedupeKey: 'waits', actor: 'policy', cardId: 7 })], TREE)
    return [waited, states(), [at(9), at(10), at(11)].map(ts => [bus.leaseNext(db, [open(40)], ts, 'merge', ACTOR), bus.leaseQueued(db, ts, keyOf(of), ACTOR)])]
  },
  'a lease is superseded once, with its context': ({ bus, db, states }) => {
    const lease = bus.leaseWhileFree(db, NOW, onPr('answer', 7, 40), ACTOR, 1)!
    const context = [event({ type: 'policy.denied', dedupeKey: 'moved', actor: 'policy', cardId: 7, pr: 40, head: HEAD })]
    return [bus.supersedeLease(db, CARDS, at(1), lease, context), states(), answerOf(() => bus.supersedeLease(db, CARDS, at(2), lease))]
  },
  'a lease is cut by a restart only when the restart signalled its own child': ({ append, bus, db }) => {
    const lease = bus.leaseWhileFree(db, NOW, onPr('answer', 7, 40), ACTOR, 1)!
    const cut = (): boolean => bus.cutByRestart(db, lease)
    const steps: (() => boolean)[] = [
      () => append(SIGNAL_SENT, 'before the child', { payload: { pid: 21, lstart: NOW } }),
      () => bus.recordChildStarted(db, at(1), ACTOR, executor({ kind: 'answer', taskKey: lease.taskKey })),
      () => append(WORKER_RETIRING, `${WORKER_RETIRING}:${OTHER_ACTOR}`, { payload: { worker: OTHER_ACTOR } }),
      () => append(SIGNAL_SENT, 'another start', { payload: { pid: 21, lstart: at(1) } }),
      () => append(LEASES_DRAINING, 'another node', { payload: { node: 'merge' } }),
      () => append(SIGNAL_SENT, 'the child', { payload: { pid: 21, lstart: NOW } }),
      () => append(LEASES_DRAINING, 'the node', { payload: { node: 'answer' } }),
    ]
    return [cut(), steps.map(step => [step(), cut()]), bus.cutByRestart(db, { ...lease, leaseGen: 2 })]
  },
  'a lapsed lease expires unless a child of it still runs': ({ append, bus, db, states }) => {
    const leases = [40, 41, 42, 43].map(pr => bus.leaseWhileFree(db, NOW, onPr('merge', pr - 33, pr), ACTOR, 9)!)
    const child = (type: string, key: string, lease: Lease, pid: number, instance = 'i1'): boolean => append(type, key, { payload: { instance, pid, lstart: NOW, task_key: lease.taskKey } })
    child(CHILD_STARTED, 'one', leases[0]!, 11)
    child(CHILD_STARTED, 'two', leases[1]!, 12)
    child(CHILD_ENDED, 'two-ended', leases[1]!, 12)
    child(CHILD_STARTED, 'three', leases[2]!, 13)
    child(CHILD_ENDED, 'three-of-another', leases[2]!, 13, 'i2')
    const onTime = bus.expireLeases(db, CARDS, at(30), SILENT_MS)
    const late = bus.expireLeases(db, CARDS, at(31), SILENT_MS)
    return [onTime, late, states()]
  },
  'a heartbeat of the lease in force moves its end, another one does not': ({ bus, db, states }) => {
    const lease = bus.leaseWhileFree(db, NOW, onPr('review', 7, 40), ACTOR, 1)!
    const beats: [string, number | null, unknown][] = [['in force', 7, { task_key: lease.taskKey, lease_gen: 1 }], ['of another card', 8, { task_key: lease.taskKey, lease_gen: 1 }], ['of another lease', 7, { task_key: lease.taskKey, lease_gen: 2 }], ['of no lease', 7, { task_key: lease.taskKey }], ['plain', 7, {}], ['of no card', null, {}], ['of no object', 7, [1]]]
    return beats.map(([name, cardId, payload], index) => [bus.appendedAndReduced(db, event({ type: SESSION_HEARTBEAT, dedupeKey: name, ts: at(index + 1), cardId, payload })), states()])
  },
  'a retiring holder keeps its lease and the slots of an inline queue': ({ append, bus, db }) => {
    const starter = { worker: 'worker:merge:new', pid: 22, generation: 'g2' }
    const running = (lstart: string) => (pid: number): { lstart: string } | null => pid === 11 ? { lstart } : null
    const slots = (): unknown => (['merge', 'answer'] as const).map(queue => [bus.leasedByRetiring(db, queue), ...[undefined, () => null, running(NOW), running(at(1))].map(identityOf => bus.slotsHeldInHandover(db, queue, 3, starter, identityOf))])
    const started = [bus.recordWorkerStarted(db, NOW, ACTOR, { pid: 11, started: NOW }), bus.recordWorkerStarted(db, at(1), ACTOR, { pid: 12, started: NOW }), bus.recordWorkerStarted(db, NOW, 'worker:answer:w1', { pid: 11, started: NOW })]
    const before = slots()
    for (const worker of [ACTOR, 'worker:answer:w1'])
      append(WORKER_RETIRING, `${WORKER_RETIRING}:${worker}`, { payload: { worker } })
    const idle = slots()
    const ofItself = bus.slotsHeldInHandover(db, 'merge', 3, { ...starter, pid: 11 }, running(NOW))
    bus.leaseWhileFree(db, at(2), onPr('merge', 7, 40), ACTOR, 1)
    bus.leaseWhileFree(db, at(2), task('answer', 7), 'worker:answer:w1', 1)
    const holding = slots()
    append(GENERATION_ENDED, `${GENERATION_ENDED}:`)
    return [started, before, idle, ofItself, holding, slots()]
  },
  'an inline queue reads a retiring process once, however many records name it': ({ append, bus, db }) => {
    const asked: number[] = []
    const exited = (pid: number): null => {
      asked.push(pid)
      return null
    }
    for (const worker of [ACTOR, OTHER_ACTOR]) {
      bus.recordWorkerIdentity(db, NOW, { worker, pid: 11, started: NOW, instance: 'i1', generation: 'g1', pgid: 11, lstart: NOW })
      append(WORKER_RETIRING, `${WORKER_RETIRING}:${worker}`, { payload: { worker } })
    }
    const held = bus.slotsHeldInHandover(db, 'merge', 3, { worker: 'worker:merge:new', pid: 22, generation: 'g2' }, exited)
    return [held, asked]
  },
  'a drain is open for its node until its time, until a restart and for older code': ({ append, bus, db }) => {
    const drains = (): unknown => ['merge', 'close'].flatMap(node => [null, HEAD, OTHER_HEAD].flatMap(sha => [at(5), at(10), at(11)].map(ts => bus.drainOpen(db, ts, node, sha))))
    const none = drains()
    append(LEASES_DRAINING, 'of merge', { payload: { sha: HEAD, until: at(10), node: 'merge' } })
    const ofMerge = drains()
    append(LEASES_DRAINING, 'of every node', { payload: { sha: OTHER_HEAD, until: at(11) } })
    const ofEvery = drains()
    append(LEASES_DRAINING, 'closed', { payload: { sha: OTHER_HEAD, until: at(1), node: 'merge' } })
    const closed = drains()
    append(LEASES_DRAINING, 'again', { payload: { sha: OTHER_HEAD, until: at(11), node: 'merge' } })
    append(RESTARTED, 'restarted')
    return [none, ofMerge, ofEvery, closed, drains()]
  },
  'a dependency holds its card until a merge, a report close or the archive ends it': ({ append, bus, db }) => {
    const admit = (key: string, payload: Record<string, unknown>, fields: Partial<BusEvent> = {}): boolean => append(CARD_ADMITTED, key, { cardId: 7, payload, ...fields })
    const read = (mergedCards: number[] = []): unknown => [bus.unmergedDependenciesOf(db, mergedCards, 7), [HEAD, OTHER_HEAD, THIRD_HEAD].map(head => bus.dependencyUpdateDueOn(db, mergedCards, { card: 7, pr: 40, head }))]
    const steps: [string, () => unknown][] = [
      ['never admitted', () => null],
      ['an admission without depends', () => admit('none', {})],
      ['the first head', () => append(PR_OBSERVED, 'seen', { pr: 40, head: HEAD })],
      ['the admission', () => admit('real', { depends: [14, 11, 12, 'x', 13, 13] })],
      ['a later backfill', () => admit('backfill', { depends: [], source: 'backfill' })],
      ['a legacy admission', () => admit('legacy', { depends: [] }, { legacy: true })],
      ['a merge', () => append(MERGE_DONE, 'merged 11', { cardId: 11 })],
      ['a legacy merge.done', () => append(MERGE_DONE, 'merged 12', { cardId: 12, legacy: true })],
      ['closed unmerged', () => append(PR_CLOSED, 'closed 12', { cardId: 12, payload: { merged: false } })],
      ['closed merged', () => append(PR_CLOSED, 'merged 12 by close', { cardId: 12, payload: { merged: true } })],
      ['verified on a pull request', () => append(CARD_VERIFIED, 'verified 13 pr', { cardId: 13, pr: 50, payload: { report: 'r.md' } })],
      ['verified without a report', () => append(CARD_VERIFIED, 'verified 13', { cardId: 13, payload: {} })],
      ['closed by a report', () => append(CARD_VERIFIED, 'verified 13 report', { cardId: 13, payload: { report: 'r.md' } })],
      ['revived after the report', () => append(CARD_ADMITTED, 'revived 13', { cardId: 13, payload: { source: 'revive' } })],
      ['reported again after the revive', () => append(CARD_VERIFIED, 'verified 13 again', { cardId: 13, payload: { report: 'r2.md' } })],
      ['a new merge event of the journal before the bus', () => append('merge', 'live merge 14', { cardId: 14 })],
      ['a merge of the journal before the bus', () => append('merge', 'legacy merge 14', { cardId: 14, legacy: true })],
      ['a head seen after the merges', () => append(PR_OBSERVED, 'seen again', { pr: 40, head: OTHER_HEAD })],
      ['an update queued on the head', () => bus.queueTask(db, at(1), onPr('update', 7, 40))],
      ['an update completed on the head', () => bus.completeTask(db, CARDS, at(2), bus.leaseQueued(db, at(2), keyOf(onPr('update', 7, 40)), ACTOR)!, [])],
      ['a merge after that update', () => append(MERGE_DONE, 'merged 13 late', { cardId: 13 })],
    ]
    return steps.map(([name, step]) => [name, step(), read(), read([13, 14])])
  },
  'a worker and its executors are recorded once for each start and each end': ({ bus, db }) => {
    const worker = { worker: ACTOR, pid: 11, started: NOW, instance: 'i1', generation: 'g1', pgid: 11, lstart: at(1) }
    const workers = [worker, { ...worker, pid: 12 }, { ...worker, worker: OTHER_ACTOR, pgid: null }].map(each => bus.recordWorkerIdentity(db, NOW, each))
    const child = executor({ taskKey: 'merge:7:40:h' })
    const starts = [child, { ...child, taskKey: 'merge:8:41:h' }, { ...child, lstart: at(2) }, { ...child, mode: 'inline' as const }, { ...child, mode: 'inline' as const, taskKey: 'merge:8:41:h' }, { ...child, mode: 'inline' as const }].map(each => bus.recordChildStarted(db, at(1), ACTOR, each))
    const end = { instance: 'i1', pid: 21, taskKey: child.taskKey, exit: 0, signal: null }
    const ends = [end, { ...end, exit: 1 }, { ...end, taskKey: 'merge:8:41:h', exit: null, signal: 'SIGTERM' }].map(each => bus.recordChildEnded(db, at(2), ACTOR, each))
    const read = bus.eventsIn(db)
    return [workers, starts, ends, read([CHILD_STARTED, CHILD_ENDED]), read([WORKER_STARTED]), read([CARD_STARTED])]
  },
  'a lease is handed over only past the live executors that hold its task, its card tree or its pull request': (bench) => {
    const { bus, db } = bench
    const pulls = [open(40), open(41)]
    const alive = (...pids: number[]) => (running: { pid: number }): boolean => pids.includes(running.pid)
    const handed = (minute: number, queue: QueuedTask['queue'], living: ((running: { pid: number }) => boolean) | undefined): string | null => {
      const lease = bus.leaseHandedOver(db, pulls, bus.eventsIn(db), at(minute), queue, OTHER_ACTOR, undefined, living)
      if (lease !== null)
        bus.releaseTask(db, CARDS, at(minute), lease, 'tried')
      return lease?.taskKey ?? null
    }
    for (const of of [task('answer', 7), task('launch', 7), onPr('merge', 8, 40), onPr('close', 9, 41)])
      bus.queueTask(db, NOW, of)
    bus.recordChildStarted(db, at(1), ACTOR, executor({ kind: 'answer', taskKey: 'answer:7:-:-', tree: '/trees/7' }))
    bus.recordChildStarted(db, at(1), ACTOR, executor({ mode: 'inline', kind: 'update', pid: 22, taskKey: `update:8:40:${HEAD}`, tree: 'pr:40' }))
    const tried = (minute: number): unknown => (['answer', 'launch', 'merge'] as const).map(queue => [undefined, alive(21, 22), alive(21), alive(22), alive()].map(living => handed(minute, queue, living)))
    const held = tried(2)
    bus.recordChildEnded(db, at(3), ACTOR, { instance: 'i1', pid: 21, taskKey: 'answer:7:-:-', exit: 0, signal: null })
    return [held, tried(4), bus.leaseHandedOver(db, pulls, bus.eventsIn(db), at(5), 'answer', OTHER_ACTOR, { onePerCard: true, firstCards: [7] }, alive(22)), bench.states()]
  },
  'a retiring worker gives back only its own leases that started nothing since they were taken': (bench) => {
    const { bus, db } = bench
    for (const cardId of [7, 8, 9, 10])
      bus.queueTask(db, NOW, task('answer', cardId))
    bus.recordChildStarted(db, NOW, ACTOR, executor({ kind: 'answer', pid: 20, taskKey: 'answer:8:-:-' }))
    const taken = [ACTOR, ACTOR, OTHER_ACTOR, ACTOR].map(actor => bus.leaseNext(db, [], at(1), 'answer', actor)?.taskKey)
    bus.recordChildStarted(db, at(2), ACTOR, executor({ kind: 'answer', taskKey: 'answer:7:-:-' }))
    const released = [ACTOR, ACTOR, 'worker:answer:nobody'].map((actor, index) => bus.releaseUnstarted(db, bus.eventsIn(db), at(3 + index), actor))
    return [taken, released, bench.states()]
  },
  'a start beside a live holder of the queue is refused, and the board hears of it only past the handover deadline': ({ append, bus, db }) => {
    const starter = (attempt: number, generation = 'g2', pid = 22): fakeModule.QueueStarter => ({ worker: `worker:merge:new-${attempt}`, pid, generation })
    const runs = (...pids: number[]) => (pid: number): { lstart: string } | null => pids.includes(pid) ? { lstart: NOW } : null
    const started = (worker: string, pid: number, generation: string, minute = 0): boolean => bus.recordWorkerIdentity(db, at(minute), { worker, pid, started: NOW, instance: worker, generation, pgid: pid, lstart: NOW })
    const tried = (minute: number): unknown => [
      [undefined, runs(), () => ({ lstart: at(1) }), runs(11), runs(11, 12)].map((identityOf, index) => bus.refusedForAHeldQueue(db, at(minute), 'merge', starter(minute * 10 + index), identityOf)),
      bus.refusedForAHeldQueue(db, at(minute), 'merge', starter(minute * 10 + 7, 'g1'), runs(11)),
      bus.refusedForAHeldQueue(db, at(minute), 'merge', starter(minute * 10 + 8, 'g9'), runs(11)),
      bus.refusedForAHeldQueue(db, at(minute), 'merge', starter(minute * 10 + 9, 'g2', 11), runs(11)),
      bus.refusedForAHeldQueue(db, at(minute), 'close', starter(minute * 10 + 6), runs(11, 12)),
      [ACTOR, 'worker:merge:nowhere'].flatMap(worker => ['merge', 'close'].flatMap(node => ['g1', 'g2'].map(generation => bus.codeHandedSinceStart(db, node, { worker, generation })))),
    ]
    const empty = tried(1)
    started(ACTOR, 11, 'g1')
    started('worker:review:new', 31, 'g2', 5)
    const noCodeHanded = tried(2)
    append(LEASES_DRAINING, 'of another node', { payload: { sha: 'g2', node: 'close' } })
    const ofAnotherNode = tried(3)
    append(LEASES_DRAINING, 'of the node', { payload: { sha: 'g2', node: 'merge' } })
    const drained = [tried(6), tried(34), tried(35)]
    append(RESTARTED, 'restarted on g1', { payload: { sha: 'g1' } })
    append(RESTARTED, 'restarted on g2', { payload: { sha: 'g2' } })
    started(OTHER_ACTOR, 12, 'g1', 36)
    const restarted = tried(40)
    append(WORKER_RETIRING, `${WORKER_RETIRING}:${ACTOR}`, { payload: { worker: ACTOR } })
    const retiring = tried(41)
    append(GENERATION_ENDED, `${GENERATION_ENDED}:g1`, { payload: { generation: 'g1' } })
    return [empty, noCodeHanded, ofAnotherNode, drained, restarted, retiring, tried(42)]
  },
  'a held lease follows the standing of its holder and of the executor it started': (bench) => {
    const { append, bus, db, states } = bench
    const [GONE, UNREAD, HOLDER_PID] = [{ state: 'gone' }, { state: 'unreadable' }, 11] as const
    const runs = (started = NOW): BusHolderProcess => ({ state: 'running', started })
    const judged = (minute: number, running: Readonly<Record<number, BusHolderProcess>>): unknown => [bus.judgeHolders(db, CARDS, at(minute), pid => running[pid] ?? GONE, SILENT_MS), states()]
    const leasedTo = (worker: string, cardId: number, minute: number): string => {
      bus.queueTask(db, at(minute), task('answer', cardId))
      return bus.leaseQueued(db, at(minute), keyOf(task('answer', cardId)), worker)!.taskKey
    }
    const child = (taskKey: string, pid: number, minute: number): void => void bus.recordChildStarted(db, at(minute), ACTOR, executor({ kind: 'answer', pid, taskKey, lstart: NOW }))
    const silentMinutes = SILENT_MS / 60_000
    const empty = judged(1, {})
    bus.recordWorkerStarted(db, NOW, ACTOR, { pid: HOLDER_PID, started: NOW })
    bus.recordWorkerStarted(db, NOW, 'worker:answer:no-date', { pid: 12, started: 'some day' })
    const held = leasedTo(ACTOR, 7, 1)
    leasedTo(OTHER_ACTOR, 8, 1)
    leasedTo('worker:answer:no-date', 9, 1)
    const young = judged(1 + silentMinutes, { [HOLDER_PID]: runs() })
    const silent = judged(2 + silentMinutes, { [HOLDER_PID]: runs() })
    const toldOnce = judged(3 + silentMinutes, { [HOLDER_PID]: runs() })
    const unread = judged(4 + silentMinutes, { [HOLDER_PID]: UNREAD })
    child(held, 21, 5 + silentMinutes)
    child(held, 22, 5 + silentMinutes)
    const followed = [40, 41, 51].map(minute => judged(minute, { 21: UNREAD, 22: runs() }))
    const unproven = [52, 53].map(minute => judged(minute, { [HOLDER_PID]: runs(at(1)), 21: UNREAD }))
    append(SIGNAL_SENT, 'another process', { payload: { pid: 22, lstart: at(1), signal: 'SIGINT' } })
    append(SIGNAL_SENT, 'asked to end', { payload: { pid: 22, lstart: NOW, signal: 'SIGTERM' } })
    append(SIGNAL_SENT, 'killed', { payload: { pid: 22, lstart: NOW, signal: 'SIGKILL' } })
    const returned = judged(54, {})
    const again = bus.leaseQueued(db, at(55), held, ACTOR)
    child(held, 23, 56)
    const executorGone = judged(57, {})
    const once = bus.leaseQueued(db, at(58), held, ACTOR)
    const reissued = bus.judgeHolders(db, CARDS, at(59), () => {
      const lease = bus.leaseQueued(db, at(59), held, ACTOR) ?? { ...once!, leaseGen: Number((db.prepare('SELECT lease_gen FROM tasks WHERE task_key = ?').get(held) as { lease_gen: number }).lease_gen) }
      bus.releaseTask(db, CARDS, at(59), lease, 'handed over')
      return GONE
    }, SILENT_MS)
    return [empty, young, silent, toldOnce, unread, followed, unproven, returned, again, executorGone, once, reissued, states()]
  },
  'the board beat keeps the latest time only': ({ append, bus, db }) => {
    append(CARD_STARTED, 'beside the beats')
    return [5, 5, 1, 6].map(minute => [bus.recordBoardBeat(db, at(minute)), db.prepare(`SELECT * FROM ${HEARTBEATS}`).all()])
  },
  'a lift is held at open by the passed head of its pull request or by its merge': ({ append, bus, db }) => {
    const on = (...kinds: WaitLiftKind[]): WaitLift => ({ on: kinds })
    const asks = [{}, { pr: 40 }, { lift: on('pr-merged') }, ...[on('passed-on-head'), on('pr-merged'), on('decision', 'pr-merged', 'passed-on-head'), on('decision')].flatMap(lift => [{ pr: 40, lift }, { pr: 41, lift }])]
    const recorded = (type: string, key: string, head: string | null, payload: Record<string, unknown>, fields: Partial<BusEvent> = {}): boolean => append(type, key, { pr: 40, head, payload, ...fields })
    const steps: (() => boolean)[] = [
      () => recorded(WITNESS_RECORDED, 'witness of no head', HEAD, { verdict: 'green' }),
      () => recorded(PR_OBSERVED, 'seen', HEAD, {}),
      () => recorded(REVIEW_RECORDED, 'changes', HEAD, { verdict: 'changes' }),
      () => recorded(REVIEW_RECORDED, 'pass', HEAD, { verdict: 'pass' }),
      () => recorded(WITNESS_RECORDED, 'red', HEAD, { verdict: 'red' }),
      () => recorded(WITNESS_RECORDED, 'legacy green', HEAD, { verdict: 'green' }, { legacy: true }),
      () => recorded(WITNESS_RECORDED, 'green again', HEAD, { verdict: 'green' }),
      () => recorded(PR_OBSERVED, 'seen with no head', null, {}),
      () => recorded(PR_CLOSED, 'closed', HEAD, { merged: false }),
      () => recorded(PR_CLOSED, 'merged', HEAD, { merged: true }),
      () => recorded(PR_OBSERVED, 'another head', OTHER_HEAD, {}),
    ]
    return steps.map(step => [step(), asks.map(ask => bus.liftHeldAtOpen(db, ask))])
  },
}

const KEYED_TASKS: readonly QueuedTask[] = [
  onPr('merge', 7, 40),
  task('launch', 7),
  task('launch', 7, { generation: 'g:1' }),
  task('restart', 7, { head: HEAD }),
  task('nowhere' as 'merge', 7),
  task('merge', 0),
  task('merge', 7, { pr: 1.5 }),
  task('merge', 7, { pr: 40, head: 'abc' }),
  task('launch', 7, { generation: '' }),
  onPr('launch', 7, 40, { generation: 'g' }),
  onPr('review', 7, 40, { input: { prBody: BODY, cardBody: null } }),
  onPr('review', 7, 40, { input: { prBody: BODY, cardBody: BODY } }),
  onPr('review', 7, 40, { input: { prBody: 'x', cardBody: null } }),
  onPr('review', 7, 40, { input: { prBody: BODY, cardBody: 'x' } }),
  onPr('merge', 7, 40, { input: { prBody: BODY, cardBody: null } }),
  task('review', 7, { input: { prBody: BODY, cardBody: null } }),
  onPr('answer', 7, 40, { cardBody: BODY, action: 'verdict-9', decision: 5, stop: 9 }),
  ...(['review', 'update', 'merge', 'answer', 'witness', 'close'] as const).flatMap(queue => [{ cardBody: BODY }, { cardBody: 'x' }, { cardBody: BODY, base: HEAD }, { base: HEAD }, { cardBody: BODY, base: 'x' }, { prBody: BODY }, { prBody: 'x' }, { action: 'rerun' }, { action: 'Bad' }, { decision: 5 }, { decision: 0 }, { stop: 4 }].map(fields => onPr(queue, 7, 40, fields))),
  task('merge', 7, { prBody: BODY }),
]

describe('the task queue and the lease of the fake answer as core/queue.ts and core/lease.ts', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(NOW))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it.each(Object.entries(TASK_SCENARIOS))('%s', (_name, scenario) => {
    const [real, fake] = [taskBench(REAL_TASK_BUS), taskBench(FAKE_TASK_BUS)]
    try {
      const expected = scenario(real)
      expect(scenario(fake)).toEqual(expected)
      expect(fake.states()).toEqual(real.states())
      expect(storedEvents(fake.db)).toEqual(storedEvents(real.db))
      expect(storedEvents(real.db).length).toBeGreaterThan(0)
      expect(watermarkOf(fake.db, 'tasks')).toBe(watermarkOf(real.db, 'tasks'))
    }
    finally {
      real.db.close()
      fake.db.close()
    }
  })

  it('every key is built, and refused, as the real bus does', () => {
    const keys = KEYED_TASKS.map(each => answerOf(() => keyOf(each)))
    expect(KEYED_TASKS.map(each => answerOf(() => fakeModule.keyOf(each)))).toEqual(keys)
    expect(keys.some(key => typeof key === 'string')).toBe(true)
    expect(keys.some(key => typeof key !== 'string')).toBe(true)
    expect(KEYED_TASKS.map(each => answerOf(() => fakeModule.taskKey(each)))).toEqual(KEYED_TASKS.map(each => answerOf(() => taskKey(each))))
    const bodies = [BODY, 'x', '', null, 5, undefined].map(card_body => ({ card_body }))
    expect(bodies.map(fakeModule.answerCardBodyOf)).toEqual(bodies.map(queueModule.answerCardBodyOf))
  })

  it('every constant of the queue and the lease has the value of the real one', () => {
    const real: Readonly<Record<string, unknown>> = { ...queueModule, ...leaseModule }
    const shared = Object.entries(fakeModule).filter(([name, value]) => name in real && typeof value !== 'function')
    expect(shared.map(([name]) => name).sort()).toEqual(['COMPLETED', 'DOWNGRADE_WAIT_OPEN', 'FAILURES_TO_STOP', 'HANDOVER_DEADLINE_MS', 'HOLDER_DEAD', 'HOLDER_UNPROVEN', 'LAUNCH_STOP_WITH_NO_PULL_REQUEST', 'LEASED', 'LEASE_EXPIRED', 'LEASE_MS', 'LEASE_NOT_RECORDED', 'MERGE_REFUSED', 'QUEUE_HELD', 'RENEW_MS', 'RESTART_CUT', 'STALE_ADMISSION', 'STOPPED', 'WORKER_HUNG'])
    expect(Object.fromEntries(shared)).toEqual(Object.fromEntries(shared.map(([name]) => [name, real[name]])))
  })

  it('the action a key stands for is read back from it as the real bus reads it', () => {
    const keyed = KEYED_TASKS.flatMap((each) => {
      const key = answerOf(() => keyOf(each))
      return typeof key === 'string' ? [{ queue: each.queue, key }] : []
    })
    const actions = keyed.map(({ queue, key }) => queueModule.actionOfKey(queue, key))
    expect(keyed.map(({ queue, key }) => fakeModule.actionOfKey(queue, key))).toEqual(actions)
    expect(actions).toContain('rerun')
    expect(actions).toContain('verdict-9')
    expect(actions).toContain(undefined)
  })

  it('the fake names the ticks between two derivations of a node as the real node does', () => {
    expect(fakeModule.DERIVE_EVERY_TICKS).toBe(DERIVE_EVERY_TICKS)
  })

  it('a stale lease is the class the caller names, its own without one', () => {
    const lease: Lease = { taskKey: 'merge:7:-:-', queue: 'merge', cardId: 7, pr: null, head: null, leaseGen: 1, actor: ACTOR }
    for (const [bus, refusal] of [[FAKE_TASK_BUS, StaleLease], [busOnFakeStore(DatabaseSync, Rejection), FakeStaleLease]] as const) {
      const db = bus.openBus(':memory:')
      expect(() => bus.assertHeld(db, lease)).toThrow(refusal)
      db.close()
    }
  })

  it('the rows the fake queue wrote are the rows a real rebuild folds, and a fake reduce after a real one keeps their ids', () => {
    const { bus, db, append } = taskBench(FAKE_TASK_BUS)
    const of = onPr('answer', 7, 40)
    bus.queueTask(db, NOW, of)
    bus.completeTask(db, CARDS, at(1), bus.leaseQueued(db, NOW, keyOf(of), ACTOR)!, [])
    bus.queueTask(db, at(2), onPr('merge', 7, 40))
    const rows = (): unknown[] => db.prepare('SELECT * FROM tasks ORDER BY id').all()
    const written = rows()
    reduce(db, 'rebuild', busProjections())
    expect(rows()).toEqual(written)
    append(CARD_ADMITTED, 'admitted', { cardId: 7 })
    bus.reduce(db, 'pending', busProjections())
    expect(rows()).toEqual(written)
    db.close()
  })
})

describe('the answer, launch and board readings of the fake answer as the real ones', () => {
  const CARD = 7
  const stored = (type: string, key: string, fields: Partial<BusEvent> = {}): BusEvent => event({ type, dedupeKey: key, cardId: CARD, ...fields })
  const JOURNAL: readonly BusEvent[] = [
    stored(CARD_ADMITTED, 'card.admitted:7:a', { payload: { lane: 'lane-1', admission: 'admission-1', bodySha: BODY } }),
    stored(CARD_ADMITTED, 'card.admitted:7:b', { payload: { admission: 'admission-2', bodySha: BODY.replace('a', 'b') } }),
    stored(CARD_STOPPED, 'no widen', { payload: { reason: QUESTION_OWNER, detail: 'plain', widen: [] } }),
    stored(CARD_STOPPED, 'widen', { payload: { reason: QUESTION_OWNER, detail: 'widen it', widen: ['a.ts', 3] } }),
    stored(CARD_STOPPED, 'agent', { payload: { reason: 'question.agent', widen: ['b.ts'] } }),
    stored('card.released', 'released', { payload: { request: 12 } }),
    stored('card.released', 'released of another', { cardId: 8, payload: { request: 'x' } }),
    stored('lane.assigned', 'assigned', { payload: { lane: 'lane-2', after: [3, 4] } }),
    stored('lane.assigned', 'assigned without after', { cardId: 8, payload: { lane: 'lane-3', reason: 'least-loaded' } }),
    stored(CARD_PULSE, 'pulse', { payload: { step: { at: 1 }, note: 'text' } }),
    stored('bus.pulse', 'tick 1', { cardId: null, ts: at(1) }),
    stored('bus.pulse', 'tick 2', { cardId: null, ts: at(2) }),
    stored('bus.pulse', 'tick 3', { cardId: null, ts: at(3) }),
    stored(PR_OBSERVED, 'seen', { pr: 40, head: HEAD, ts: at(4) }),
    stored('board.alarm', 'alarm 1', { payload: { reason: 'fault' }, ts: at(5) }),
  ]
  const ALARM_STEPS: readonly BusEvent[] = [
    stored(PR_OBSERVED, 'the same head', { pr: 40, head: HEAD, payload: { again: true } }),
    stored(PR_OBSERVED, 'a new head', { pr: 40, head: OTHER_HEAD }),
    stored('board.alarm', 'alarm 2', { cardId: 8 }),
    stored('board.alarm.cleared', 'cleared', { cardId: null, payload: { alarm: 'alarm 2' } }),
    stored('board.alarm', 'alarm 3'),
    stored(PR_CLOSED, 'closed', { pr: 40, payload: { merged: false } }),
    stored(PR_CLOSED, 'merged', { pr: 40, payload: { merged: true } }),
  ]
  const PANEL = { since: at(2), mark: IN_ORDER_MARK, pulse: 'bus.pulse', quiet: ['bus.pulse'], recent: 4, heartbeat: 'process.heartbeat', alarm: 'board.alarm', cleared: 'board.alarm.cleared' }

  function seeded(): DatabaseSync {
    const db = openBus(':memory:')
    for (const each of JOURNAL)
      appendEvent(db, each)
    const beat = db.prepare(`INSERT INTO ${HEARTBEATS} (process, type, ts, payload) VALUES (?, 'process.heartbeat', ?, ?)`)
    beat.run('bus:merge', at(1), JSON.stringify({ queue: 'merge', slots: 1 }))
    beat.run('bus:merge-2', at(2), JSON.stringify({ queue: 'merge', slots: 3 }))
    beat.run('bus:old', at(1), JSON.stringify({ [RETIRED_FIELD]: true }))
    for (const [minute, stop] of [[0, 1], [1, 2]] as const)
      queueModule.queueTask(db, at(minute), task('answer', CARD, { stop }))
    return db
  }

  function panelOf(row: Record<string, unknown>): unknown {
    return Object.fromEntries(Object.entries(row).map(([name, value]) => [name, typeof value === 'string' ? JSON.parse(value) as unknown : value]))
  }

  it('a question with any matter beside the red outside the change is not about the red alone, on the real bus and on the fake', () => {
    const dropped = NOT_ONLY_ABOUT_THE_RED.flatMap(([test, question]) => [CARDS.bus, cardTransitionsOnTheFake().bus].map(bus => ({ question, dropped: bus.timeoutUnderLoadOutside(question, paths => paths, OUTSIDE_RED.replace('a/b.test.ts', `scripts/tests/ci/${test}.test.ts`)) })))
    expect(dropped.filter(each => each.dropped)).toEqual([])
  })

  it('a question that says only what the gate says of its red is about the red alone, on the real bus and on the fake', () => {
    const asked = ONLY_ABOUT_THE_RED.flatMap(question => [CARDS.bus, cardTransitionsOnTheFake().bus].filter(bus => !bus.timeoutUnderLoadOutside(question, paths => paths, REFUSED_RED)).map(() => question))
    expect(asked).toEqual([])
  })

  it('the answer bus reads the stops, releases, answers and bodies of a card', () => {
    const db = seeded()
    const lease = leaseModule.leaseQueued(db, at(2), keyOf(task('answer', CARD, { stop: 1 })), ACTOR)!
    leaseModule.supersedeLease(db, CARDS, at(3), lease)
    const read = (bus: Pick<ReturnType<typeof cardTransitionsOnTheFake>['bus'], 'latestWidenStopOf' | 'latestReleaseOf' | 'latestAnswerOf' | 'supersededAnswerWithinItsLease' | 'answerOnAnOldCardBody' | 'decisionOfKey' | 'timeoutUnderLoadOutside'>): unknown => [
      [CARD, 8, 9].map(card => [bus.latestWidenStopOf(db, card), bus.latestReleaseOf(db, card), bus.latestAnswerOf(db, card)?.task_key, bus.supersededAnswerWithinItsLease(db, card, at(4)), bus.supersededAnswerWithinItsLease(db, card, at(60))]),
      [BODY, BODY.replace('a', 'b'), undefined].map(cardBody => bus.answerOnAnOldCardBody(db, { taskKey: keyOf(onPr('answer', CARD, 40, { cardBody })), cardId: CARD })),
      ['answer:7:-:-:decision-12', 'answer:7:-:-', 5].map(key => bus.decisionOfKey(key)),
      GATES.map(gate => QUESTIONS_ON_A_RED.map(question => [(paths: readonly string[]) => paths, () => []].map(outside => bus.timeoutUnderLoadOutside(question, outside, gate)))),
    ]
    expect(read(cardTransitionsOnTheFake().bus)).toEqual(read(CARDS.bus))
    expect(QUESTIONS_ON_A_RED.map(question => CARDS.bus.timeoutUnderLoadOutside(question, paths => paths, OUTSIDE_RED))).toEqual([true, true, true, true, false, false, false, false, false, false, false, false, false, true, true])
    expect(cardTransitionsOnTheFake().bus.latestWidenStopOf(db, CARD)?.widen).toEqual(['a.ts'])
    db.close()
  })

  it('the launch bus reads the lane and the admission that replaces a generation', () => {
    const db = seeded()
    const read = (bus: Pick<typeof FAKE_LAUNCH, 'latestAssignment' | 'currentLane' | 'replacingAdmission'>): unknown => [
      [CARD, 8, 9].map(card => [bus.latestAssignment(db, card), bus.currentLane(db, card)]),
      [undefined, 'admission-1', 'admission-1:decision-3', 'admission-2', 'by-hand'].map(generation => bus.replacingAdmission(db, CARD, generation)),
    ]
    expect(read(FAKE_LAUNCH)).toEqual(read(LAUNCH_BUS))
    expect(FAKE_LAUNCH.replacingAdmission(db, CARD, 'admission-1')).toBe('admission-2')
    db.close()
  })

  it('the board reads the panel, the slots, the pulses and the last reduced lists', () => {
    const db = seeded()
    const read = ({ board, cursorReads, staleTicks, periodMs, version }: typeof REAL_BOARD): unknown => [
      panelOf({ ...board.busPanelRow(db, PANEL) }),
      board.lastSlotsPerQueue(db, 'process.heartbeat'),
      board.lastObjectFieldPerCard(db, CARD_PULSE, 'step'),
      board.lastObjectFieldPerCard(db, CARD_PULSE, 'note'),
      board.newestEventsOfEachCard(db, 2),
      board.tasksInStates(db, ['queued']).map(row => row.task_key),
      board.busReads(db).stampsAmong([1, 3, 99]),
      board.lastReducedCards(db, () => 'rows'),
      board.readOnly.newestAt(db, CARD_PULSE),
      cursorReads(db).lastEventId(),
      cursorReads(db).eventsSince(3, 2),
      [...cursorReads(db).serviceEvents].sort(),
      [staleTicks, periodMs, version],
    ]
    expect(read(FAKE_BOARD)).toEqual(read(REAL_BOARD))
    for (const step of ALARM_STEPS) {
      appendEvent(db, step)
      expect(panelOf({ ...FAKE_BOARD.board.busPanelRow(db, PANEL) }), step.dedupeKey).toEqual(panelOf({ ...REAL_BOARD.board.busPanelRow(db, PANEL) }))
    }
    reduce(db, 'pending', busProjections())
    expect(read(FAKE_BOARD)).toEqual(read(REAL_BOARD))
    db.close()
  })
})

describe('the window buses of the fake answer as the real ones', () => {
  const CARD = 7
  const OF_THE_CARD = { cardId: CARD, pr: 40, head: HEAD }
  const FAKE_SESSION = fakeModule.windowSessionBusOnFakeStore(DatabaseSync, Rejection)
  const FAKE_REQUESTS = fakeModule.windowRequestBusOnFakeStore(Rejection, { contract: FAKE_CONTRACT, cardBusOf: cardBusOnTheFake, launch: FAKE_LAUNCH })
  const REAL_REQUESTS = windowRequestBus()
  const PROJECTIONS = Object.keys(PROJECTION_TYPES) as (keyof typeof PROJECTION_TYPES)[]

  type Requests = typeof FAKE_REQUESTS

  it('the composition root hands out the bus contract, binds the hold port to the card bus and the card port to the card reads', () => {
    const ADDED_TO_THE_CONTRACT_BY_THE_ROOT = 'openDecisionWaitsOfCard'
    const ofTheBus = Object.fromEntries(Object.entries(busContract()).filter(([name]) => name !== ADDED_TO_THE_CONTRACT_BY_THE_ROOT))
    expect(Object.keys(busContract())).toContain(ADDED_TO_THE_CONTRACT_BY_THE_ROOT)
    expect(REAL_REQUESTS).toMatchObject({ ...ofTheBus, holdsOf: cardBusOfTheBus, cardsOf: cardReadsOfTheBus })
  })

  it('the request port carries the limits and the writes of the bus itself, never a copy of them', () => {
    expect(REAL_REQUESTS).toMatchObject({ reviewRounds: RULE_READS.reviewRounds, failuresToStop: queueModule.FAILURES_TO_STOP, windowActor: ROLE_BUS.windowActor, ownerWaits: { openOwnerWait: LAUNCH_BUS.ownerWait } })
    expect([REAL_REQUESTS.queueTask, REAL_REQUESTS.ownerWaits.closeOwnerWait]).toEqual([queueModule.queueTask, closeOwnerWait])
  })

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(NOW))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  function onAComposedBus<T>(work: (db: DatabaseSync) => T): T {
    const db = openComposedBus(':memory:')
    try {
      return work(db)
    }
    finally {
      db.close()
    }
  }

  it('a projection is stale behind the same event for every event type, at its own mark and at the mark of a reduce', () => {
    onAComposedBus((db) => {
      const staleOn = (slicesOf: (bus: DatabaseSync) => { stale: (projection: typeof PROJECTIONS[number]) => unknown }): unknown[] => PROJECTIONS.map(projection => slicesOf(db).stale(projection))
      const behindOnceMarked: string[] = []
      for (const type of Object.keys(EVENT_PAYLOADS)) {
        appendEvent(db, event({ type, dedupeKey: `one of ${type}`, cardId: CARD }))
        const unmarked = staleOn(WINDOW_SESSION_BUS.slicesOf)
        expect(staleOn(FAKE_SESSION.slicesOf), type).toEqual(unmarked)
        expect(unmarked.map(stale => stale !== null), type).toEqual(PROJECTIONS.map(projection => (PROJECTION_TYPES[projection] as readonly string[]).includes(type)))
        const through = FAKE_CONTRACT.lastEventId(db)
        PROJECTIONS.forEach(projection => FAKE_CONTRACT.markReduced(db, projection, through))
        const marked = staleOn(WINDOW_SESSION_BUS.slicesOf)
        expect(staleOn(FAKE_SESSION.slicesOf), `${type} at its own mark`).toEqual(marked)
        if (marked.some(stale => stale !== null))
          behindOnceMarked.push(type)
        FAKE_CONTRACT.markReduced(db, IN_ORDER_MARK, through)
        expect(staleOn(WINDOW_SESSION_BUS.slicesOf), `${type} once reduced`).toEqual(PROJECTIONS.map(() => null))
        expect(staleOn(FAKE_SESSION.slicesOf), `${type} once reduced`).toEqual(PROJECTIONS.map(() => null))
      }
      expect(behindOnceMarked).toContain(CARD_STARTED)
      expect(behindOnceMarked).not.toContain(CARD_STOPPED)
    })
  })

  it('the window session bus names and reads what the real one does', () => {
    const named = ({ windowActor, EITHER_JOURNAL: either, HEARTBEAT_QUEUES, CARDS: cards, OWNER_WAITS }: Pick<typeof FAKE_SESSION, 'windowActor' | 'EITHER_JOURNAL' | 'CARDS' | 'OWNER_WAITS'> & { HEARTBEAT_QUEUES: readonly string[] }): unknown => [windowActor, either, HEARTBEAT_QUEUES, cards, OWNER_WAITS]
    expect(named(FAKE_SESSION)).toEqual(named(WINDOW_SESSION_BUS))
    const timeoutOf = (open: (file: string) => DatabaseSync): unknown => {
      const db = open(':memory:')
      try {
        return db.prepare('PRAGMA busy_timeout').get()
      }
      finally {
        db.close()
      }
    }
    expect(timeoutOf(FAKE_SESSION.openStore)).toEqual(timeoutOf(WINDOW_SESSION_BUS.openStore))
    onAComposedBus((db) => {
      const reads = { real: () => WINDOW_SESSION_BUS.readCurrent(db, PROJECTIONS, () => 'rows'), fake: () => FAKE_SESSION.readCurrent(db, PROJECTIONS, () => 'rows') }
      const read = (): unknown[] => [reads.real(), reads.fake()].map(reading => [reading.stale, reading.stale === null ? reading.rows : null])
      const steps = [() => {}, () => appendEvent(db, event({ type: CARD_ADMITTED, dedupeKey: 'admitted', cardId: CARD })), () => reduce(db, 'pending', busProjections())]
      const answers = steps.map((step) => {
        step()
        const [real, fake] = read()
        expect(fake).toEqual(real)
        return real
      })
      expect(answers).toEqual([[null, 'rows'], [expect.objectContaining({ type: CARD_ADMITTED }), null], [null, 'rows']])
    })
  })

  it('the tree of a card follows the home variable of the environment as the real one does', () => {
    const noOldTree = (env: NodeJS.ProcessEnv, busPath: string, id: string): string => cardTree(env, busPath, id, '/nowhere/worktrees', () => false)
    const environments = [{ [WORKTREE_HOME_VARIABLE]: '/homes/trees' }, { [WORKTREE_HOME_VARIABLE]: '' }, {}]
    const treesOf = (treeOf: typeof noOldTree): string[] => environments.map(env => treeOf(env, '/b/bus.db', '1436'))
    expect(treesOf(fakeModule.cardTreeOf)).toEqual(treesOf(noOldTree))
    expect(new Set(treesOf(fakeModule.cardTreeOf)).size).toBe(2)
  })

  it('the window request bus reads the stops, the turns, the tasks and the cards as the real one does', () => {
    const steps: readonly ((db: DatabaseSync) => unknown)[] = [
      db => appendEvent(db, event({ type: CARD_ADMITTED, dedupeKey: 'admitted', cardId: CARD, payload: { admission: 'admission-1', lane: 'lane-a' } })),
      db => appendEvent(db, event({ type: CARD_PULSE, dedupeKey: 'legacy', cardId: 3, legacy: true, actor: null, ts: null })),
      db => appendEvent(db, event({ type: CARD_STOPPED, dedupeKey: 'asks an agent', cardId: CARD, payload: { reason: 'question.agent', detail: 'why?' } })),
      db => appendEvent(db, event({ type: CARD_STOPPED, dedupeKey: 'asks', ...OF_THE_CARD, payload: { reason: QUESTION_OWNER, detail: 'may it?' } })),
      db => queueModule.queueTask(db, at(1), onPr('answer', CARD, 40, { stop: 4 })),
      db => queueModule.queueTask(db, at(2), task('answer', CARD, { stop: 5 })),
      db => appendEvent(db, event({ type: UPDATE_DONE, dedupeKey: 'not clean', ...OF_THE_CARD, payload: { clean: false, to: OTHER_HEAD } })),
      db => appendEvent(db, event({ type: UPDATE_DONE, dedupeKey: 'clean to nothing', ...OF_THE_CARD, payload: { clean: true, to: null } })),
      db => appendEvent(db, event({ type: UPDATE_DONE, dedupeKey: 'clean', ...OF_THE_CARD, payload: { clean: true, to: OTHER_HEAD } })),
      db => appendEvent(db, decision(5, [CARD])),
      db => reduce(db, 'pending', busProjections()),
      db => appendEvent(db, event({ type: CARD_ANSWERED, dedupeKey: 'answered', ...OF_THE_CARD })),
    ]
    const read = (bus: Pick<Requests, 'openOwnerStopOf' | 'latestTurnIdOf' | 'latestAnswerOf' | 'taskOf' | 'cardIdsInEvents'>, db: DatabaseSync): unknown[] => [
      [CARD, 3, 404, null].map(card => bus.openOwnerStopOf(db, card)),
      [CARD, 3, 404].map(card => bus.latestTurnIdOf(db, card)),
      [CARD, 404].map(card => bus.latestAnswerOf(db, card)),
      [keyOf(task('answer', CARD, { stop: 5 })), 'answer:nowhere'].map(key => bus.taskOf(db, key)),
      bus.cardIdsInEvents(db).sort((a, b) => a - b),
    ]
    onAComposedBus((db) => {
      const stops = steps.map((step, index) => {
        step(db)
        const real = read(REAL_REQUESTS, db)
        expect(read(FAKE_REQUESTS, db), `after step ${index + 1}`).toEqual(real)
        return REAL_REQUESTS.openOwnerStopOf(db, CARD)?.id
      })
      expect(stops.slice(0, 4)).toEqual([undefined, undefined, undefined, 4])
      expect(stops.at(-1)).toBeUndefined()
      expect(FAKE_REQUESTS.latestAnswerOf(db, CARD)?.task_key).toBe(keyOf(task('answer', CARD, { stop: 5 })))
      expect(FAKE_REQUESTS.cardIdsInEvents(db).sort((a, b) => a - b)).toEqual([3, CARD])
    })
  })

  function writtenBy(work: (db: DatabaseSync) => unknown): unknown {
    return onAComposedBus((db) => {
      const answers = work(db)
      return { answers, events: storedEvents(db), tasks: db.prepare('SELECT task_key, state, event_id FROM tasks ORDER BY id').all() }
    })
  }

  const ASK = { need: 'decision', text: 'may it?', command: 'construct answer #7', card: CARD } as const

  it('a bus wait is opened once for one reason, a launch wait each time', () => {
    const opened = (busWait: typeof openBusWait, launchWait: typeof LAUNCH_BUS.ownerWait) => (db: DatabaseSync): unknown => {
      const asked = (closedWaits: readonly string[], fields: object = {}): string => busWait(db, closedWaits, NOW, 'policy', { ...ASK, ...fields })
      const first = [launchWait(db, NOW, WORKER, ASK), launchWait(db, NOW, WORKER, ASK)]
      const standing = [asked([]), asked(['Q1']), asked(['Q1', 'Q2']), asked([], { text: 'another?' }), asked([], { pr: 40 }), asked([], { pr: 40, text: 'another?' }), asked([], { command: 'another' }), asked([], { need: 'merge' })]
      appendEvent(db, event({ type: REJECTED, dedupeKey: `${REJECTED}:${OWNER_WAIT_OPENED}:Q1`, actor: 'reducer' }))
      appendEvent(db, event({ type: OWNER_WAIT_CLOSED, dedupeKey: 'closed Q2', actor: 'policy', payload: { id: 'Q2' } }))
      return [first, standing, asked([]), launchWait(db, NOW, WORKER, ASK)]
    }
    const real = writtenBy(opened(openBusWait, LAUNCH_BUS.ownerWait))
    expect(writtenBy(opened(fakeModule.openBusWaitOnFakeStore(Rejection), FAKE_LAUNCH.ownerWait))).toEqual(real)
    expect(real).toMatchObject({ answers: [['Q1', 'Q2'], expect.arrayContaining(['Q1', 'Q2', 'Q3']), 'Q3', expect.any(String)] })
  })

  it('the window request bus closes a wait, records a closed pull request and withdraws a launch as the real one does', () => {
    const closedPr = { pr: 40, cardId: CARD, branch: 'feat/x', merged: false, commit: null, mergedBy: null, mergedAt: null }
    const seen = (key: string): BusEvent => event({ type: PR_OBSERVED, dedupeKey: key, actor: 'netwatch', ...OF_THE_CARD, payload: { base: 'main', head: HEAD, mergeable: 'clean', ci: 'green', auto_merge: false, draft: false } })
    const written = (bus: Pick<Requests, 'ownerWaits' | 'closedPrEvent' | 'queueTask' | 'taskOf' | 'withdrawLaunchWithin' | 'inTransaction'>) => (db: DatabaseSync): unknown => {
      const { openOwnerWait, closeOwnerWait } = bus.ownerWaits
      const wait = openOwnerWait(db, NOW, 'policy', { ...ASK, request: 1, lift: { on: ['decision'] } })
      const close = (request: number): boolean => closeOwnerWait(db, at(request), 'policy', wait, 'yes', request)
      const closes = [close(1), close(2)]
      reduce(db, 'pending', busProjections())
      closes.push(close(1), close(2))
      const recorded = (fields: object = {}): boolean => appendEvent(db, bus.closedPrEvent(db, NOW, { ...closedPr, ...fields }) as BusEvent)
      appendEvent(db, seen('seen'))
      const prs = [recorded(), recorded()]
      appendEvent(db, seen('seen again'))
      appendEvent(db, seen('seen a third time'))
      prs.push(recorded({ branch: undefined, merged: true, commit: OTHER_HEAD, mergedBy: 'owner', mergedAt: at(3) }), recorded({ pr: 41, cardId: null, branch: null }))
      const launch = { queue: 'launch', cardId: CARD, generation: 'admission-1' } as const
      bus.queueTask(db, at(4), launch)
      const queued = bus.taskOf(db, keyOf(launch))!
      const withdraw = (): boolean => bus.inTransaction(db, () => bus.withdrawLaunchWithin(db, at(5), queued, 'stopped by the window'))
      return [wait, closes, prs, queued, withdraw(), bus.taskOf(db, keyOf(launch)), withdraw()]
    }
    const real = writtenBy(written(REAL_REQUESTS))
    expect(writtenBy(written(FAKE_REQUESTS))).toEqual(real)
    expect(real).toMatchObject({ answers: ['Q1', [true, false, false, true], [true, false, true, true], { state: 'queued' }, true, { state: 'withdrawn' }, expect.any(Boolean)] })
  })
})

describe('the node, review, answerer and report parts of the fake answer as the real ones', () => {
  const CARD = 7
  const NODE_KINDS = ['launch', 'witness', 'answer', 'review', 'merge', 'update', 'close'] as const
  const FAKE_SUPPLY = fakeModule.nodeSupplyOnFakeStore(cardTransitionsOnTheFake())
  const FAKE_REVIEW = fakeModule.reviewBusOnFakeStore(DatabaseSync, Rejection, { cardsOf: cardBusOnTheFake, defaultPath: defaultBusPath })
  const FAKE_ANSWERER = fakeModule.answererBusOnFakeStore(DatabaseSync, Rejection, cardTransitionsOnTheFake().bus)
  const HANDED = { [INSTANCE_VARIABLE]: 'i1', [GENERATION_VARIABLE]: 'g1' }
  const UNKNOWN_PID = 404
  const identityOf = (pid: number): { pid: number, pgid: number, lstart: string } | null => pid === UNKNOWN_PID ? null : { pid, pgid: pid, lstart: NOW }
  const roots: string[] = []

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(NOW))
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    for (const root of roots.splice(0))
      rmSync(root, { recursive: true, force: true })
  })

  function scratch(): string {
    const root = mkdtempSync(path.join(tmpdir(), 'bus-fake-parts-'))
    roots.push(root)
    return root
  }

  it('the composition module and the fake fill the node parts with the cadence and slots their readers already use', () => {
    expect(nodeSupply().identityOf).toBeTypeOf('function')
    for (const supply of [nodeSupply(), FAKE_SUPPLY]) {
      expect(supply.cadence).toEqual({ checkMs: CHECK_MS, tickMs: TICK_MS })
      for (const kind of NODE_KINDS) {
        expect(supply.slotsOf(kind, {})).toBe(slotsOf(kind, {}))
        for (const given of ['', '4', '0', 'many'])
          expect(answerOf(() => supply.slotsOf(kind, { [slotsVariable(kind)]: given })), `${kind} ${given}`).toEqual(answerOf(() => slotsOf(kind, { [slotsVariable(kind)]: given })))
      }
    }
  })

  const FAKE_RESTART = { rejection: Rejection, contract: FAKE_CONTRACT, roles: fakeModule.roleBusOnFakeStore(Rejection, rolesProjection(leaseModule.LEASE_MS)), role: roleModule, repositories: { cardReadsOf, chainRepositoryOf, roleRepositoryOf }, executor: RestartExecutor, cards: cardTransitionsOnTheFake(), pullRequests, thresholds: THRESHOLDS }
  const NO_PROCESS = { commandLine: () => null, signalGroup: () => {} }

  it('the restart worker says every step in the words of the real one', () => {
    const steps: readonly RestartStep[] = [
      { kind: 'idle' },
      { kind: 'locked' },
      { kind: 'dead_chains', chains: [{ dir: '/shift/1', cardId: 7, state: 'stopped' }, { dir: '/shift/2', cardId: 8, state: 'fault' }] },
      { kind: 'returned', role: 'miko', handoff: '/handoff/miko.md', lastSign: NOW },
      { kind: 'to_owner', role: 'operator', handoff: '/handoff/operator.md', detail: 'stopped at a threshold', wait: null },
      { kind: 'to_owner', role: 'miko', handoff: '/handoff/miko.md', detail: 'stopped at a threshold', wait: 'Q1' },
      ...[true, false].map(cardStopped => ({ kind: 'handed' as const, taskKey: 'restart:7', dir: '/shift/1', cardId: 7, cardStopped })),
      { kind: 'waiting', taskKey: 'restart:7', dir: '/shift/1', why: 'not_at_boundary' },
      { kind: 'fenced', taskKey: 'restart:7' },
      { kind: 'denied', taskKey: 'restart:7', reason: 'stop_failed', detail: 'kill EPERM', next: 'queued' },
    ]
    const real = steps.map(restartStepLine)
    expect(steps.map(fakeModule.restartStepLineOnFakeStore(CHECK_MS))).toEqual(real)
    expect(real.map(line => line === null)).toEqual(steps.map(step => step.kind === 'idle'))
  })

  it('the restart worker records its start once, tells a lock and runs until it is stopped, as the real one does', async () => {
    interface Stepping { step: () => RestartStep }
    const stepped = (built: (parts: fakeModule.FakeRestartParts) => Stepping): unknown => {
      const file = path.join(scratch(), 'bus.db')
      const [db, holder] = [openComposedBus(file), openBus(file)]
      db.exec('PRAGMA busy_timeout = 0')
      const worker = built({ db, processes: NO_PROCESS, launchSwitchedOn: () => false, clock: () => new Date(NOW), session: 's1', silentMs: SILENT_MS, self: { pid: 21, started: at(-5) } })
      holder.exec('BEGIN IMMEDIATE')
      const locked = worker.step()
      holder.exec('COMMIT')
      const free = [worker.step(), worker.step()]
      const starts = events(db, { types: [WORKER_STARTED] }).map(({ actor, data }) => ({ actor, pid: data?.pid, started: data?.started }))
      db.close()
      holder.close()
      const broken = answerOf(() => worker.step())
      return { locked, free, starts, broken: (broken as { message: string }).message }
    }
    const real = stepped(({ db, silentMs, ...parts }) => new RestartWorker({ ...parts, ...restartRepositoriesOf(db, silentMs) }))
    expect(stepped(parts => new fakeModule.RestartWorkerOnFakeStore(FAKE_RESTART, parts))).toEqual(real)
    expect(real).toEqual({ locked: { kind: 'locked' }, free: [{ kind: 'idle' }, { kind: 'idle' }], starts: [{ actor: 'worker:restart:s1', pid: 21, started: at(-5) }], broken: expect.stringContaining('not open') })

    const ran = async (run: (argv: string[], parts: RestartRun) => Promise<number>): Promise<unknown> => {
      const busPath = path.join(scratch(), 'bus.db')
      openBus(busPath).close()
      const said = vi.spyOn(console, 'log').mockImplementation(() => {})
      const pauses: number[] = []
      const pause = async (ms: number): Promise<void> => {
        pauses.push(ms)
        if (pauses.length === 2)
          throw new Error('stopped')
      }
      const parts = { busPath, processes: NO_PROCESS, launchSwitchedOn: () => false, session: 's1', pause }
      const off = await run([], parts)
      const stopped = await run([SWITCH_FLAG], parts).catch((error: Error) => error.message)
      const lines = said.mock.calls.splice(0).map(([line]) => String(line).replace(busPath, 'BUS'))
      return { off, stopped, pauses, lines }
    }
    const realRun = await ran(runRestartWorker)
    expect(await ran((argv, parts) => fakeModule.runRestartOnFakeStore({ ...FAKE_RESTART, open: FAKE_TASK_BUS.openBus, silentMs: SILENT_MS, cadence: FAKE_SUPPLY.cadence }, argv, parts))).toEqual(realRun)
    expect(realRun).toMatchObject({ off: 0, stopped: 'stopped', pauses: [CHECK_MS, CHECK_MS], lines: [expect.stringContaining('switched off'), expect.stringContaining('worker:restart:s1')] })
  })

  const REAL_AND_FAKE_RESTART = [
    { side: 'real', repositoriesOf: restartRepositoriesOf, workerOf: ({ db, silentMs, ...parts }: fakeModule.FakeRestartParts) => new RestartWorker({ ...parts, ...restartRepositoriesOf(db, silentMs) }) },
    { side: 'fake', repositoriesOf: (db: DatabaseSync, silentMs: number) => fakeModule.restartRepositoriesOnFakeStore(FAKE_RESTART, db, silentMs), workerOf: (parts: fakeModule.FakeRestartParts) => new fakeModule.RestartWorkerOnFakeStore(FAKE_RESTART, parts) },
  ] as const
  const restartPartsAt = (db: DatabaseSync, ts: string): fakeModule.FakeRestartParts => ({ db, processes: NO_PROCESS, launchSwitchedOn: () => false, clock: () => new Date(ts), session: 's1', silentMs: SILENT_MS, self: { pid: 21, started: at(-5) } })

  it.each(REAL_AND_FAKE_RESTART)('the $side restart worker expires the lapsed lease of another worker and takes its task', ({ workerOf }) => {
    const db = openComposedBus(':memory:')
    const restart = task('restart', CARD, { head: HEAD })
    queueModule.queueTask(db, NOW, restart)
    const lost = leaseModule.leaseQueued(db, NOW, keyOf(restart), 'worker:restart:lost')!
    const inTheLease = new Date(START + leaseModule.LEASE_MS - 1).toISOString()
    const pastTheLease = new Date(START + leaseModule.LEASE_MS + 1).toISOString()

    expect(workerOf(restartPartsAt(db, inTheLease)).step()).toEqual({ kind: 'idle' })
    expect(workerOf(restartPartsAt(db, pastTheLease)).step()).toMatchObject({ kind: 'denied', taskKey: lost.taskKey, reason: 'no_chain' })
    expect(events(db, { types: [TASK_EXPIRED] }).map(({ ts, data }) => ({ ts, reason: data?.reason }))).toEqual([{ ts: pastTheLease, reason: leaseModule.LEASE_EXPIRED }])
    db.close()
  })

  it.each(REAL_AND_FAKE_RESTART.flatMap(sides => ['context', 'spend'].map(reason => ({ ...sides, reason }))))('the $side restart worker hands a role stopped at the $reason threshold to the owner', ({ repositoriesOf, workerOf, reason }) => {
    const db = openComposedBus(':memory:')
    roleModule.observeRoleStop(repositoriesOf(db, SILENT_MS).roles, NOW, 'worker:miko:7', { role: 'miko', handoff: '/handoff/miko.md', status: 'CONTINUE', reason, raised: false })
    expect(workerOf(restartPartsAt(db, at(1))).step()).toMatchObject({ kind: 'to_owner', role: 'miko', handoff: '/handoff/miko.md', wait: 'Q1' })
    db.close()
  })

  it.each(REAL_AND_FAKE_RESTART)('the last failure of a $side restart task waits while its holder beat within the silence and stops it after', ({ repositoriesOf }) => {
    const lastFailureAt = (minute: number): unknown => {
      const db = openComposedBus(':memory:')
      const restart = task('restart', CARD, { head: HEAD })
      const { tasks } = repositoriesOf(db, SILENT_MS)
      const failed = (ts: string): unknown => tasks.fail(ts, leaseModule.leaseQueued(db, ts, keyOf(restart), 'worker:restart:s1')!, { reason: 'stop_failed', withdraw: false }, [])
      queueModule.queueTask(db, NOW, restart)
      appendEvent(db, event({ type: SESSION_HEARTBEAT, dedupeKey: 'beat', ts: NOW, cardId: CARD, payload: { task_key: keyOf(restart), lease_gen: 1 } }))
      const answers = [...Array.from({ length: queueModule.FAILURES_TO_STOP - 1 }, () => failed(at(1))), failed(at(minute))]
      db.close()
      return answers.at(-1)
    }
    const silentMinutes = SILENT_MS / 60_000
    expect([lastFailureAt(silentMinutes - 1), lastFailureAt(silentMinutes + 1)]).toEqual(['queued', 'stopped'])
  })

  it('a worker proves its table row by its own pid and records its start as the real one does', () => {
    vi.spyOn(process, 'uptime').mockReturnValue(3)
    const start = { pid: 21, started: at(-5) }
    const row = (pid: number): { pid: number, pgid: number, lstart: string } => ({ pid, pgid: 20, lstart: at(-6) })
    const recorded = (records: Pick<fakeModule.WorkerRecordsOnFakeStore, 'workerIdentity'>, record: (db: DatabaseSync, kind: string, env: NodeJS.ProcessEnv) => boolean): unknown => {
      const db = openBus(':memory:')
      const proven = [row(21), row(22), null].flatMap(own => [{}, HANDED].map(env => records.workerIdentity(WORKER, start, env, () => own)))
      const answers = [record(db, 'run', HANDED), record(db, 'run', HANDED)]
      const events = storedEvents(db)
      db.close()
      return [proven, answers, record(db, 'run', HANDED), events]
    }
    const own = { ownStart, ownIdentity: () => row(process.pid), uuid: () => 'u1' }
    const fake = fakeModule.workerRecordsOnFakeStore(Rejection, own)
    const real = recorded({ workerIdentity }, (db, kind, env) => recordOwnStart(db, kind, env, own.ownIdentity))
    expect(recorded(fake, fake.recordOwnStart)).toEqual(real)
    expect(real).toMatchObject([expect.anything(), [true, false], false, [{ actor: 'worker:run:i1', data: { pid: process.pid, pgid: 20, instance: 'i1', generation: 'g1' } }]])
    const db = openBus(':memory:')
    expect([recordOwnStart(db, 'run', {}, own.ownIdentity), fake.recordOwnStart(db, 'run', {})]).toEqual([true, true])
    expect(events(db, { types: [WORKER_STARTED] }).map(each => each.actor)).toEqual([expect.stringMatching(/^worker:run:[0-9a-f-]{36}$/), 'worker:run:u1'])
    db.close()
  })

  it('the review bus reads the reopening, the close key and the leases of a pull request as the real one does', () => {
    const seen = (key: string, type: string, pr = 40): BusEvent => event({ type, dedupeKey: key, actor: 'netwatch', pr, head: HEAD, payload: { merged: false } })
    const merge = onPr('merge', CARD, 40)
    const steps: readonly ((db: DatabaseSync) => unknown)[] = [
      () => null,
      db => appendEvent(db, seen('seen', PR_OBSERVED)),
      db => appendEvent(db, seen('closed', PR_CLOSED)),
      db => appendEvent(db, seen('another seen', PR_OBSERVED, 41)),
      db => appendEvent(db, seen('reopened', PR_OBSERVED)),
      db => appendEvent(db, seen('seen again', PR_OBSERVED)),
      db => appendEvent(db, seen('closed again', PR_CLOSED)),
      db => queueModule.queueTask(db, at(1), merge),
      db => leaseModule.leaseQueued(db, at(2), keyOf(merge), ACTOR),
    ]
    const read = (bus: Pick<typeof FAKE_REVIEW, 'reopeningOf' | 'closedKey' | 'leasedOn'>, db: DatabaseSync): unknown[] => [40, 41, 42].map((pr) => {
      const reopening = bus.reopeningOf(db)(pr)
      return [reopening, bus.closedKey(pr, reopening), bus.leasedOn(db, 'merge', pr)]
    })
    const db = openBus(':memory:')
    const answers = steps.map((step) => {
      step(db)
      const real = read(REVIEW_BUS, db)
      expect(read(FAKE_REVIEW, db)).toEqual(real)
      return real[0]
    })
    db.close()
    expect(answers[0]).toEqual([null, 'pr:40:closed', false])
    expect(answers[5]).toEqual([4, 'pr:40:closed:after-4', false])
    expect(answers.at(-1)).toEqual([null, 'pr:40:closed', true])
    expect([FAKE_REVIEW.RENEW_MS, FAKE_REVIEW.EITHER_JOURNAL, FAKE_REVIEW.defaultPath()]).toEqual([REVIEW_BUS.RENEW_MS, REVIEW_BUS.EITHER_JOURNAL, REVIEW_BUS.defaultPath()])
    expect([new FakeStaleLease('moved on'), new Error('other')].map(FAKE_REVIEW.isStaleLease)).toEqual([new StaleLease('moved on'), new Error('other')].map(REVIEW_BUS.isStaleLease))
  })

  type ChildLogClass = new (...parts: ConstructorParameters<typeof REVIEW_BUS.ChildLog>) => Pick<InstanceType<typeof REVIEW_BUS.ChildLog>, 'started' | 'ended' | 'around'>

  async function childrenLoggedBy(ChildLog: ChildLogClass): Promise<unknown> {
    const db = openBus(':memory:')
    const run = (name: string): { actor: string, taskKey: string, kind: string, tree: string | null } => ({ actor: 'worker:answer:w1', taskKey: `answer:${name}`, kind: 'answer', tree: '/trees/7' })
    const log = new ChildLog(write => write(db), identityOf, () => new Date(at(1)), HANDED)
    const unhanded = new ChildLog(write => write(db), identityOf, () => new Date(at(2)))
    const locked = new ChildLog(() => {
      throw new Error('database is locked')
    }, identityOf)
    const outcome = async (work: Promise<number>): Promise<unknown> => {
      try {
        return await work
      }
      catch (error) {
        return (error as Error).message
      }
    }
    const answers = [
      log.started(run('one'), 21),
      log.started(run('one'), 21),
      log.started(run('unknown'), UNKNOWN_PID),
      log.ended(run('one'), 21, 0, null),
      log.ended(run('one'), 21, 1, null),
      unhanded.started(run('unhanded'), 22),
      locked.started(run('locked'), 23),
      locked.ended(run('locked'), 23, 0, null),
      await outcome(log.around(run('exits'), async (started) => {
        started(24)
        return 3
      })),
      await outcome(log.around(run('signalled'), async (started) => {
        started(25)('SIGTERM')
        return 143
      })),
      await outcome(log.around(run('throws'), async (started) => {
        started(26)
        throw new Error('the client fell')
      })),
      await outcome(log.around(run('nameless'), async (started) => {
        started(UNKNOWN_PID)
        return 0
      })),
    ]
    const events = storedEvents(db)
    db.close()
    return { answers, events }
  }

  it('the child log records every start and end of a session as the real one does', async () => {
    const real = await childrenLoggedBy(REVIEW_BUS.ChildLog)
    expect(await childrenLoggedBy(FAKE_REVIEW.ChildLog as ChildLogClass)).toEqual(real)
    expect(await childrenLoggedBy(FAKE_LAUNCH.ChildLog as ChildLogClass)).toEqual(real)
    expect(real).toMatchObject({ answers: [true, false, false, true, false, true, false, false, 3, 143, 'the client fell', 0] })
    expect((real as { events: unknown[] }).events).toHaveLength(9)
  })

  it('the queued answer cards are the ones the real bus names', () => {
    const db = openBus(':memory:')
    const tasks = [task('answer', 9, { stop: 1 }), task('answer', 8, { stop: 2 }), task('answer', 9, { stop: 3 }), onPr('merge', CARD, 40)]
    for (const each of tasks)
      queueModule.queueTask(db, NOW, each)
    leaseModule.leaseQueued(db, at(1), keyOf(tasks[1]!), ACTOR)
    const real = ANSWER_BUS.queuedAnswerCards(db)
    expect([...fakeModule.queuedAnswerCardsOnFakeStore(db)].sort()).toEqual([...real].sort())
    expect(real).toEqual([9])
    db.close()
  })

  it('the answerer bus beats the lease, logs the child and words an overload as the real one does', () => {
    const answer = task('answer', CARD, { stop: 1 })
    const beaten = (bus: Pick<typeof FAKE_ANSWERER, 'open' | 'childLog' | 'heartbeats' | 'machineOverloadedLine'>): { beats: string[], children: boolean[], line: string, leases: unknown[], events: unknown[] } => {
      const file = path.join(scratch(), 'bus.db')
      const db = bus.open(file)
      queueModule.queueTask(db, NOW, answer)
      const lease = leaseModule.leaseQueued(db, at(1), keyOf(answer), 'worker:answer:w1')!
      const leases = (): unknown => db.prepare('SELECT lease_gen, lease_until FROM tasks').get()
      const pulse = busSessionPulseOn(bus.heartbeats, file, () => new Date(at(5)), () => ({}))
      const before = leases()
      const beats = [pulse(lease, 's1')]
      const after = leases()
      beats.push(pulse(lease, 's1'), pulse({ ...lease, leaseGen: 2 }, 's2'))
      const children = bus.childLog(file, identityOf, HANDED)
      const run = { actor: 'worker:answer:w1', taskKey: lease.taskKey, kind: 'answer', tree: null }
      const logged = [children.started(run, 21), children.started(run, UNKNOWN_PID)]
      const read = { beats, children: logged, line: GATES.map(gate => bus.machineOverloadedLine(CARD, 'a/b.test.ts timed out', gate)).join('\n'), leases: [before, after, leases()], events: storedEvents(db) }
      db.close()
      return read
    }
    const real = beaten(ANSWER_BUS)
    expect(beaten(FAKE_ANSWERER)).toEqual(real)
    expect(real.leases[1]).not.toEqual(real.leases[0])
    expect(real.leases[2]).toEqual(real.leases[1])
    expect(real.children).toEqual([true, false])
  })

  it('the replay report finds the same differences on the fake as on the real bus', () => {
    const db = openComposedBus(':memory:')
    ADMISSION_AND_TASK.forEach(each => appendEvent(db, each))
    queueModule.queueTask(db, at(1), task('answer', CARD, { stop: 1 }))
    appendEvent(db, decision(1, [CARD]))
    reduce(db, 'pending', busProjections())
    appendEvent(db, event({ type: CARD_STARTED, dedupeKey: 'not reduced yet', cardId: 9 }))
    const projections = projectionsOnTheFake()
    const report = fakeModule.reportBusOnFakeStore(DatabaseSync, Rejection, { pullRequests, projections })
    const replayed = (): unknown[] => [busProjections(), { ...projections, report }].map(each => replayDifferences(db, each))
    const [real, fake] = replayed()
    expect(fake).toEqual(real)
    expect(real).toMatchObject({ differences: [] })
    db.prepare('UPDATE cards SET state = ? WHERE card_id = ?').run('merged', CARD)
    const [changed, changedOnTheFake] = replayed()
    expect(changedOnTheFake).toEqual(changed)
    expect(changed).toMatchObject({ differences: [{ table: 'cards' }] })
    expect([report.allTasks(db).length, report.eventLog(db), report.pullRequests(db)]).toEqual([2, busProjections().report.eventLog(db), busProjections().report.pullRequests(db)])
    db.close()
  })

  const REFUSED_CARD = 8
  const LATER_CARD = 9
  const NODE_RUNS = DERIVE_EVERY_TICKS + 1
  const STEP_LINE_START = '[bus:launch] launch:'

  type NodeRun = Pick<fakeModule.FakeNodeRun, 'pause' | 'signal'>
  type BuiltNode = (parts: LaunchNodeParts) => (run: NodeRun) => Promise<void>

  const REAL_NODE: BuiltNode = (parts) => {
    const node = new LaunchNode(parts)
    return run => node.run({ ...run, supply: nodeSupply() })
  }
  const FAKE_NODE: BuiltNode = (parts) => {
    const node = new fakeModule.LaunchNodeOnFakeStore({ rejection: Rejection, bus: FAKE_LAUNCH, duty: LaunchDuty, declared: LAUNCH_NODE }, parts)
    return run => node.run({ ...run, supply: FAKE_SUPPLY })
  }

  interface Launched {
    started: number[]
    said: string[]
    events: unknown[]
    tasks: unknown[]
    beats: unknown[]
  }

  function withoutTheProcessOfTheNode(row: EventRow): unknown {
    return row.type === WORKER_STARTED ? { id: row.id, type: row.type, actor: row.actor } : row
  }

  async function launchedBy(built: BuiltNode, over: Partial<LaunchNodeParts>): Promise<Launched> {
    const bench = mergeBench()
    const started: number[] = []
    const said: string[] = []
    const spoken = vi.spyOn(console, 'log').mockImplementation(line => void said.push(String(line)))
    const starter: CardStarter = {
      start: ({ cardId }) => {
        started.push(cardId)
        return cardId === REFUSED_CARD
          ? { kind: 'refused', denial: { kind: 'technical', reason: 'start_failed', detail: 'no tree' } }
          : { kind: 'started', card: { session: `s-${cardId}`, worktree: `/trees/mc-${cardId}`, branch: `feat/card-${cardId}`, base: HEAD, pid: 4242, pgid: 4242 } }
      },
      stop: () => {},
    }
    const admitted = (cardId: number, lane: string): void => {
      appendEvent(bench.db, event({ ts: bench.clock.now().toISOString(), type: CARD_ADMITTED, actor: 'policy', dedupeKey: `${CARD_ADMITTED}:${cardId}`, cardId, payload: { lane, decision: 'auto', contour: 'cheap', depends: [], admission: `admission-${cardId}` } }))
      reduce(bench.db, 'pending', busProjections())
    }
    admitted(CARD, 'lane-a')
    admitted(REFUSED_CARD, 'lane-b')
    const run = built({ silentMs: SILENT_MS, db: bench.db, starter, clock: bench.clock.now, session: 'node-1', mode: 'live', env: {}, processes: { commandLine: () => null, signalGroup: () => {} }, pidAlive: () => true, machine: new MachineSessions(scratch(), () => false, 16), lanes: () => 4, disk: () => ({ bavail: 1, bsize: 1024 ** 4 }), isolation: () => ({ level: 'full', mechanism: 'claude-code-sandbox', gaps: [] }), ...over })
    for (let pass = 0; pass < NODE_RUNS; pass += 1) {
      const controller = new AbortController()
      await run({ pause: async () => controller.abort(), signal: controller.signal })
      bench.clock.advance(TICK_MS)
      if (pass === 0)
        admitted(LATER_CARD, 'lane-c')
    }
    const launched = {
      started,
      said: said.filter(line => line.startsWith(STEP_LINE_START)),
      events: events(bench.db, { legacy: EITHER_JOURNAL }).map(withoutTheProcessOfTheNode),
      tasks: bench.db.prepare('SELECT task_key, state, lease_gen, lease_until, failures FROM tasks ORDER BY id').all(),
      beats: bench.db.prepare(`SELECT * FROM ${HEARTBEATS} WHERE process = ?`).all(nodeProcess('launch')),
    }
    spoken.mockRestore()
    bench.close()
    return launched
  }

  it.each<[string, Partial<LaunchNodeParts>]>([
    ['live', {}],
    ['in shadow', { mode: 'shadow' }],
    ['on a low disk', { disk: () => ({ bavail: 0, bsize: 1 }) }],
    ['on one slot', { env: { [slotsVariable('launch')]: '1' } }],
  ])('the launch node takes, starts, denies and records as the real one does: %s', async (_name, over) => {
    const real = await launchedBy(REAL_NODE, over)
    expect(await launchedBy(FAKE_NODE, over)).toEqual(real)
    expect(real.beats).toHaveLength(1)
    expect(real.events).toContainEqual(expect.objectContaining({ type: NODE_DETECTED, card_id: CARD }))
    expect(real.events).toContainEqual(expect.objectContaining({ type: NODE_DETECTED, card_id: LATER_CARD, data: expect.objectContaining({ via: 'event' }) as unknown }))
  })

  const { Node: RealNode, runNode } = LAUNCH_BUS
  const FAKE_STAMP = fakeModule.eventsStampOnFakeStore(Rejection, { read: file => existsSync(file) ? readFileSync(file, 'utf8') : null, write: writeFileSync })
  const FAKE_DRAINS = fakeModule.drainsOnFakeStore(Rejection)
  const QUEUED_CARDS = [970, 971, 972] as const
  const [FIRST, SECOND, THIRD] = QUEUED_CARDS.map(card => keyOf(task('review', card))) as [string, string, string]

  interface TurnParts {
    db: DatabaseSync
    clock: Clock
    slots: number
    candidates?: () => QueuedTask[]
    declaration?: NodeDeclaration
    handle: (lease: Lease) => fakeModule.NodeStep | Promise<fakeModule.NodeStep>
  }
  type TurningNode = Pick<fakeModule.NodeOnFakeStore, 'run' | 'getState' | 'subscribe' | 'emit' | 'actor' | 'declared'>
  interface Turning {
    node: (parts: TurnParts) => TurningNode
    drains: Pick<typeof FAKE_DRAINS, 'openDrain' | 'closeDrain'>
  }

  const REAL_TURNS: Turning = {
    drains: SUPERVISOR_BUS,
    node: ({ db, clock, slots, candidates = () => [], declaration, handle }) => {
      class Turned extends RealNode<fakeModule.NodeStep> {
        declaring(): this {
          if (declaration !== undefined)
            this.declare(declaration)
          return this
        }

        protected candidates(): QueuedTask[] {
          return candidates()
        }

        protected handle(lease: Lease): fakeModule.NodeStep | Promise<fakeModule.NodeStep> {
          return handle(lease)
        }
      }
      return new Turned('review', { silentMs: SILENT_MS, db, clock: clock.now, session: 'turns', mode: 'live', env: { [slotsVariable('review')]: String(slots) }, supply: nodeSupply() }).declaring()
    },
  }
  const FAKE_TURNS_SUPPLY = { ...FAKE_SUPPLY, timers: globalThis, busVersion: versionModule.BUS_VERSION, refuses: fakeModule.refusesForeignCardOnFakeStore((db, cardId) => admittedCardVersion(FAKE_CONTRACT, db, cardId)) }
  const FAKE_TURNS: Turning = {
    drains: FAKE_DRAINS,
    node: ({ db, clock, slots, candidates = () => [], declaration, handle }) => {
      class Turned extends fakeModule.NodeOnFakeStore {
        declaring(): this {
          if (declaration !== undefined)
            this.declare(declaration)
          return this
        }

        protected candidates(): QueuedTask[] {
          return candidates()
        }

        protected handle(lease: Lease): fakeModule.NodeStep | Promise<fakeModule.NodeStep> {
          return handle(lease)
        }
      }
      return new Turned('review', { rejection: Rejection, silentMs: SILENT_MS, db, clock: clock.now, session: 'turns', mode: 'live', env: { [slotsVariable('review')]: String(slots) }, supply: FAKE_TURNS_SUPPLY }).declaring()
    },
  }

  async function onePass(node: TurningNode): Promise<void> {
    const controller = new AbortController()
    await node.run({ pause: async () => controller.abort(), signal: controller.signal })
  }

  function turnsLeft(db: DatabaseSync): unknown {
    return {
      events: events(db, { legacy: EITHER_JOURNAL }).map(withoutTheProcessOfTheNode),
      tasks: db.prepare('SELECT task_key, state, lease_gen, lease_until FROM tasks ORDER BY id').all(),
      cursors: db.prepare(`SELECT * FROM ${NODE_CURSORS}`).all(),
      beats: db.prepare(`SELECT * FROM ${HEARTBEATS}`).all(),
    }
  }

  function leasesOf(db: DatabaseSync, key: string): number {
    return events(db, { types: [TASK_LEASED], task: key }).length
  }

  const releasing = (db: DatabaseSync, clock: Clock, handled = new Set<string>()) => (lease: Lease): fakeModule.NodeStep => {
    if (handled.has(lease.taskKey))
      return { kind: 'retaken', taskKey: lease.taskKey }
    handled.add(lease.taskKey)
    leaseModule.releaseTask(db, CARDS, clock.now().toISOString(), lease, 'released inside handle')
    return { kind: 'released', taskKey: lease.taskKey }
  }

  const fenced = ({ taskKey: key }: Lease): fakeModule.NodeStep => ({ kind: 'fenced', taskKey: key })
  const FOREIGN_VERSION = 999
  const DECLARED: NodeDeclaration = { kind: 'review', on: ['test.delivered'], understands: UNDERSTOOD_NOW }

  it('the bus and the node rows list the same understood versions, the one before this build among them', () => {
    expect(UNDERSTOOD_NOW).toEqual(REVIEW_NODE.understands)
    expect(UNDERSTOOD_NOW.bus.slice(-2)).toEqual([versionModule.BUS_VERSION_BEFORE_QUESTION_RECORD, versionModule.BUS_VERSION])
  })

  const TURNS: Readonly<Record<string, { run: (turning: Turning, db: DatabaseSync, clock: Clock) => Promise<unknown>, answers: unknown }>> = {
    'a drain of its own node holds the pass until the restart or the close, a drain of another node does not': {
      answers: [0, 1, 1, 1, 2],
      run: async ({ node, drains }, db, clock) => {
        const turned = node({ db, clock, slots: 3, handle: releasing(db, clock, new Set()) })
        const counts: number[] = []
        const pass = async (): Promise<void> => {
          await onePass(turned)
          counts.push([FIRST, SECOND].reduce((sum, key) => sum + leasesOf(db, key), 0))
        }
        const ts = clock.now().toISOString()
        const until = new Date(clock.ms + SILENT_MS).toISOString()
        queueModule.queueTask(db, ts, task('review', 970))
        drains.openDrain(db, ts, HEAD, until, 'review')
        await pass()
        appendEvent(db, event({ ts, type: RESTARTED, actor: 'policy', dedupeKey: 'restarted', payload: { sha: HEAD } }))
        await pass()
        queueModule.withdrawTask(db, ts, task('review', 970))
        drains.openDrain(db, ts, OTHER_HEAD, until, 'merge')
        drains.openDrain(db, ts, OTHER_HEAD, until, 'review')
        queueModule.queueTask(db, ts, task('review', 971))
        await pass()
        await pass()
        drains.closeDrain(db, new Date(clock.ms + 1).toISOString(), OTHER_HEAD, 'review')
        clock.advance(1)
        await pass()
        return counts
      },
    },
    'a task released inside its handle is taken once in one pass, and two tasks fill two slots': {
      answers: [1, 1, { kind: 'released', taskKey: SECOND }],
      run: async ({ node }, db, clock) => {
        for (const card of [970, 971])
          queueModule.queueTask(db, clock.now().toISOString(), task('review', card))
        const turned = node({ db, clock, slots: 2, handle: releasing(db, clock) })
        await onePass(turned)
        return [leasesOf(db, FIRST), leasesOf(db, SECOND), turned.getState().lastStep]
      },
    },
    'a task queued as another settles is leased on a check wake while the first still runs': {
      answers: [SECOND, THIRD],
      run: async ({ node }, db, clock) => {
        const whileFirstRuns: string[] = []
        const controller = new AbortController()
        let finishFirst = (): void => {}
        for (const card of [970, 971])
          queueModule.queueTask(db, clock.now().toISOString(), task('review', card))
        await node({ db, clock, slots: 3, handle: async ({ taskKey: key }) => {
          if (key === FIRST) {
            await new Promise<void>((resolve) => {
              finishFirst = resolve
            })
            return { kind: 'fenced', taskKey: key }
          }
          whileFirstRuns.push(key)
          if (key === SECOND)
            queueModule.queueTask(db, clock.now().toISOString(), task('review', 972))
          else
            controller.abort()
          if (controller.signal.aborted)
            finishFirst()
          return { kind: 'fenced', taskKey: key }
        } }).run({ signal: controller.signal, pause: ms => new Promise((resolve) => {
          if (ms === CHECK_MS)
            setImmediate(resolve, null)
        }) })
        return whileFirstRuns
      },
    },
    'with its one slot busy an event is delivered once and the cursor passes it': {
      answers: [['told'], true],
      run: async ({ node }, db, clock) => {
        const delivered: unknown[] = []
        const controller = new AbortController()
        let finish = (): void => {}
        queueModule.queueTask(db, clock.now().toISOString(), task('review', 970))
        const turned = node({ db, clock, slots: 1, handle: async ({ taskKey: key }) => {
          await new Promise<void>((resolve) => {
            finish = resolve
          })
          return { kind: 'fenced', taskKey: key }
        } })
        turned.subscribe(['test.delivered'], (told) => {
          delivered.push(told.dedupe_key)
          return undefined
        })
        let pauses = 0
        await turned.run({ signal: controller.signal, pause: async () => {
          pauses += 1
          if (pauses === 1) {
            turned.emit(event({ ts: clock.now().toISOString(), type: 'test.delivered', actor: turned.actor, dedupeKey: 'told' }))
            return
          }
          controller.abort()
          finish()
        } })
        return [delivered, (turned.getState().cursor ?? 0) >= events(db, { types: ['test.delivered'] })[0]!.id]
      },
    },
    'a task the node finds on its tick is recorded, queued and taken once': {
      answers: [1, 1],
      run: async ({ node }, db, clock) => {
        const turned = node({ db, clock, slots: 1, candidates: () => [task('review', 970)], handle: ({ taskKey: key }) => ({ kind: 'fenced', taskKey: key }) })
        await onePass(turned)
        await onePass(turned)
        return [leasesOf(db, FIRST), events(db, { types: [NODE_DETECTED] }).length]
      },
    },
    'a locked bus fails neither the delivery nor the tick, and the next turn does what they left': {
      answers: [[0, 0], [0, 0], ['event', 1]],
      run: async ({ node }, db, clock) => {
        let locked = 3
        const turned = node({ db, clock, slots: 1, handle: fenced, candidates: () => {
          if (locked > 0) {
            locked -= 1
            throw new Error('database is locked')
          }
          return [task('review', 970)]
        } })
        turned.subscribe(['test.delivered'])
        const pass = async (): Promise<unknown[]> => {
          await onePass(turned)
          return [events(db, { types: [NODE_DETECTED] })[0]?.data?.via ?? 0, leasesOf(db, FIRST)]
        }
        const first = await pass()
        turned.emit(event({ ts: clock.now().toISOString(), type: 'test.delivered', dedupeKey: 'told', cardId: null }))
        return [first, await pass(), await pass()]
      },
    },
    'a node holds one subscription, refuses a pattern it cannot read and takes a trailing star as a prefix': {
      answers: [
        ['', '*', 'a*b'].map(type => ({ message: `an event pattern is an event type, or a type prefix ending in a trailing *: ${JSON.stringify(type)}` })),
        { message: 'the review node already holds its one subscription' },
        ['told under the prefix', 'told by name'],
      ],
      run: async ({ node }, db, clock) => {
        const told: unknown[] = []
        const turned = node({ db, clock, slots: 1, handle: fenced })
        const refused = (work: () => unknown): unknown => {
          try {
            return work()
          }
          catch (error) {
            return { message: (error as Error).message }
          }
        }
        const misread = ['', '*', 'a*b'].map(type => refused(() => turned.subscribe([type])))
        turned.subscribe(['never.delivered'])()
        turned.subscribe(['test.*', 'other.named'], (delivered) => {
          told.push(delivered.dedupe_key)
          return undefined
        })
        const second = refused(() => turned.subscribe(['test.*']))
        await onePass(turned)
        for (const [type, dedupeKey] of [['test.one', 'told under the prefix'], ['tested', 'beside the prefix'], ['other.named', 'told by name'], ['other.named.more', 'past the name']] as const)
          appendEvent(db, event({ type, dedupeKey }))
        await onePass(turned)
        return [misread, second, told]
      },
    },
    'an event emitted with no actor and no time carries those of the node': {
      answers: [['worker:review:turns', 'netwatch']],
      run: async ({ node }, db, clock) => {
        const turned = node({ db, clock, slots: 1, handle: fenced })
        turned.emit({ ...event({ type: 'test.delivered', dedupeKey: 'unsigned' }), actor: null, ts: null })
        turned.emit(event({ type: 'test.delivered', dedupeKey: 'signed', actor: 'netwatch' }))
        return [events(db, { types: ['test.delivered'] }).map(row => row.actor)]
      },
    },
    'the state of a node names the lease it holds, then the step that settled it': {
      answers: [{ kind: 'review', mode: 'live', slots: 2, leased: [FIRST], lastStep: null }, { leased: [FIRST], lastStep: { kind: 'fenced', taskKey: FIRST } }],
      run: async ({ node }, db, clock) => {
        const states: unknown[] = []
        queueModule.queueTask(db, clock.now().toISOString(), task('review', 970))
        const turned = node({ db, clock, slots: 2, handle: (lease) => {
          states.push(turned.getState())
          return fenced(lease)
        } })
        await onePass(turned)
        return [...states, turned.getState()]
      },
    },
    'a lease is renewed on the timer while its handle runs, and no more once it moved on': {
      answers: [2, 0],
      run: async ({ node }, db, clock) => {
        vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'], now: new Date(NOW) })
        const beat = (): void => {
          clock.advance(leaseModule.RENEW_MS)
          vi.advanceTimersByTime(leaseModule.RENEW_MS)
        }
        queueModule.queueTask(db, clock.now().toISOString(), task('review', 970))
        await onePass(node({ db, clock, slots: 1, handle: (lease) => {
          beat()
          beat()
          leaseModule.releaseTask(db, CARDS, clock.now().toISOString(), lease, 'released inside handle')
          beat()
          beat()
          return fenced(lease)
        } }))
        return [events(db, { types: [TASK_RENEWED] }).length, vi.getTimerCount()]
      },
    },
    'a node refuses a bus of a version it does not understand and takes no work from it': {
      answers: [expect.stringContaining(`and this node understands bus versions ${FOREIGN_VERSION}; it takes no work from it`), 0],
      run: async ({ node }, db, clock) => {
        queueModule.queueTask(db, clock.now().toISOString(), task('review', 970))
        const turned = node({ db, clock, slots: 1, handle: fenced, declaration: { ...DECLARED, understands: { ...UNDERSTOOD_NOW, bus: [FOREIGN_VERSION] } } })
        const refused = await onePass(turned).then(() => null, (error: Error) => error.message)
        return [refused, leasesOf(db, FIRST)]
      },
    },
    'a node stops the card of a version it does not understand and withdraws its task': {
      answers: [0, 'withdrawn', [expect.objectContaining({ reason: 'fault', detail: expect.stringContaining(`card #970 (${FIRST}) carries card version`) })], DECLARED.on],
      run: async ({ node }, db, clock) => {
        const ts = clock.now().toISOString()
        let handled = 0
        appendEvent(db, event({ ts, type: 'probe.admitted', dedupeKey: 'admitted', cardId: 970, payload: { cardVersion: FOREIGN_VERSION } }))
        db.prepare('INSERT INTO card_bodies (card_id, admission_event_id, text, text_sha) VALUES (?, ?, ?, ?)').run(970, FAKE_CONTRACT.lastEventId(db), '# card\n', 'sha')
        queueModule.queueTask(db, ts, task('review', 970))
        const turned = node({ db, clock, slots: 1, declaration: DECLARED, handle: (lease) => {
          handled += 1
          return fenced(lease)
        } })
        await onePass(turned)
        const { state } = db.prepare('SELECT state FROM tasks WHERE task_key = ?').get(FIRST) as { state: string }
        return [handled, state, events(db, { types: [CARD_STOPPED] }).map(row => row.data), turned.declared()?.on]
      },
    },
  }

  it.each(Object.entries(TURNS))('the node turns on the fake as the real one does: %s', async (_name, { run, answers }) => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const turnedBy = async (turning: Turning): Promise<unknown> => {
      const db = openBus(':memory:')
      const answered = await run(turning, db, new Clock())
      const left = turnsLeft(db)
      db.close()
      return { answered, left }
    }
    const real = await turnedBy(REAL_TURNS)
    expect(await turnedBy(FAKE_TURNS)).toEqual(real)
    expect(real).toMatchObject({ answered: answers })
  })

  async function readingTurns({ node }: Turning, turns: number, markAt: (turn: number) => string | null): Promise<boolean[]> {
    const clock = new Clock()
    const bus = openBus(':memory:')
    let statements = 0
    const db = new Proxy(bus, {
      get(target, property) {
        const value = Reflect.get(target, property, target) as unknown
        if (typeof value !== 'function')
          return value
        return (...args: unknown[]) => {
          statements += property === 'prepare' || property === 'exec' ? 1 : 0
          return (value as (...given: unknown[]) => unknown).apply(target, args)
        }
      },
    })
    const seen: number[] = []
    const controller = new AbortController()
    await node({ db, clock, slots: 1, handle: ({ taskKey: key }) => ({ kind: 'fenced', taskKey: key }) }).run({ signal: controller.signal, eventsMark: () => markAt(seen.length), pause: async (ms) => {
      seen.push(statements)
      clock.advance(ms)
      if (seen.length > turns)
        controller.abort()
    } })
    bus.close()
    return seen.slice(1).map((count, turn) => count > seen[turn]!)
  }

  it.each<[string, number, (turn: number) => string | null, number[]]>([
    ['an unchanged mark', TICK_MS / CHECK_MS - 2, () => '41', []],
    ['a new mark', 6, turn => turn < 3 ? '41' : '42', [3]],
    ['no mark', 3, () => null, [1, 2, 3]],
    ['the minute tick', TICK_MS / CHECK_MS + 1, () => '41', [TICK_MS / CHECK_MS]],
  ])('an idle node reads the bus on the turns the real one does: %s', async (_name, turns, markAt, reading) => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const real = await readingTurns(REAL_TURNS, turns, markAt)
    expect(await readingTurns(FAKE_TURNS, turns, markAt)).toEqual(real)
    expect(real.flatMap((read, turn) => read ? [turn + 1] : [])).toEqual(reading)
  })

  it('the runner hands the node the events stamp beside the bus, and only a waking event moves it', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    type Mark = () => string | null
    const marked = async (bus: Parameters<typeof eventsNotifier>[0], runner: (busPath: string, hand: (mark: Mark | undefined) => void) => Promise<number>): Promise<unknown[]> => {
      const busPath = path.join(scratch(), 'bus.db')
      const db = openBus(busPath)
      let mark: Mark | undefined
      const answers: unknown[] = [await runner(busPath, (handed) => {
        mark = handed
      }), mark!()]
      const notify = eventsNotifier(bus, db, busPath, line => answers.push(line))
      notify(0)
      answers.push(mark!())
      for (const type of Object.keys(EVENT_PAYLOADS)) {
        appendEvent(db, event({ type, dedupeKey: `one of ${type}`, cardId: CARD }))
        notify(FAKE_CONTRACT.lastEventId(db))
        answers.push(`${type} ${mark!()}`)
      }
      db.close()
      return answers
    }
    const real = await marked(SUPERVISOR_BUS, (busPath, hand) => runNode([SWITCH_FLAG], 'review', busPath, (db) => {
      const node = REAL_TURNS.node({ db, clock: new Clock(), slots: 1, handle: lease => ({ kind: 'fenced', taskKey: lease.taskKey }) }) as InstanceType<typeof RealNode<fakeModule.NodeStep>>
      node.run = async ctx => hand(ctx.eventsMark)
      return node
    }, { pause: async () => {}, codeSha: () => null, supply: nodeSupply() }))
    expect(await marked(FAKE_STAMP, (busPath, hand) => fakeModule.runNodeOnFakeStore(openBus, FAKE_STAMP, busPath, () => ({ run: async ctx => hand(ctx.eventsMark) }), { pause: async () => {} }))).toEqual(real)
    expect(real.slice(0, 3)).toEqual([0, null, '0'])
  })

  it.each<[string, string[], 'runs' | 'refused' | 'foreign', { code: number, modes: string[] }]>([
    ['with no switch', [LIVE_FLAG], 'runs', { code: 0, modes: [] }],
    ['switched on in shadow', [SWITCH_FLAG], 'runs', { code: 0, modes: ['shadow'] }],
    ['switched on live', [SWITCH_FLAG, LIVE_FLAG], 'runs', { code: 0, modes: ['live'] }],
    ['refused', [SWITCH_FLAG], 'refused', { code: 1, modes: ['shadow'] }],
    ['on a foreign version', [SWITCH_FLAG], 'foreign', { code: 1, modes: ['shadow'] }],
  ])('a node process starts, refuses and answers its code as the real one does: %s', async (_name, argv, end, answered) => {
    type Start = (busPath: string, build: (db: DatabaseSync, mode: 'shadow' | 'live') => TurningNode) => Promise<number>
    const started = async (start: Start, turning: Turning, refusals: Record<'refused' | 'foreign', new (message: string) => Error>): Promise<unknown> => {
      const said: string[] = []
      const modes: string[] = []
      vi.spyOn(console, 'log').mockImplementation(line => void said.push(String(line)))
      vi.spyOn(console, 'error').mockImplementation(line => void said.push(String(line)))
      const code = await start(path.join(scratch(), 'bus.db'), (db, mode) => {
        modes.push(mode)
        const node = turning.node({ db, clock: new Clock(), slots: 1, handle: fenced })
        node.run = async () => {
          if (end !== 'runs')
            throw new refusals[end]('no live verdict')
        }
        return node
      })
      return { code, modes, said }
    }
    const pause = async (): Promise<void> => {}
    const real = await started((busPath, build) => runNode(argv, 'review', busPath, (db, mode) => build(db, mode) as InstanceType<typeof RealNode<fakeModule.NodeStep>>, { pause, codeSha: () => null, supply: nodeSupply() }), REAL_TURNS, { refused: NodeRefused, foreign: ForeignVersion })
    const fake = await started((busPath, build) => fakeModule.runSwitchedNodeOnFakeStore(openBus, FAKE_STAMP, { argv, kind: 'review', busPath, build }, { pause }), FAKE_TURNS, { refused: fakeModule.FakeNodeRefused, foreign: fakeModule.FakeForeignVersion })
    expect(fake).toEqual(real)
    expect(real).toMatchObject(answered)
  })

  const VERSION_PR = 2114
  const VERSION_HEAD = sha('f')
  type SmokedNode = (parts: MergeNodeParts) => Pick<MergeNode, 'run'>
  const MERGE_CARDS = cardTransitionsOnTheFake()
  const FAKE_MERGE: SmokedNode = parts => new fakeModule.MergeNodeOnFakeStore({
    rejection: Rejection,
    supply: fakeModule.nodeSupplyOnFakeStore(MERGE_CARDS, pullRequests),
    verdict: { read: firstLiveVerdict, absent: noLiveVerdictLine },
    declared: MERGE_NODE,
    scopeOf: mergeScopeOf,
    candidates: (db, ts) => mergeCandidates(db, ts, FAKE_RULES),
    executor: MergeExecutor,
    bus: FAKE_CONTRACT,
    cards: MERGE_CARDS,
    rules: FAKE_RULES,
    overlaps: benchOverlaps,
    requiredCheck: () => requiredCheckOf(readAttachRecord),
    windowDecision: windowDecisionOfTheCard,
    versionHeads: { watch: VersionHeadWatch, duty: VERSION_SMOKE_DUTY },
    driftLine,
  }, parts)

  async function mergedBy(built: SmokedNode, over: Partial<MergeNodeParts> = {}): Promise<{ written: unknown, puts: unknown, weights: string[] }> {
    const said: string[] = []
    vi.spyOn(console, 'log').mockImplementation(line => void said.push(String(line)))
    const bench = mergeBench()
    appendEvent(bench.db, event({ ts: bench.clock.now().toISOString(), type: REVIEW_RECORDED, actor: 'worker:review:reviewer-1', dedupeKey: 'reviewed', cardId: 1070, pr: 970, head: sha('a'), payload: { head: sha('a'), verdict: 'pass', reviewer_session: 'reviewer-1', findings: [] } }))
    bench.gitHub.open({ number: 970, review: 'success' })
    bench.gitHub.open({ number: VERSION_PR, head: VERSION_HEAD, ref: 'changeset-release/main', body: 'Version Packages', required: 'pending' })
    bench.tick()
    const gitHub: MergeNodeParts['gitHub'] = endpoint => endpoint === statusesPath(REPOSITORY_OF_THE_CHECKOUT, VERSION_HEAD) ? { status: 200, headers: {}, body: [] } : bench.gitHub.client(endpoint)
    const versionSmoke = new VersionSmoke({ setting: () => ({ kind: 'unset', file: '/machine/smoke.json', absent: true, missing: [] }), post: () => {}, start: () => {}, rerun: () => {}, now: () => bench.clock.ms })
    const node = built({ silentMs: SILENT_MS, db: bench.db, gitHub, put: bench.gitHub.put, publish: bench.gitHub.publish, clock: bench.clock.now, session: 'node-1', run: null, mode: 'live', env: {}, overlaps: benchOverlaps, versionSmoke, ...over })
    for (let pass = 0; pass < NODE_RUNS; pass += 1) {
      const controller = new AbortController()
      await node.run({ pause: async () => controller.abort(), signal: controller.signal })
      bench.clock.advance(TICK_MS)
    }
    const written = [NODE_DETECTED, BOARD_ALARM, MERGE_DONE, POLICY_DENIED].map(type => events(bench.db, { types: [type] }).map(({ actor, card_id: card, pr, head, dedupe_key: key, data }) => ({ actor, card, pr, head, key, data: { ...data, event_id: undefined } })))
    const { puts } = bench.gitHub
    bench.close()
    return { written, puts, weights: said.filter(line => line.includes('test weights')) }
  }

  it('the merge node merges a pass and raises one alarm for a version head it cannot smoke, as the real one does', async () => {
    const real = await mergedBy(parts => new MergeNode(parts))
    expect(await mergedBy(FAKE_MERGE)).toEqual(real)
    expect(real).toMatchObject({ written: [[{ pr: 970 }], [{ pr: VERSION_PR, data: { reason: VERSION_SMOKE_DUTY } }], [{ pr: 970 }], []] })
  })

  const FAKE_CLOSE = fakeModule.closeBusOnFakeStore(Rejection, { contract: FAKE_CONTRACT, readOnlyPortAt: fakeModule.readOnlyPortOnFakeStore(existsSync, FAKE_CONTRACT.openReadOnly), worktreeHome, writtenBeforeHistoryEnds })
  const FAKE_EXECUTOR_BUS = fakeModule.reviewExecutorBusOnFakeStore(Rejection, FAKE_CONTRACT)

  it.each<[string, NonNullable<MergeNodeParts['weights']>['watch'], string]>([
    ['answers', () => ({ kind: 'no-run' }), 'test weights: no successful CI run on main yet'],
    ['throws', () => {
      throw new Error('no table')
    }, 'test weights: nothing admitted: no table'],
  ])('the merge node says once after a merge what the weights watch left, as the real one does: it %s', async (_name, watch, line) => {
    const real = await mergedBy(parts => new MergeNode(parts), { weights: { watch } })
    expect(await mergedBy(FAKE_MERGE, { weights: { watch } })).toEqual(real)
    expect(real.weights).toEqual([expect.stringContaining(line)])
  })

  type KeepingNode = (parts: CloseNodeParts) => Pick<CloseNode, 'run'>
  const FAKE_CLOSING: KeepingNode = parts => new fakeModule.CloseNodeOnFakeStore({
    rejection: Rejection,
    supply: fakeModule.nodeSupplyOnFakeStore(MERGE_CARDS, pullRequests),
    declared: CLOSE_NODE,
    scopeOf: closeScopeOf,
    candidates: (db, ts) => closeCandidates(db, ts, FAKE_RULES),
    bus: FAKE_CLOSE,
    executor: CloseExecutor,
    recordEndedTrees,
    reports: { closing: probeClosingCardIds, closed: cardClosed },
    keeping: { recordFreed: recordFreedArtifacts, alarmOver: alarmOverBudget },
  }, parts)

  it('the close node frees the ended artifacts on every pass and measures the home once in its period, as the real one does', async () => {
    const FREED = '/home/probes/7-a/copy'
    const LEFT = '/home/probes/7-a/locked'
    const EVERY_PASSES = 2
    const root = scratch()
    const keptBy = async (built: KeepingNode): Promise<{ written: unknown, measured: number[], said: string[] }> => {
      const said: string[] = []
      vi.spyOn(console, 'error').mockImplementation(line => void said.push(String(line)))
      const bench = mergeBench()
      const measured: number[] = []
      let pass = 0
      const artifacts = (): FreedArtifact[] => {
        if (pass === 1)
          throw new Error('the sweep fell')
        return [{ kind: 'probes', path: FREED, left: null }, { kind: 'probes', path: LEFT, left: 'busy' }]
      }
      const sizes = (): { path: string, bytes: number }[] => {
        measured.push(pass)
        if (measured.length === 2)
          throw new Error('the home cannot be read')
        return [{ path: '/home/probes', bytes: 2000 }]
      }
      const node = built({ silentMs: SILENT_MS, db: bench.db, reported: () => 'run', clock: bench.clock.now, session: 'node-1', parking: path.join(root, 'parking'), mode: 'live', env: {}, trees: { remove: () => null }, artifacts, home: { path: '/home', budget: 1000, everyMs: EVERY_PASSES * TICK_MS, sizes } })
      for (; pass < 2 * EVERY_PASSES; pass += 1) {
        await node.run({ pause: async () => {}, signal: AbortSignal.abort() })
        bench.clock.advance(TICK_MS)
      }
      const written = [ARTIFACT_REMOVED, BOARD_ALARM].map(type => events(bench.db, { types: [type] }).map(({ ts, actor, dedupe_key: key, data }) => ({ ts, actor, key, data })))
      bench.close()
      return { written, measured, said }
    }
    const real = await keptBy(parts => new CloseNode(parts))
    expect(await keptBy(FAKE_CLOSING)).toEqual(real)
    const removed = expect.objectContaining({ data: expect.objectContaining({ path: FREED }) })
    expect(real).toEqual({
      written: [[removed, removed, removed], [expect.objectContaining({ data: expect.objectContaining({ reason: 'artifact_left', path: LEFT }) }), expect.objectContaining({ data: expect.objectContaining({ reason: HOME_OVER_BUDGET }) })]],
      measured: [0, 2],
      said: [expect.stringContaining('the sweep fell'), expect.stringContaining('the home cannot be read')],
    })
  })

  it('the sessions under live review leases are the ones the real reader names', () => {
    const db = openBus(':memory:')
    const [live, ended] = [onPr('review', CARD, 40), onPr('review', 8, 41)]
    const [, endedLease] = [live, ended].map((of) => {
      queueModule.queueTask(db, NOW, of)
      return leaseModule.leaseQueued(db, NOW, keyOf(of), 'worker:review:w1')!
    })
    const beats: readonly [number, unknown, string, number][] = [
      [CARD, 'live', keyOf(live), 1],
      [CARD, 'of an older lease', keyOf(live), 0],
      [CARD, 'of another task', 'answer:7:40', 1],
      [CARD, 12, keyOf(live), 1],
      [8, 'of a released lease', keyOf(ended), 1],
      [404, 'of no lease', keyOf(live), 1],
    ]
    for (const [cardId, session, beating, leaseGen] of beats)
      appendEvent(db, event({ type: SESSION_HEARTBEAT, dedupeKey: `${SESSION_HEARTBEAT}:${cardId}:${String(session)}`, cardId, payload: { session, task_key: beating, lease_gen: leaseGen } }))
    const readByBoth = (): Set<string> => {
      const real = sessionsUnderLiveLeases(db)
      expect(fakeModule.sessionsUnderLiveLeasesOnFakeStore(Rejection)(db)).toEqual(real)
      return real
    }
    expect(readByBoth()).toEqual(new Set(['live', 'of a released lease']))
    leaseModule.releaseTask(db, CARDS, at(1), endedLease!, 'restart_cut')
    expect(readByBoth()).toEqual(new Set(['live']))
    db.close()
  })

  it('the close bus reads the merges, the leases, the history and the ghost lines as the real one does', () => {
    const file = path.join(scratch(), 'bus.db')
    const absent = path.join(scratch(), 'absent.db')
    const close = onPr('close', CARD, 40)
    const closedPr = (pr: number, payload: object, dedupeKey: string, type: string = PR_CLOSED): BusEvent => event({ type, dedupeKey, actor: 'netwatch', pr, payload })
    const steps: readonly ((db: DatabaseSync) => unknown)[] = [
      () => null,
      db => appendEvent(db, closedPr(40, { merged: false }, 'closed unmerged')),
      db => appendEvent(db, closedPr(40, { merged: true, commit: HEAD }, 'closed merged')),
      db => appendEvent(db, closedPr(40, { commit: OTHER_HEAD }, 'merged by the bus', MERGE_DONE)),
      db => appendEvent(db, closedPr(41, { merged: true, commit: 7 }, 'a commit of no text')),
      db => queueModule.queueTask(db, at(1), close),
      db => leaseModule.leaseQueued(db, at(2), keyOf(close), ACTOR),
      db => appendEvent(db, event({ type: 'path', dedupeKey: 'history', legacy: true, actor: null, ts: null, payload: { event: 'path', task: '7', ts: '2026-01-01T00:00:00.000Z' } })),
      db => appendEvent(db, event({ type: GHOST_LINE, dedupeKey: 'ghost', payload: { event: 'fall', card: CARD } })),
    ]
    const read = (bus: typeof FAKE_CLOSE, db: DatabaseSync): unknown => [
      [40, 41, 42].map(pr => [bus.mergeRecordOf(db, pr), bus.mergeCommitOf(db, pr)]),
      bus.leasedTasksOfCard(db, CARD).map(task => task.lease_until),
      bus.legacyHistory(db),
      [file, absent].map(each => [bus.ghostLines(each), bus.readOnlyPortAt(each)<number | null>(null, reading => bus.eventsOf(reading, {}).length)]),
    ]
    const db = openBus(file)
    const answers = steps.map((step) => {
      step(db)
      const real = read(CLOSE_BUS, db)
      expect(read(FAKE_CLOSE, db)).toEqual(real)
      return real
    })
    db.close()
    expect(answers.at(-1)).toEqual([
      [[{ commit: OTHER_HEAD }, OTHER_HEAD], [{ merged: true, commit: 7 }, null], [null, null]],
      [expect.any(String)],
      [expect.objectContaining({ task: '7' })],
      [[[{ event: 'fall', card: CARD }], expect.any(Number)], [[], null]],
    ])
    expect(existsSync(absent)).toBe(false)
    expect(FAKE_CLOSE.treeLeft).toBe(CLOSE_BUS.treeLeft)
    for (const env of [{}, { [WORKTREE_HOME_VARIABLE]: '/homes/trees' }])
      expect(FAKE_CLOSE.cardTreeRoots(env, '/b/bus.db', '/work/repo')).toEqual(CLOSE_BUS.cardTreeRoots(env, '/b/bus.db', '/work/repo'))
  })

  it('a drain is opened and closed under the events the real one writes', () => {
    const drained = ({ openDrain, closeDrain }: Pick<ReturnType<typeof fakeModule.drainsOnFakeStore>, 'openDrain' | 'closeDrain'>): unknown => {
      const db = openBus(':memory:')
      openDrain(db, NOW, HEAD, at(5), 'review')
      openDrain(db, NOW, HEAD, at(5), 'merge', OTHER_HEAD)
      closeDrain(db, at(1), HEAD, 'review')
      const written = storedEvents(db)
      db.close()
      return written
    }
    const real = drained(SUPERVISOR_BUS)
    expect(drained(fakeModule.drainsOnFakeStore(Rejection))).toEqual(real)
    expect(real).toHaveLength(3)
  })

  it('the review executor bus names the left tree and reads the input of a review key as the real one does', () => {
    const key = `review:${CARD}:40:${HEAD}`
    const keys = [key, `${key}:pr-body-${BODY}:card-body-${BODY}`, `${key}:pr-body-${BODY}:card-body--`]
    expect(FAKE_EXECUTOR_BUS.TREE_LEFT).toBe(REVIEW_BUS.TREE_LEFT)
    expect(keys.map(FAKE_EXECUTOR_BUS.reviewInputOfKey)).toEqual(keys.map(REVIEW_BUS.reviewInputOfKey))
    expect(keys.map(FAKE_EXECUTOR_BUS.reviewInputOfKey)).toEqual([undefined, { prBody: BODY, cardBody: BODY }, { prBody: BODY, cardBody: null }])
  })

  const REVIEW_WIRING: fakeModule.FakeReviewWiring = { rejection: Rejection, bus: FAKE_EXECUTOR_BUS, executor: ReviewExecutor, cards: cardTransitionsOnTheFake(), pullRequests, requiredCheck: () => requiredCheckOf(readAttachRecord), decisionsOnTheCard: reviewWorkerModule.decisionsOnTheCard, textSha }
  type BuiltReviewer = (parts: WorkerParts) => Pick<ReviewWorker, 'actor' | 'step' | 'stepOn'>

  async function reviewedBy(built: BuiltReviewer, review: Pick<Review, 'verdict' | 'findings'>, admittedSha: (text: string) => string): Promise<{ cards: (string | null)[], steps: unknown[], events: unknown[], tasks: unknown[] }> {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const bench = liveBench()
    const text = 'Make the card right.'
    const cards: (string | null)[] = []
    appendEvent(bench.db, event({ ts: bench.clock.now().toISOString(), type: CARD_ADMITTED, actor: 'policy', dedupeKey: `${CARD_ADMITTED}:${CARD}`, cardId: CARD, payload: { lane: 'lane-a', decision: 'auto', contour: 'cheap', depends: [], admission: 'admission-7', text, textSha: admittedSha(text), bodySha: textSha(text) } }))
    const worker = built({ silentMs: SILENT_MS, db: bench.db, clock: bench.clock.now, session: 'w1', gitHub: bench.gitHub.client, publish: bench.gitHub.publish, isolation: () => ({ level: 'full', mechanism: 'claude-code-sandbox', gaps: [] }), plan: () => fullReview('a fixed plan'), reviewer: async (_lease, _plan, card) => {
      cards.push(card ?? null)
      return { ...review, session: 'reviewer-1' }
    } })
    const steps: unknown[] = [await worker.step()]
    for (const head of [HEAD, OTHER_HEAD]) {
      bench.gitHub.open({ number: 40, head, body: `#${CARD} a-card [implement/construct/S/cheap/auto] · depends — · blocks —` })
      bench.tick()
      const queued = bench.db.prepare(`SELECT task_key FROM tasks WHERE queue = 'review' AND state = 'queued'`).get() as { task_key: string }
      steps.push(head === HEAD ? await worker.step() : await worker.stepOn(queued.task_key), await worker.stepOn(queued.task_key))
    }
    const reviewed = {
      cards,
      steps,
      events: events(bench.db, { legacy: EITHER_JOURNAL }).map(({ payload: _payload, data, ...row }) => ({ ...row, data: { ...data, ms: undefined } })),
      tasks: bench.db.prepare('SELECT task_key, state, lease_gen, lease_until, failures FROM tasks ORDER BY id').all(),
    }
    bench.close()
    return reviewed
  }

  it.each<[string, Pick<Review, 'verdict' | 'findings'>, (text: string) => string, string | null]>([
    ['a pass on the admitted card body', { verdict: 'pass', findings: [] }, textSha, 'Make the card right.'],
    ['changes on the admitted card body', { verdict: 'changes', findings: ['src/a.ts:1 drops a row'] }, textSha, 'Make the card right.'],
    ['a card body whose text is not the admitted one', { verdict: 'pass', findings: [] }, () => BODY, null],
  ])('the review worker leases, reviews and records as the real one does: %s', async (_name, review, admittedSha, card) => {
    const real = await reviewedBy(parts => new ReviewWorker(parts), review, admittedSha)
    expect(await reviewedBy(parts => new fakeModule.ReviewWorkerOnFakeStore(REVIEW_WIRING, parts), review, admittedSha)).toEqual(real)
    const recorded = expect.objectContaining({ kind: 'recorded', verdict: review.verdict })
    expect(real.steps).toEqual([{ kind: 'idle' }, recorded, { kind: 'idle' }, recorded, { kind: 'idle' }])
    expect(real.cards).toEqual([card, card])
  })

  const REVIEWED_PR = 40
  const portAt = fakeModule.readOnlyPortOnFakeStore(existsSync, FAKE_CONTRACT.openReadOnly)
  const REVIEW_RUN_WIRING: fakeModule.FakeReviewRunWiring = {
    node: { rejection: Rejection, supply: { ...fakeModule.nodeSupplyOnFakeStore(cardTransitionsOnTheFake(), pullRequests), timers: globalThis }, declared: REVIEW_NODE, scopeOf: reviewWorkerModule.reviewScopeOf, candidates: () => [], review: REVIEW_WIRING, lineOf: reviewWorkerModule.stepLine, recordLeftovers },
    open: fakeModule.busOnFakeStore(DatabaseSync, Rejection).openBus,
    stamp: fakeModule.eventsStampOnFakeStore(Rejection, { read: () => null, write: () => {} }),
    silentMs: SILENT_MS,
    portAt,
    failed: ReviewFailed,
    worker: reviewWorkerModule,
    shapes: { cardIdOfDescription, prBodySha },
  }

  function reviewRunIn(root: string, over: Partial<ReviewRun> = {}): ReviewRun {
    const gitHub = new FakeGitHub()
    gitHub.open({ number: REVIEWED_PR, head: HEAD, body: `#${CARD} a-card [implement/construct/S/cheap/auto] · depends — · blocks —` })
    return {
      busPath: path.join(root, 'bus.db'),
      gitHub: gitHub.client,
      publish: () => {},
      reviewer: async () => ({ verdict: 'pass', findings: [], session: 'reviewer-1' }),
      plan: () => fullReview('a fixed plan'),
      session: 'w1',
      slots: 1,
      pause: async () => Promise.reject(new Error('stopped')),
      clearLeftovers: () => [],
      isolation: () => ({ level: 'full', mechanism: 'claude-code-sandbox', gaps: [] }),
      ...over,
    }
  }

  async function saidBy(work: () => Promise<unknown>): Promise<{ answered: unknown, said: string[] }> {
    const said: string[] = []
    const log = vi.spyOn(console, 'log').mockImplementation(line => void said.push(`log ${String(line)}`))
    const error = vi.spyOn(console, 'error').mockImplementation(line => void said.push(`error ${String(line)}`))
    const answered = await work().catch((thrown: Error) => thrown.message)
    log.mockRestore()
    error.mockRestore()
    return { answered, said }
  }

  it('a dry run reads the admitted body, keeps its record, frees the tree of a failed review and refuses no isolation, as the real one does', async () => {
    const clean: TreeState = { head: HEAD, status: [] }
    const held: ReviewedTree = { path: '/reviews/held', release: () => 'Resource busy', origin: 'cut', before: clean, after: clean, mutated: [] }
    const ran = async (run: typeof runReview): Promise<unknown> => {
      const [absent, admitted] = [scratch(), scratch()]
      const db = openBus(path.join(admitted, 'bus.db'))
      appendEvent(db, event({ type: CARD_ADMITTED, actor: 'policy', dedupeKey: `${CARD_ADMITTED}:${CARD}`, cardId: CARD, payload: { text: 'a body', textSha: textSha('a body'), bodySha: BODY } }))
      const before = storedEvents(db).length
      const leases: unknown[] = []
      const kept: unknown[] = []
      const reviewer: ReviewRun['reviewer'] = async (lease) => {
        leases.push(lease)
        return { verdict: 'pass', findings: [], session: 'reviewer-1', tree: held }
      }
      const dry = async (root: string, over: Partial<ReviewRun> = {}): ReturnType<typeof saidBy> => saidBy(async () => run(['--dry-run', String(REVIEWED_PR)], reviewRunIn(root, { reviewer, keepDryRun: (session, record) => kept.push([session, record]), ...over })))
      const answers = [
        await dry(absent),
        await dry(admitted),
        await dry(admitted, { isolation: () => ({ level: 'none', why: 'no sandbox' }) }),
        await dry(admitted, { reviewer: async () => Promise.reject(new ReviewFailed('no verdict', held)) }),
        await dry(admitted, { reviewer: async () => Promise.reject(new Error('no session')) }),
      ]
      const written = storedEvents(db).length - before
      db.close()
      return { answers, leases, kept, written, created: existsSync(path.join(absent, 'bus.db')) }
    }
    const real = await ran(runReview)
    expect(await ran(async (argv, run) => fakeModule.runReviewOnFakeStore(REVIEW_RUN_WIRING, argv, run))).toEqual(real)
    expect(real).toMatchObject({
      answers: [{ answered: 0 }, { answered: 0 }, { answered: 1, said: [expect.stringContaining('no runtime isolation: no sandbox; nothing reviewed')] }, { answered: 'no verdict', said: [expect.stringContaining('/reviews/held was not removed: Resource busy')] }, { answered: 'no session', said: [] }],
      leases: [{ taskKey: expect.stringMatching(/:card-body--$/) }, { taskKey: expect.stringMatching(new RegExp(`:card-body-${BODY}$`)) }],
      kept: Array.from({ length: 2 }, () => ['reviewer-1', { pr: REVIEWED_PR, head: HEAD }]),
      written: 0,
      created: false,
    })
  })

  it('a review node switched on records the trees it cleared and says which queue it takes, as the real one does', async () => {
    const clearLeftovers: ReviewRun['clearLeftovers'] = () => [{ path: '/reviews/killed', left: null }, { path: '/reviews/open', left: 'Resource busy' }]
    const ran = async (run: typeof runReview): Promise<unknown> => {
      const over = reviewRunIn(scratch(), { clearLeftovers })
      const outcome = await saidBy(async () => run([SWITCH_FLAG], over))
      const db = openBus(over.busPath)
      const recorded = events(db, { types: [ARTIFACT_REMOVED, BOARD_ALARM] }).map(({ type, actor, data }) => ({ type, actor, data }))
      db.close()
      return { ...outcome, recorded }
    }
    const real = await ran(runReview)
    expect(await ran(async (argv, run) => fakeModule.runReviewOnFakeStore(REVIEW_RUN_WIRING, argv, run))).toEqual(real)
    expect(real).toMatchObject({ answered: 'stopped', said: [expect.stringContaining('the review node worker:review:w1 takes the review queue')], recorded: [{ type: ARTIFACT_REMOVED, actor: 'worker:review:w1' }, { type: BOARD_ALARM }] })
  })

  it('the tree tools spare the sessions under live review leases, and the review workers are numbered by slot behind a clean report, as the real ones do', () => {
    const file = path.join(scratch(), 'bus.db')
    const db = openBus(file)
    const held = onPr('review', CARD, REVIEWED_PR)
    queueModule.queueTask(db, NOW, held)
    const lease = leaseModule.leaseQueued(db, NOW, keyOf(held), 'worker:review:w1')!
    appendEvent(db, event({ type: SESSION_HEARTBEAT, dedupeKey: `${SESSION_HEARTBEAT}:${CARD}:live`, cardId: CARD, payload: { session: 'live', task_key: lease.taskKey, lease_gen: lease.leaseGen } }))
    const tools: TreeTools = { git: () => {}, prepare: () => {}, state: () => ({ head: HEAD, status: [] }), worktrees: () => ['/reviews/live', '/reviews/left'] }
    const trees = (spared: typeof sparingLiveLeases): string[][] => [file, path.join(scratch(), 'absent.db')].map(busPath => spared(busPath, tools).worktrees('/repo'))
    const real = trees(sparingLiveLeases)
    expect(trees((busPath, given = tools) => fakeModule.sparingLiveLeasesOnFakeStore(Rejection, portAt, busPath, given))).toEqual(real)
    expect(real).toEqual([['/reviews/left'], ['/reviews/live', '/reviews/left']])

    const run = reviewRunIn(scratch())
    const parts: WorkerParts = { silentMs: SILENT_MS, db, clock: () => new Date(NOW), session: 'w1', gitHub: run.gitHub, publish: run.publish, isolation: run.isolation, plan: run.plan, reviewer: run.reviewer }
    const started = (start: typeof startReviewWorkers): unknown => [3, 0].map(slots => start(parts, slots).map(worker => worker.actor))
    const gate = (bus: DatabaseSync): void => {
      const { problems } = shadowReading(bus, busProjections())
      if (problems.length > 0)
        throw new reviewWorkerModule.ShadowNotClean(problems)
    }
    const fakeStart = (given: WorkerParts, slots: number): fakeModule.ReviewWorkerOnFakeStore[] => fakeModule.startReviewWorkersOnFakeStore(REVIEW_WIRING, gate, given, slots)
    expect([3, 0].map(slots => fakeStart(parts, slots).map(worker => worker.actor))).toEqual(started(startReviewWorkers))
    expect(fakeStart(parts, 2).map(worker => worker.actor)).toEqual(['worker:review:w1-1', 'worker:review:w1-2'])
    db.prepare(`UPDATE tasks SET state = 'stopped'`).run()
    const refusals = [startReviewWorkers, fakeStart].map(start => answerOf(() => start(parts, 1)))
    expect(refusals[1]).toEqual(refusals[0])
    expect(refusals[0]).toMatchObject({ message: expect.stringContaining('replay byte-diff') })
    db.close()
  })

  it('a live launch node starts the card it can and denies the one it cannot', async () => {
    const { started, said, tasks } = await launchedBy(FAKE_NODE, {})
    expect(started).toContain(CARD)
    expect(started).toContain(REFUSED_CARD)
    expect(said).toContainEqual(expect.stringContaining('started session s-7'))
    expect(said).toContainEqual(expect.stringContaining('denied (technical, start_failed): no tree'))
    expect(tasks).toContainEqual(expect.objectContaining({ state: 'completed' }))
  })
})

describe('the intake, recut, task start, session, watch and starter parts of the fake answer as the real ones', () => {
  const CARD = 7
  const RELEASE = 'factory-1'
  const OF_THE_CARD = { cardId: CARD, pr: 40, head: HEAD }
  const REAL_CONTRACT = busContract()
  const REAL_RECUT = windowRequestBus()
  const FAKE_RECUT = fakeModule.recutBusOnFakeStore(Rejection, FAKE_CONTRACT, cardBusOnTheFake)
  const FAKE_INTAKE = fakeModule.intakeOnFakeStore(Rejection, { intake: intakeModule, contract: FAKE_CONTRACT, cardsOf: cardBusOnTheFake })
  const FAKE_INTAKE_PORTS = fakeModule.intakePortsOnFakeStore(FAKE_INTAKE, { decisionsOf: db => new BusDecisions(db), waitsOf: db => launchWaitsOf(FAKE_LAUNCH, db) })
  const fakeIntakeRun = fakeModule.runBusIntakeOnFakeStore({
    ports: FAKE_INTAKE_PORTS,
    isOpen: (db, release) => intakeModule.isOpenRelease(FAKE_INTAKE.bus, db, release),
    run: (ports, rawArgs) => runMain(createMain(() => FAKE_BOARD.board, ports), { rawArgs }),
    refused: (line) => {
      process.stderr.write(`${line}\n`)
      process.exitCode = 1
    },
  })
  const fakeComposeBus = fakeModule.composeBusOnFakeStore({
    cardFunctions: db => registerCardFunctions(db, CARD_BLOCKS),
    questionAnswered: (db, stop) => ownerQuestionAnsweredOn(cardBusOnTheFake(db), stop, cardId => prsOfCard(db, cardId).filter(row => row.state === 'merged').map(row => row.event_id)),
  })
  const roots: string[] = []
  let exitCode: typeof process.exitCode

  beforeEach(() => {
    exitCode = process.exitCode
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(NOW))
  })

  afterEach(() => {
    process.exitCode = exitCode
    vi.useRealTimers()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
    for (const root of roots.splice(0))
      rmSync(root, { recursive: true, force: true })
  })

  function scratch(): string {
    const root = mkdtempSync(path.join(tmpdir(), 'bus-fake-roots-'))
    roots.push(root)
    return root
  }

  function afterEveryStep(steps: readonly ((db: DatabaseSync) => unknown)[], real: (db: DatabaseSync) => unknown, fake: (db: DatabaseSync) => unknown): unknown {
    const db = openComposedBus(':memory:')
    const answers = steps.map((step, index) => {
      step(db)
      const answer = real(db)
      expect(fake(db), `after step ${index + 1}`).toEqual(answer)
      return answer
    })
    db.close()
    return answers.at(-1)
  }

  const CARD_LINE = `#${CARD} a-card [implement/construct/S/cheap/auto] · depends — · blocks —`
  const CALIBRATION = { card: 8, estimate: { reading: 1000 }, readBeforeEdit: { value: 5 }, rounds: { value: 2 }, time: { value: 30 } }

  it('the intake ports read the admissions, the history, the states and the open releases as the real ones do', () => {
    const steps: readonly ((db: DatabaseSync) => unknown)[] = [
      () => null,
      db => appendEvent(db, event({ type: CARD_ADMITTED, dedupeKey: 'admitted', cardId: CARD, actor: 'worker:intake:by-hand', payload: { card: CARD_LINE, bodySha: BODY, confirmation: 'auto', source: 'admit', corrections: [], text: 'Make it.', textSha: textSha('Make it.'), lane: 'lane-a', admission: 'admission-1' } })),
      db => appendEvent(db, event({ type: CARD_ADMITTED, dedupeKey: 'by no intake', cardId: 9, actor: 'policy', payload: { card: CARD_LINE, bodySha: BODY } })),
      db => appendEvent(db, event({ type: CARD_PULSE, dedupeKey: 'legacy', cardId: 3, legacy: true, actor: null, ts: null })),
      db => appendEvent(db, event({ type: CARD_CLOSED, dedupeKey: 'closed', cardId: 8, actor: 'worker:close:s1', payload: { calibration: CALIBRATION } })),
      db => appendEvent(db, event({ type: NUMBERS_FOREIGN, dedupeKey: 'foreign', actor: 'worker:intake:by-hand', payload: { ids: [90, 91] } })),
      db => appendEvent(db, event({ type: PLAN_OPENED, dedupeKey: 'opened', actor: 'owner', payload: { id: RELEASE, title: 'one', goal: 'one', plan_file: '/plans/one.md' } })),
      db => reduce(db, 'pending', busProjections()),
    ]
    const read = (ports: { cardAdmissions: (card: number) => unknown, cardHistory: () => unknown, cardStates: () => ReadonlyMap<string, string> & { foreign?: ReadonlySet<number> } }, isOpen: boolean): unknown => {
      const states = ports.cardStates()
      return { admissions: [CARD, 9, 404].map(card => ports.cardAdmissions(card)), history: ports.cardHistory(), states: Object.fromEntries(states), foreign: [...states.foreign ?? []], isOpen }
    }
    const last = afterEveryStep(
      steps,
      db => [read(busIntakePorts(db) as Required<BusPorts>, intakeModule.isOpenRelease(REAL_CONTRACT, db, RELEASE)), Object.fromEntries(cardStatesOfTheBus(db))],
      db => [read(FAKE_INTAKE_PORTS(db), intakeModule.isOpenRelease(FAKE_INTAKE.bus, db, RELEASE)), Object.fromEntries(FAKE_INTAKE.cardStatesOfTheBus(db))],
    )
    expect(last).toEqual([
      { admissions: [expect.objectContaining({ task: String(CARD), text: 'Make it.' }), null, null], history: [expect.objectContaining({ card: 8 })], states: expect.objectContaining({ [CARD]: expect.any(String), 3: 'held' }), foreign: [90, 91], isOpen: true },
      expect.objectContaining({ 3: 'held' }),
    ])
  })

  it('the real intake ports read the head of the card from its open pull request, not from a closed one', () => {
    const repo = path.join(scratch(), 'repo')
    mkdirSync(repo)
    const git = (...args: string[]): string => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim()
    const committed = (text: string): string => {
      writeFileSync(path.join(repo, 'a.test.ts'), text)
      git('add', '.')
      git('commit', '-q', '-m', text)
      return git('rev-parse', 'HEAD')
    }
    git('init', '-q', '-b', 'main')
    git('update-ref', 'refs/remotes/origin/main', committed('base'))
    const [open, closed] = [committed('open'), committed('closed')]
    const seen = (pr: number, head: string): BusEvent => event({ type: PR_OBSERVED, dedupeKey: `seen ${pr}`, actor: 'netwatch', pr, cardId: CARD, head, payload: { base: 'main', head, mergeable: 'clean', ci: 'green', auto_merge: false, draft: false } })
    vi.spyOn(process, 'cwd').mockReturnValue(repo)
    const db = openComposedBus(':memory:')
    appendEvent(db, seen(40, open))
    appendEvent(db, seen(41, closed))
    appendEvent(db, event({ type: PR_CLOSED, dedupeKey: 'closed 41', actor: 'netwatch', pr: 41, cardId: CARD, head: closed, payload: { merged: false } }))
    reduce(db, 'pending', busProjections())
    const { cardHead } = busIntakePorts(db)
    expect([cardHead?.(CARD)?.('a.test.ts'), cardHead?.(404)]).toEqual(['open', null])
    db.close()
  })

  const repositoryWith = (name: string, exit: number): string => {
    const repo = path.join(scratch(), name)
    mkdirSync(repo)
    const git = (...args: string[]): void => void execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { stdio: 'pipe' })
    writeFileSync(path.join(repo, 'witness.sh'), `exit ${exit}\n`)
    git('init', '-q', '-b', 'main')
    git('add', '.')
    git('commit', '-q', '-m', 'base')
    git('update-ref', 'refs/remotes/origin/main', 'HEAD')
    return repo
  }

  it.each([
    ['pnpm intake', (db: DatabaseSync) => busIntakePorts(db).cardAdmissions?.baseWitnesses],
    ['the window amend', () => windowRequestBus().baseWitnesses],
  ])('the real port of %s runs a base fail witness on the base of the repository the card is for, not of the current directory', (_entry, portOf) => {
    const [green, red] = [repositoryWith('green', 0), repositoryWith('red', 1)]
    vi.spyOn(process, 'cwd').mockReturnValue(red)
    vi.spyOn(process.stderr, 'write').mockReturnValue(true)
    const db = openComposedBus(':memory:')
    const declared = [{ card: CARD, field: { id: 'W1', run: 'bash witness.sh', test: null, head: 'pass', base: 'fail', proves: 'it' } }] as const
    const port = portOf(db)
    expect([port?.(declared, green), port?.(declared, red)]).toEqual([expect.stringContaining('exits 0 on the base'), null])
    db.close()
  })

  it.each([
    ['pnpm intake', (db: DatabaseSync) => busIntakePorts(db).cardAdmissions?.closedPaths],
    ['the window amend', () => windowRequestBus().closedPaths],
  ])('the real port of %s names the paths closed to card sessions', (_entry, portOf) => {
    const db = openComposedBus(':memory:')
    expect(portOf(db)?.(CARD, { touches: ['src/a.ts', '.claude/skills/a/SKILL.md'], creates: [] })).toEqual(['.claude/skills/a/SKILL.md'])
    db.close()
  })

  it('three minutes into its base run the window amend is out of time and pnpm intake is not', () => {
    const red = repositoryWith('red', 1)
    vi.spyOn(process.stderr, 'write').mockReturnValue(true)
    let minutes = 0
    vi.spyOn(performance, 'now').mockImplementation(() => (minutes += 3) * 60_000)
    const db = openComposedBus(':memory:')
    const declared = [{ card: CARD, field: { id: 'W1', run: 'bash witness.sh', test: null, head: 'pass', base: 'fail', proves: 'it' } }] as const
    expect(windowRequestBus().baseWitnesses(declared, red)).toContain('did not finish within 2 min')
    expect(busIntakePorts(db).cardAdmissions?.baseWitnesses?.(declared, red)).toBeNull()
    db.close()
  })

  it('an intake run admits, refuses and plans a card under the events the real one writes', async () => {
    const root = scratch()
    const repo = path.join(root, 'repo')
    const file = path.join(root, `${CARD}.md`)
    mkdirSync(path.join(repo, 'src'), { recursive: true })
    writeFileSync(path.join(repo, 'src', 'a.ts'), 'export const a = 1\n')
    writeFileSync(file, `card: ${CARD_LINE}\nbranch: feat/a-card\ntouches: src/a.ts\nwho: shift\n\nChange a.\n\nWitnesses:\n- \`pnpm exec vitest run\` exits 0\n`)
    const admit = ['--admit', file, '--dir', repo, '--auto-confirm', '--plain']
    vi.spyOn(process.stdout, 'write').mockReturnValue(true)
    vi.spyOn(process.stderr, 'write').mockReturnValue(true)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const ran = async (run: typeof runBusIntake): Promise<unknown[]> => {
      const db = openComposedBus(':memory:')
      appendEvent(db, event({ type: PLAN_OPENED, dedupeKey: 'opened', actor: 'owner', payload: { id: RELEASE, title: 'one', goal: 'one', plan_file: '/plans/one.md' } }))
      const codes: (typeof process.exitCode)[] = []
      for (const argv of [[...admit, '--release', 'no-such-release'], [...admit, '--release'], ['--release', RELEASE, ...admit], admit]) {
        process.exitCode = 0
        await run(db, argv, 'a-session')
        codes.push(process.exitCode)
      }
      const written = storedEvents(db)
      db.close()
      return [codes, written]
    }
    const real = await ran(runBusIntake)
    expect(await ran(fakeIntakeRun)).toEqual(real)
    expect(real).toEqual([[1, 1, 0, 0], [
      expect.objectContaining({ type: PLAN_OPENED }),
      expect.objectContaining({ type: CARD_ADMITTED, actor: 'worker:intake:a-session', card_id: CARD }),
      expect.objectContaining({ type: CARD_PLANNED, card_id: CARD }),
    ]])
  })

  it('a composed bus holds the functions of the real one, and they answer a stop on the owner as the real ones do', () => {
    const composed = (compose: (db: DatabaseSync) => DatabaseSync): unknown => {
      const db = compose(openBus(':memory:'))
      const functions = (db.prepare('SELECT name, narg FROM pragma_function_list ORDER BY name, narg').all() as { name: string, narg: number }[]).map(each => `${each.name}/${each.narg}`)
      const standing = (): unknown => REAL_RECUT.openOwnerStopOf(db, CARD)?.id ?? null
      const stops = [
        standing(),
        appendEvent(db, event({ type: CARD_STOPPED, dedupeKey: 'asks', ...OF_THE_CARD, payload: { reason: QUESTION_OWNER, detail: 'may it?' } })) && standing(),
        appendEvent(db, decision(5, [CARD])) && reduce(db, 'pending', busProjections()) && standing(),
      ]
      db.close()
      return { functions, stops }
    }
    const real = composed(composeBus)
    expect(composed(fakeComposeBus)).toEqual(real)
    expect(real).toMatchObject({ functions: expect.arrayContaining([expect.stringContaining(CARD_BLOCKS)]), stops: [null, 1, null] })
  })

  it('the recut bus reads the pull requests, the leases and the bodies, and opens a wait, as the real one does', () => {
    const merge = onPr('merge', CARD, 40)
    const steps: readonly ((db: DatabaseSync) => unknown)[] = [
      () => null,
      db => appendEvent(db, event({ type: CARD_ADMITTED, dedupeKey: 'admitted', cardId: CARD, payload: { bodySha: BODY, admission: 'admission-1' } })),
      db => appendEvent(db, event({ type: PR_CLOSED, dedupeKey: 'closed', actor: 'netwatch', ...OF_THE_CARD, payload: { merged: false } })),
      db => appendEvent(db, event({ type: PR_OBSERVED, dedupeKey: 'seen again', actor: 'netwatch', ...OF_THE_CARD, payload: { base: 'main', head: HEAD, mergeable: 'clean', ci: 'green', auto_merge: false, draft: false } })),
      db => appendEvent(db, event({ type: 'path', dedupeKey: 'legacy', pr: 55, legacy: true, actor: null, ts: null })),
      db => queueModule.queueTask(db, at(1), merge),
      db => leaseModule.leaseQueued(db, at(2), keyOf(merge), ACTOR),
    ]
    type Recut = typeof FAKE_RECUT
    const read = (bus: Pick<Recut, 'EITHER_JOURNAL' | 'closedKey' | 'latestPrInTheBus' | 'leasedOn' | 'reopeningOf' | 'cardBodyShaOfCard'>) => (db: DatabaseSync): unknown => [
      bus.EITHER_JOURNAL,
      bus.latestPrInTheBus(db),
      [40, 41].map(pr => [bus.leasedOn(db, 'merge', pr), bus.reopeningOf(db)(pr), bus.closedKey(pr, bus.reopeningOf(db)(pr))]),
      [CARD, 404].map(card => bus.cardBodyShaOfCard(db, card)),
    ]
    expect(afterEveryStep(steps, read(REAL_RECUT), read(FAKE_RECUT))).toEqual([EITHER_JOURNAL, 55, [[true, 3, 'pr:40:closed:after-3'], [false, null, 'pr:41:closed']], [BODY, null]])
    const written = (bus: Pick<Recut, 'openOwnerWait' | 'inTransaction'>): unknown => {
      const db = openComposedBus(':memory:')
      const ask = { need: 'decision', text: 'past the limit', card: CARD, pr: 40, lift: { on: ['decision'] } } as const
      const opened = [1, 2].map(() => bus.inTransaction(db, () => bus.openOwnerWait(db, [], NOW, 'policy', { ...ask, lift: { on: [...ask.lift.on] } })))
      const rolledBack = attempt(() => bus.inTransaction(db, () => {
        appendEvent(db, event({ dedupeKey: 'rolled back' }))
        throw new Error('the work fell')
      }))
      const events = storedEvents(db)
      db.close()
      return { opened, rolledBack, events }
    }
    const real = written({ openOwnerWait: openBusWait, inTransaction: REAL_RECUT.inTransaction })
    expect(written(FAKE_RECUT)).toEqual(real)
    expect(real).toMatchObject({ opened: ['Q1', 'Q1'], events: [{ type: OWNER_WAIT_OPENED }] })
  })

  it('the task start contract reads the admitted body, the history and the archive as the real one does', () => {
    const file = path.join(scratch(), 'bus.db')
    const archive = new fakeModule.FakeArchiveStore(DatabaseSync)
    const fake = fakeModule.taskStartContractOnFakeStore(Rejection, { contract: FAKE_CONTRACT, writtenBeforeHistoryEnds, archivedInState: archive.archivedInState(existsSync, archivePathOf) })
    const steps: readonly ((db: DatabaseSync) => unknown)[] = [
      () => null,
      db => appendEvent(db, event({ type: 'intake', dedupeKey: 'in the journal', cardId: CARD, legacy: true, actor: null, ts: null, payload: { event: 'intake', task: '7', bodySha: 'journal-sha', ts: '2026-01-01T00:00:00.000Z' } })),
      db => appendEvent(db, event({ type: CARD_ADMITTED, dedupeKey: 'admitted', cardId: CARD, payload: { bodySha: BODY } })),
      db => appendEvent(db, event({ type: CARD_ADMITTED, dedupeKey: 'with no body', cardId: CARD, payload: { lane: 'lane-a' } })),
      () => archive.index(archivePathOf(file), [{ card: 3, state: 'merged', pr: 41 }, { card: 4, state: 'dropped', pr: null }], NOW),
      db => appendEvent(db, event({ type: CARD_ADMITTED, dedupeKey: 'amended in the archive', cardId: 3, ts: at(1), payload: { source: 'amend' } })),
      db => appendEvent(db, event({ type: CARD_ADMITTED, dedupeKey: 'revived from the archive', cardId: 4, ts: at(1), payload: { source: 'revive' } })),
    ]
    const read = (contract: Pick<typeof fake, 'cardBodyAdmissionOf' | 'legacyHistory' | 'archivedInState' | 'leased'>, db: DatabaseSync): unknown => [
      [CARD, 404].map(card => contract.cardBodyAdmissionOf(db, card)),
      contract.legacyHistory(db),
      [undefined, 'merged', 'dropped', 'closed'].map(state => contract.archivedInState(db, state as 'merged')),
      contract.leased,
    ]
    const db = openBus(file)
    const answers = steps.map((step) => {
      step(db)
      const real = read(REAL_CONTRACT, db)
      expect(read(fake, db)).toEqual(real)
      return real
    })
    db.close()
    expect(answers.at(-1)).toEqual([[{ bodySha: BODY, event: 'admitted' }, null], [expect.objectContaining({ task: '7' })], [[3], [3], [], []], 'leased'])
    expect(fakeModule.TASK_START_FLAGS).toEqual(TASK_START_FLAGS)
  })

  it('the session bus keeps a beat, folds the task events and refuses a fold of an undeclared type as the real one does', () => {
    const ran = (bus: fakeModule.SessionBusOnFakeStore): unknown => {
      const db = openBus(':memory:')
      const folded: string[] = []
      const fold: Fold = (_db, stored) => void folded.push(stored.type)
      const appended = [TASK_LEASED, 'stray.event'].map(type => bus.appendEvent(db, event({ type, dedupeKey: type, actor: 'policy' })))
      const refused = answerOf(() => bus.reduce(db, 'pending', { folds: [{ [TASK_LEASED]: fold, 'stray.event': fold }], incremental: [] }))
      const foldedOnRefusal = [...folded]
      const counted = bus.reduce(db, 'pending', { folds: [{ [TASK_LEASED]: fold }], incremental: [] })
      const beats = [NOW, at(1)].map(ts => bus.recordBeat(db, { process: 'worker:launch:1', type: PROCESS_HEARTBEAT, ts, payload: { process: 'worker:launch:1' } }))
      const answers = { appended, refused, foldedOnRefusal, counted, folded, beats, rows: db.prepare('SELECT * FROM heartbeats').all(), stored: { ...bus.storedByKey(db, TASK_LEASED) }, types: Object.keys(bus.TASK_FOLDS).sort() }
      db.close()
      return answers
    }
    const real = ran(SESSION_BUS as unknown as fakeModule.SessionBusOnFakeStore)
    expect(ran(fakeModule.sessionBusOnFakeStore(DatabaseSync, Rejection, EVENT_PAYLOADS))).toEqual(real)
    expect(real).toMatchObject({ foldedOnRefusal: [], folded: [TASK_LEASED], refused: { message: expect.stringContaining('stray.event declares no payload in EVENT_PAYLOADS') } })
  })

  const FAKE_WATCH = fakeModule.watchBusOnFakeStore(DatabaseSync, Rejection, existsSync)

  function watchedBy(depsOf: typeof productionDeps): unknown[] {
    const handoff = scratch()
    const file = path.join(handoff, 'bus.db')
    const actor = requestActor(WINDOW_SESSION_BUS, claudeClient, process.env)
    const starter = `${STARTER_ACTOR}1`
    const seen = (pr: number, cardId: number, key: string, fields: object = {}): BusEvent => event({ type: PR_OBSERVED, dedupeKey: key, actor: 'netwatch', pr, cardId, head: HEAD, payload: { base: 'main', head: HEAD, mergeable: 'clean', ci: 'red', auto_merge: false, draft: false }, ...fields })
    const steps: readonly (readonly BusEvent[])[] = [
      [],
      [event({ type: CARD_ADMITTED, dedupeKey: 'admitted', cardId: CARD }), event({ type: CARD_STARTED, dedupeKey: 'started', cardId: CARD, actor: starter }), event({ type: CARD_STARTED, dedupeKey: 'by a shift', cardId: 8, actor: starter, payload: { shift: 's1' } })],
      [seen(40, CARD, 'seen'), seen(41, 8, 'of a shift'), seen(40, CARD, 'moved', { head: OTHER_HEAD, payload: { base: 'main', head: OTHER_HEAD, mergeable: 'clean', ci: 'red', auto_merge: false, draft: false } })],
      [event({ type: WITNESS_RECORDED, dedupeKey: 'witnessed', ...OF_THE_CARD }), event({ type: POLICY_DENIED, dedupeKey: 'denied', ...OF_THE_CARD, payload: { reason: 'no' } }), event({ type: TASK_RELEASED, dedupeKey: 'released', cardId: CARD, payload: { task_key: 'launch:7', queue: 'launch', reason: 'busy' } })],
      [event({ type: 'window.request', dedupeKey: 'asked by this window', actor }), event({ type: 'window.request', dedupeKey: 'asked by another', actor: `${actor}-2` })],
      [event({ type: 'netwatch.tick', dedupeKey: 'pulse', actor: 'netwatch', ts: at(600) })],
      [event({ type: CARD_HELD, dedupeKey: 'taken over', cardId: 8, actor: 'owner', payload: { reason: 'no route', takeover: true } })],
      [seen(41, 8, 'closed', { type: PR_CLOSED, payload: { merged: false } })],
    ]
    vi.setSystemTime(new Date(at(600)))
    return steps.map((step) => {
      const db = openComposedBus(file)
      step.forEach(each => appendEvent(db, each))
      reduce(db, 'pending', busProjections())
      recordProcessHeartbeatOn(SESSION_BUS, db, NOW, 'worker:launch:1')
      recordBoardBeat(db, NOW)
      db.close()
      const deps = depsOf(handoff, file, claudeClient)
      const last = deps.lastBusId()
      deps.rememberStalls([{ cardId: CARD, lastEventId: 2, lastType: CARD_STARTED, lastTs: NOW }])
      deps.rememberSignals?.([{ kind: watchModule.FACTORY_DOWN, subject: 'workers', facts: NOW, line: 'down' }])
      deps.woken?.({ through: last, lines: 1, quiet: false, card: CARD })
      const written = openBus(file)
      const events = storedEvents(written)
      written.close()
      return {
        last,
        after: [0, 3].map(id => deps.busEventsAfter(id)),
        upTo: [deps.observedUpTo(last), deps.witnessedUpTo(last), deps.deniedUpTo(last), deps.releasedUpTo(last)],
        windowPrs: [...deps.windowPrs()],
        own: [...Array.from({ length: last }, (_, index) => deps.ownRequest(index + 1))],
        heads: [40, 41].map(pr => deps.observedHeads(pr, last + 1)),
        stalls: deps.stalls(),
        stuck: deps.stuck(),
        signals: deps.signals?.(Date.now()),
        remembered: [[...deps.wokenStalls()], [...deps.wokenSignals?.() ?? []]],
        quiet: deps.quiet?.(),
        holds: [CARD, 8, 404].map(card => deps.windowHolds?.(card)),
        queues: deps.heldQueues,
        events,
      }
    })
  }

  it('the watch reads the bus, the stalls, the signals and the holds, and records a wake, as the real one does', () => {
    vi.stubEnv(MACHINE_DIR_VARIABLE, scratch())
    const real = watchedBy(productionDeps)
    const fake = watchedBy(fakeModule.watchDepsOnFakeStore(FAKE_WATCH, { watch: watchModule, store: watchStore, holds: cardHold, holdsReadBy, cardReadsOf, prsOfCard, prs: windowPrs, heartbeat: windowHeartbeat, lastProcessBeatsOn, ownerAnswersOfWaits, requestActor, quiet: () => machineQuiet(machineDir(process.env)), env: process.env }))
    expect(fake).toEqual(real)
    expect(real.at(-1)).toMatchObject({ windowPrs: [40], heads: [[HEAD, OTHER_HEAD], [HEAD]], holds: [true, true, false], stuck: [{ pr: 40 }], signals: [expect.anything(), expect.anything()] })
    expect(real.map(answer => (answer as { stalls: { cardId: number }[] }).stalls.map(stall => stall.cardId))).toEqual([[], [], [], [], [], [8], [8], []])
  })

  it('the watch bus reads the activity of a bus file and the board timer as the real one does', () => {
    const file = path.join(scratch(), 'bus.db')
    const db = openBus(file)
    seedMixedLog({ append: each => appendEvent(db, each) } as Subject)
    recordBoardBeat(db, at(3))
    const read = (bus: Pick<typeof FAKE_WATCH, 'BOARD_STALE_TICKS' | 'BOARD_TIMER_PERIOD_MS' | 'lastBoardBeat' | 'portAt' | 'eventsSince' | 'lastPer' | 'BY_CARD' | 'BY_PR'>): unknown => [
      [bus.BOARD_STALE_TICKS, bus.BOARD_TIMER_PERIOD_MS, bus.lastBoardBeat(db)],
      [file, `${file}.absent`].map(each => bus.portAt(each)<unknown>('absent', reading => bus.eventsSince(reading, NOW))),
      bus.lastPer(db, bus.BY_CARD, { withCard: true }).map(row => row.id),
      bus.lastPer(db, bus.BY_PR, { types: [GATE_RUN, CARD_PULSE, CARD_STARTED] }).filter(row => row.pr !== null).map(row => row.id),
    ]
    const real = read(WINDOW_SESSION_BUS as unknown as typeof FAKE_WATCH)
    expect(read(FAKE_WATCH)).toEqual(real)
    expect(real).toEqual([[3, 10_000, at(3)], [{ events: 5, cards: 3 }, 'absent'], [2, 4, 7], [3, 7]])
    db.close()
  })

  it('the window and the role bus read the process beats under a prefix as the real ones do', () => {
    const db = openBus(':memory:')
    for (const name of ['miko:8', 'bus:merge', 'miko:7'])
      recordProcessHeartbeatOn(SESSION_BUS, db, NOW, name)
    const read = (bus: Pick<RolePort, 'processBeats'>): string[][] => ['miko:', 'bus:', 'mik%', ''].map(prefix => bus.processBeats(db, prefix).map(beat => beat.process).sort())
    const real = read(WINDOW_SESSION_BUS)
    expect(read(ROLE_BUS)).toEqual(real)
    expect(read(FAKE_WATCH)).toEqual(real)
    expect(read(fakeModule.roleBusOnFakeStore(Rejection, { folds: [] } as unknown as Parameters<typeof fakeModule.roleBusOnFakeStore>[1]))).toEqual(real)
    expect(real).toEqual([['miko:7', 'miko:8'], ['bus:merge'], [], ['bus:merge', 'miko:7', 'miko:8']])
    db.close()
  })

  it('the starter ports cut a tree, set the environment of a session and prepare its tree as the real ones do', () => {
    const root = scratch()
    const installed = path.join(root, 'installed')
    const busPath = path.join(root, 'bus.db')
    const cuts = path.join(root, 'cuts.jsonl')
    mkdirSync(installed)
    writeFileSync(path.join(installed, 'package.json'), JSON.stringify({ type: 'module', scripts: { 'task:start': 'node --import tsx scripts/cli/task-start-root.ts' } }))
    const entry = builtEntryOf(installed, 'task:start')
    mkdirSync(path.dirname(entry), { recursive: true })
    const marks = [WINDOW_VARIABLE, LOOP_PID_VARIABLE, EXIT_REQUEST_VARIABLE]
    writeFileSync(entry, `import { appendFileSync } from 'node:fs'\nappendFileSync(${JSON.stringify(cuts)}, JSON.stringify({ args: process.argv.slice(2), marks: ${JSON.stringify(marks)}.map(mark => process.env[mark]) }) + '\\n')\n`)
    const env: NodeJS.ProcessEnv = { PATH: process.env.PATH, [WORKTREE_HOME_VARIABLE]: path.join(root, 'trees'), ...Object.fromEntries(marks.map(mark => [mark, 'a window'])) }
    const bodyOf = (id: number): string | null => id === CARD ? CARD_LINE : null
    const header = 'card {{card}} on {{branch}}'
    const said = vi.spyOn(console, 'error').mockImplementation(() => {})
    const prepared: string[] = []
    const prepare = (tree: string): void => {
      prepared.push(tree)
      throw new Error('ERR_PNPM_OUTDATED_LOCKFILE')
    }
    const parsed = readBodyCard(CARD_LINE)
    if (parsed.kind !== 'card')
      throw new Error(parsed.reason)
    const shiftTask: ShiftTask = { file: '', number: String(CARD), id: String(CARD), card: parsed.card, branch: 'feat/a-card', touches: ['src/a.ts'], body: 'Change a.', continue: 'stop' }
    const places = { worktree: '/trees/mc-7', report: '/reports/7.md', gate: { prepush: ['pnpm lint'] } } as unknown as Parameters<StarterPorts['prompt']>[1]
    const started = (ports: StarterPorts, name: string): unknown => {
      const tree = path.join(root, 'locked')
      mkdirSync(path.join(tree, 'node_modules'), { recursive: true })
      writeFileSync(path.join(tree, 'pnpm-lock.yaml'), 'lockfileVersion: 9.0\n')
      const log = path.join(root, name, 'log-7.txt')
      ports.spawnDetached({ command: 'true', args: [], cwd: tree, env: { PATH: process.env.PATH }, input: '', log })
      return { cut: ports.cut(shiftTask), envs: [CARD, 404].map(card => ports.envOf(card)), prompt: ports.prompt(shiftTask, places), logged: existsSync(log), prepared: prepared.splice(0), said: said.mock.calls.splice(0) }
    }
    const real = started(realStarterPorts(claudeClient, root, env, header, () => 'u', bodyOf, () => [], installed, busPath, prepare), 'real')
    const fake = started(fakeModule.starterPortsOnFakeStore({
      client: claudeClient,
      bodyOf,
      header: { text: header, render: renderPrompt },
      session: { repo: root, env, originEnv: HTTPS_ORIGIN_ENV, sizeIn: cardSizeIn, overlay: cardSessionOverlay, sessionEnv, heartbeatEnv },
      spawn: { prepare, ready: readyForSession, detached: spawnDetached },
      cut: { env, busPath, windowMarks: marks, taskStart: (args, cutEnv) => execFileSync(process.execPath, [entry, ...args.filter(arg => arg !== '--silent' && arg !== 'task:start')], { cwd: root, env: cutEnv, encoding: 'utf8' }) },
    }), 'fake')
    expect(fake).toEqual(real)
    const [realCut, fakeCut] = readFileSync(cuts, 'utf8').trim().split('\n').map(line => JSON.parse(line) as unknown)
    expect(fakeCut).toEqual(realCut)
    expect(realCut).toEqual({ args: ['feat/a-card', '--card', CARD_LINE], marks: ['', '', ''] })
    expect(real).toMatchObject({ prompt: expect.stringContaining(`card ${CARD_LINE} on feat/a-card`), logged: true, prepared: [path.join(root, 'locked')], said: [[expect.stringContaining('ERR_PNPM_OUTDATED_LOCKFILE')]] })
  })
})

describe('the tree, report, admission, status and supervisor parts of the fake answer as the real ones', () => {
  const CARD = 7
  const OTHER_CARD = 8
  const NO_CARD = 404
  const LATER = at(10)
  const portAt = fakeModule.readOnlyPortOnFakeStore(existsSync, FAKE_CONTRACT.openReadOnly)
  const roots: string[] = []

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(NOW))
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    for (const root of roots.splice(0))
      rmSync(root, { recursive: true, force: true })
  })

  function scratch(): string {
    const root = mkdtempSync(path.join(tmpdir(), 'bus-fake-trees-'))
    roots.push(root)
    return root
  }

  function written(file: string, text: string, ts: string = LATER): string {
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, text)
    utimesSync(file, new Date(ts), new Date(ts))
    return file
  }

  it('a card keeps the old tree its own bus started and takes the tree of the bus otherwise, as the real one does', () => {
    const root = scratch()
    const oldHome = path.join(root, 'old', 'worktrees')
    const oldBus = path.join(root, 'old', 'bus.db')
    const thisBus = path.join(root, 'this', 'bus.db')
    const absentBus = path.join(root, 'absent', 'bus.db')
    const oldTreeOf = (card: number): string => path.join(oldHome, `mc-${card}`)
    for (const card of [CARD, OTHER_CARD])
      mkdirSync(oldTreeOf(card), { recursive: true })
    mkdirSync(path.dirname(thisBus), { recursive: true })
    const db = openBus(thisBus)
    const started = (cardId: number, worktree: string, dedupeKey: string): boolean => appendEvent(db, event({ type: CARD_STARTED, dedupeKey, cardId, payload: { worktree } }))
    started(CARD, '/elsewhere', 'first start')
    started(CARD, oldTreeOf(CARD), 'last start')
    started(OTHER_CARD, oldTreeOf(OTHER_CARD), 'first start of the other')
    started(OTHER_CARD, '/elsewhere', 'last start of the other')
    db.close()
    const asked: readonly [NodeJS.ProcessEnv, string, number, string][] = [
      [{ [WORKTREE_HOME_VARIABLE]: '/homes/trees' }, thisBus, CARD, `/homes/trees/mc-${CARD}`],
      [{}, oldBus, OTHER_CARD, oldTreeOf(OTHER_CARD)],
      [{}, thisBus, CARD, oldTreeOf(CARD)],
      [{}, thisBus, OTHER_CARD, path.join(busWorktreeHome(thisBus), String(OTHER_CARD))],
      [{}, absentBus, CARD, path.join(busWorktreeHome(absentBus), String(CARD))],
      [{}, thisBus, NO_CARD, path.join(busWorktreeHome(thisBus), String(NO_CARD))],
    ]
    const fakeTree = fakeModule.cardTreeOnFakeStore(Rejection, { oldHome, exists: existsSync, portAt })
    const real = asked.map(([env, busPath, card]) => cardTree(env, busPath, String(card), oldHome))
    expect(asked.map(([env, busPath, card]) => fakeTree(env, busPath, String(card)))).toEqual(real)
    expect(real).toEqual(asked.map(([, , , tree]) => tree))
  })

  it('the ladder names a tree that is there and no other, as the real one does', () => {
    const root = scratch()
    const env = { [WORKTREE_HOME_VARIABLE]: path.join(root, 'trees') }
    const busPath = path.join(root, 'bus.db')
    const there = path.join(root, 'trees', `mc-${CARD}`)
    mkdirSync(there, { recursive: true })
    const treesOf = (tree: ReturnType<typeof handoffLadderSteps>['tree']): (string | null)[] => [CARD, OTHER_CARD].map(id => tree({ card: { id } } as ShiftTask))
    const real = treesOf(handoffLadderSteps(root, root, env, busPath).tree)
    expect(treesOf(fakeModule.ladderTreeOnFakeStore(existsSync, env, busPath))).toEqual(real)
    expect(real).toEqual([there, null])
  })

  it('the ladder writes the tasks file once into the handoff directory of the repository and refuses another one, as the real one does', () => {
    const root = scratch()
    const repo = path.join(root, 'repo')
    mkdirSync(repo)
    const readIfThere = (file: string): string | null => existsSync(file) ? readFileSync(file, 'utf8') : null
    const fake = fakeModule.ladderHandoffOnFakeStore({
      variable: HANDOFF_DIR_VARIABLE,
      dirOf: handoffDirOf,
      briefPathOf,
      tasksFilePathOf,
      tasksFileText,
      read: readIfThere,
      write: (file, text) => {
        mkdirSync(path.dirname(file), { recursive: true })
        writeFileSync(file, text)
      },
    })
    const card = { id: CARD, name: 'a-card' } as ShiftTask['card']
    const task = { card, touches: [] } as unknown as ShiftTask
    const written = (ladder: fakeModule.LadderHandoffOnFakeStore, named: NodeJS.ProcessEnv): unknown => {
      const home = path.join(root, 'home')
      const env = ladder.repoHandoffEnv(named, repo, home)
      const steps = ladder.repoLadderSteps(repo, env, path.join(root, 'bus.db'), home)
      const file = steps.tasksFile(task)
      const text = readIfThere(file)
      const again = steps.tasksFile(task)
      writeFileSync(file, 'another tasks file')
      const refused = answerOf(() => steps.tasksFile(task))
      rmSync(file)
      return { env, brief: steps.brief(task), file, text, again, refused }
    }
    for (const named of [{}, { [HANDOFF_DIR_VARIABLE]: path.join(root, 'named') }]) {
      const real = written({ repoHandoffEnv, repoLadderSteps }, named)
      expect(written(fake, named)).toEqual(real)
      expect(real).toMatchObject({ text: expect.stringContaining(`brief-${CARD}-a-card.md`), refused: { message: expect.stringContaining('holds another tasks file') } })
    }
  })

  it('the handoff reads the merges of the day and opens its question once, and says why it cannot, as the real one does', () => {
    const requests = fakeModule.windowRequestBusOnFakeStore(Rejection, { contract: FAKE_CONTRACT, cardBusOf: cardBusOnTheFake, launch: FAKE_LAUNCH })
    const fake = fakeModule.handoffReadingsOnFakeStore({ exists: existsSync, bus: fakeModule.windowSessionBusOnFakeStore(DatabaseSync, Rejection), requests, countOf: windowOf, ask: openWindowQuestion, errorLine })
    const read = (readings: fakeModule.HandoffReadingsOnFakeStore): unknown => {
      const root = scratch()
      const [file, absent, directory] = ['bus.db', 'absent.db', 'directory.db'].map(name => path.join(root, name)) as [string, string, string]
      mkdirSync(directory)
      const db = openBus(file)
      const merged = (dedupeKey: string, cardId: number | null, minute: number, fields: Partial<BusEvent> = {}): boolean => appendEvent(db, event({ type: MERGE_DONE, dedupeKey, cardId, ts: at(minute), ...fields }))
      merged('before the day', 1, -5)
      const update = onPr('update', OTHER_CARD, 41)
      queueModule.queueTask(db, at(1), update)
      appendEvent(db, event({ type: NODE_DETECTED, dedupeKey: `${NODE_DETECTED}:update:${keyOf(update)}`, actor: 'worker:update:s1', payload: { key: keyOf(update), via: 'event', event_id: 1, outcome: 'queued' } }))
      appendEvent(db, event({ type: UPDATE_DONE, dedupeKey: 'updated', cardId: OTHER_CARD, pr: 41, head: HEAD }))
      merged('of the other', OTHER_CARD, 2)
      merged('of the card', CARD, 3)
      merged('again', CARD, 4, { pr: 40 })
      merged('of no card', null, 5)
      const day = readings.busMerged(file, NOW)
      const asked = ['which path?', 'which path?', 'which name?'].map((question, minute) => readings.busOpenQuestion(file, 'session-1', new Date(at(10 + minute)), question))
      const unread = [absent, directory].flatMap(where => [readings.busMerged(where, NOW), readings.busOpenQuestion(where, 'session-1', new Date(NOW), 'which path?')])
      const withoutChance = (value: unknown): unknown => JSON.parse(JSON.stringify(value).replaceAll(root, 'ROOT').replaceAll(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, 'UUID')) as unknown
      const result = { day, asked, unread: unread.map(withoutChance), events: withoutChance(storedEvents(db)) }
      db.close()
      return result
    }
    const real = read({ busMerged, busOpenQuestion })
    expect(read(fake)).toEqual(real)
    expect(real).toMatchObject({
      day: { kind: 'read', cards: [CARD, OTHER_CARD].sort((a, b) => a - b), merges: 0, updates: 1 },
      asked: [{ kind: 'read', id: 'Q1' }, { kind: 'read', id: 'Q1' }, { kind: 'read', id: 'Q2' }],
      unread: [{ why: 'no bus at ROOT/absent.db' }, { why: 'no bus at ROOT/absent.db' }, { why: expect.stringContaining('unreadable') }, { why: expect.stringContaining('unwritable') }],
    })
  })

  const REPORTS: fakeModule.FakeLaunchReports = { reportPath, treeFile: readTreeFile }
  const START = { cardId: CARD, ts: at(5) }
  const BRIEF_REPORT = `report-${CARD}-brief.md`
  const savedIn = (dir: string): string => reportPath(dir, String(CARD))
  const startedIn = (worktree: string, base = HEAD): StartedCard => ({ session: 'no-such-session', worktree, branch: 'feat/card-7', base, pid: 1, pgid: 1, contour: 'cheap' })

  it('a report counts for the session that wrote it, as the real reader counts it', () => {
    const fakeSince = fakeModule.reportSinceOnFakeStore(REPORTS)
    const places: readonly [string, (dir: string) => unknown, string | null][] = [
      ['no report', () => null, null],
      ['a report of an earlier session', dir => written(savedIn(dir), 'old', NOW), null],
      ['a report of this session', dir => written(savedIn(dir), 'new'), 'new'],
      ['a brief alone', dir => written(path.join(dir, BRIEF_REPORT), 'brief'), null],
      ['an old report beside a new brief', dir => [written(savedIn(dir), 'old', NOW), written(path.join(dir, BRIEF_REPORT), 'brief')], 'old'],
    ]
    for (const [name, lay, answered] of places) {
      const dir = scratch()
      lay(dir)
      expect([reportSince(dir)(START), fakeSince(dir)(START)], name).toEqual([answered, answered])
    }
  })

  it('a report is collected from the tree, and a missing one is named, as the real collector does', () => {
    const fakeCollector = fakeModule.reportCollectorOnFakeStore({ ...REPORTS, collect: (worktree, saved) => collectReport(FAKE_LAUNCH, worktree, saved), missing: missingReportDetail, exitCode: recordedExitCode })
    const places: readonly [string, (tree: string, dir: string) => unknown, { detail: unknown, saved: string | null }][] = [
      ['a report in the tree', tree => written(treeReportPath(tree), 'the report'), { detail: null, saved: 'the report' }],
      ['nothing anywhere', () => null, { detail: expect.stringContaining('no exit code was recorded'), saved: null }],
      ['nothing but an exit code', (_tree, dir) => written(exitCodePath(dir, String(CARD)), '3\n'), { detail: expect.stringContaining('exited with code 3'), saved: null }],
      ['a report saved by this session', (_tree, dir) => written(savedIn(dir), 'saved'), { detail: null, saved: 'saved' }],
      ['a report saved before this session', (_tree, dir) => written(savedIn(dir), 'saved', NOW), { detail: expect.stringContaining('no report was written there'), saved: 'saved' }],
      ['an empty report beside a saved one', (tree, dir) => [written(treeReportPath(tree), ' '), written(savedIn(dir), 'saved')], { detail: expect.stringContaining('the file is empty'), saved: 'saved' }],
    ]
    const collectedBy = (collector: typeof reportCollector, lay: (tree: string, dir: string) => unknown): unknown => {
      const root = scratch()
      const [tree, dir] = [path.join(root, 'tree'), path.join(root, 'launch')]
      mkdirSync(tree)
      mkdirSync(dir)
      lay(tree, dir)
      const detail = collector(dir)(startedIn(tree), START)
      return { detail: detail?.replaceAll(root, '') ?? null, saved: readTreeFile(savedIn(dir))?.content ?? null, left: existsSync(treeReportPath(tree)) }
    }
    for (const [name, lay, answered] of places) {
      const real = collectedBy(reportCollector, lay)
      expect(collectedBy(fakeCollector, lay), name).toEqual(real)
      expect(real, name).toEqual({ ...answered, left: false })
    }
  })

  it('a handoff is built from the diff, the body and the report as the real one builds it', () => {
    const root = scratch()
    const tree = path.join(root, 'tree')
    const git = (...args: string[]): string => execFileSync('git', ['-C', tree, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' })
    mkdirSync(tree)
    git('init', '-q', '-b', 'main')
    written(path.join(tree, 'a.txt'), 'one\n')
    git('add', '.')
    git('commit', '-q', '-m', 'init')
    const base = git('rev-parse', 'HEAD').trim()
    written(path.join(tree, 'a.txt'), 'one\ntwo\n')
    const fakeBuilder = fakeModule.handoffBuilderOnFakeStore({
      ...REPORTS,
      built: builtHandoff,
      write: (file, text) => void written(file, text),
      changedPaths: gitChangedPaths,
      diff: (worktree, from) => processGit.read(worktree, ['diff', from]),
      lastSteps: (worktree, session) => clientLastSteps(process.env, worktree, session),
    })
    const cases: readonly [StartedCard, string | null, string | null, string][] = [
      [startedIn(tree, base), 'what the session wrote', 'Make it.', 'what the session wrote'],
      [startedIn(tree, base), null, null, 'a.txt'],
      [startedIn(path.join(root, 'no-tree')), null, 'Make it.', 'the tree diff cannot be read'],
    ]
    const builtBy = (builder: typeof handoffBuilder): (string | undefined)[] => cases.map(([card, saved, cardBody]) => {
      const dir = path.join(scratch(), 'launch')
      if (saved !== null)
        written(savedIn(dir), saved)
      builder(dir)(card, START, cardBody)
      return readTreeFile(savedIn(dir))?.content
    })
    const real = builtBy(handoffBuilder)
    expect(builtBy(fakeBuilder)).toEqual(real)
    expect(real).toEqual(cases.map(([, , , held]) => expect.stringContaining(held)))
  })

  it('the starter reads the part of a report its session wrote and puts the decisions of the card in the prompt, as the real one does', () => {
    const root = scratch()
    const header = '{{card}}'
    const parsed = readBodyCard(`#${CARD} a-card [implement/construct/S/cheap/auto] · depends — · blocks —`)
    if (parsed.kind !== 'card')
      throw new Error(parsed.reason)
    const shiftTask: ShiftTask = { file: '', number: String(CARD), id: String(CARD), card: parsed.card, branch: 'feat/a-card', touches: ['src/a.ts'], body: 'Change a.', continue: 'stop' }
    const places = { worktree: '/trees/mc-7', report: '/reports/7.md', gate: { prepush: ['pnpm lint'] } } as unknown as Parameters<StarterPorts['prompt']>[1]
    const own = written(path.join(root, 'own.md'), 'what the session wrote')
    const built = written(path.join(root, 'built.md'), builtHandoff({ cardId: CARD, session: 's-7', report: 'what the session wrote', diff: 'a.txt', body: null, steps: null }))
    const read = (ports: StarterPorts): { prompt: string, reports: (string | null)[] } => ({ prompt: ports.prompt(shiftTask, places), reports: [own, built, path.join(root, 'absent.md')].map(file => ports.readReport(file)) })
    const prompts = [['D-5: do it so'], []].map((decided) => {
      const real = read(realStarterPorts(claudeClient, root, {}, header, () => 'u', () => null, () => [], null, path.join(root, 'bus.db'), () => {}, undefined, () => decided))
      const fake = read(fakeModule.starterPortsOnFakeStore({ client: claudeClient, header: { text: header, render: renderPrompt, decided: of => withCardDecisions(of, decided) }, report: { treeFile: readTreeFile, written: sessionWrittenPart } }))
      expect(fake).toEqual(real)
      expect(real.reports).toEqual(['what the session wrote', sessionWrittenPart(readFileSync(built, 'utf8')), null])
      return real.prompt
    })
    expect(prompts).toEqual([expect.stringContaining('D-5: do it so'), expect.not.stringContaining(CARD_DECISIONS_HEADING)])
  })

  it('the starter carries the transcript of an ended session into the next tree once, as the real one does', () => {
    const session = '1a2b3c4d-5e6f-4a1b-8c2d-3e4f5a6b7c8d'
    const [ended, next] = ['/trees/mc-7', '/trees/mc-8']
    const carriedBy = (portsOf: (home: string, env: NodeJS.ProcessEnv) => StarterPorts): unknown => {
      const home = scratch()
      const { carry } = portsOf(home, { CLAUDE_CONFIG_DIR: home })
      const absent = carry!(session, ended, next)
      written(transcriptFile(home, ended, session)!, 'the ended conversation\n')
      const answers = [absent, carry!(session, ended, next), carry!(session, ended, next)]
      return { answers, text: readTreeFile(transcriptFile(home, next, session)!)?.content ?? null }
    }
    const real = carriedBy((home, env) => realStarterPorts(claudeClient, home, env, '', () => 'u'))
    expect(carriedBy((_home, env) => fakeModule.starterPortsOnFakeStore({ client: claudeClient, carry: (...asked) => carryTranscript(env, ...asked) }))).toEqual(real)
    expect(real).toEqual({ answers: [false, true, false], text: 'the ended conversation\n' })
  })

  it('the admission in force is read from the bus as the real one reads it', () => {
    const file = path.join(scratch(), 'bus.db')
    const cards = [CARD, OTHER_CARD, NO_CARD]
    const fakeIn = fakeModule.admissionInOnFakeStore(Rejection, cardBusOnTheFake)
    const fakeAt = fakeModule.busAdmissionOnFakeStore(portAt, fakeIn)
    const admitted = (cardId: number, text: string, dedupeKey: string): BusEvent => event({ type: CARD_ADMITTED, dedupeKey, cardId, payload: { text, textSha: textSha(text), bodySha: textSha(text), admission: dedupeKey } })
    const atThePath = (): unknown[] => {
      const real = cards.map(card => busAdmission(file)(card))
      expect(cards.map(card => fakeAt(file)(card))).toEqual(real)
      return real
    }
    expect(atThePath()).toEqual([null, null, null])
    const db = openComposedBus(file)
    const steps = [admitted(CARD, 'first', 'admission-1'), admitted(CARD, 'second', 'admission-2'), event({ type: CARD_ADMITTED, dedupeKey: 'no body', cardId: OTHER_CARD, payload: { lane: 'lane-a' } })]
    const answers = steps.map((step) => {
      appendEvent(db, step)
      reduce(db, 'pending', busProjections())
      const real = cards.map(card => admissionIn(db, card))
      expect(cards.map(card => fakeIn(db, card))).toEqual(real)
      expect(atThePath()).toEqual(real)
      return real
    })
    db.close()
    expect(answers.at(-1)).toEqual([expect.objectContaining({ admission: 'admission-2' }), null, null])
  })

  it('a withdrawal of the legacy launches writes and says what the real one does', () => {
    const launch = (cardId: number): QueuedTask => ({ queue: 'launch', cardId, generation: `admission-${cardId}` })
    const withdrawnBy = (run: typeof runWithdrawLegacy): unknown => {
      const said: string[] = []
      vi.spyOn(console, 'log').mockImplementation(line => void said.push(String(line)))
      const file = path.join(scratch(), 'bus.db')
      const db = openBus(file)
      for (const of of [launch(CARD), launch(OTHER_CARD), onPr('review', 9, 40)])
        queueModule.queueTask(db, NOW, of)
      for (let failure = 1; failure <= fakeModule.FAILURES_TO_STOP; failure += 1)
        leaseModule.failTask(db, CARDS, at(failure), leaseModule.leaseQueued(db, at(failure), keyOf(launch(OTHER_CARD)), ACTOR)!, { reason: 'fault', withdraw: false }, SILENT_MS)
      const codes = [run(file, () => new Date(LATER)), run(file, () => new Date(LATER))]
      const answer = { codes, said, events: storedEvents(db), tasks: db.prepare('SELECT task_key, state, lease_gen FROM tasks ORDER BY id').all() }
      db.close()
      return answer
    }
    const real = withdrawnBy(runWithdrawLegacy)
    expect(withdrawnBy(fakeModule.runWithdrawLegacyOnFakeStore({ open: FAKE_TASK_BUS.openBus, withdraw: (db, ts) => withdrawLegacyLaunchTasks(FAKE_LAUNCH, db, ts), reason: LEGACY_REASON }))).toEqual(real)
    expect(real).toMatchObject({ codes: [0, 0], said: [expect.stringContaining('launch:7'), expect.stringContaining('launch:8'), expect.stringContaining('2 withdrawn'), expect.stringContaining('0 withdrawn')], tasks: [{ state: 'withdrawn' }, { state: 'withdrawn' }, { state: 'queued' }] })
  })

  it('the step statuses are posted, refused and recorded through the status bus as through the real one', () => {
    const CREATED = 201
    const GONE = 422
    const DOWN = 500
    const cardOf = (pr: number): number => pr === 40 ? CARD : OTHER_CARD
    const observed = (pr: number, head: string): BusEvent => event({ type: PR_OBSERVED, dedupeKey: `seen ${pr}`, actor: 'netwatch', pr, cardId: cardOf(pr), head, payload: { base: 'main', head, mergeable: 'clean', ci: 'green', auto_merge: false, draft: false } })
    const review = onPr('review', CARD, 40)
    const passed = (dedupeKey: string): BusEvent => event({ type: REVIEW_RECORDED, dedupeKey, pr: 40, cardId: CARD, head: HEAD, payload: { head: HEAD, verdict: 'pass' } })
    const stopped = (pr: number, head: string): BusEvent => event({ type: CARD_STOPPED, dedupeKey: `stopped ${pr}`, pr, cardId: cardOf(pr), head, payload: { reason: 'fault' } })
    const steps: readonly [(db: DatabaseSync) => unknown, boolean][] = [
      [() => null, false],
      [db => [observed(40, HEAD), observed(41, OTHER_HEAD)].map(each => appendEvent(db, each)), false],
      [db => [queueModule.queueTask(db, at(1), review), leaseModule.leaseQueued(db, at(1), keyOf(review), ACTOR)], false],
      [db => appendEvent(db, passed('passed')), false],
      [db => appendEvent(db, passed('passed again')), false],
      [db => appendEvent(db, stopped(41, OTHER_HEAD)), false],
      [db => appendEvent(db, stopped(40, HEAD)), true],
      [() => null, false],
    ]
    const postedThrough = (bus: ReturnType<typeof fakeModule.statusBusOnFakeStore>): { answers: unknown[], posts: unknown[], events: unknown[], cursor: unknown } => {
      const db = openComposedBus(':memory:')
      const posts: unknown[] = []
      const answers = steps.map(([step, down], minute) => {
        step(db)
        reduce(db, 'pending', busProjections())
        return answerOf(() => setStepStatuses(bus, db, (endpoint, fields) => {
          posts.push([endpoint, fields])
          return { status: down ? DOWN : endpoint.endsWith(OTHER_HEAD) ? GONE : CREATED }
        }, () => new Date(at(minute))))
      })
      const result = { answers, posts, events: storedEvents(db), cursor: db.prepare(`SELECT event_id FROM ${NODE_CURSORS} WHERE kind = ?`).get(STATUS_CURSOR) }
      db.close()
      return result
    }
    const real = postedThrough(STATUS_BUS)
    expect(postedThrough(fakeModule.statusBusOnFakeStore(Rejection))).toEqual(real)
    expect(real.answers).toEqual([
      [],
      [],
      [expect.objectContaining({ step: 'review' })],
      [expect.objectContaining({ step: 'review pass' })],
      [],
      [expect.objectContaining({ pr: 41, refused: GONE })],
      expect.objectContaining({ message: expect.stringContaining(String(DOWN)) }),
      [expect.objectContaining({ pr: 40, step: 'stopped' })],
    ])
    for (const type of [PR_STATUS_SET, PR_STATUS_REFUSED])
      expect(real.events).toContainEqual(expect.objectContaining({ type }))
  })

  it('the supervisor bus counts, names and tells a lock as the real one does', () => {
    const fake = fakeModule.supervisorDbOnFakeStore(DatabaseSync, Rejection, fakeModule.eventsStampOnFakeStore(Rejection, { read: () => null, write: () => {} }))
    const db = openComposedBus(':memory:')
    const errors = [new Error('database is locked'), new Error('no such table: events'), 'database is locked', null]
    const read = (bus: Pick<typeof fake, 'lastEventId' | 'lastIdOfEither' | 'reducedThrough' | 'isLocked' | 'lockedText' | 'reviewProcess' | 'ownerAnswerLift'>): unknown => [
      [bus.lastEventId(db), bus.reducedThrough(db)],
      [[MERGE_DONE], [CARD_PULSE, MERGE_DONE], [CARD_CLOSED]].map(types => bus.lastIdOfEither(db, types)),
      errors.map(error => bus.isLocked(error)),
      [bus.lockedText, bus.reviewProcess, bus.ownerAnswerLift],
    ]
    const steps: readonly (() => unknown)[] = [
      () => null,
      () => appendEvent(db, event({ type: MERGE_DONE, dedupeKey: 'merged', cardId: CARD, pr: 40 })),
      () => appendEvent(db, event({ type: CARD_PULSE, dedupeKey: 'legacy', legacy: true, actor: null, ts: null })),
      () => reduce(db, 'pending', busProjections()),
    ]
    const answers = steps.map((step) => {
      step()
      const real = read(SUPERVISOR_BUS)
      expect(read(fake)).toEqual(real)
      return real
    })
    db.close()
    expect(answers.at(-1)).toEqual([[3, 3], [1, 2, 0], [true, false, false, false], ['database is locked', nodeProcess('review'), { on: ['owner-answer'] }]])
  })
})

describe('the wiring the tests of root names group 11 build on the fake answers as the roots do', () => {
  const CARD = 7
  const START = { cardId: CARD, ts: at(5) }
  const START_MS = Date.parse(NOW)
  const roots: string[] = []
  const benches: ReturnType<typeof mergeBench>[] = []

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(NOW))
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    for (const made of benches.splice(0))
      made.close()
    for (const root of roots.splice(0))
      rmSync(root, { recursive: true, force: true })
  })

  function scratch(): string {
    const root = mkdtempSync(path.join(tmpdir(), 'bus-fake-roots-'))
    roots.push(root)
    return root
  }

  function written(file: string, text: string, ts: string = at(10)): string {
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, text)
    utimesSync(file, new Date(ts), new Date(ts))
    return file
  }

  function benchOfEveryNode(): ReturnType<typeof mergeBench> {
    const bench = mergeBench()
    benches.push(bench)
    const ts = (): string => bench.clock.now().toISOString()
    const admitted = (cardId: number): boolean => {
      const text = `card: #${cardId} card-${cardId} [implement/netwatch/S/cheap/auto] · depends — · blocks —\nbranch: feat/card-${cardId}\ntouches: scripts/${cardId}.ts\ncontinue: stop\nwho: shift\n\nMove it.\n`
      return appendEvent(bench.db, event({ ts: ts(), type: CARD_ADMITTED, actor: 'policy', dedupeKey: `${CARD_ADMITTED}:${cardId}`, cardId, payload: { lane: `lane-${cardId}`, decision: 'auto', contour: 'cheap', depends: [], admission: `admission-${cardId}`, text, textSha: textSha(text), bodySha: textSha(text).slice(0, 12) } }))
    }
    const said = (type: string, cardId: number, payload: Record<string, unknown>): boolean => appendEvent(bench.db, event({ ts: ts(), type, actor: 'worker:fixture:roots', dedupeKey: `${type}:${cardId}`, cardId, payload }))
    for (const cardId of [1, 2, 3, 4, 5, 141, 142, 143, 144, 145, 146])
      admitted(cardId)
    for (const cardId of [2, 3, 141, 142, 143, 144])
      said(CARD_STARTED, cardId, { session: `s-${cardId}`, worktree: `/trees/${cardId}`, branch: `feat/card-${cardId}`, ...(cardId === 2 ? {} : { pid: 4242 }) })
    said(CARD_STOPPED, 3, { reason: QUESTION_OWNER, detail: 'may it?' })
    openBusWait(bench.db, [], ts(), 'worker:fixture:roots', { need: 'decision', text: 'may it?', card: 3 })
    said(CARD_DEFERRED, 4, { reason: 'later' })
    said(CARD_STOPPED, 5, { reason: 'question.agent', detail: 'an agent asks' })
    for (const cardId of [145, 146])
      said(CARD_CLOSED, cardId, { verification: 'run' })
    appendEvent(bench.db, event({ ts: ts(), type: CARD_ADMITTED, actor: 'policy', dedupeKey: `${CARD_ADMITTED}:145:revive`, cardId: 145, payload: { card: '#145', lane: 'lane-145', source: 'revive' } }))
    bench.gitHub.open({ number: 41, head: sha('a'), body: cardBody(41), ref: 'feat/card-141' })
    bench.gitHub.open({ number: 42, head: sha('b'), body: cardBody(42), ref: 'feat/card-142', required: 'failure', failed: ['lint'] })
    bench.gitHub.open({ number: 43, head: sha('c'), body: cardBody(43), ref: 'feat/card-143' })
    bench.gitHub.open({ number: 44, head: sha('d'), body: cardBody(44), ref: 'feat/card-144' })
    for (const pr of [45, 46])
      bench.gitHub.open({ number: pr, head: sha('e'), body: cardBody(pr), ref: `feat/card-${pr + 100}` })
    bench.tick()
    for (const pr of [43, 45, 46])
      bench.gitHub.close(pr, true)
    bench.tick()
    for (const pr of [43, 45, 46])
      cardVerified(bench.db, ts(), pr + 100, pr)
    cardVerified(bench.db, ts(), 144, 44)
    const review = reviewCandidates(bench.db, ts(), FAKE_RULES).find(each => each.cardId === 144)! as QueuedTask
    const reviewer = 'worker:review:roots'
    queueModule.queueTask(bench.db, ts(), review)
    const lease = leaseModule.leaseQueued(bench.db, ts(), keyOf(review), reviewer)!
    leaseModule.completeTask(bench.db, CARDS, ts(), lease, [event({ ts: ts(), type: REVIEW_RECORDED, actor: reviewer, dedupeKey: `${REVIEW_RECORDED}:144`, cardId: 144, pr: 44, head: lease.head, payload: { head: lease.head, verdict: 'pass', card_body: windowRequestBus().cardBodyShaOfCard(bench.db, 144), reviewer_session: 'roots', findings: [] } })])
    bench.gitHub.open({ ...bench.gitHub.pulls.get(44)!, review: 'success' })
    bench.tick()
    admitted(6)
    reduce(bench.db, 'pending', busProjections())
    return bench
  }

  const FAKE_SOURCES = fakeModule.namedQueueSourcesOnFake({
    noCardTree: noCardTreeSource(FAKE_QUEUES, prReadings),
    witness: witnessSource({ bus: fakeModule.witnessBusOnFakeStore(Rejection, FAKE_CONTRACT, FAKE_RULES), namesWitnesses: row => typeof row.text === 'string' && witnessesOf(row.text).length > 0 }),
    merge: mergeSource({ rules: FAKE_RULES, laterShards: fakeModule.FAKE_LATER_SHARDS }),
    downgradeParked: downgradeParkedSource(FAKE_QUEUES, prReadings),
    dueAgain: dueAgainSource(FAKE_QUEUES, prReadings, (db, ts) => [...mergeCandidates(db, ts, FAKE_RULES), ...updateCandidates(db, ts, FAKE_UPDATE)]),
    update: updateSource(FAKE_UPDATE),
    causeGone: causeGoneSource(FAKE_QUEUES, prReadings, (db, ts) => reviewsTheCardDecisionReopens(decisionReadsOnTheCard(db, ts), reviewCandidates(db, ts, FAKE_RULES), FAKE_QUEUES.keyOf, key => FAKE_UPDATE.bus.taskRow(db, key))),
    stopNoLongerHolds: stopNoLongerHoldsSource(FAKE_QUEUES, prReadings, stop => `(${fakeModule.FAKE_OWNER_QUESTION_ANSWERED}(${stop}.id) = 1)`, cardBusOnTheFake),
    settle: settleSource(FAKE_QUEUES, prReadings, cardBusOnTheFake),
    restart: restartSource(prReadings, FAKE_RULES),
    answer: answerSource(fakeModule.answerPartsOnFakeStore(Rejection, { cardsOf: cardBusOnTheFake, rules: FAKE_RULES, continued: withDecidedContinuations, pullsOfCard: prsOfCard, windowWho: WINDOW_WHO })),
    launch: launchSource(FAKE_LAUNCH),
  })

  it('the automaton, the queue sources and the cards each node selects are those of the composition', () => {
    expect(fakeModule.CARD_AUTOMATON_ON_FAKE).toEqual(cardAutomaton())
    const shapeOf = (named: readonly { node: string, source: object }[]): unknown => named.map(({ node, source }) => ({ node, queue: (source as { queue?: string }).queue ?? null, duties: Object.keys(source).sort() }))
    expect(shapeOf(FAKE_SOURCES)).toEqual(shapeOf(namedQueueSources()))
    const named = namedQueueSources()
    const nodeOfEach = (sources: readonly object[]): { node: string, source: object }[] => sources.map((source, index) => ({ node: named[index]!.node, source }))
    expect(shapeOf(nodeOfEach(queuePass().sources))).toEqual(shapeOf(named))
    expect(shapeOf(nodeOfEach(queueSources()))).toEqual(shapeOf(named))

    const bench = benchOfEveryNode()
    const holderReads = fakeModule.leaseHolderReadsOnFakeStore(Rejection)
    const fake = fakeModule.nodeCandidatesOnFakeStore(Rejection, {
      review: (db, ts) => reviewCandidates(db, ts, FAKE_RULES),
      merge: (db, ts) => mergeCandidates(db, ts, FAKE_RULES),
      close: (db, ts) => closeCandidates(db, ts, FAKE_RULES),
      unendedStarts: db => unendedStarts(holderReads, db),
    })(FAKE_SOURCES)
    composeBus(bench.db)
    const ts = bench.clock.now().toISOString()
    const selected = (nodes: ReturnType<typeof nodeCandidates>): unknown => nodes.map(({ node, selects }) => ({ node, cards: [...selects(bench.db, ts)].sort((a, b) => Number(a) - Number(b)) }))
    const real = selected(nodeCandidates()) as { node: string, cards: number[] }[]
    expect(selected(fake)).toEqual(real)
    const cardsOf = (node: string): number[] => [...new Set(real.filter(each => each.node === node).flatMap(each => each.cards))]
    expect(Object.fromEntries(['launch', 'review', 'merge', 'close', 'answer', 'supervisor', 'owner'].map(node => [node, cardsOf(node)]))).toEqual({
      launch: [6],
      review: [141, 144],
      merge: [144],
      close: [143, 145],
      answer: [5, 142],
      supervisor: [2],
      owner: [3, 4],
    })
  })

  it('the spool places, the review launch and the generation field are those of the roots', () => {
    const fakePlaces = fakeModule.gateRunSpoolPlacesOnFake(worktreeHome, GATE_RUN_SPOOL)
    const asked: readonly [NodeJS.ProcessEnv, string, string][] = [[{}, '/b/bus.db', '/code/repo'], [{ [WORKTREE_HOME_VARIABLE]: '/homes/trees' }, '/b/bus.db', '/code/repo']]
    expect(asked.map(each => fakePlaces(...each))).toEqual(asked.map(each => gateRunSpoolPlaces(...each)))
    const preflight = (): string[] => []
    expect(fakeModule.fakeReviewLaunch(FACTORY_WORKERS.review, SWITCH_FLAG, preflight)).toEqual(reviewLaunch(preflight))
    expect([undefined, '', 'g1'].map(fakeModule.generationFieldOnFake)).toEqual([undefined, '', 'g1'].map(queueModule.generationField))
  })

  it('the measures are taken, printed and refused as the real command does', () => {
    const root = scratch()
    const [file, other] = [path.join(root, 'bus.db'), path.join(root, 'other.db')]
    for (const [index, name] of [file, other].entries()) {
      const db = openBus(name)
      for (let minute = 1; minute <= 3 + index; minute += 1)
        appendEvent(db, event({ ts: at(minute), type: UPDATE_DONE, dedupeKey: `updated ${minute}`, actor: 'worker:update:s1', cardId: CARD, pr: 41, head: HEAD, payload: { pr: 41, from: HEAD, to: OTHER_HEAD } }))
      db.close()
    }
    const window = ['--from', NOW, '--to', at(60)]
    const asked: readonly string[][] = [[], ['--from', NOW], window, [...window, '--json'], [...window, '--bus', other, '--json']]
    const taken = (run: typeof runMeasures): unknown[] => asked.map((args) => {
      const lines: string[] = []
      return { code: run(args, file, line => lines.push(line)), lines }
    })
    const real = taken(runMeasures)
    expect(taken(fakeModule.measuresOnFakeStore(Rejection, { measures: measuresOn, measureLines, openReadOnly: FAKE_CONTRACT.openReadOnly }).runMeasures)).toEqual(real)
    expect(fakeModule.FAKE_MEASURES_USAGE).toBe(MEASURES_USAGE)
    expect(real.slice(0, 2)).toEqual([{ code: 2, lines: [MEASURES_USAGE] }, { code: 2, lines: [MEASURES_USAGE] }])
    expect(real[3]).not.toEqual(real[4])
  })

  it('the heartbeat bus records, renews and reads the beats, and the review says them, as the real one does', () => {
    const review = onPr('review', CARD, 40)
    const beaten = (bus: HeartbeatBus, reviewPulse: typeof busReviewPulse): unknown => {
      const file = path.join(scratch(), 'bus.db')
      const db = bus.openBus(file)
      queueModule.queueTask(db, NOW, review)
      const lease = leaseModule.leaseQueued(db, at(1), keyOf(review), 'worker:review:w1')!
      const beat = { card: CARD, pr: 40, head: HEAD, step: 'review', session: 's1', lease: { taskKey: lease.taskKey, leaseGen: lease.leaseGen } }
      recordHeartbeatOn(bus, db, at(2), { ...beat, lease: null }, () => ({}))
      recordHeartbeatOn(bus, db, at(3), beat, () => ({}))
      recordProcessHeartbeatOn(bus, db, at(3), 'bus:run')
      appendEvent(db, event({ ts: at(4), type: PROCESS_JUDGED, actor: 'policy', dedupeKey: 'judged', payload: { process: 'bus:run', last_beat: at(3) } }))
      const said: string[] = []
      reviewPulse(file, () => new Date(at(6)), line => said.push(line), () => ({}))(lease, 's1')
      const answer = {
        said,
        last: [CARD, 404].map(card => lastHeartbeatOn(bus, db, card)),
        beats: lastProcessBeatsOn(bus, db),
        silent: stillSilent(bus, db),
        tasks: db.prepare('SELECT task_key, lease_gen, lease_until FROM tasks').all(),
        events: storedEvents(db),
      }
      db.close()
      return answer
    }
    const fakeBus = fakeModule.heartbeatBusOnFakeStore(DatabaseSync, Rejection)
    const real = beaten(SESSION_BUS, busReviewPulse)
    expect(beaten(fakeBus, fakeModule.reviewPulseOnFakeStore(fakeBus, { pulseOn: busSessionPulseOn, lineOf: reviewWorkerModule.reviewBeatLine }) as typeof busReviewPulse)).toEqual(real)
    expect(real).toMatchObject({ said: [expect.any(String)], last: [expect.objectContaining({ session: 's1' }), null], silent: [{ process: 'bus:run', lastBeat: at(3) }] })
  })

  it('a node renews its leases by a timer exactly where the real one does', () => {
    const renews = (nodes: readonly { prototype: object }[]): boolean[] => nodes.map(node => (node.prototype as { renewsByTimer: () => boolean }).renewsByTimer())
    const real = renews([AnswerNode, MergeNode, UpdateNode, CloseNode, ReviewNode, LaunchNode])
    expect(renews([fakeModule.AnswerNodeOnFakeStore, fakeModule.MergeNodeOnFakeStore, fakeModule.UpdateNodeOnFakeStore, fakeModule.CloseNodeOnFakeStore, fakeModule.ReviewNodeOnFakeStore, fakeModule.LaunchNodeOnFakeStore])).toEqual(real)
    expect(real).toEqual([true, true, true, true, false, true])
  })

  it('the run lock is taken, refused and put to the owner as the real one is', () => {
    const fakeBus = fakeModule.runLockBusOnFakeStore(DatabaseSync, Rejection, fakeModule.eventsStampOnFakeStore(Rejection, { read: () => null, write: () => {} }), { dirOf: busDirOf, answersSignal: () => false })
    const NOBODY = 2 ** 30
    const unreadable = (): never => {
      throw new Error('spawnSync ps EPERM')
    }
    const locked = (hold: typeof holdRunLock): unknown => {
      const root = scratch()
      const file = path.join(root, 'bus.db')
      const db = openBus(file)
      const serving = (): RunningProcess[] => [{ pid: NOBODY, args: `node /x/dist/scripts/supervisor/run.js ${BUS_FLAG} ${file}`, bus: file }]
      const answers = [
        hold(file, () => [], NOBODY, START_MS),
        hold(file, serving, 4302, START_MS),
        hold(file, unreadable, 4303, START_MS),
        hold(file, unreadable, 4303, START_MS),
        hold(file, () => [], 4304, START_MS),
      ]
      const result = { answers, events: storedEvents(db) }
      db.close()
      return JSON.parse(JSON.stringify(result).replaceAll(root, 'ROOT')) as unknown
    }
    const real = locked(holdRunLock)
    expect(locked((...asked) => holdRunLockOn(fakeBus, ...asked))).toEqual(real)
    expect(real).toMatchObject({ answers: [{ exitCode: 0 }, { exitCode: 1 }, { exitCode: 1, stderr: [expect.stringContaining('owner wait Q1')] }, { exitCode: 1 }, { exitCode: 0 }], events: [{ type: OWNER_WAIT_OPENED }] })
  })

  it('the review worker is refused over a running one and over a shadow with problems as the real start refuses it', () => {
    const holders = fakeModule.leaseHoldersOnFakeStore(DatabaseSync, Rejection)
    const supervisor = fakeModule.supervisorDbOnFakeStore(DatabaseSync, Rejection, fakeModule.eventsStampOnFakeStore(Rejection, { read: () => null, write: () => {} }))
    const projections = projectionsOnTheFake()
    const reported = { ...projections, report: fakeModule.reportBusOnFakeStore(DatabaseSync, Rejection, { pullRequests, projections }) }
    const launch = reviewLaunch(() => [])
    const fakeBus = reviewBgBusOf(supervisor, holders, fakeModule.REVIEW_INSTANCE_FILE, launch.markers, db => shadowReading(db, reported, reviewWorkerModule.REVIEW_READS).problems)
    const refusedBy = (start: typeof startReviewWorker, problemsOf: typeof busShadowProblems): unknown => {
      const root = scratch()
      const [file, absent] = [path.join(root, 'bus.db'), path.join(root, 'absent.db')]
      const db = openComposedBus(file)
      ADMISSION_AND_TASK.forEach(each => appendEvent(db, each))
      reduce(db, 'pending', busProjections())
      db.prepare('UPDATE prs SET head = ?').run(OTHER_HEAD)
      db.close()
      const problems = [absent, file].map(problemsOf)
      const env = { [BUS_DB_VARIABLE]: file }
      const running = [{ pid: 4401, args: `node ${launch.markers[0]}`, bus: file }]
      const starts = [
        start(launch, busDirOf(file), env, () => running),
        start({ ...launch, preflight: () => problemsOf(absent) }, busDirOf(file), env, () => []),
      ]
      return JSON.parse(JSON.stringify({ problems, starts }).replaceAll(root, 'ROOT')) as unknown
    }
    const real = refusedBy(startReviewWorker, busShadowProblems)
    expect(refusedBy((...asked) => startReviewWorkerOn(fakeBus, ...asked), file => busShadowProblemsOn(fakeBus, file))).toEqual(real)
    expect(real).toMatchObject({ problems: [[expect.stringContaining('there is no bus.db')], [expect.any(String)]], starts: [{ exitCode: 1 }, { exitCode: 1 }] })
  })

  it('the answer node a run builds detects as the one the real run builds', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const cards = cardTransitionsOnTheFake()
    const parts = fakeModule.answerPartsOnFakeStore(Rejection, { cardsOf: cardBusOnTheFake, rules: FAKE_RULES, continued: withDecidedContinuations, pullsOfCard: prsOfCard, windowWho: WINDOW_WHO })
    const fakeNodeOf = fakeModule.answerNodeOfOnFakeStore({
      node: {
        rejection: Rejection,
        supply: fakeModule.nodeSupplyOnFakeStore(cards, pullRequests),
        declared: ANSWER_NODE,
        scopeOf: answerScopeOf,
        candidates: (db, ts) => answerCandidates(db, ts, parts),
        executor: AnswerExecutor,
        cards,
        contract: FAKE_CONTRACT,
        notMine: (db, cardId) => notMine(cardContract(db, cardBusOnTheFake(db), cardId), 'answer'),
        headOf,
        bodyNotFoldedYet,
        sourceOf: answerSourceOf,
        leaseOrder: answerLeaseOrderAmong,
        lineOf: answerStepLine,
        reasons: { notMine: NOT_MINE, staleHead: STALE_ANSWER_HEAD, verdictNotRecorded: VERDICT_NOT_RECORDED, amendNotFolded: AMEND_NOT_FOLDED },
      },
      compose: db => db,
      silentMs: SILENT_MS,
      promptsDirOf,
      allowances: db => cardId => cardAllowancesIn(new BusDecisions(db), cardId),
      windowDecision: windowDecisionOfTheCard,
    }, process.env)
    const run = { busPath: path.join(scratch(), 'bus.db'), answerer: {}, ownerMerges: () => '', cardText: () => null, session: 'w1', pause: async () => {}, isolation: () => ({ level: 'full', mechanism: 'claude-code-sandbox', gaps: [] }), liveSession: () => null } as unknown as AnswerRun
    const detected = async (turn: (db: DatabaseSync, pause: () => Promise<void>, signal: AbortSignal) => { state: () => object, ran: Promise<void> }): Promise<unknown> => {
      const bench = benchOfEveryNode()
      const controller = new AbortController()
      const { state, ran } = turn(composeBus(bench.db), async () => controller.abort(), controller.signal)
      await ran
      return { state: state(), events: events(bench.db, { types: [NODE_DETECTED, NODE_EQUIVALENCE], legacy: EITHER_JOURNAL }) }
    }
    const real = await detected((db, pause, signal) => {
      const node = answerNodeOf(run, db, 'shadow')
      return { state: () => node.getState(), ran: node.run({ pause, signal, supply: nodeSupply() }) }
    })
    expect(await detected((db, pause, signal) => {
      const node = fakeNodeOf(run, db, 'shadow')
      return { state: () => node.getState(), ran: node.run({ pause, signal }) }
    })).toEqual(real)
    expect(real).toMatchObject({ state: { kind: 'answer', mode: 'shadow', actor: 'worker:answer:w1' }, events: expect.arrayContaining([expect.objectContaining({ type: NODE_DETECTED, card_id: 5 })]) as unknown })
  })

  const REPORTS: fakeModule.FakeLaunchReports = { reportPath, treeFile: readTreeFile }
  const FAKE_RESULTS = fakeModule.sessionResultsOnFake({ ...REPORTS, refusal: continuationRefusal, commitsAhead: (worktree, base) => processGit.read(worktree, ['rev-list', '--count', `${base}..HEAD`]), eddiesJournalPath, evidence: eddiesEvidence })
  const REAL_RESULTS: fakeModule.SessionResultsOnFake = { eddiesWarned, handoffWrittenSince, hasCommitsAhead, reportResultLine, reportWrittenSince }
  const HANDOFF = `#${CARD} a-card\nresult: handed off\n${HANDOFF_FIELDS.map(field => `${field.label}: ${field.id === 'queue' ? `#${CARD}` : `the ${field.id} of the card`}`).join('\n')}\nboundary: eddies warn\n`

  it('what a session left behind is read from its reports, its journal and its tree as the real readers read it', () => {
    const saved = (dir: string): string => reportPath(dir, String(CARD))
    const laid: readonly [string, (dir: string) => unknown, { report: boolean, handoff: boolean, line: string | null }][] = [
      ['nothing', () => null, { report: false, handoff: false, line: null }],
      ['a plain report', dir => written(saved(dir), 'result: done\nno PR\n'), { report: true, handoff: false, line: 'result: done' }],
      ['a report with no result', dir => written(saved(dir), 'no PR\n'), { report: true, handoff: false, line: null }],
      ['an old handoff', dir => written(saved(dir), HANDOFF, NOW), { report: false, handoff: false, line: null }],
      ['a handoff', dir => written(saved(dir), HANDOFF), { report: true, handoff: true, line: 'result: handed off' }],
      ['a brief alone', dir => written(path.join(dir, `report-${CARD}-brief.md`), 'result: brief'), { report: true, handoff: false, line: null }],
      ['an old handoff beside a new brief', dir => [written(saved(dir), HANDOFF, NOW), written(path.join(dir, `report-${CARD}-brief.md`), 'brief')], { report: true, handoff: false, line: 'result: handed off' }],
    ]
    for (const [name, lay, answered] of laid) {
      const dir = scratch()
      lay(dir)
      const read = (results: fakeModule.SessionResultsOnFake): unknown => ({ report: results.reportWrittenSince(dir, START), handoff: results.handoffWrittenSince(dir)(START), line: results.reportResultLine(dir)(START) })
      expect([read(REAL_RESULTS), read(FAKE_RESULTS)], name).toEqual([answered, answered])
    }

    const tree = path.join(scratch(), 'tree')
    mkdirSync(tree)
    const git = (...args: string[]): string => execFileSync('git', ['-C', tree, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim()
    git('init', '-q')
    git('commit', '-q', '--allow-empty', '-m', 'base')
    const base = git('rev-parse', 'HEAD')
    const card: StartedCard = { session: 's1', worktree: tree, branch: 'b', base, pid: 1, pgid: 1, contour: 'cheap' }
    const readTree = (results: fakeModule.SessionResultsOnFake): boolean[] => [card, { ...card, session: 's2' }, { ...card, worktree: path.join(tree, 'gone') }].flatMap(each => [results.hasCommitsAhead(each), results.eddiesWarned(each)])
    const both = (): boolean[][] => [REAL_RESULTS, FAKE_RESULTS].map(readTree)
    expect(both()).toEqual(Array.from({ length: 2 }).fill([false, false, false, false, true, false]))
    git('commit', '-q', '--allow-empty', '-m', 'work')
    written(eddiesJournalPath(tree), `${JSON.stringify({ event: 'budget-warn', session_id: 's1' })}\n`)
    expect(both()).toEqual(Array.from({ length: 2 }).fill([true, true, true, false, true, false]))
  })

  const CARD_LINE = `#${CARD} a-card [implement/construct/M/ladder/auto] · depends — · blocks —`

  function shiftTaskOf(body: string): ShiftTask {
    const parsed = readBodyCard(CARD_LINE)
    if (parsed.kind !== 'card')
      throw new Error(parsed.reason)
    return { file: '', number: String(CARD), id: String(CARD), card: parsed.card, branch: 'feat/a-card', touches: ['scripts/a.ts'], body, continue: 'stop' }
  }

  it('a continued session is handed the card text and the launch places are named as the real ones do', () => {
    const parked = parkingFileText({ card: CARD_LINE, branch: 'feat/a-card', touches: ['scripts/a.ts'], continue: 'auto', who: 'shift', body: 'Do the amended text.' })
    const tasks = [shiftTaskOf(`${CONTINUE_PROMPT} and go on`), shiftTaskOf('Do the card.')]
    const bodies: readonly ((id: number) => string | null)[] = [() => parked, () => null, () => 'not a card file']
    const continued = bodies.map(bodyOf => tasks.map(each => continuedOnCardText(each, bodyOf)))
    expect(bodies.map(bodyOf => tasks.map(fakeModule.continuedOnCardTextOnFake({ continuePrompt: CONTINUE_PROMPT, parse: parseParkingFile }, bodyOf)))).toEqual(continued)
    expect(fakeModule.FAKE_CARD_TEXT_HEADING).toBe(CARD_TEXT_HEADING)
    expect(continued[0]!.map(each => each.body.includes(`${CARD_TEXT_HEADING}\n\nDo the amended text.`))).toEqual([true, false])

    const fakePlaces = fakeModule.launchPlacesOnFake({ launchDirOf, machineBusPath, treePr: repo => publishedTreePr(repo, null) })
    const asked: readonly [string, string, string?][] = [['/home/x', '/repo'], ['/home/x', '/repo', '/home/x/.construct/o--r/bus.db']]
    expect(asked.map(each => fakePlaces(...each))).toEqual(asked.map(([home, repo, busPath]) => launchPlaces(home, repo, busPath, null)))
  })

  it('the ladder steps of a card and their bodies are those of the real ladder', () => {
    const root = scratch()
    const [handoff, repo, busPath] = [path.join(root, 'handoff'), path.join(root, 'repo'), path.join(root, 'bus.db')]
    const env = { [WORKTREE_HOME_VARIABLE]: path.join(root, 'trees') }
    openBus(busPath).close()
    const fakeSteps = fakeModule.handoffLadderStepsOnFakeStore({ briefPathOf, tasksFilePathOf, tasksFileText, read: file => readTreeFile(file)?.content ?? null, write: (file, text) => void written(file, text), ghostLinesText: FAKE_CONTRACT.ghostLinesText, exists: existsSync, step: ladderStep, briefBody, reviewBody, reviewOf })(handoff, repo, env, busPath)
    const realSteps = handoffLadderSteps(handoff, repo, env, busPath)
    const shiftTask = shiftTaskOf('Do the card.')
    const read = (steps: LadderSteps): unknown => ({ step: steps.stepOf(shiftTask), tree: steps.tree(shiftTask), brief: steps.brief(shiftTask), bodies: (['brief', 'review'] as const).map(step => steps.body(shiftTask, step as Parameters<LadderSteps['body']>[1])) })
    const both = (): unknown => {
      const real = read(realSteps)
      expect(read(fakeSteps)).toEqual(real)
      return (real as { step: unknown }).step
    }
    const before = both()
    const brief = `/implement ${CARD} a-card\nthe approved body\n`
    written(briefPathOf(handoff, shiftTask.card), brief)
    const drafted = both()
    recordGhostLine(ghostJournalAt(busPath, FAKE_CONTRACT, FAKE_CONTRACT.ghostLinesText), 'test', { event: 'approval', by: 'morse', card: CARD, sha256: approvalSha256(canonicalImplementText(brief)!) })
    const approved = both()
    expect(before).not.toEqual(approved)
    expect(drafted).not.toEqual(approved)
  })

  it('the launch run wraps the starter for taking and its builder hands the node the parts the real one does', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const taken = { start: () => null, continueFrom: () => null } as unknown as ShiftCardStarter
    const run = { busPath: path.join(scratch(), 'bus.db'), session: 'w1', pause: async () => {}, isolation: (() => ({ level: 'full', mechanism: 'claude-code-sandbox', gaps: [] })) as LaunchNodeParts['isolation'], launchDir: '/launch' }
    expect(fakeModule.shiftLaunchRunOnFake(taken, run)).toEqual(shiftLaunchRun(taken, run as Parameters<typeof shiftLaunchRun>[1]))
    const fakeTaking = fakeModule.takingPartsOnFake(SessionTaking)
    const wrappedBy = (parts: typeof fakeTaking, asked: fakeModule.FakeTakingRun): unknown => {
      const { starter, continuer } = parts(asked, () => null)
      return { wrapped: starter instanceof SessionTaking, one: starter === (continuer as unknown), own: starter === asked.starter, continued: continuer === undefined }
    }
    const runs: readonly fakeModule.FakeTakingRun[] = [{ starter: taken }, { starter: taken, continuer: taken }, { starter: taken, continuer: taken, taking: taken }]
    const wrapped = runs.map(each => wrappedBy(takingParts as typeof fakeTaking, each))
    expect(runs.map(each => wrappedBy(fakeTaking, each))).toEqual(wrapped)
    expect(wrapped).toEqual([{ wrapped: false, one: false, own: true, continued: true }, { wrapped: false, one: true, own: true, continued: false }, { wrapped: true, one: true, own: false, continued: false }])

    const over = { silentMs: SILENT_MS, env: {}, processes: { commandLine: () => null, signalGroup: () => {} }, lanes: () => 4, disk: () => ({ bavail: 1, bsize: 1024 ** 4 }), thermal: fixedThermal('nominal') }
    const startedThrough = async (build: (shift: ShiftCardStarter, machine: MachineSessions) => { builder: { built: () => unknown }, turn: (db: DatabaseSync, pause: () => Promise<void>, signal: AbortSignal) => Promise<unknown> }): Promise<unknown> => {
      const bench = mergeBench()
      benches.push(bench)
      const cards: number[] = []
      const shift = { start: ({ cardId }: { cardId: number }) => {
        cards.push(cardId)
        return { kind: 'started', card: { session: `s-${cardId}`, worktree: `/trees/mc-${cardId}`, branch: `feat/card-${cardId}`, base: HEAD, pid: 4242, pgid: 4242 } }
      }, stop: () => {} } as unknown as ShiftCardStarter
      appendEvent(bench.db, event({ ts: bench.clock.now().toISOString(), type: CARD_ADMITTED, actor: 'policy', dedupeKey: `${CARD_ADMITTED}:${CARD}`, cardId: CARD, payload: { lane: 'lane-a', decision: 'auto', contour: 'cheap', depends: [], admission: `admission-${CARD}` } }))
      reduce(bench.db, 'pending', busProjections())
      const { builder, turn } = build(shift, new MachineSessions(scratch(), () => false, 16))
      const before = builder.built()
      const controller = new AbortController()
      const node = await turn(bench.db, async () => controller.abort(), controller.signal)
      return { cards, before, built: builder.built() === node, types: events(bench.db, { legacy: EITHER_JOURNAL }).map(row => [row.type, row.actor]) }
    }
    const real = await startedThrough((shift, machine) => {
      const builder = launchNodeBuilder(shiftLaunchRun(shift, run as Parameters<typeof shiftLaunchRun>[1]), { ...over, machine })
      return { builder, turn: async (db, pause, signal) => {
        const node = builder.build(db, 'live')
        await node.run({ pause, signal, supply: nodeSupply() })
        return node
      } }
    })
    const fakeBuilderOf = fakeModule.launchNodeBuilderOnFakeStore({ wiring: { rejection: Rejection, bus: FAKE_LAUNCH, duty: LaunchDuty, declared: LAUNCH_NODE }, taking: SessionTaking, silentMs: SILENT_MS, partsOf: () => ({}) })
    expect(await startedThrough((shift, machine) => {
      const builder = fakeBuilderOf(fakeModule.shiftLaunchRunOnFake(shift, run), { ...over, machine })
      return { builder, turn: async (db, pause, signal) => {
        const node = builder.build(db, 'live')
        await node.run({ pause, signal, supply: fakeModule.nodeSupplyOnFakeStore(cardTransitionsOnTheFake(), pullRequests) })
        return node
      } }
    })).toEqual(real)
    expect(real).toMatchObject({ cards: [CARD], before: undefined, built: true })
  })
})
