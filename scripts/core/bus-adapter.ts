import type { DatabaseSync } from 'node:sqlite'
import type { ArchiveParts } from './archive.js'
import type { BusEvent } from './db.js'
import type { EventType } from './events/events.js'
import type { Lease } from './lease.js'
import type { IdentityReader } from './node.js'
import type { BusLease, BusLeaseHolders, BusSliceReader, BusSupervisorDb } from './ports/bus-contract.js'
import type { Candidate, CandidateRules, QueuedTask } from './queue.js'
import { cardTree, cardTreeRoots } from '../ports/worktree-home.js'
import { archivedCardOf, archivedInState, BusArchive, convertBusAtStart, endAfterTheWaitOpened, withArchivedCards, withArchivedStates } from './archive.js'
import { ghostLines, ghostLinesText } from './bus-history.js'
import { BusRead } from './bus-read/index.js'
import { busCardReads, currentLane, latestAssignment } from './bus-readings.js'
import { CARD_VERSION, cardVersionIn } from './bus-version.js'
import { appendEvent, BOARD_TIMER_PROCESS, BUSY_TIMEOUT_MS, inTransaction, liftHeldAtOpen, OPEN_WAIT, openBus, openBusWait, openOwnerWait, OWNER_ANSWER_LIFT, readOnlyBusPortAt } from './db.js'
import { BY_CARD, byId, duplicateKeyUnindexed, EITHER_JOURNAL, eventRowsUnindexed, events, EVENTS_COUNT_UNINDEXED, eventsWhere, lastEventIdUnindexed, lastPer, latest, latestEventIdWhere, MERGE_RECORD, mergeRecordOf, ofCard, ofPr, perCard, unendedWindowShardRows, unspentShardRows, watermarkRows } from './events-query.js'
import { wakingEventsNotifier, writeEventsStamp } from './every.js'
import { decisionOfKey, generationOfKey, REVIEW_ROUNDS } from './identifiers.js'
import { archivePathOf, busDirOf, defaultBusPath } from './layout/bus-path.js'
import { messageOf } from './layout/errors.js'
import { assertHeld, codeHandedSinceStart, completeTask, cutByRestart, delayTask, expireLeases, expireLeasesHeldBy, failTask, generationStartedAt, judgeHolders, leasedBy, leasesHeldBy, leaseWhileFree, queuedCards, releaseTask, RENEW_MS, renewLease, RESTART_CUT, retireHolders, StaleLease, supersedeLease, TREE_CARRIER_QUEUE, workerRetiring } from './lease.js'
import { legacyHistory } from './legacy-history.js'
import { busWriteAt, ChildLog, DATABASE_LOCKED, EXECUTOR_MODES, instanceOf, isDatabaseLocked, matchingEvents, Node, nodeProcess, prefixOf, recordChildEnded, recordChildStarted, recordWorkerIdentity, runNode, TREE_LEFT, UNDERSTOOD_NOW } from './node.js'
import { A_RERUN_DUE, MACHINE_OVERLOADED, machineOverloadedLine, timeoutUnderLoadOutside } from './observations.js'
import { anOpenQuestion, answerCardBodyOf, answerOnAnOldCardBody, appendedAndReduced, candidateRows, cardBodyAdmissionOf, cardBodyShaOf, cardBodyShaOfCard, COMPLETED, dependencyUpdateDueOn, DOWNGRADE_WAIT_OPEN, everyRow, FAILURES_TO_STOP, HELD_BY_A_DEPENDENCY, keyOf, latestAnswerOf, latestReleaseOf, latestTurnOf, latestWidenStopOf, LAUNCH_STOP_WITH_NO_PULL_REQUEST, LEASED, MERGE_REFUSED, NEEDS_UPDATE, openCandidates, QUESTION_OPEN, QUEUE_ACTOR, replacingAdmission, reviewsInFlightOn, STALE_ADMISSION, STOPPED, supersededAnswerWithinItsLease, TASK_FOLDS, unmergedDependenciesOf, widenedOnTheAdmission } from './queue.js'
import { openDatabase } from './sqlite.js'
import { storedByKey } from './stored.js'
import * as tasks from './tasks-query.js'
import { CursorFold, lastEventId, markReduced, reduceProjection, watermarkOf } from './watermark.js'

export const BUS_CONTRACT = {
  appendEvent,
  events,
  latest,
  byId,
  ofCard,
  ofPr,
  perCard,
  slicesOf: (db: DatabaseSync) => new BusRead(db),
  cardBodyAdmissionOf,
  leased: LEASED,
  restartCut: RESTART_CUT,
  tasksOfCard: tasks.ofCard,
  lastEventId,
  watermarkOf,
  markReduced,
  reduceProjection,
  CursorFold,
  archivedCardOf,
  archivedInState,
  convertBusAtStart,
  withArchivedCards,
  archiveOf: (busPath: string, parts: Omit<ArchiveParts, 'file'>) => new BusArchive({ ...parts, file: archivePathOf(busPath) }),
  openReadOnly: (file: string) => openDatabase(file, { readOnly: true, timeout: BUSY_TIMEOUT_MS }),
  openExisting: (file: string) => openDatabase(file, { timeout: BUSY_TIMEOUT_MS }),
  legacyHistory,
  ghostLinesText,
  openWait: OPEN_WAIT,
  cardVersion: { current: CARD_VERSION, of: cardVersionIn },
  assertHeld,
  completeTask,
  delayTask,
  failTask,
  releaseTask,
  isStaleLease: (error: unknown) => error instanceof StaleLease,
  keyOf,
  openOwnerWait: openBusWait,
  reviewsInFlightOn,
  widenedOnTheAdmission,
  messageOf,
  queueActor: QUEUE_ACTOR,
  needsUpdate: NEEDS_UPDATE,
  questionOpen: QUESTION_OPEN,
  open: openBus,
  defaultPath: defaultBusPath,
  dirOf: busDirOf,
  inTransaction,
  isLocked: isDatabaseLocked,
  lockedText: DATABASE_LOCKED,
  boardTimerProcess: BOARD_TIMER_PROCESS,
} as const

const MERGE_COMMIT = `SELECT CASE json_type(payload, '$.commit') WHEN 'text' THEN json_extract(payload, '$.commit') END AS merge_commit FROM (${MERGE_RECORD})`

function mergeCommitOf(db: DatabaseSync, pr: number): string | null {
  const record = db.prepare(MERGE_COMMIT).get(pr) as { merge_commit: string | null } | undefined
  return record?.merge_commit ?? null
}

export const CLOSE_BUS = {
  ...BUS_CONTRACT,
  eventsOf: events,
  mergeRecordOf,
  mergeCommitOf,
  leasedTasksOfCard: (db: DatabaseSync, card: number) => tasks.ofCard(db, card, { state: LEASED }),
  treeLeft: TREE_LEFT,
  cardTreeRoots,
  legacyHistory,
  ghostLines,
  readOnlyPortAt: readOnlyBusPortAt,
  cardJournal: busCardReads,
  Node,
  runNode,
  prefixOf,
  understands: UNDERSTOOD_NOW,
  answerCardBodyOf,
  cardBodyShaOfCard,
} as const

const ANSWER_QUEUE = 'answer'

type OfAnyQueue<F> = F extends (...args: infer A) => infer R ? (...args: { [K in keyof A]: A[K] extends Lease ? BusLease : A[K] }) => R : never

function ofAnyQueue<F>(task: F): OfAnyQueue<F> {
  return task as unknown as OfAnyQueue<F>
}

export type AnswerQueuedTask = QueuedTask & { queue: typeof ANSWER_QUEUE }

export type AnswerCandidateRules = Omit<CandidateRules, 'mayRequeue' | 'outOfRounds'> & {
  mayRequeue: (db: DatabaseSync, ts: string, task: { queue: typeof ANSWER_QUEUE, pr: number | null, head: string | null }) => boolean
  outOfRounds: (db: DatabaseSync, queue: typeof ANSWER_QUEUE, pr: number | null) => boolean
}

export const ANSWER_BUS_PARTS = {
  ...BUS_CONTRACT,
  assertHeld: ofAnyQueue(assertHeld),
  completeTask: ofAnyQueue(completeTask),
  delayTask: ofAnyQueue(delayTask),
  failTask: ofAnyQueue(failTask),
  releaseTask: ofAnyQueue(releaseTask),
  supersedeLease: ofAnyQueue(supersedeLease),
  cutByRestart: ofAnyQueue(cutByRestart),
  liftHeldAtOpen,
  cardJournal: busCardReads,
  decisionOfKey,
  treeCarrierQueue: TREE_CARRIER_QUEUE,
  eventsWhere,
  latestEventIdWhere,
  unendedWindowShardRows,
  unspentShardRows,
  aRerunDue: A_RERUN_DUE,
  timeoutUnderLoadOutside,
  machineOverloadedLine,
  anOpenQuestion,
  answerCardBodyOf,
  answerOnAnOldCardBody,
  latestAnswerOf,
  latestReleaseOf,
  latestWidenStopOf,
  supersededAnswerWithinItsLease,
  unmergedDependenciesOf,
  dependencyUpdateDueOn,
  heldByADependency: HELD_BY_A_DEPENDENCY,
  cardBodyShaOf,
  cardBodyShaOfCard,
  latestTurnOf,
  launchStopKey: LAUNCH_STOP_WITH_NO_PULL_REQUEST,
  mergeRefused: MERGE_REFUSED,
  downgradeWaitOpen: DOWNGRADE_WAIT_OPEN,
  reviewRounds: REVIEW_ROUNDS,
  failuresToStop: FAILURES_TO_STOP,
  rowsOf: (db: DatabaseSync, query: string, mergedCards: readonly number[]) => candidateRows(db, query, everyRow, mergedCards),
  openAnswers: (db: DatabaseSync, ts: string, rows: Candidate[], rules: AnswerCandidateRules) => openCandidates(db, ts, ANSWER_QUEUE, rows, rules as CandidateRules) as AnswerQueuedTask[],
  tasksOfQueue: tasks.ofQueue,
  taskOf: tasks.byKey,
  queuedAnswerCards: (db: DatabaseSync) => queuedCards(db, ANSWER_QUEUE),
  childLog: (busPath: string, identity: IdentityReader, env: NodeJS.ProcessEnv) => new ChildLog(busWriteAt(busPath), identity, () => new Date(), env),
  understoodNow: UNDERSTOOD_NOW,
  Node,
  runNode,
} as const

function sliceReaderOf(read: BusRead): BusSliceReader {
  return {
    where: filter => sliceReaderOf(read.where(filter)),
    slice: (type, fields, take) => read.slice(type as EventType, fields as readonly never[], take),
  }
}

export const LEASE_HOLDERS: Omit<BusLeaseHolders, 'cardsWithAState'> = {
  appendEvent,
  openBus,
  read: db => sliceReaderOf(new BusRead(db)),
  matchingEvents,
  recordWorkerIdentity,
  executorModes: EXECUTOR_MODES,
  lastStartOfEachCard: (db, types) => lastPer(db, BY_CARD, { types, withCard: true }).map(row => ({ card: row.card_id, ts: row.ts })),
  leasesHeldBy,
  expireLeasesHeldBy,
  judgeHolders,
  generationStartedAt,
  codeHandedSinceStart,
  leasedBy,
  workerRetiring,
  retireHolders,
  expireLeases,
  leaseWhileFree,
  renewLease,
  completeTask: (db, cards, ts, lease, outcome) => completeTask(db, cards, ts, lease, outcome),
  isStaleLease: error => error instanceof StaleLease,
  renewMs: RENEW_MS,
  openReadOnly: BUS_CONTRACT.openReadOnly,
  defaultBusPath,
}

export const SUPERVISOR_DB: Omit<BusSupervisorDb<unknown>, 'reduce' | 'reducedThrough'> = {
  appendEvent,
  inTransaction,
  openBus,
  openExisting: BUS_CONTRACT.openExisting,
  openReadOnly: BUS_CONTRACT.openReadOnly,
  defaultBusPath,
  openOwnerWait,
  ownerAnswerLift: OWNER_ANSWER_LIFT,
  lastEventId,
  lastIdOfEither: (db, types) => latest(db, { types, legacy: EITHER_JOURNAL })?.id ?? 0,
  lastEventIdUnindexed,
  eventRowsUnindexed,
  duplicateKeyUnindexed,
  watermarkRows,
  eventsCountUnindexed: EVENTS_COUNT_UNINDEXED,
  wakingEventsNotifier,
  writeEventsStamp,
  isLocked: isDatabaseLocked,
  lockedText: DATABASE_LOCKED,
  reviewProcess: nodeProcess('review'),
}

export const ARCHIVE_READINGS = { endAfterTheWaitOpened, withArchivedStates } as const

export function appendedAndFolded(db: DatabaseSync, event: BusEvent): boolean {
  const appended = appendEvent(db, event)
  if (appended)
    TASK_FOLDS[event.type]!(db, storedByKey(db, event.dedupeKey))
  return appended
}

export const LAUNCH_BUS_PARTS = { ...BUS_CONTRACT, BY_CARD, EITHER_JOURNAL, LEASED, COMPLETED, STOPPED, STALE_ADMISSION, LAUNCH_STOP_WITH_NO_PULL_REQUEST, MACHINE_OVERLOADED, StaleLease, ChildLog, Node, runNode, understands: UNDERSTOOD_NOW, lastPer, slicesOf: (db: DatabaseSync) => new BusRead(db), cardReads: busCardReads, tasksOfQueue: tasks.ofQueue, allTasks: tasks.all, currentLane, latestAssignment, generationOfKey, replacingAdmission, appendTask: appendedAndFolded, appendedAndReduced, instanceOf, recordChildStarted, recordChildEnded, ownerWait: openOwnerWait, machineOverloadedLine, timeoutUnderLoadOutside, cardTree } as const
