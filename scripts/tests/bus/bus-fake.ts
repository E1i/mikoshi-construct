import type { DatabaseSync } from 'node:sqlite'
import type { parseParkingFile } from '../../../src/card/parking.js'
import type { ShiftTask } from '../../../src/card/task-file.js'
import type { boardBusBindingOf } from '../../../src/commands/board/bus-binding.js'
import type { CardAutomaton, NodeCandidates } from '../../ci/card-automaton.js'
import type { BoardFormat, BoardRequest } from '../../cli/board-page.js'
import type { BoardDecisions, BoardPageBus } from '../../cli/board-page/bus-port.js'
import type { measureLines, measures, Measures, MeasuresBus, MeasureWindow } from '../../conveyor/measures.js'
import type { BusAfterFailure, BusBoundDecision, BusCandidate, BusCandidateRules, BusCardTransitions, BusCarriedTree, BusContract, BusDerived, BusEventDraft, BusFailure, BusHolderReading, BusLease, BusLeaseHolders, BusMayRequeue, BusOpenOwnerWait, BusOwnerAsk, BusProcessIdentity, BusProcessStartOf, BusProjection, BusQueuedTask, BusQueueName, BusQueueRow, BusQueueSource, BusReadOnlyPort, BusRequeueRow, BusRetirement, BusReviewInput, BusReviewTaskRow, BusSupervisorDb, BusTaskContract, BusWait, BusWaitAsk } from '../../core/bus-contract.js'
import type { backfillPendingSliceParents, bodyNotFoldedYet, cardSessionsIn } from '../../core/card-bodies.js'
import type { ContinuationReads } from '../../core/card-decisions.js'
import type * as cardHold from '../../core/card-hold.js'
import type { CardBusEvent, CardBusOps, CardBusPr, CardBusTask, CardBusTaskFilter, CardEventReads, cardReadsOf, OwnerWaitRow } from '../../core/card-reads.js'
import type { chainRepositoryOf } from '../../core/chain.js'
import type { EventType, REVIVE_SOURCE, SHARD_EXPIRED as SHARD_EXPIRED_TYPE } from '../../core/events.js'
import type { handoffDirOf } from '../../core/handoff-dir.js'
import type { firstLiveVerdict, LiveVerdictBus, noLiveVerdictLine } from '../../core/pr-live-verdict.js'
import type { headOf } from '../../core/pr-readings.js'
import type { StatusBus } from '../../core/pr-status.js'
import type { ReportBus } from '../../core/report.js'
import type { RolePort, roleRepositoryOf } from '../../core/roles.js'
import type { Fold, StoredEvent, WaitLift, WaitLiftKind } from '../../core/stored-event.js'
import type * as busIntake from '../../intake/bus-intake.js'
import type { IntakeBus, HeldCardReads as IntakeCardReads } from '../../intake/bus-intake.js'
import type { BodyAdmission, TaskStartContract, TaskStartFlags } from '../../ladder/brief-finish.js'
import type { LadderSteps } from '../../ladder/ladder-starter.js'
import type { briefBody, briefPathOf, ladderStep, reviewBody, tasksFilePathOf, tasksFileText } from '../../ladder/ladder.js'
import type { reviewOf } from '../../ladder/verdict.js'
import type { AnswerCandidateBus, AnswerParts } from '../../nodes/answer/answer-candidates.js'
import type { AnswerExecutor, AnswerParts as AnswerExecutorParts } from '../../nodes/answer/answer-executor.js'
import type { AnswerBus, AnswererBus, answerSourceOf } from '../../nodes/answer/answer-source.js'
import type { answerLeaseOrderAmong, AnswerNodeParts, AnswerRun, AnswerStep, answerStepLine, NotMineDenial, StaleHeadDenial } from '../../nodes/answer/answer-worker.js'
import type { alarmOverBudget, recordFreedArtifacts } from '../../nodes/close/artifact-lifetimes.js'
import type { CloseBus as CardCloseBus, cardClosed, CloseExecutor, probeClosingCardIds } from '../../nodes/close/close-executor.js'
import type { CloseNodeParts } from '../../nodes/close/close-worker.js'
import type { recordEndedTrees } from '../../nodes/close/ended-card-trees.js'
import type { builtHandoff, continuationRefusal, eddiesEvidence, sessionWrittenPart } from '../../nodes/launch/continuation.js'
import type { CardStarter, LaunchBus, LaunchReads, StartedCard } from '../../nodes/launch/launch-executor.js'
import type { NextCardOf, SessionContinuer, SessionTaking, ShiftCardStarter, StarterPlaces, StarterPorts } from '../../nodes/launch/launch-starter.js'
import type { LaunchDuty, LaunchNodeParts, LaunchStep, SessionStart } from '../../nodes/launch/launch-worker.js'
import type { renderPrompt } from '../../nodes/launch/prompt.js'
import type { collectReport, missingReportDetail, recordedExitCode } from '../../nodes/launch/report-collect.js'
import type { TreePrBus } from '../../nodes/launch/tree-pr-process.js'
import type { MergeBusReads, MergeOrder, MergePr, MergeRow, MergeRules } from '../../nodes/merge/merge-candidates.js'
import type { MergeExecutor, ExecutorParts as MergeExecutorParts } from '../../nodes/merge/merge-executor.js'
import type { MergeNodeParts } from '../../nodes/merge/merge-worker.js'
import type { VersionHeadWatch } from '../../nodes/merge/version-smoke.js'
import type { driftLine } from '../../nodes/merge/weights-drift.js'
import type { UnderstoodVersions } from '../../nodes/node-rows.js'
import type { RestartExecutor } from '../../nodes/restart/restart-executor.js'
import type { RestartRepositories, RestartRun, RestartStep, RestartWorkerParts } from '../../nodes/restart/restart-worker.js'
import type * as roleModule from '../../nodes/restart/role.js'
import type { ReadOnlyOpener, ReviewStartBus, SliceBus } from '../../nodes/review/depth-sources.js'
import type { DivergenceBus } from '../../nodes/review/divergence-alarm.js'
import type { CloseBus, RecutBus } from '../../nodes/review/pr-close.js'
import type { ReopenBus } from '../../nodes/review/pr-reopen.js'
import type { RerunBus } from '../../nodes/review/pr-rerun.js'
import type { recordLeftovers, ReviewExecutor, ReviewBus as ReviewExecutorBus, Step as ReviewStep } from '../../nodes/review/review-executor.js'
import type * as reviewWorkerModule from '../../nodes/review/review-worker.js'
import type { CardBodyOf, decisionsOnTheCard, KeepDryRun, reviewBeatLine, ReviewNodeParts, ReviewRun, stepLine as reviewStepLine, WorkerParts } from '../../nodes/review/review-worker.js'
import type { ReviewFailed, TreeTools } from '../../nodes/review/reviewer.js'
import type { UpdateBusReads } from '../../nodes/update/update-candidates.js'
import type { ThresholdSet, UpdateExecutor, UpdateParts as UpdateExecutorParts } from '../../nodes/update/update-executor.js'
import type { UpdateNodeParts, updateStepLine } from '../../nodes/update/update-worker.js'
import type { WitnessReads } from '../../nodes/witness/witness-candidates.js'
import type { WitnessExecutor, WitnessParts as WitnessExecutorParts } from '../../nodes/witness/witness-executor.js'
import type { WitnessNodeParts } from '../../nodes/witness/witness-worker.js'
import type { AnswerReadsOf } from '../../owner/answer-process.js'
import type { sayToOwnerChannel } from '../../owner/channel.js'
import type { roundLimitHeadRefusal } from '../../policy/decisions/add.js'
import type { DecisionEventReads } from '../../policy/decisions/index.js'
import type * as decisionWriter from '../../policy/decisions/writer.js'
import type { observedHeadsOnTheBus, RoundReads } from '../../policy/round-limit-decision.js'
import type { runShard, ShardDeps, ShardRequest } from '../../policy/shard.js'
import type * as shardRules from '../../policy/shards.js'
import type { ShardReads } from '../../policy/shards.js'
import type { LauncherWaits } from '../../ports/bin-launcher.js'
import type { ClientAdapter } from '../../ports/client/contract.js'
import type * as ghReadings from '../../ports/gh.js'
import type { GhCaller, PullRequestState } from '../../ports/gh.js'
import type * as identifierShapes from '../../ports/identifier-shapes.js'
import type { BACKFILL_SOURCE } from '../../ports/identifier-shapes.js'
import type { readyForSession, TreePreparer } from '../../ports/prepare-tree.js'
import type { cardSessionOverlay, cardSizeIn, sessionEnv } from '../../ports/session.js'
import type { DetachedLaunch } from '../../supervisor/bg.js'
import type { DeadEndBus, DeadEndEvents } from '../../supervisor/dead-ends.js'
import type { QueueBus } from '../../supervisor/derive-queues.js'
import type { SpoolPlaces } from '../../supervisor/gate-run-spool.js'
import type { BeatsBus, busSessionPulseOn, HeartbeatBus, heartbeatEnv, lastProcessBeatsOn } from '../../supervisor/heartbeat.js'
import type { NotifierBus } from '../../supervisor/reducer-loop.js'
import type { ReleaseWaitBus } from '../../supervisor/release-waits.js'
import type { RunBus } from '../../supervisor/run-process.js'
import type { namesNoticeOf, namesTermEndOf, ShardTerm, TermEndParts } from '../../supervisor/shard-term.js'
import type { StalledBus } from '../../supervisor/stalled-sessions.js'
import type { SupervisorProcessBus } from '../../supervisor/supervisor-process.js'
import type { closeStandingWaits, MergeAsk, MergeReadingParts, MergeSeen, WaitLiftParts, WaitLifts } from '../../supervisor/wait-lifts.js'
import type { BoardReads as WindowBoardReads } from '../../window/board.js'
import type { MergedReading, QuestionReading } from '../../window/handoff-write.js'
import type { TurnWatchBus } from '../../window/turn-watch.js'
import type { HeldCardReads, holdsReadBy } from '../../window/watch-holds.js'
import type { ownerAnswersOfWaits } from '../../window/watch-owner-answer.js'
import type * as watchStore from '../../window/watch-store.js'
import type { OpenStore } from '../../window/watch-store.js'
import type * as watchModule from '../../window/watch.js'
import type { BoardTimer, WatchDeps } from '../../window/watch.js'
import type * as windowHeartbeat from '../../window/window-heartbeat.js'
import type { BusActivityReads } from '../../window/window-heartbeat.js'
import type * as windowPrs from '../../window/window-prs.js'
import type { OpenOwnerStop, openWindowQuestion, requestActor, WindowRequestBus } from '../../window/window-requests.js'
import type { windowOf } from '../../window/window.js'

const EITHER_JOURNAL = 'either'

export const OWNER_WAITS_TABLE = 'owner_waits'
export const HEARTBEATS = 'heartbeats'
export const NODE_CURSORS = 'node_cursors'
export const BUS_VERSION_RECORD = 'PRAGMA application_id'
export const UNRECORDED_VERSION = 1
const NO_APPLICATION_ID = 0

const STORE_SCHEMA = `
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT,
  type TEXT NOT NULL,
  actor TEXT,
  card_id INTEGER,
  pr INTEGER,
  head TEXT,
  dedupe_key TEXT NOT NULL UNIQUE,
  payload TEXT NOT NULL,
  legacy INTEGER NOT NULL DEFAULT 0 CHECK (legacy IN (0, 1)),
  CHECK (legacy = 1 OR (actor IS NOT NULL AND ts IS NOT NULL))
);
CREATE TRIGGER IF NOT EXISTS events_no_update BEFORE UPDATE ON events
BEGIN SELECT RAISE(ABORT, 'events are append-only'); END;
CREATE TRIGGER IF NOT EXISTS events_no_delete BEFORE DELETE ON events
BEGIN SELECT RAISE(ABORT, 'events are append-only'); END;
CREATE INDEX IF NOT EXISTS events_by_type ON events (type, id);
CREATE INDEX IF NOT EXISTS events_by_card ON events (card_id, id);
CREATE INDEX IF NOT EXISTS events_by_pr_head ON events (pr, head, type, id) WHERE pr IS NOT NULL;
CREATE TABLE IF NOT EXISTS cards (
  card_id INTEGER PRIMARY KEY,
  state TEXT,
  pr INTEGER,
  event_id INTEGER NOT NULL REFERENCES events(id)
);
CREATE TABLE IF NOT EXISTS prs (
  pr INTEGER PRIMARY KEY,
  card_id INTEGER,
  base TEXT,
  head TEXT,
  state TEXT,
  mergeable TEXT,
  ci TEXT,
  verdict_on_head TEXT,
  auto_merge INTEGER,
  draft INTEGER,
  event_id INTEGER NOT NULL REFERENCES events(id),
  body_sha TEXT
);
CREATE TABLE IF NOT EXISTS tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task_key TEXT NOT NULL UNIQUE,
  queue TEXT NOT NULL,
  card_id INTEGER NOT NULL,
  pr INTEGER,
  head TEXT,
  state TEXT NOT NULL,
  lease_gen INTEGER NOT NULL DEFAULT 0,
  lease_until TEXT,
  failures INTEGER NOT NULL DEFAULT 0,
  event_id INTEGER NOT NULL REFERENCES events(id)
);
CREATE TABLE IF NOT EXISTS mains (
  sha TEXT PRIMARY KEY,
  touches_mechanics INTEGER NOT NULL,
  event_id INTEGER NOT NULL REFERENCES events(id)
);
CREATE TABLE IF NOT EXISTS chains (
  dir TEXT PRIMARY KEY,
  card_id INTEGER NOT NULL,
  parking TEXT NOT NULL,
  sha TEXT NOT NULL,
  pid INTEGER NOT NULL,
  leader INTEGER,
  boundary INTEGER NOT NULL,
  state TEXT NOT NULL,
  event_id INTEGER NOT NULL REFERENCES events(id)
);
CREATE TABLE IF NOT EXISTS roles (
  role TEXT PRIMARY KEY,
  handoff TEXT NOT NULL,
  status TEXT NOT NULL,
  reason TEXT NOT NULL,
  state TEXT NOT NULL,
  lease_gen INTEGER NOT NULL DEFAULT 0,
  lease_until TEXT,
  pid INTEGER,
  raises INTEGER NOT NULL DEFAULT 0,
  failures INTEGER NOT NULL DEFAULT 0,
  event_id INTEGER NOT NULL REFERENCES events(id)
);
CREATE TABLE IF NOT EXISTS decisions (
  decision_id INTEGER PRIMARY KEY,
  text TEXT NOT NULL,
  scope TEXT,
  source TEXT NOT NULL,
  event_id INTEGER NOT NULL REFERENCES events(id),
  until TEXT,
  supersedes TEXT,
  state TEXT NOT NULL DEFAULT 'in-force'
);
CREATE TABLE IF NOT EXISTS owner_waits (
  id TEXT PRIMARY KEY,
  need TEXT NOT NULL,
  text TEXT NOT NULL,
  command TEXT,
  card_id INTEGER,
  pr INTEGER,
  state TEXT NOT NULL,
  answer TEXT,
  opened_at TEXT NOT NULL,
  event_id INTEGER NOT NULL REFERENCES events(id)
);
CREATE TABLE IF NOT EXISTS card_bodies (
  card_id INTEGER PRIMARY KEY,
  admission_event_id INTEGER NOT NULL REFERENCES events(id),
  text TEXT NOT NULL,
  text_sha TEXT NOT NULL,
  lane TEXT,
  who TEXT,
  priority TEXT,
  branch TEXT,
  touches TEXT,
  creates TEXT,
  card_line TEXT,
  contour TEXT,
  decision TEXT,
  depends TEXT
);
CREATE TABLE IF NOT EXISTS plans (
  plan_id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  goal TEXT NOT NULL,
  plan_file TEXT NOT NULL,
  state TEXT NOT NULL,
  event_id INTEGER NOT NULL REFERENCES events(id),
  gate TEXT
);
CREATE TABLE IF NOT EXISTS card_releases (
  card_id INTEGER PRIMARY KEY,
  release TEXT NOT NULL,
  event_id INTEGER NOT NULL REFERENCES events(id)
);
CREATE TABLE IF NOT EXISTS plan_items (
  plan_id TEXT NOT NULL,
  item_id TEXT NOT NULL,
  title TEXT NOT NULL,
  cards TEXT NOT NULL,
  event_id INTEGER NOT NULL REFERENCES events(id),
  PRIMARY KEY (plan_id, item_id)
);
CREATE TABLE IF NOT EXISTS projection_watermarks (
  projection TEXT PRIMARY KEY,
  through_event_id INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS node_cursors (
  kind TEXT PRIMARY KEY,
  event_id INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS heartbeats (
  process TEXT NOT NULL,
  type TEXT NOT NULL,
  ts TEXT NOT NULL,
  payload TEXT NOT NULL,
  PRIMARY KEY (process, type)
);
`

const PROJECTION_ORDER: Readonly<Record<string, string>> = { prs: 'pr', cards: 'card_id', tasks: 'task_key', mains: 'sha', chains: 'dir', roles: 'role', decisions: 'decision_id', card_bodies: 'card_id', plans: 'plan_id', card_releases: 'card_id', plan_items: 'plan_id, item_id', [OWNER_WAITS_TABLE]: 'id' }
export const IN_ORDER_MARK = 'snapshot'
const REDUCED_IN_ORDER_MARKS = [IN_ORDER_MARK, 'decisions', OWNER_WAITS_TABLE]

const BUS_DIR_BESIDE_THE_DB = 'bus'
const BUS_WORKTREES_DIR = 'worktrees'

export function busWorktreeHomeOf(busPath: string): string {
  const slash = busPath.lastIndexOf('/')
  const besideTheDb = slash < 0 ? '' : busPath.slice(0, slash + 1)
  return `${besideTheDb}${BUS_DIR_BESIDE_THE_DB}/${BUS_WORKTREES_DIR}`
}

const FAKE_WORKTREE_HOME_VARIABLE = 'CONSTRUCT_WORKTREE_HOME'

export function cardTreeOf(env: NodeJS.ProcessEnv, busPath: string, id: string): string {
  const named = env[FAKE_WORKTREE_HOME_VARIABLE]
  return named === undefined || named === '' ? `${busWorktreeHomeOf(busPath)}/${id}` : `${named}/mc-${id}`
}

interface PublishedBusContract {
  bus: { busVersion: number }
}

export function busVersionOfTheContract(factoryContractText: string): number {
  return (JSON.parse(factoryContractText) as PublishedBusContract).bus.busVersion
}

export type DetectionMode = 'shadow' | 'live'

export interface DetectionScope {
  pr?: number
  cardId?: number
}

export interface NodeStep {
  kind: string
  taskKey?: string
}

export function latestStoredEvent(db: DatabaseSync): StoredEvent {
  return db.prepare('SELECT id, ts, type, card_id, pr, head, dedupe_key, payload FROM events ORDER BY id DESC LIMIT 1').get() as unknown as StoredEvent
}

export function busVersionOf(db: DatabaseSync): number {
  const { application_id: stamped } = db.prepare(BUS_VERSION_RECORD).get() as { application_id: number }
  return stamped === NO_APPLICATION_ID ? UNRECORDED_VERSION : stamped
}

export function stampBusVersion(db: DatabaseSync, version: number): void {
  if (!positiveInteger(version))
    throw new Error(`a bus version is a positive integer, not ${version}`)
  db.exec(`${BUS_VERSION_RECORD} = ${version}`)
}

export interface BusEvent {
  ts: string | null
  type: string
  actor: string | null
  cardId: number | null
  pr: number | null
  head: string | null
  dedupeKey: string
  payload: unknown
  legacy: boolean
}

interface EventsQuery {
  types?: readonly string[]
  card?: number
  pr?: number | null
  head?: string
  task?: string
  since?: number
  before?: number
  ids?: readonly number[]
  keys?: readonly string[]
  keyPrefix?: string
  ts?: string
  from?: string
  actorPrefix?: string
  exceptActor?: string
  mentions?: string
  valid?: boolean
  notBy?: string
  withCard?: boolean
  withPr?: boolean
  withHead?: boolean
  present?: readonly string[]
  legacy?: boolean | typeof EITHER_JOURNAL
  newestFirst?: boolean
  limit?: number
}

type EventData = Record<string, unknown>

interface EventRow extends StoredEvent {
  actor: string | null
  legacy: boolean
  data: EventData | null
}

interface JournalRow extends StoredEvent {
  actor: string | null
  legacy: boolean
  data: EventData
}

type ReduceScope = 'pending' | 'rebuild'

interface ReduceCount {
  applied: number
  rejected: number
}

export type FakeFold = (event: StoredEvent) => void

export interface FakeProjections {
  folds: readonly Readonly<Record<string, FakeFold>>[]
}

export interface FakeStoreProjections {
  folds: readonly Readonly<Record<string, Fold>>[]
  incremental: readonly { table: string, folds: Record<string, Fold> }[]
}

export type RejectionClass = new (reason: string) => Error

export interface BusFakeOptions {
  isRejection?: (error: unknown) => boolean
}

const FIXED_ACTORS = new Set(['netwatch', 'reducer', 'owner', 'policy'])
const WORKER_ACTOR = /^worker:[a-z][a-z-]*:[^:\s]+$/
const FULL_SHA = /^[0-9a-f]{40}$/
const DECISIONS_CUT_OVER = 'decisions.cut-over'
const REJECTED = 'reducer.rejected'
const REDUCER_ACTOR = 'reducer'

function positiveInteger(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0
}

function checked(event: BusEvent): BusEvent {
  if (event.type === '')
    throw new Error('an event needs a type')
  if (event.dedupeKey === '')
    throw new Error('an event needs a dedupe_key')
  if (!event.legacy && (event.actor === null || !(FIXED_ACTORS.has(event.actor) || WORKER_ACTOR.test(event.actor))))
    throw new Error(`actor is not one of netwatch | reducer | worker:<kind>:<session> | owner | policy: ${event.actor}`)
  if (!event.legacy && event.ts === null)
    throw new Error('an event needs a ts')
  if (event.pr !== null && !positiveInteger(event.pr))
    throw new Error(`pr is not a positive integer: ${event.pr}`)
  if (event.head !== null && !FULL_SHA.test(event.head))
    throw new Error(`head is not a full sha: ${event.head}`)
  if (event.payload === undefined)
    throw new Error('an event needs a payload')
  return event
}

function payloadTextOf(event: BusEvent): string {
  return typeof event.payload === 'string' ? event.payload : JSON.stringify(event.payload)
}

function decisionsCutOverAt(ts: string): BusEvent {
  return { ts, type: DECISIONS_CUT_OVER, actor: REDUCER_ACTOR, cardId: null, pr: null, head: null, dedupeKey: DECISIONS_CUT_OVER, payload: {}, legacy: false }
}

function rejectionOf(event: StoredEvent, error: unknown): BusEvent {
  return {
    ts: event.ts,
    type: REJECTED,
    actor: REDUCER_ACTOR,
    cardId: event.card_id,
    pr: event.pr,
    head: event.head,
    dedupeKey: `${REJECTED}:${event.dedupe_key}`,
    payload: { event_id: event.id, type: event.type, reason: error instanceof Error ? error.message : String(error) },
    legacy: false,
  }
}

function dataOf(payload: string): EventData | null {
  try {
    const parsed = JSON.parse(payload) as unknown
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as EventData : null
  }
  catch {
    return null
  }
}

function isJson(payload: string): boolean {
  try {
    JSON.parse(payload)
    return true
  }
  catch {
    return false
  }
}

function taskKeyOf(payload: string): unknown {
  return dataOf(payload)?.task_key
}

function storedOf(row: EventRow): StoredEvent {
  return { id: row.id, ts: row.ts, type: row.type, card_id: row.card_id, pr: row.pr, head: row.head, dedupe_key: row.dedupe_key, payload: row.payload }
}

function narrowedInTheStore({ types, card, pr, since, before, ids }: EventsQuery): { where: string, values: (string | number | null)[] } {
  const listed = (list: readonly unknown[] | undefined): string | undefined => list === undefined ? undefined : JSON.stringify(list)
  const terms = ([
    ['type IN (SELECT value FROM json_each(?))', listed(types)],
    ['card_id IS ?', card],
    ['pr IS ?', pr],
    ['id > ?', since],
    ['id < ?', before],
    ['id IN (SELECT value FROM json_each(?))', listed(ids)],
  ] as const).flatMap(([term, value]) => value === undefined ? [] : [{ term, value }])
  return { where: terms.length === 0 ? '' : `WHERE ${terms.map(each => each.term).join(' AND ')}`, values: terms.map(each => each.value) }
}

function matches(row: EventRow, query: EventsQuery): boolean {
  const legacy = query.legacy ?? false
  return (legacy === EITHER_JOURNAL || row.legacy === legacy)
    && (query.types === undefined || query.types.includes(row.type))
    && (query.card === undefined || row.card_id === query.card)
    && (query.pr === undefined || row.pr === query.pr)
    && (query.head === undefined || row.head === query.head)
    && (query.task === undefined || taskKeyOf(row.payload) === query.task)
    && (query.since === undefined || row.id > query.since)
    && (query.before === undefined || row.id < query.before)
    && (query.ids === undefined || query.ids.includes(row.id))
    && (query.keys === undefined || query.keys.includes(row.dedupe_key))
    && (query.keyPrefix === undefined || (row.dedupe_key ?? '').startsWith(query.keyPrefix))
    && (query.ts === undefined || row.ts === query.ts)
    && (query.from === undefined || (row.ts !== null && row.ts >= query.from))
    && (query.exceptActor === undefined || (row.actor !== null && row.actor !== query.exceptActor))
    && (query.actorPrefix === undefined || (row.actor !== null && row.actor.startsWith(query.actorPrefix)))
    && (query.notBy === undefined || row.actor !== query.notBy)
    && (query.mentions === undefined || row.payload.includes(query.mentions))
    && (query.valid !== true || isJson(row.payload))
    && (query.withCard !== true || row.card_id !== null)
    && (query.withPr !== true || row.pr !== null)
    && (query.withHead !== true || row.head !== null)
    && (query.present ?? []).every(field => row.data?.[field] !== undefined && row.data[field] !== null)
}

export class BusFake {
  private readonly rows: EventRow[] = []
  private readonly keys = new Set<string>()
  private nextId = 1
  private reducedThrough = 0
  private readonly isRejection: (error: unknown) => boolean

  constructor(options: BusFakeOptions = {}) {
    this.isRejection = options.isRejection ?? (() => false)
  }

  append(event: BusEvent): boolean {
    const valid = checked(event)
    const id = this.nextId++
    if (this.keys.has(valid.dedupeKey))
      return false
    const payload = payloadTextOf(valid)
    this.keys.add(valid.dedupeKey)
    this.rows.push({
      id,
      ts: valid.ts as string,
      type: valid.type,
      actor: valid.actor,
      card_id: valid.cardId,
      pr: valid.pr,
      head: valid.head,
      dedupe_key: valid.dedupeKey,
      payload,
      legacy: valid.legacy,
      data: dataOf(payload),
    })
    return true
  }

  events(query: EventsQuery = {}): EventRow[] {
    if (query.types?.length === 0 || query.ids?.length === 0 || query.keys?.length === 0)
      return []
    const found = this.rows.filter(row => matches(row, query))
    const ordered = query.newestFirst === true ? found.reverse() : found
    const limited = query.limit === undefined ? ordered : ordered.slice(0, Math.max(0, Math.trunc(query.limit)))
    return limited.map(row => ({ ...row, data: dataOf(row.payload) }))
  }

  all(types?: readonly string[], query: Omit<EventsQuery, 'types'> = {}): EventRow[] {
    return this.events({ ...query, types })
  }

  ofCard(card: number, query: Omit<EventsQuery, 'card'> = {}): EventRow[] {
    return this.events({ ...query, card })
  }

  ofPr(pr: number, query: Omit<EventsQuery, 'pr'> = {}): EventRow[] {
    return this.events({ ...query, pr })
  }

  byId(id: number): EventRow | null {
    return this.events({ ids: [id], legacy: 'either' })[0] ?? null
  }

  latest(query: EventsQuery): EventRow | null {
    return this.events({ ...query, newestFirst: true, limit: 1 })[0] ?? null
  }

  perCard(query: Omit<EventsQuery, 'card'> = {}): Map<number, EventRow[]> {
    const grouped = new Map<number, EventRow[]>()
    for (const row of this.events(query)) {
      if (row.card_id === null)
        continue
      grouped.set(row.card_id, [...grouped.get(row.card_id) ?? [], row])
    }
    return new Map([...grouped].sort(([a], [b]) => a - b))
  }

  reduce(scope: ReduceScope, projections: FakeProjections): ReduceCount {
    const folds: Record<string, FakeFold> = Object.assign({}, ...projections.folds)
    this.append(decisionsCutOverAt(new Date().toISOString()))
    const target = this.rows.at(-1)?.id ?? 0
    const from = scope === 'rebuild' ? 0 : this.reducedThrough
    const count: ReduceCount = { applied: 0, rejected: 0 }
    const due = this.rows.filter(row => row.id > from && row.id <= target && !row.legacy && Object.hasOwn(folds, row.type))
    for (const row of due) {
      if (this.applied(row, folds[row.type]!))
        count.applied += 1
      else
        count.rejected += 1
    }
    this.reducedThrough = Math.max(from, target)
    return count
  }

  private applied(row: EventRow, fold: FakeFold): boolean {
    try {
      fold(storedOf(row))
      return true
    }
    catch (error) {
      if (!this.isRejection(error))
        throw error
      this.append(rejectionOf(row, error))
      return false
    }
  }
}

const READ_ONLY_DATABASE = /readonly database/

function laySchemaWhereWritable(db: DatabaseSync): void {
  try {
    db.exec(STORE_SCHEMA)
  }
  catch (error) {
    if (!READ_ONLY_DATABASE.test(String(error)))
      throw error
  }
}

export class BusFakeStore {
  constructor(readonly db: DatabaseSync, private readonly rejection: RejectionClass) {
    laySchemaWhereWritable(db)
  }

  append(event: BusEvent): boolean {
    const valid = checked(event)
    const result = this.db.prepare('INSERT INTO events (ts, type, actor, card_id, pr, head, dedupe_key, payload, legacy) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (dedupe_key) DO NOTHING')
      .run(valid.ts, valid.type, valid.actor, valid.cardId, valid.pr, valid.head, valid.dedupeKey, payloadTextOf(valid), valid.legacy ? 1 : 0)
    return Number(result.changes) === 1
  }

  reduce(scope: ReduceScope, projections: FakeStoreProjections): ReduceCount {
    const folds: Record<string, Fold> = Object.assign({}, ...projections.folds)
    this.append(decisionsCutOverAt(new Date().toISOString()))
    const target = this.numberIn('SELECT max(id) AS n FROM events')
    const from = scope === 'rebuild' ? 0 : this.numberIn('SELECT user_version AS n FROM pragma_user_version')
    return from >= target ? { applied: 0, rejected: 0 } : this.foldedFromTheStart(folds, from, target, projections.incremental.map(each => each.table))
  }

  dump(): string {
    return JSON.stringify(Object.fromEntries(Object.entries(PROJECTION_ORDER).map(([table, key]) => [table, this.db.prepare(`SELECT * FROM ${table} ORDER BY ${key}`).all()])))
  }

  private numberIn(query: string): number {
    return Number((this.db.prepare(query).get() as { n: number }).n)
  }

  within<T>(work: () => T): T {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = work()
      this.db.exec('COMMIT')
      return result
    }
    catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  reject(reason: string): never {
    const Rejection = this.rejection
    throw new Rejection(reason)
  }

  journal(types: readonly string[], card?: number): JournalRow[] {
    const rows = this.db.prepare(`SELECT * FROM events WHERE type IN (${types.map(() => '?').join(', ')}) ${card === undefined ? '' : 'AND card_id = ?'} ORDER BY id`)
      .all(...types, ...(card === undefined ? [] : [card])) as unknown as (StoredEvent & { actor: string | null, legacy: number })[]
    return rows.map(row => ({ ...row, legacy: row.legacy === 1, data: dataOf(row.payload) ?? {} }))
  }

  events(query: EventsQuery = {}): EventRow[] {
    const { where, values } = narrowedInTheStore(query)
    const rows = this.db.prepare(`SELECT * FROM events ${where} ORDER BY id`).all(...values) as unknown as (StoredEvent & { actor: string | null, legacy: number })[]
    const found = rows.map(row => ({ ...row, legacy: row.legacy === 1, data: dataOf(row.payload) })).filter(row => matches(row, query))
    const ordered = query.newestFirst === true ? found.reverse() : found
    return query.limit === undefined ? ordered : ordered.slice(0, query.limit)
  }

  byKey(dedupeKey: string): JournalRow | null {
    const row = this.db.prepare('SELECT * FROM events WHERE dedupe_key = ?').get(dedupeKey) as unknown as (StoredEvent & { actor: string | null, legacy: number }) | undefined
    return row === undefined ? null : { ...row, legacy: row.legacy === 1, data: dataOf(row.payload) ?? {} }
  }

  recordBeat({ process, type, ts, payload }: { process: string, type: string, ts: string, payload: unknown }): boolean {
    const beat = this.db.prepare(`INSERT INTO ${HEARTBEATS} (process, type, ts, payload) VALUES (?, ?, ?, ?) ON CONFLICT (process, type) DO UPDATE SET ts = excluded.ts, payload = excluded.payload WHERE excluded.ts >= ${HEARTBEATS}.ts`)
    return Number(beat.run(process, type, ts, JSON.stringify(payload)).changes) === 1
  }

  appendedAndFolded(event: BusEvent, table: string, folds: Readonly<Record<string, Fold>>): boolean {
    const before = this.numberIn('SELECT max(id) AS n FROM events')
    const appended = this.append(event)
    const marked = this.numberIn(`SELECT max(through_event_id) AS n FROM projection_watermarks WHERE projection = '${table}'`)
    const from = marked === 0 ? before : marked
    const through = this.numberIn('SELECT max(id) AS n FROM events')
    for (const stored of this.foldable(folds, from, through)) {
      const rejection = this.rejectionBy(stored, folds[stored.type]!)
      if (rejection !== null)
        this.append(rejectionOf(stored, rejection))
    }
    this.mark([table], through)
    return appended
  }

  private foldable(folds: Readonly<Record<string, Fold>>, after: number, through: number): StoredEvent[] {
    const journal = this.db.prepare('SELECT id, ts, type, card_id, pr, head, dedupe_key, payload FROM events WHERE id > ? AND id <= ? AND legacy = 0 ORDER BY id').all(after, through) as unknown as StoredEvent[]
    return journal.filter(each => Object.hasOwn(folds, each.type))
  }

  private foldedFromTheStart(folds: Readonly<Record<string, Fold>>, countedAfter: number, target: number, incremental: readonly string[]): ReduceCount {
    const count: ReduceCount = { applied: 0, rejected: 0 }
    return this.within(() => {
      this.dropTheRealReducersSnapshot()
      this.clearProjections()
      for (const event of this.foldable(folds, 0, target)) {
        const rejection = this.rejectionBy(event, folds[event.type]!)
        if (event.id <= countedAfter)
          continue
        count[rejection === null ? 'applied' : 'rejected'] += 1
        if (rejection !== null)
          this.append(rejectionOf(event, rejection))
      }
      this.markReduced([...REDUCED_IN_ORDER_MARKS, ...incremental], target)
      return count
    })
  }

  private dropTheRealReducersSnapshot(): void {
    for (const table of Object.keys(PROJECTION_ORDER))
      this.db.exec(`DROP TABLE IF EXISTS ${table}_snapshot;`)
  }

  private clearProjections(): void {
    for (const table of Object.keys(PROJECTION_ORDER))
      this.db.exec(`DELETE FROM ${table}; DELETE FROM main.sqlite_sequence WHERE name = '${table}';`)
  }

  lastEventId(): number {
    return this.numberIn('SELECT max(id) AS n FROM events')
  }

  watermarkOf(projection: string): number {
    return this.numberIn(`SELECT max(through_event_id) AS n FROM projection_watermarks WHERE projection = '${projection}'`)
  }

  reduceProjection({ table, folds }: BusProjection): void {
    const through = this.lastEventId()
    for (const stored of this.foldable(folds, this.watermarkOf(table), through)) {
      const rejection = this.rejectionBy(stored, folds[stored.type]!)
      if (rejection !== null)
        this.append(rejectionOf(stored, rejection))
    }
    this.mark([table], through)
  }

  mark(marks: readonly string[], through: number): void {
    const mark = this.db.prepare('INSERT INTO projection_watermarks (projection, through_event_id) VALUES (?, ?) ON CONFLICT (projection) DO UPDATE SET through_event_id = excluded.through_event_id')
    for (const projection of marks)
      mark.run(projection, through)
  }

  private markReduced(marks: readonly string[], through: number): void {
    this.mark(marks, through)
    this.db.exec(`PRAGMA user_version = ${through}`)
  }

  private rejectionBy(event: StoredEvent, fold: Fold): Error | null {
    this.db.exec('SAVEPOINT fake_event')
    try {
      fold(this.db, event)
      this.db.exec('RELEASE fake_event')
      return null
    }
    catch (error) {
      this.db.exec('ROLLBACK TO fake_event; RELEASE fake_event')
      if (!(error instanceof this.rejection))
        throw error
      return error
    }
  }
}

const QUEUE_NAMES = ['review', 'update', 'merge', 'answer', 'launch', 'restart', 'close', 'witness', 'quality', 'vitest'] as const

export type Queue = typeof QUEUE_NAMES[number]

export interface QueuedTask {
  queue: Queue
  cardId: number
  pr?: number
  head?: string
  generation?: string
  input?: { prBody: string, cardBody: string | null }
  stop?: number
  cardBody?: string
  base?: string
  prBody?: string
  action?: string
  decision?: number
}

export type Lease = BusLease<Queue>

interface TaskRow {
  id: number
  task_key: string
  queue: Queue
  card_id: number
  pr: number | null
  head: string | null
  state: string
  lease_gen: number
  lease_until: string | null
  failures: number
  event_id: number
}

interface PullHead {
  pr: number
  state: string | null
  head: string | null
}

interface LeaseOrder {
  onePerCard: boolean
  firstCards: readonly number[]
}

interface HeldByExecutors {
  tasks: readonly string[]
  cards: readonly number[]
  prs: readonly number[]
}

export interface HolderStart {
  pid: number
  started: string
}

export interface QueueStarter {
  worker: string
  pid: number
  generation: string
}

type LiveIdentity = ((pid: number) => { lstart: string } | null) | undefined

interface WorkerStart {
  worker: string
  pid: number
  started: string
  instance: string
  generation: string
  pgid: number | null
  lstart: string
}

interface ExecutorStart {
  mode: 'child' | 'inline'
  instance: string
  generation: string
  pid: number
  pgid: number
  lstart: string
  kind: string
  taskKey: string
  tree: string | null
}

interface ExecutorEnd {
  instance: string
  pid: number
  taskKey: string
  exit: number | null
  signal: string | null
}

interface RegisteredExecutor {
  mode: string
  instance: string
  pid: number
  lstart: string
  kind: string
  taskKey: string
  tree: string | null
}

type ExecutorAlive = ((executor: RegisteredExecutor) => boolean) | undefined

type EventsOf = (types: readonly string[]) => readonly StoredEvent[]

interface QueueHolder {
  worker: string
  pid: number
  lstart: string
  generation: string
}

interface LiftAsk {
  pr?: number
  lift?: WaitLift
}

const TASK_ENQUEUED: EventType = 'task.enqueued'
const TASK_SUPERSEDED: EventType = 'task.superseded'
const TASK_REQUEUED: EventType = 'task.requeued'
const TASK_WITHDRAWN: EventType = 'task.withdrawn'
const TASK_LEASED: EventType = 'task.leased'
const TASK_RENEWED: EventType = 'task.renewed'
const TASK_RELEASED: EventType = 'task.released'
const TASK_COMPLETED: EventType = 'task.completed'
const TASK_FAILED: EventType = 'task.failed'
const TASK_EXPIRED: EventType = 'task.expired'
const SESSION_HEARTBEAT: EventType = 'session.heartbeat'
const BOARD_ALARM: EventType = 'board.alarm'
const CARD_STOPPED: EventType = 'card.stopped'
const CARD_ADMITTED: EventType = 'card.admitted'
const CARD_VERIFIED: EventType = 'card.verified'
const MERGE_DONE: EventType = 'merge.done'
const PR_CLOSED: EventType = 'pr.closed'
const PR_OPENED: EventType = 'pr.opened'
const PR_OBSERVED: EventType = 'pr.observed'
const MAIN_ADVANCED: EventType = 'main.advanced'
const CHILD_STARTED: EventType = 'child.started'
const CHILD_ENDED: EventType = 'child.ended'
const SIGNAL_SENT: EventType = 'signal.sent'
const WORKER_STARTED: EventType = 'worker.started'
const WORKER_RETIRING: EventType = 'worker.retiring'
const GENERATION_ENDED: EventType = 'generation.ended'
const LEASES_DRAINING: EventType = 'leases.draining'
const SUPERVISOR_RESTARTED: EventType = 'supervisor.restarted'
const NODE_DETECTED: EventType = 'node.detected'
const PROCESS_HEARTBEAT: EventType = 'process.heartbeat'
const WITNESS_RECORDED: EventType = 'witness.recorded'
const REVIEW_RECORDED: EventType = 'review.recorded'
const MERGE_BEFORE_THE_BUS = 'merge'
const BACKFILLED: typeof BACKFILL_SOURCE = 'backfill'
const REVIVED: typeof REVIVE_SOURCE = 'revive'

export const LEASE_MS = 30 * 60_000
export const RENEW_MS = 10 * 60_000
export const HANDOVER_DEADLINE_MS = LEASE_MS
export const DERIVE_EVERY_TICKS = 5
export const RETIRED_UNSTARTED = 'retired_unstarted'
export const RETIRED_FIELD = 'retired'
export const FAILURES_TO_STOP = 3
export const LEASED = 'leased'
export const COMPLETED = 'completed'
export const STOPPED = 'stopped'
export const LEASE_EXPIRED = 'lease_expired'
const HOLDER_STOPPED = 'holder_stopped'
export const RESTART_CUT = 'restart_cut'
export const HOLDER_DEAD = 'holder_dead'
export const WORKER_HUNG = 'worker_hung'
export const HOLDER_UNPROVEN = 'holder_unproven'
export const QUEUE_HELD = 'queue_held'
export const LEASE_NOT_RECORDED = 'lease_not_recorded'
export const STALE_ADMISSION = 'stale_admission'
export const MERGE_REFUSED = 'merge_refused'
export const DOWNGRADE_WAIT_OPEN = 'downgrade_wait_open'
export const LAUNCH_STOP_WITH_NO_PULL_REQUEST = 'card.stopped:no-pull-request:'
const CARD_ANSWERED: EventType = 'card.answered'
const CARD_STARTED: EventType = 'card.started'
const CARD_CLOSED: EventType = 'card.closed'
const CARD_DROPPED: EventType = 'card.dropped'
const UPDATE_DONE: EventType = 'update.done'
const CI_RERUN_REQUESTED: EventType = 'ci.rerun.requested'
const LANE_ASSIGNED: EventType = 'lane.assigned'
const INTAKE_EVENT = 'intake'
const INTAKE_MOVE_EVENT = 'intake-move'
const QUESTION_AGENT = 'question.agent'
const QUESTION_OWNER = 'question.owner'
const QUEUED = 'queued'
const WITHDRAWN = 'withdrawn'
const SUPERSEDED = 'superseded'
const POLICY = 'policy'
const SAME_START_WITHIN_MS = 2_000
export const BOARD_TIMER_PROCESS = 'bus:board-timer'
const OPEN_FOR_OTHER_PROCESSES = 'PRAGMA busy_timeout = 30000; PRAGMA journal_mode = WAL;'

const IN_ARRIVAL_ORDER: LeaseOrder = { onePerCard: false, firstCards: [] }
const HELD_BY_NOBODY: HeldByExecutors = { tasks: [], cards: [], prs: [] }
const QUEUES_IN_THE_CARD_TREE: readonly Queue[] = ['answer', 'launch']
const QUEUES_IN_THE_NODE_PROCESS: readonly Queue[] = ['update', 'merge', 'close']
const QUEUES_OF_A_GENERATION: readonly Queue[] = ['launch', 'quality', 'vitest']
const QUEUES_OF_A_CARD_BODY: readonly Queue[] = ['answer', 'witness', 'close']
const QUEUES_OF_AN_ACTION: readonly Queue[] = ['answer', 'update']
const QUEUES_OF_A_DECISION: readonly Queue[] = ['answer', 'merge', 'update']
const QUEUES_REOPENED_AFTER_COMPLETION: readonly Queue[] = ['answer', 'update']
const REOPENED_BY_THE_CARD_DECISION = 'card_decision'

const BODY_SHA = /^[0-9a-f]{8,64}$/
const ACTION_WORD = /^[a-z][a-z0-9-]*$/
const RETRY_AFTER = /retry after (\d+) s/

const KEY_TAILS: Partial<Record<Queue, RegExp>> = {
  answer: /(?::card-body-(?<cardBody>[0-9a-f]{8,64}))?(?::act-(?<action>[a-z][a-z0-9-]*))?(?::decision-(?<decision>[1-9]\d*))?(?::stop-(?<stop>[1-9]\d*))?$/,
  update: /(?::act-(?<action>[a-z][a-z0-9-]*))?(?::decision-(?<decision>[1-9]\d*))?$/,
  merge: /(?::pr-body-(?<prBody>[0-9a-f]{8,64}))?(?::decision-(?<decision>[1-9]\d*))?$/,
  witness: /(?::card-body-(?<cardBody>[0-9a-f]{8,64}))?(?::base-(?<base>[0-9a-f]{40}))?$/,
  close: /(?::card-body-(?<cardBody>[0-9a-f]{8,64}))?$/,
}
const REVIEW_INPUT_TAIL = /:pr-body-(?<prBody>[0-9a-f]{8,64}):card-body-(?<cardBody>[0-9a-f]{8,64}|-)$/

export function taskKey(task: Pick<QueuedTask, 'queue' | 'cardId' | 'pr' | 'head' | 'generation' | 'input'>): string {
  if (!QUEUE_NAMES.includes(task.queue))
    throw new Error(`unknown queue: ${task.queue}`)
  if (!positiveInteger(task.cardId))
    throw new Error(`card_id is not a positive integer: ${task.cardId}`)
  if (task.pr !== undefined && !positiveInteger(task.pr))
    throw new Error(`pr is not a positive integer: ${task.pr}`)
  if (task.head !== undefined && !FULL_SHA.test(task.head))
    throw new Error(`head is not a full sha: ${task.head}`)
  if (task.generation !== undefined) {
    if (task.generation === '' || task.pr !== undefined || task.head !== undefined)
      throw new Error(`a generation names a task with no pr and no head: ${task.generation}`)
    return `${task.queue}:${task.cardId}:${task.generation}`
  }
  return `${task.queue}:${task.cardId}:${task.pr ?? '-'}:${task.head ?? '-'}${reviewInputSegment(task)}`
}

function reviewInputSegment({ queue, pr, head, input }: Pick<QueuedTask, 'queue' | 'pr' | 'head' | 'input'>): string {
  if (input === undefined)
    return ''
  if (queue !== 'review' || pr === undefined || head === undefined)
    throw new Error(`only a review task of a pull request head carries a review input: ${queue}`)
  if (!BODY_SHA.test(input.prBody) || (input.cardBody !== null && !BODY_SHA.test(input.cardBody)))
    throw new Error(`a review input is a pull request body sha and a card body sha: ${input.prBody}, ${input.cardBody}`)
  return `:pr-body-${input.prBody}:card-body-${input.cardBody ?? '-'}`
}

function segment(name: string, value: string | number | undefined, fits: boolean, refusal: string): string {
  if (value === undefined)
    return ''
  if (!fits)
    throw new Error(refusal)
  return `:${name}-${value}`
}

export function keyOf(task: QueuedTask): string {
  const { queue, cardBody, base, prBody, action, decision, stop } = task
  return [
    taskKey(task),
    segment('card-body', cardBody, QUEUES_OF_A_CARD_BODY.includes(queue) && BODY_SHA.test(cardBody ?? ''), `only an answer task carries a card body sha, or a witness or a close task: ${queue}, ${cardBody}`),
    segment('base', base, queue === 'witness' && cardBody !== undefined && FULL_SHA.test(base ?? ''), `only a witness task with a card body carries a base sha: ${queue}, ${base}`),
    segment('pr-body', prBody, queue === 'merge' && task.pr !== undefined && BODY_SHA.test(prBody ?? ''), `only a merge task of a pull request carries a pull request body sha: ${queue}, ${prBody}`),
    segment('act', action, QUEUES_OF_AN_ACTION.includes(queue) && ACTION_WORD.test(action ?? ''), `only an answer or an update task carries the action it stands for, a lowercase word: ${queue}, ${action}`),
    segment('decision', decision, QUEUES_OF_A_DECISION.includes(queue) && positiveInteger(decision ?? 0), `only an answer task carries a decision id, or a merge or an update task the card's decision withdraws: ${queue}, ${decision}`),
    stop === undefined ? '' : `:stop-${stop}`,
  ].join('')
}

export function answerCardBodyOf(row: { card_body?: unknown }): string | undefined {
  return typeof row.card_body === 'string' && BODY_SHA.test(row.card_body) ? row.card_body : undefined
}

function segmentsOfKey(queue: Queue, key: string): Partial<QueuedTask> {
  if (queue === 'review') {
    const input = REVIEW_INPUT_TAIL.exec(key)?.groups
    return input === undefined ? {} : { input: { prBody: input.prBody!, cardBody: input.cardBody === '-' ? null : input.cardBody! } }
  }
  const found = KEY_TAILS[queue]?.exec(key)?.groups ?? {}
  const numberOf = (text: string | undefined): number | undefined => text === undefined ? undefined : Number(text)
  return { cardBody: found.cardBody, base: found.base, prBody: found.prBody, action: found.action, decision: found.stop === undefined ? numberOf(found.decision) : undefined, stop: numberOf(found.stop) }
}

export function actionOfKey(queue: Queue, key: string): string | undefined {
  return segmentsOfKey(queue, key).action
}

export function generationFieldOnFake(generation: string | undefined): { generation?: string } {
  return generation === undefined ? {} : { generation }
}

function generationOf(row: Pick<TaskRow, 'task_key' | 'queue' | 'card_id' | 'pr' | 'head'>): { generation?: string } {
  const prefix = `${row.queue}:${row.card_id}:`
  const named = QUEUES_OF_A_GENERATION.includes(row.queue) && row.pr === null && row.head === null && row.task_key !== `${prefix}-:-` && row.task_key.startsWith(prefix)
  return named ? { generation: row.task_key.slice(prefix.length) } : {}
}

function leaseUntil(ts: string): string {
  return new Date(Date.parse(ts) + LEASE_MS).toISOString()
}

function holdsATree(data: EventData): boolean {
  return data.tree !== null && typeof data.tree === 'object' && !Array.isArray(data.tree)
}

function leaseOf(row: TaskRow, actor: string): Lease {
  return { taskKey: row.task_key, queue: row.queue, cardId: row.card_id, pr: row.pr, head: row.head, leaseGen: row.lease_gen, actor }
}

function carrying(tree: BusCarriedTree | undefined): { tree?: BusCarriedTree } {
  return tree === undefined ? {} : { tree }
}

function queueEvent(ts: string, type: EventType, task: QueuedTask, after?: number, fields: EventData = {}): BusEvent {
  const key = keyOf(task)
  return {
    ts,
    type,
    actor: POLICY,
    cardId: task.cardId,
    pr: task.pr ?? null,
    head: task.head ?? null,
    dedupeKey: `${type}:${key}${after === undefined ? '' : `:after-${after}`}`,
    payload: { task_key: key, queue: task.queue, ...(task.generation === undefined ? {} : { generation: task.generation }), ...fields },
    legacy: false,
  }
}

function leaseEvent(ts: string, type: EventType, actor: string, row: TaskRow, leaseGen: number, fields: EventData = {}, suffix = `:${leaseGen}`): BusEvent {
  return { ts, type, actor, cardId: row.card_id, pr: row.pr, head: row.head, dedupeKey: `${type}:${row.task_key}${suffix}`, payload: { task_key: row.task_key, queue: row.queue, ...generationOf(row), lease_gen: leaseGen, ...fields }, legacy: false }
}

export function mustWait(error: unknown): error is Error & { retryAfterSeconds: number } {
  const { taskMustWait, retryAfterSeconds }: EventData = error instanceof Error ? { ...error } : {}
  return taskMustWait === true && typeof retryAfterSeconds === 'number'
}

export function retryAfterSecondsIn(message: string): number | null {
  const seconds = RETRY_AFTER.exec(message)?.[1]
  return seconds === undefined ? null : Number(seconds)
}

function retryAfterIn(ts: string, context: readonly BusEventDraft[]): string | null {
  for (const { payload } of context) {
    const detail = (payload as EventData | null)?.detail
    const seconds = typeof detail === 'string' ? retryAfterSecondsIn(detail) : null
    if (seconds !== null)
      return new Date(Date.parse(ts) + seconds * 1000).toISOString()
  }
  return null
}

export function nodeProcess(kind: Exclude<Queue, 'restart'>): string {
  return `bus:${kind}`
}

export function renewedByTheSupervisorFor(executorPid: number): string {
  return `worker:supervisor:executor-${executorPid}`
}

export function prTree(pr: number | null): string | null {
  return pr === null ? null : `pr:${pr}`
}

function sameStart(recorded: string, running: string): boolean {
  return Math.abs(Date.parse(recorded) - Date.parse(running)) < SAME_START_WITHIN_MS
}

function runsNow({ pid, lstart }: { pid: number, lstart: string }, startOf: NonNullable<LiveIdentity>): boolean {
  const running = startOf(pid)
  return running !== null && sameStart(lstart, running.lstart)
}

export function aliveBy(startOf: LiveIdentity): ExecutorAlive {
  return startOf === undefined ? undefined : executor => runsNow(executor, startOf)
}

type HolderJudgement = 'freed' | 'hung' | 'unproven' | 'renewed' | 'returned'

function startIn(data: EventData | undefined): HolderStart | null {
  const { pid, started } = data ?? {}
  return typeof pid === 'number' && positiveInteger(pid) && typeof started === 'string' && !Number.isNaN(Date.parse(started)) ? { pid, started } : null
}

function standingOf(start: HolderStart | null, startOf: BusProcessStartOf): 'alive' | 'dead' | 'unproven' {
  const running = start === null ? null : startOf(start.pid)
  if (running === null || running.state === 'unreadable')
    return 'unproven'
  return running.state === 'running' && sameStart(start!.started, running.started) ? 'alive' : 'dead'
}

function executorIn(data: EventData): RegisteredExecutor | null {
  const { mode, instance, pid, lstart, kind, task_key: key, tree } = data
  const readable = typeof pid === 'number' && typeof lstart === 'string' && typeof key === 'string'
  return readable ? { mode: String(mode), instance: String(instance), pid, lstart, kind: String(kind), taskKey: key, tree: typeof tree === 'string' ? tree : null } : null
}

function unendedExecutors(events: EventsOf): RegisteredExecutor[] {
  const unended = new Map<string, RegisteredExecutor>()
  for (const event of events([CHILD_STARTED, CHILD_ENDED])) {
    const data = dataOf(event.payload) ?? {}
    const run = JSON.stringify([data.instance, data.pid, data.task_key])
    const executor = event.type === CHILD_STARTED ? executorIn(data) : null
    if (executor === null)
      unended.delete(run)
    else
      unended.set(run, executor)
  }
  return [...unended.values()]
}

function namedInKey(key: string, part: number): number[] {
  const named = Number(key.split(':')[part])
  return positiveInteger(named) ? [named] : []
}

export function heldByLiveExecutors(events: EventsOf, alive: ExecutorAlive): HeldByExecutors {
  const live = unendedExecutors(events).filter(executor => alive === undefined || alive(executor))
  const ofQueues = (queues: readonly string[]): RegisteredExecutor[] => live.filter(executor => queues.includes(executor.kind))
  return {
    tasks: live.map(executor => executor.taskKey),
    cards: ofQueues(QUEUES_IN_THE_CARD_TREE).filter(executor => executor.tree !== null).flatMap(executor => namedInKey(executor.taskKey, 1)),
    prs: ofQueues(QUEUES_IN_THE_NODE_PROCESS).flatMap(executor => namedInKey(executor.taskKey, 2)),
  }
}

function holderIn(event: JournalRow): QueueHolder {
  const { pid, lstart, started, generation } = event.data
  return { worker: event.actor ?? '', pid: Number(pid), lstart: String(lstart ?? started ?? ''), generation: String(generation ?? '') }
}

function processEvent(ts: string, type: EventType, actor: string, key: string, payload: EventData): BusEvent {
  return { ts, type, actor, cardId: null, pr: null, head: null, dedupeKey: `${type}:${key}`, payload, legacy: false }
}

function heldElsewhere(row: TaskRow, held: HeldByExecutors): boolean {
  return held.tasks.includes(row.task_key)
    || (QUEUES_IN_THE_CARD_TREE.includes(row.queue) && held.cards.includes(row.card_id))
    || (QUEUES_IN_THE_NODE_PROCESS.includes(row.queue) && row.pr !== null && held.prs.includes(row.pr))
}

function byGrant(firstCards: readonly number[]): (a: TaskRow, b: TaskRow) => number {
  const ranks = (row: TaskRow): number[] => [
    row.task_key.startsWith(`${row.queue}:${row.card_id}:owner-`) ? 0 : 1,
    firstCards.includes(row.card_id) ? 0 : 1,
    row.queue === 'review' ? row.event_id : row.id,
  ]
  return (a, b) => ranks(a).map((rank, at) => rank - ranks(b)[at]!).find(difference => difference !== 0) ?? 0
}

export class FakeStaleLease extends Error {}

export interface TaskBusParts {
  staleLease?: new (reason: string) => Error
  archivedMerged?: (db: DatabaseSync) => readonly number[]
}

class TaskQueueFake {
  readonly folds: Readonly<Record<string, Fold>>

  constructor(private readonly store: BusFakeStore, private readonly parts: TaskBusParts) {
    this.folds = {
      [TASK_ENQUEUED]: (_db, event) => this.foldEnqueued(event),
      [TASK_SUPERSEDED]: (_db, event) => this.foldMoved(event, SUPERSEDED),
      [TASK_WITHDRAWN]: (_db, event) => this.foldMoved(event, WITHDRAWN),
      [TASK_REQUEUED]: (_db, event) => this.foldRequeued(event),
      [TASK_LEASED]: (_db, event) => this.foldLeased(event),
      [TASK_RENEWED]: (_db, event) => this.foldHeld(event, () => ({ lease_until: leaseUntil(event.ts) })),
      [TASK_COMPLETED]: (_db, event) => this.foldHeld(event, () => ({ state: COMPLETED, lease_until: null })),
      [TASK_RELEASED]: (_db, event) => this.foldHeld(event, () => ({ state: QUEUED, lease_until: null })),
      [TASK_FAILED]: (_db, event) => this.foldFailed(event),
      [TASK_EXPIRED]: (_db, event) => this.foldFailed(event),
      [SESSION_HEARTBEAT]: (_db, event) => this.foldHeartbeat(event),
    }
  }

  appendedAndReduced(event: BusEvent): boolean {
    return this.store.appendedAndFolded(event, 'tasks', this.folds)
  }

  queueTaskWithin(ts: string, task: QueuedTask): boolean {
    return this.appendedAndReduced(queueEvent(ts, TASK_ENQUEUED, task))
  }

  queueTask(ts: string, task: QueuedTask): boolean {
    return this.store.within(() => this.queueTaskWithin(ts, task))
  }

  supersedeTask(ts: string, task: QueuedTask): boolean {
    const event = queueEvent(ts, TASK_SUPERSEDED, task, this.row(keyOf(task))?.event_id)
    return this.store.within(() => this.appendedAndReduced(event))
  }

  withdrawTaskWithin(ts: string, task: QueuedTask, reason?: string): boolean {
    return this.appendedAndReduced(queueEvent(ts, TASK_WITHDRAWN, task, this.row(keyOf(task))?.event_id, reason === undefined ? {} : { reason }))
  }

  withdrawTask(ts: string, task: QueuedTask, reason?: string): boolean {
    return this.store.within(() => this.withdrawTaskWithin(ts, task, reason))
  }

  leaseNext(pulls: readonly PullHead[], ts: string, queue: Queue, actor: string, order: LeaseOrder = IN_ARRIVAL_ORDER, held: HeldByExecutors = HELD_BY_NOBODY): Lease | null {
    return this.store.within(() => {
      if (this.workerRetiring(actor))
        return null
      const heads = new Set(pulls.filter(pull => pull.head !== null && pull.state === (queue === 'close' ? 'merged' : 'open')).map(pull => `${pull.pr}:${pull.head}`))
      const rows = this.rows('queue = ?', queue)
      const beingWorked = new Set(rows.filter(row => row.state === LEASED).map(row => row.card_id))
      const leasable = rows.filter(row => row.state === QUEUED
        && (row.pr === null || heads.has(`${row.pr}:${row.head}`))
        && !(order.onePerCard && beingWorked.has(row.card_id))
        && !heldElsewhere(row, held)
        && !this.heldBack(row, ts))
      for (const row of leasable.sort(byGrant(order.firstCards))) {
        const lease = this.leased(ts, row, actor)
        if (lease !== null)
          return lease
      }
      return null
    })
  }

  grantOrder(pulls: readonly PullHead[], queue: Queue, order: LeaseOrder = IN_ARRIVAL_ORDER): { taskKey: string, cardId: number }[] {
    const heads = new Set(pulls.filter(pull => pull.head !== null && pull.state === (queue === 'close' ? 'merged' : 'open')).map(pull => `${pull.pr}:${pull.head}`))
    const rows = this.rows('queue = ?', queue)
    const granted = new Set(order.onePerCard ? rows.filter(row => row.state === LEASED).map(row => row.card_id) : [])
    const [now, later]: [TaskRow[], TaskRow[]] = [[], []]
    for (const row of rows.filter(each => each.state === QUEUED && (each.pr === null || heads.has(`${each.pr}:${each.head}`))).sort(byGrant(order.firstCards))) {
      const waits = order.onePerCard && granted.has(row.card_id)
      granted.add(row.card_id)
      ;(waits ? later : now).push(row)
    }
    return [...now, ...later].map(row => ({ taskKey: row.task_key, cardId: row.card_id }))
  }

  leaseQueued(ts: string, key: string, actor: string): Lease | null {
    return this.store.within(() => {
      const row = this.row(key)
      return row?.state === QUEUED && !this.heldBack(row, ts) ? this.leased(ts, row, actor) : null
    })
  }

  leaseWhileFree(ts: string, task: QueuedTask, actor: string, slots: number): Lease | null {
    return this.store.within(() => {
      if (this.leasedCount(task.queue) >= slots)
        return null
      this.queueTaskWithin(ts, task)
      const row = this.row(taskKey(task)) ?? this.store.reject(`task ${taskKey(task)} was never queued`)
      return row.state === QUEUED ? this.leased(ts, row, actor) : null
    })
  }

  leasedCount(queue: Queue): number {
    return this.rows('queue = ?', queue).filter(row => row.state === LEASED).length
  }

  assertHeld(lease: Lease): void {
    this.held(lease)
  }

  renewLease(ts: string, lease: Lease): void {
    this.store.within(() => this.appendedAndReduced(leaseEvent(ts, TASK_RENEWED, lease.actor, this.held(lease), lease.leaseGen, {}, `:${lease.leaseGen}:${ts}`)))
  }

  completeTask(cards: BusCardTransitions, ts: string, lease: Lease, outcome: BusEventDraft[], stillDue: (db: DatabaseSync) => void = () => {}): void {
    this.store.within(() => {
      const row = this.held(lease)
      stillDue(this.store.db)
      this.onTheCard(cards, outcome)
      this.appendedAndReduced(leaseEvent(ts, TASK_COMPLETED, lease.actor, row, lease.leaseGen))
    })
  }

  waitTask(cards: BusCardTransitions, ts: string, lease: Lease, wait: BusWait, context: BusEventDraft[] = [], tree?: BusCarriedTree): typeof QUEUED {
    return this.store.within(() => this.waited(cards, ts, lease.actor, this.held(lease), wait, context, tree))
  }

  failTask(cards: BusCardTransitions, ts: string, lease: Lease, failure: BusFailure, silentMs: number, context: BusEventDraft[] = []): BusAfterFailure {
    if (failure.reason === 'stale_head' && !failure.withdraw)
      return this.supersedeLease(cards, ts, lease, context)
    const until = failure.withdraw ? null : retryAfterIn(ts, context)
    if (until !== null)
      return this.waitTask(cards, ts, lease, { reason: failure.reason, until }, context, failure.tree)
    return this.store.within(() => this.failed(cards, ts, TASK_FAILED, lease.actor, this.held(lease), failure, silentMs, context))
  }

  releaseTask(cards: BusCardTransitions, ts: string, lease: Lease, reason: string, context: BusEventDraft[] = [], tree?: BusCarriedTree): void {
    this.store.within(() => {
      const row = this.held(lease)
      this.onTheCard(cards, context)
      this.appendedAndReduced(leaseEvent(ts, TASK_RELEASED, lease.actor, row, row.lease_gen, { reason, ...carrying(tree) }))
    })
  }

  expireLeases(cards: BusCardTransitions, ts: string, silentMs: number): string[] {
    return this.store.within(() => {
      const lapsed = this.rows('state = ?', LEASED).filter(row => row.lease_until !== null && row.lease_until < ts)
      const unattended = lapsed.filter(row => !this.hasAnOpenExecutor(row))
      for (const row of unattended)
        this.failed(cards, ts, TASK_EXPIRED, POLICY, row, { reason: LEASE_EXPIRED, withdraw: false }, silentMs, [])
      return unattended.map(row => row.task_key)
    })
  }

  recordWorkerStarted(ts: string, worker: string, { pid, started }: HolderStart): boolean {
    return this.store.append(processEvent(ts, WORKER_STARTED, worker, worker, { worker, pid, started }))
  }

  recordWorkerIdentity(ts: string, { worker, pid, started, instance, generation, pgid, lstart }: WorkerStart): boolean {
    return this.store.append(processEvent(ts, WORKER_STARTED, worker, worker, { worker, pid, started, instance, generation, ...(pgid === null ? {} : { pgid }), lstart }))
  }

  recordChildStarted(ts: string, actor: string, { mode, instance, generation, pid, pgid, lstart, kind, taskKey: key, tree }: ExecutorStart): boolean {
    const oncePerTask = mode === 'inline' ? `:${key}` : ''
    return this.store.append(processEvent(ts, CHILD_STARTED, actor, `${instance}:${pid}:${lstart}${oncePerTask}`, { mode, instance, generation, pid, pgid, lstart, kind, task_key: key, tree }))
  }

  recordChildEnded(ts: string, actor: string, { instance, pid, taskKey: key, exit, signal }: ExecutorEnd): boolean {
    return this.store.append(processEvent(ts, CHILD_ENDED, actor, `${instance}:${pid}:${key}`, { instance, pid, task_key: key, exit, signal }))
  }

  eventsIn(): EventsOf {
    return types => this.store.journal(types).map(storedOf)
  }

  leaseHandedOver(pulls: readonly PullHead[], events: EventsOf, ts: string, queue: Queue, actor: string, order: LeaseOrder | undefined, alive: ExecutorAlive): Lease | null {
    return this.leaseNext(pulls, ts, queue, actor, order, heldByLiveExecutors(events, alive))
  }

  releaseUnstarted(events: EventsOf, ts: string, actor: string): string[] {
    return this.store.within(() => {
      const started = events([CHILD_STARTED])
      const startedSince = (row: TaskRow, leasedAt: number): boolean => started.some(event => event.id > leasedAt && taskKeyOf(event.payload) === row.task_key)
      const unstarted = this.rows('state = ?', LEASED).filter((row) => {
        const leased = this.leasedEventOf(row)
        return leased?.actor === actor && !startedSince(row, leased.id)
      })
      for (const row of unstarted)
        this.appendedAndReduced(leaseEvent(ts, TASK_RELEASED, actor, row, row.lease_gen, { reason: RETIRED_UNSTARTED }))
      return unstarted.map(row => row.task_key)
    })
  }

  codeHandedSinceStart(kind: string, { worker, generation }: Pick<QueueHolder, 'worker' | 'generation'>): boolean {
    const startedAt = this.store.byKey(`${WORKER_STARTED}:${worker}`)?.id ?? 0
    return this.store.journal([SUPERVISOR_RESTARTED, LEASES_DRAINING])
      .filter(event => event.id > startedAt)
      .some(event => event.type === SUPERVISOR_RESTARTED ? event.data.sha !== generation : event.data.node === kind)
  }

  queueHeldByGeneration(kind: string, generation: string, identityOf: NonNullable<LiveIdentity>): boolean {
    const keeps = (holder: QueueHolder): boolean => holder.generation === generation || !this.codeHandedSinceStart(kind, holder)
    return this.holdersOf(kind, { worker: '', pid: 0, generation }).some(holder => keeps(holder) && runsNow(holder, identityOf))
  }

  refusedForAHeldQueue(ts: string, kind: string, starter: QueueStarter, identityOf: LiveIdentity): string | null {
    const holder = identityOf === undefined ? undefined : this.holdersOf(kind, starter).find(each => runsNow(each, identityOf))
    if (holder === undefined)
      return null
    const ofTheSameGeneration = holder.generation === starter.generation
    const keeps = ofTheSameGeneration || !this.codeHandedSinceStart(kind, holder)
    const sameCode = ofTheSameGeneration ? 'the holder is of that same generation' : `no restart and no drain of the ${kind} node is recorded since the holder started, so it runs the code ${starter.generation} runs`
    const outcome = keeps
      ? `${sameCode}, so no handover comes and it keeps the queue`
      : `the generation handover stops the holder when ${starter.generation} is the generation the supervisor hands; ${QUEUE_HELD} is raised only once ${HANDOVER_DEADLINE_MS / 60_000} min have passed since ${starter.generation} started and the holder still runs`
    const detail = `${holder.worker} (pid ${holder.pid}, generation ${holder.generation}) is alive and holds the ${kind} queue; ${starter.worker} (pid ${starter.pid}, generation ${starter.generation}) does not start beside it, and ${outcome}`
    if (!keeps && this.pastTheHandoverDeadline(ts, starter.generation))
      this.store.append(processEvent(ts, BOARD_ALARM, starter.worker, `${QUEUE_HELD}:${starter.worker}`, { reason: QUEUE_HELD, worker: holder.worker, cause: starter.generation, ref: starter.worker, detail }))
    return detail
  }

  recordBoardBeat(ts: string): boolean {
    return this.store.recordBeat({ process: BOARD_TIMER_PROCESS, type: PROCESS_HEARTBEAT, ts, payload: { process: BOARD_TIMER_PROCESS } })
  }

  liftHeldAtOpen({ pr, lift }: LiftAsk): WaitLiftKind | null {
    const ofThePr = this.store.journal([PR_OBSERVED, WITNESS_RECORDED, REVIEW_RECORDED, PR_CLOSED]).filter(event => !event.legacy && event.pr === (pr ?? null) && pr !== undefined)
    const head = ofThePr.filter(event => event.type === PR_OBSERVED && event.head !== null).at(-1)?.head
    const verdictOf = (type: EventType): unknown => ofThePr.filter(event => event.type === type && event.head === head).at(-1)?.data.verdict
    const held: Partial<Record<WaitLiftKind, boolean>> = {
      'passed-on-head': head !== undefined && verdictOf(WITNESS_RECORDED) === 'green' && verdictOf(REVIEW_RECORDED) === 'pass',
      'pr-merged': ofThePr.some(event => event.type === PR_CLOSED && event.data.merged === true),
    }
    return lift?.on.find(kind => held[kind] === true) ?? null
  }

  workerRetiring(actor: string): boolean {
    return this.store.byKey(`${WORKER_RETIRING}:${actor}`) !== null
  }

  holdsALease(actor: string): boolean {
    return this.rows('state = ?', LEASED).some(row => this.leasedEventOf(row)?.actor === actor)
  }

  leasedByRetiring(queue: Queue): number {
    return this.rows('queue = ?', queue).filter(row => row.state === LEASED && this.workerRetiring(this.leasedEventOf(row)?.actor ?? '')).length
  }

  slotsHeldInHandover(kind: Queue, slots: number, starter: QueueStarter, identityOf: LiveIdentity): number {
    const held = this.leasedByRetiring(kind)
    const closed = QUEUES_IN_THE_NODE_PROCESS.includes(kind) && (held > 0 || this.aRetiringProcessRuns(kind, starter, identityOf))
    return closed ? Math.max(held, slots) : held
  }

  drainOpen(ts: string, node: string, codeSha: string | null = null): boolean {
    const restarted = this.store.journal([SUPERVISOR_RESTARTED]).at(-1)?.id ?? 0
    const drain = this.store.journal([LEASES_DRAINING]).filter(event => event.id > restarted && (event.data.node ?? node) === node).at(-1)?.data
    return drain !== undefined && typeof drain.until === 'string' && drain.until > ts && (codeSha === null || codeSha !== drain.sha)
  }

  unmergedDependenciesOf(mergedCards: readonly number[], cardId: number): number[] {
    const merged = new Set([...mergedCards, ...this.parts.archivedMerged?.(this.store.db) ?? []])
    return this.dependenciesOf(cardId).filter(card => !merged.has(card) && !this.endedOnTheJournal(card)).sort((a, b) => a - b)
  }

  dependencyUpdateDueOn(mergedCards: readonly number[], at: { card: number, pr: number, head: string }): boolean {
    if (this.unmergedDependenciesOf(mergedCards, at.card).length > 0)
      return false
    const seen = this.store.journal([PR_OPENED, PR_OBSERVED]).find(event => event.pr === at.pr && event.head === at.head)
    const settled = this.rows('queue = ?', 'update').filter(row => row.pr === at.pr && row.head === at.head && [COMPLETED, WITHDRAWN, STOPPED].includes(row.state))
    return seen !== undefined && this.dependenciesOf(at.card).flatMap(card => this.mergesOf(card)).some(merge => merge.id > seen.id && !settled.some(row => row.event_id > merge.id))
  }

  private dependenciesOf(cardId: number): number[] {
    const admission = this.store.journal([CARD_ADMITTED], cardId).filter(event => !event.legacy && event.data.source !== BACKFILLED).at(-1)
    const depends = admission?.data.depends
    return Array.isArray(depends) ? depends.filter((card): card is number => Number.isInteger(card)) : []
  }

  private mergesOf(cardId: number): JournalRow[] {
    return this.store.journal([MERGE_DONE, PR_CLOSED], cardId).filter(event => event.type === MERGE_DONE ? !event.legacy : event.data.merged === true)
  }

  private endedOnTheJournal(cardId: number): boolean {
    return this.mergesOf(cardId).length > 0
      || this.store.journal([MERGE_BEFORE_THE_BUS], cardId).some(event => event.legacy)
      || this.store.journal([CARD_VERIFIED], cardId).some(event => !event.legacy && event.pr === null && (event.data.report ?? null) !== null && event.id > this.lastReviveOf(cardId))
  }

  private lastReviveOf(cardId: number): number {
    return this.store.journal([CARD_ADMITTED], cardId).filter(event => !event.legacy && event.data.source === REVIVED).at(-1)?.id ?? 0
  }

  private rows(condition: string, value: string): TaskRow[] {
    return this.store.db.prepare(`SELECT * FROM tasks WHERE ${condition} ORDER BY id`).all(value) as unknown as TaskRow[]
  }

  private row(key: string): TaskRow | undefined {
    return this.rows('task_key = ?', key)[0]
  }

  private write(key: string, fields: Partial<TaskRow>): void {
    const columns = Object.keys(fields)
    this.store.db.prepare(`UPDATE tasks SET ${columns.map(column => `${column} = ?`).join(', ')} WHERE task_key = ?`).run(...Object.values(fields), key)
  }

  private held(lease: Lease): TaskRow {
    const row = this.row(lease.taskKey)
    const StaleLease = this.parts.staleLease ?? FakeStaleLease
    if (row === undefined || row.state !== LEASED || row.lease_gen !== lease.leaseGen)
      throw new StaleLease(`task ${lease.taskKey} is no longer leased under lease_gen ${lease.leaseGen}`)
    return row
  }

  private onTheCard(cards: BusCardTransitions, context: readonly BusEventDraft[]): void {
    for (const event of context)
      cards.appendedOnCard(this.store.db, event)
  }

  private leased(ts: string, row: TaskRow, actor: string): Lease | null {
    const leaseGen = row.lease_gen + 1
    this.appendedAndReduced(leaseEvent(ts, TASK_LEASED, actor, row, leaseGen))
    const recorded = this.row(row.task_key)
    if (recorded?.state === LEASED && recorded.lease_gen === leaseGen)
      return leaseOf(recorded, actor)
    this.alarm(ts, row, `${LEASE_NOT_RECORDED}:${row.task_key}:${leaseGen}`, { reason: LEASE_NOT_RECORDED, task_key: row.task_key, lease_gen: leaseGen, detail: `the bus did not record ${row.task_key} as leased under lease_gen ${leaseGen}: its row in tasks is behind its events, so no lease is given and no session starts on it` })
    return null
  }

  private alarm(ts: string, row: TaskRow, key: string, payload: EventData): boolean {
    return this.store.append({ ts, type: BOARD_ALARM, actor: POLICY, cardId: row.card_id, pr: row.pr, head: row.head, dedupeKey: `${BOARD_ALARM}:${key}`, payload, legacy: false })
  }

  private heldBack(row: TaskRow, ts: string): boolean {
    const last = this.store.db.prepare('SELECT type, payload FROM events WHERE id = ?').get(row.event_id) as { type: string, payload: string } | undefined
    const until = last?.type === TASK_RELEASED ? dataOf(last.payload)?.until : undefined
    return (typeof until === 'string' && until > ts) || (row.queue === 'update' && this.anAnswerStillCarriesTheTree(row.card_id))
  }

  private anAnswerStillCarriesTheTree(cardId: number): boolean {
    const turns = this.store.journal([TASK_COMPLETED, TASK_FAILED, TASK_SUPERSEDED, TASK_RELEASED], cardId).filter(event => !event.legacy && event.data.queue === 'answer')
    const lastEnded = turns.filter(event => event.type !== TASK_RELEASED).at(-1)?.id ?? 0
    return turns.some(event => event.id >= lastEnded && (event.type === TASK_FAILED || event.type === TASK_RELEASED) && holdsATree(event.data))
  }

  private leasedEventOf(row: TaskRow): JournalRow | null {
    return this.store.byKey(`${TASK_LEASED}:${row.task_key}:${row.lease_gen}`)
  }

  cutByRestart(lease: Lease): boolean {
    const leased = this.store.byKey(`${TASK_LEASED}:${lease.taskKey}:${lease.leaseGen}`)
    if (leased === null)
      return false
    const after = this.store.journal([CHILD_STARTED, SIGNAL_SENT, WORKER_RETIRING, LEASES_DRAINING]).filter(event => event.id > leased.id)
    const restarted = after.some(event => event.dedupe_key === `${WORKER_RETIRING}:${leased.actor}` || (event.type === LEASES_DRAINING && event.data.node === lease.queue))
    const children = after.filter(event => event.type === CHILD_STARTED && event.data.task_key === lease.taskKey)
    return restarted && children.some(child => after.some(sent => sent.type === SIGNAL_SENT && sent.id > child.id && sent.data.pid === child.data.pid && sent.data.lstart === child.data.lstart))
  }

  judgeHolders(cards: BusCardTransitions, ts: string, startOf: BusProcessStartOf, silentMs: number): BusHolderReading {
    const judged = this.rows('state = ?', LEASED).flatMap((row) => {
      const holder = this.leasedEventOf(row)?.actor
      const judgement = holder === undefined || holder === null ? null : this.judgedLease(cards, ts, row, holder, startOf, silentMs)
      return judgement === null ? [] : [{ judgement, key: row.task_key }]
    })
    const keysOf = (judgement: HolderJudgement): string[] => judged.filter(each => each.judgement === judgement).map(each => each.key)
    const [renewed, returned] = [keysOf('renewed'), keysOf('returned')]
    return { freed: keysOf('freed'), hung: keysOf('hung'), unproven: keysOf('unproven'), ...(renewed.length === 0 ? {} : { renewed }), ...(returned.length === 0 ? {} : { returned }) }
  }

  private judgedLease(cards: BusCardTransitions, ts: string, row: TaskRow, holder: string, startOf: BusProcessStartOf, silentMs: number): HolderJudgement | null {
    const start = startIn(this.store.journal([WORKER_STARTED]).filter(event => event.actor === holder).at(-1)?.data)
    const standing = standingOf(start, startOf)
    if (standing === 'dead')
      return this.judgedExecutor(cards, ts, row, holder, startOf, silentMs)
    if (Date.parse(row.lease_until ?? '') - LEASE_MS + silentMs >= Date.parse(ts))
      return null
    if (standing === 'alive')
      return this.holderAlarm(ts, row, holder, WORKER_HUNG, `${holder} (pid ${start!.pid}) is running and has not renewed ${row.task_key} for ${silentMs / 60_000} min; the lease stays with it`) ? 'hung' : null
    const evidence = start === null ? 'no worker.started record' : `pid ${start.pid} unreadable`
    return this.holderAlarm(ts, row, holder, HOLDER_UNPROVEN, `${holder} holds ${row.task_key} with ${evidence}; whether it is alive cannot be proven, so the lease is not freed`) ? 'unproven' : null
  }

  private judgedExecutor(cards: BusCardTransitions, ts: string, row: TaskRow, holder: string, startOf: BusProcessStartOf, silentMs: number): HolderJudgement | null {
    const executors = this.openExecutorsOf(row).map(child => ({ child, standing: standingOf({ pid: Number(child.data.pid), started: String(child.data.lstart) }, startOf) }))
    const live = executors.find(each => each.standing === 'alive')?.child
    if (live !== undefined)
      return this.renewedFor(ts, row, Number(live.data.pid)) ? 'renewed' : null
    const unread = executors.find(each => each.standing === 'unproven')?.child
    if (unread !== undefined)
      return this.holderAlarm(ts, row, holder, HOLDER_UNPROVEN, `${holder} has ended and the executor pid ${Number(unread.data.pid)} of ${row.task_key} cannot be read in the process table; whether it is alive cannot be proven, so the lease is not freed`) ? 'unproven' : null
    const signalled = executors.map(({ child }) => ({ child, signal: this.signalSentTo(child) })).find(each => each.signal !== null)
    if (signalled !== undefined)
      return this.whileStillLeased(row, current => this.returnAfterTheSignal(ts, current, signalled.child, signalled.signal)) ? 'returned' : null
    return this.whileStillLeased(row, current => void this.failed(cards, ts, TASK_EXPIRED, POLICY, current, { reason: HOLDER_DEAD, withdraw: false }, silentMs, [])) ? 'freed' : null
  }

  private renewedFor(ts: string, row: TaskRow, executorPid: number): boolean {
    const renewable = Date.parse(row.lease_until ?? '') - LEASE_MS + RENEW_MS <= Date.parse(ts)
    return renewable && this.whileStillLeased(row, current => void this.appendedAndReduced(leaseEvent(ts, TASK_RENEWED, renewedByTheSupervisorFor(executorPid), current, current.lease_gen, {}, `:${current.lease_gen}:${ts}`)))
  }

  private returnAfterTheSignal(ts: string, row: TaskRow, child: JournalRow, signal: unknown): void {
    const { instance, pid } = child.data
    this.store.append(processEvent(ts, CHILD_ENDED, POLICY, `${String(instance)}:${Number(pid)}:${row.task_key}`, { instance, pid: Number(pid), task_key: row.task_key, exit: null, signal }))
    this.appendedAndReduced(leaseEvent(ts, TASK_RELEASED, POLICY, row, row.lease_gen, { reason: RESTART_CUT }))
  }

  private whileStillLeased(row: TaskRow, work: (current: TaskRow) => void): boolean {
    return this.store.within(() => {
      const current = this.row(row.task_key)
      if (current?.state !== LEASED || current.lease_gen !== row.lease_gen)
        return false
      work(current)
      return true
    })
  }

  private holderAlarm(ts: string, row: TaskRow, worker: string, reason: typeof WORKER_HUNG | typeof HOLDER_UNPROVEN, detail: string): boolean {
    return this.alarm(ts, row, `${reason}:${row.task_key}:${row.lease_gen}`, { reason, lease: row.task_key, lease_gen: row.lease_gen, worker, detail })
  }

  private signalSentTo(child: JournalRow): unknown {
    return this.store.journal([SIGNAL_SENT]).filter(sent => sent.id > child.id && sent.data.pid === child.data.pid && sent.data.lstart === child.data.lstart).at(-1)?.data.signal ?? null
  }

  private openExecutorsOf(row: TaskRow): JournalRow[] {
    const leased = this.leasedEventOf(row)
    if (leased === null)
      return []
    const children = this.store.journal([CHILD_STARTED, CHILD_ENDED]).filter(event => event.id > leased.id && event.data.task_key === row.task_key)
    const sameChild = (a: JournalRow, b: JournalRow): boolean => a.data.instance === b.data.instance && a.data.pid === b.data.pid
    return children.filter(child => child.type === CHILD_STARTED && !children.some(ended => ended.type === CHILD_ENDED && ended.id > child.id && sameChild(ended, child)))
  }

  private hasAnOpenExecutor(row: TaskRow): boolean {
    return this.openExecutorsOf(row).length > 0
  }

  private aRetiringProcessRuns(kind: Queue, starter: QueueStarter, identityOf: LiveIdentity): boolean {
    const retiring = this.store.journal([WORKER_RETIRING]).filter(event => event.dedupe_key.startsWith(`${WORKER_RETIRING}:worker:${kind}:`) && event.data.worker !== starter.worker)
    const starts = retiring.flatMap(event => this.store.byKey(`${WORKER_STARTED}:${String(event.data.worker ?? '')}`) ?? [])
    const processes = new Map(this.unendedBeside(starts, starter).map(holder => [`${holder.pid}:${holder.lstart}`, holder]))
    return identityOf !== undefined && [...processes.values()].some(holder => runsNow(holder, identityOf))
  }

  private holdersOf(kind: string, starter: QueueStarter): QueueHolder[] {
    const starts = this.store.journal([WORKER_STARTED]).filter(event => event.actor !== starter.worker && event.actor?.startsWith(`worker:${kind}:`))
    return this.unendedBeside(starts.reverse(), starter).filter(holder => !this.workerRetiring(holder.worker))
  }

  private unendedBeside(starts: readonly JournalRow[], starter: QueueStarter): QueueHolder[] {
    return starts.map(holderIn).filter(holder => holder.pid !== starter.pid && this.store.byKey(`${GENERATION_ENDED}:${holder.generation}`) === null)
  }

  generationStartedAt(generation: string): string | null {
    return this.store.journal([WORKER_STARTED]).filter(event => holderIn(event).generation === generation).map(event => event.ts).sort()[0] ?? null
  }

  holders(): { taskKey: string, holder: string }[] {
    return this.rows('state = ?', LEASED).map(row => ({ taskKey: row.task_key, holder: this.leasedEventOf(row)?.actor ?? '' }))
  }

  retireHolders(ts: string, retirement: BusRetirement): string[] {
    return this.store.within(() => {
      const pidOf = (holder: string): unknown => this.store.byKey(`${WORKER_STARTED}:${holder}`)?.data.pid
      const held = this.holders().filter(({ holder }) => holder.startsWith(`worker:${retirement.node}:`) && retirement.pids.includes(Number(pidOf(holder) ?? 0)))
      for (const holder of new Set(held.map(each => each.holder)))
        this.store.append(processEvent(ts, WORKER_RETIRING, POLICY, holder, { worker: holder, ...retirement }))
      return held.map(each => each.taskKey)
    })
  }

  leasesHeldBy(workerKinds: readonly string[]): string[] {
    return this.heldByKinds(workerKinds).map(row => row.task_key)
  }

  expireLeasesHeldBy(cards: BusCardTransitions, ts: string, workerKinds: readonly string[], silentMs: number): string[] {
    return this.store.within(() => {
      const unattended = this.heldByKinds(workerKinds).filter(row => !this.hasAnOpenExecutor(row))
      for (const row of unattended)
        this.failed(cards, ts, TASK_EXPIRED, POLICY, row, { reason: HOLDER_STOPPED, withdraw: false }, silentMs, [])
      return unattended.map(row => row.task_key)
    })
  }

  private heldByKinds(workerKinds: readonly string[]): TaskRow[] {
    const leased = this.rows('state = ?', LEASED).map(row => ({ row, holder: this.leasedEventOf(row)?.actor ?? '' }))
    return workerKinds.flatMap(kind => leased.filter(({ holder }) => holder.startsWith(`worker:${kind}:`) && !this.workerRetiring(holder)).map(({ row }) => row))
  }

  private pastTheHandoverDeadline(ts: string, generation: string): boolean {
    const began = this.generationStartedAt(generation)
    return began === null || Date.parse(ts) - Date.parse(began) >= HANDOVER_DEADLINE_MS
  }

  private waited(cards: BusCardTransitions, ts: string, actor: string, row: TaskRow, wait: BusWait, context: readonly BusEventDraft[], tree?: BusCarriedTree): typeof QUEUED {
    this.onTheCard(cards, context)
    this.appendedAndReduced(leaseEvent(ts, TASK_RELEASED, actor, row, row.lease_gen, { reason: wait.reason, until: wait.until, ...carrying(tree) }))
    return QUEUED
  }

  supersedeLease(cards: BusCardTransitions, ts: string, lease: Lease, context: BusEventDraft[] = []): typeof SUPERSEDED {
    return this.store.within(() => {
      const row = this.held(lease)
      this.onTheCard(cards, context)
      this.appendedAndReduced(leaseEvent(ts, TASK_SUPERSEDED, lease.actor, row, row.lease_gen, {}, `:after-${row.event_id}`))
      return SUPERSEDED
    })
  }

  private failed(cards: BusCardTransitions, ts: string, type: EventType, actor: string, row: TaskRow, failure: BusFailure, silentMs: number, context: readonly BusEventDraft[]): BusAfterFailure {
    const uncounted = failure.reason === 'not_mergeable' && failure.behind === true && this.anUpdateIsDueOnTheHead(row)
    const next = failure.withdraw ? WITHDRAWN : !uncounted && row.failures + 1 >= FAILURES_TO_STOP ? STOPPED : QUEUED
    const until = next === STOPPED ? this.beatingUntil(ts, row, silentMs) : null
    if (until !== null)
      return this.waited(cards, ts, actor, row, { reason: failure.reason, until }, context, failure.tree)
    this.onTheCard(cards, context)
    this.appendedAndReduced(leaseEvent(ts, type, actor, row, row.lease_gen, { reason: failure.reason, next, ...(uncounted ? { uncounted } : {}), ...carrying(failure.tree) }))
    if (next === STOPPED)
      this.stopTheCard(cards, ts, actor, row, failure.reason)
    return next
  }

  private stopTheCard(cards: BusCardTransitions, ts: string, actor: string, row: TaskRow, reason: string): void {
    const detail = `${FAILURES_TO_STOP} failures in a row on ${row.task_key}, the last: ${reason}`
    cards.appendedOnCard(this.store.db, { ts, type: CARD_STOPPED, actor, cardId: row.card_id, pr: row.pr, head: row.head, dedupeKey: `${CARD_STOPPED}:${row.task_key}`, payload: { reason: 'fault', detail }, legacy: false })
    this.alarm(ts, row, row.task_key, { task_key: row.task_key, reason: 'fault', failures: row.failures + 1, detail })
  }

  private anUpdateIsDueOnTheHead(row: TaskRow): boolean {
    return row.pr !== null && this.rows('queue = ?', 'update').some(update => update.pr === row.pr && update.head === row.head && row.head !== null && [QUEUED, LEASED].includes(update.state))
  }

  private beatingUntil(ts: string, row: TaskRow, silentMs: number): string | null {
    const ofTheTask = (data: EventData): boolean => data.task_key === row.task_key || (data.task_key === undefined && QUEUES_IN_THE_CARD_TREE.includes(row.queue))
    const beats = this.store.journal([SESSION_HEARTBEAT], row.card_id).filter(event => !event.legacy && ofTheTask(event.data)).map(event => event.ts).sort()
    const last = beats.at(-1)
    const until = last === undefined ? null : new Date(Date.parse(last) + silentMs).toISOString()
    return until !== null && until > ts ? until : null
  }

  private payloadOf(event: StoredEvent): EventData {
    return dataOf(event.payload) ?? this.store.reject('payload is not a JSON object')
  }

  private identityOf(event: StoredEvent): { key: string, queue: Queue, generation: string | undefined, payload: EventData } {
    const payload = this.payloadOf(event)
    const queue = QUEUE_NAMES.find(each => each === payload.queue) ?? this.store.reject(`queue is not one of ${QUEUE_NAMES.join(' | ')}`)
    const cardId = event.card_id ?? this.store.reject(`${event.type} needs a card_id`)
    const generation = typeof payload.generation === 'string' ? payload.generation : undefined
    const segments = segmentsOfKey(queue, String(payload.task_key))
    if (segments.input !== undefined && (event.pr === null || event.head === null))
      this.store.reject(`${event.type} of a review input needs a pr and a head`)
    const key = keyOf({ queue, cardId, pr: event.pr ?? undefined, head: event.head ?? undefined, generation, ...segments })
    if (payload.task_key !== key)
      this.store.reject(`task_key ${String(payload.task_key)} is not ${key}`)
    return { key, queue, generation, payload }
  }

  private queuedRow(key: string): TaskRow {
    return this.row(key) ?? this.store.reject(`task ${key} was never queued`)
  }

  private leaseGenOf(payload: EventData): number {
    const value = payload.lease_gen
    return typeof value === 'number' && positiveInteger(value) ? value : this.store.reject('lease_gen is not a positive integer')
  }

  private foldEnqueued(event: StoredEvent): void {
    const { key, queue } = this.identityOf(event)
    if (this.row(key) !== undefined)
      this.store.reject(`task ${key} is already queued`)
    this.store.db.prepare('INSERT INTO tasks (task_key, queue, card_id, pr, head, state, event_id) VALUES (?, ?, ?, ?, ?, ?, ?)').run(key, queue, event.card_id, event.pr, event.head, QUEUED, event.id)
  }

  private foldMoved(event: StoredEvent, state: typeof SUPERSEDED | typeof WITHDRAWN): void {
    const { key } = this.identityOf(event)
    const row = this.queuedRow(key)
    if (state === SUPERSEDED && row.state === SUPERSEDED)
      this.store.reject(`task ${key} is already superseded`)
    if (state === WITHDRAWN && ![QUEUED, LEASED, STOPPED].includes(row.state))
      this.store.reject(`task ${key} is ${row.state}, not ${[QUEUED, LEASED, STOPPED].join(' or ')}`)
    this.write(key, { state, event_id: event.id })
  }

  private foldRequeued(event: StoredEvent): void {
    const { key, queue, generation, payload } = this.identityOf(event)
    const row = this.queuedRow(key)
    if (generation !== undefined && this.replacedBefore(event, generation))
      this.store.reject(`task ${key} is of an admission a later ${CARD_ADMITTED} of card ${event.card_id} replaced`)
    const reopens = QUEUES_REOPENED_AFTER_COMPLETION.includes(queue) || (queue === 'review' && payload.cause === REOPENED_BY_THE_CARD_DECISION)
    const requeuable = [STOPPED, WITHDRAWN, SUPERSEDED, ...(reopens ? [COMPLETED] : [])]
    if (!requeuable.includes(row.state))
      this.store.reject(`task ${key} is ${row.state}, not ${requeuable.join(' or ')}`)
    this.write(key, { state: QUEUED, failures: payload.fault === true ? row.failures + 1 : 0, event_id: event.id })
  }

  private replacedBefore(event: StoredEvent, generation: string): boolean {
    const admissions = this.store.journal([CARD_ADMITTED], event.card_id!).filter(each => !each.legacy && each.id < event.id).map(each => typeof each.data.admission === 'string' && each.data.admission !== '' ? each.data.admission : each.dedupe_key)
    const names = (admission: string): boolean => generation === admission || generation.startsWith(`${admission}:`)
    return admissions.length > 0 && !names(admissions.at(-1)!) && admissions.some(names)
  }

  private foldLeased(event: StoredEvent): void {
    const { key, payload } = this.identityOf(event)
    const row = this.queuedRow(key)
    if (row.state !== QUEUED)
      this.store.reject(`task ${key} is ${row.state}, not queued`)
    if (this.leaseGenOf(payload) !== row.lease_gen + 1)
      this.store.reject(`lease_gen ${String(payload.lease_gen)} does not follow ${row.lease_gen}`)
    this.write(key, { state: LEASED, lease_gen: row.lease_gen + 1, lease_until: leaseUntil(event.ts), event_id: event.id })
  }

  private foldHeld(event: StoredEvent, fieldsOf: (row: TaskRow, payload: EventData) => Partial<TaskRow>): void {
    const { key, payload } = this.identityOf(event)
    const row = this.queuedRow(key)
    if (row.state !== LEASED || row.lease_gen !== this.leaseGenOf(payload))
      this.store.reject(`task ${key} is not leased under lease_gen ${String(payload.lease_gen)}`)
    this.write(key, { ...fieldsOf(row, payload), event_id: event.id })
  }

  private foldFailed(event: StoredEvent): void {
    this.foldHeld(event, (row, payload) => {
      const next = [QUEUED, WITHDRAWN, STOPPED].find(each => each === payload.next) ?? this.store.reject(`next is not one of ${[QUEUED, WITHDRAWN, STOPPED].join(' | ')}`)
      return { state: next, lease_until: null, failures: row.failures + (payload.uncounted === true ? 0 : 1) }
    })
  }

  private foldHeartbeat(event: StoredEvent): void {
    if (event.card_id === null)
      this.store.reject('a heartbeat names no card')
    const payload = this.payloadOf(event)
    if (typeof payload.task_key !== 'string')
      return
    const leaseGen = this.leaseGenOf(payload)
    const row = this.row(payload.task_key)
    if (row?.state === LEASED && row.lease_gen === leaseGen && row.card_id === event.card_id)
      this.write(row.task_key, { lease_until: leaseUntil(event.ts) })
  }
}

export type StoreDatabase = new (file: string) => DatabaseSync

type OnADatabase<Method> = Method extends (...args: infer Args) => infer Answer ? (db: DatabaseSync, ...args: Args) => Answer : never

const TASK_BUS_METHODS = ['appendedAndReduced', 'queueTaskWithin', 'queueTask', 'supersedeTask', 'withdrawTask', 'leaseNext', 'leaseQueued', 'leaseWhileFree', 'leasedCount', 'assertHeld', 'renewLease', 'completeTask', 'waitTask', 'failTask', 'releaseTask', 'supersedeLease', 'cutByRestart', 'expireLeases', 'leasesHeldBy', 'expireLeasesHeldBy', 'judgeHolders', 'retireHolders', 'recordWorkerStarted', 'recordWorkerIdentity', 'recordChildStarted', 'recordChildEnded', 'eventsIn', 'leaseHandedOver', 'releaseUnstarted', 'codeHandedSinceStart', 'queueHeldByGeneration', 'refusedForAHeldQueue', 'recordBoardBeat', 'liftHeldAtOpen', 'workerRetiring', 'leasedByRetiring', 'slotsHeldInHandover', 'drainOpen', 'unmergedDependenciesOf', 'dependencyUpdateDueOn'] as const

export type TaskBusOnFakeStore = { [Name in typeof TASK_BUS_METHODS[number]]: OnADatabase<TaskQueueFake[Name]> }

export interface BusOnFakeStore extends TaskBusOnFakeStore {
  openBus: (file: string) => DatabaseSync
  appendEvent: (db: DatabaseSync, event: BusEvent) => boolean
  reduce: (db: DatabaseSync, scope: ReduceScope, projections: FakeStoreProjections) => ReduceCount
  projectionDump: (db: DatabaseSync) => string
}

function taskBusOn(queueOf: (db: DatabaseSync) => TaskQueueFake): TaskBusOnFakeStore {
  return Object.fromEntries(TASK_BUS_METHODS.map(name => [name, (db: DatabaseSync, ...args: unknown[]): unknown => {
    const queue = queueOf(db)
    return Reflect.apply(queue[name], queue, args)
  }])) as unknown as TaskBusOnFakeStore
}

export function busOnFakeStore(Database: StoreDatabase, rejection: RejectionClass, parts: TaskBusParts = {}): BusOnFakeStore {
  const storeOf = (db: DatabaseSync): BusFakeStore => new BusFakeStore(db, rejection)
  return {
    openBus: (file) => {
      const db = new Database(file)
      db.exec(OPEN_FOR_OTHER_PROCESSES)
      return storeOf(db).db
    },
    appendEvent: (db, event) => storeOf(db).append(event),
    reduce: (db, scope, projections) => storeOf(db).reduce(scope, projections),
    projectionDump: db => storeOf(db).dump(),
    ...taskBusOn(db => new TaskQueueFake(storeOf(db), parts)),
  }
}

const DETECTING_SESSION = 'detect'

export function detectedOnFakeStore(rejection: RejectionClass, kind: Exclude<Queue, 'restart'>, db: DatabaseSync, ts: string, found: readonly BusQueuedTask[]): void {
  const store = new BusFakeStore(db, rejection)
  const tasks = new TaskQueueFake(store, {})
  const eventId = latestStoredEvent(db).id
  for (const task of found as readonly QueuedTask[]) {
    const key = keyOf(task)
    const outcome = tasks.queueTaskWithin(ts, task) ? 'queued' : 'already'
    store.append({ ts, type: NODE_DETECTED, actor: `worker:${kind}:${DETECTING_SESSION}`, cardId: task.cardId, pr: task.pr ?? null, head: task.head ?? null, dedupeKey: `${NODE_DETECTED}:${kind}:${key}`, payload: { key, via: 'event', event_id: eventId, outcome }, legacy: false })
  }
}

const TASK_EVENTS: readonly EventType[] = [TASK_ENQUEUED, TASK_SUPERSEDED, TASK_WITHDRAWN, TASK_REQUEUED, TASK_LEASED, TASK_RENEWED, TASK_COMPLETED, TASK_RELEASED, TASK_FAILED, TASK_EXPIRED, SESSION_HEARTBEAT]

export function taskFoldsOnFakeStore(rejection: RejectionClass): Record<string, Fold> {
  return Object.fromEntries(TASK_EVENTS.map(type => [type, (db: DatabaseSync, event: StoredEvent) => new TaskQueueFake(new BusFakeStore(db, rejection), {}).folds[type]!(db, event)]))
}

export function closeOpenWaitsOfCardOnFakeStore(db: DatabaseSync, cardId: number, answer: string, eventId: number): void {
  db.prepare(`UPDATE ${OWNER_WAITS_TABLE} SET state = 'closed', answer = ?, event_id = ? WHERE state = 'open' AND card_id = ?`).run(answer, eventId, cardId)
}

const PR_GROUPS: EventType = 'pr.groups'
const POLICY_DENIED: EventType = 'policy.denied'
const MAIN = 'main'
const QUESTION_OPEN = 'owner_question_open'

export interface FakeMergeRules extends Pick<MergeRules, 'prs' | 'mergeDecided' | 'mergedCards'> {
  mayRequeue: (db: DatabaseSync, ts: string, task: { queue: 'merge', pr: number | null, head: string | null }) => boolean
  decisionsAt: (db: DatabaseSync, ts: string) => readonly { decisionId: number, cards: readonly number[] }[]
}

function orderRecordedIn(store: BusFakeStore): MergeOrder {
  const order = store.journal([PR_GROUPS]).filter(event => !event.legacy).at(-1)?.data
  return {
    groups: Array.isArray(order?.groups) ? order.groups as MergeOrder['groups'] : [],
    needUpdate: new Set(Array.isArray(order?.needUpdate) ? order.needUpdate as number[] : []),
  }
}

function orderReadsOn(storeOf: (db: DatabaseSync) => BusFakeStore): Pick<MergeBusReads, 'recordedOrder' | 'holdsTheTurn' | 'noTurnHeldBeside'> {
  return {
    recordedOrder: db => orderRecordedIn(storeOf(db)),
    holdsTheTurn: (order, pr) => pr !== null && order.groups.some(group => group.turn === pr),
    noTurnHeldBeside: (order, pr) => pr !== null && (order.groups.find(group => group.prs.includes(pr))?.turn ?? null) === null,
  }
}

function mergeRowsIn(store: BusFakeStore, pulls: readonly MergePr[], mergedCards: readonly number[], passed: boolean): MergeRow[] {
  const tasks = new TaskQueueFake(store, {})
  const liveReviews = (store.db.prepare(`SELECT pr, head, state FROM tasks WHERE queue = 'review'`).all() as unknown as TaskRow[]).filter(task => [QUEUED, LEASED].includes(task.state))
  const sentToUpdate = store.journal([POLICY_DENIED]).filter(event => !event.legacy && event.data.command === 'merge' && event.data.reason === 'needs_update')
  const mergeable = passed ? ['clean', 'behind'] : ['clean', 'blocked', 'behind']
  return [...pulls].sort((a, b) => a.pr - b.pr).flatMap(({ pr, card_id, head, body_sha, ...pull }) => {
    const gated = pull.state === 'open' && pull.base === MAIN && pull.ci === 'green' && pull.draft === 0 && (pull.verdict_on_head === 'pass') === passed && mergeable.includes(pull.mergeable ?? '')
    const onTheHead = (row: { pr: number | null, head: string | null }): boolean => row.pr === pr && row.head === head
    if (!gated || card_id === null || head === null || liveReviews.some(onTheHead) || sentToUpdate.some(onTheHead) || tasks.unmergedDependenciesOf(mergedCards, card_id).length > 0)
      return []
    return [{ pr, card_id, head, body_sha }]
  })
}

export function mergeReadsOnFakeStore(rejection: RejectionClass, cardReads: MergeBusReads['cardReads'], rules: FakeMergeRules): MergeBusReads {
  const storeOf = (db: DatabaseSync): BusFakeStore => new BusFakeStore(db, rejection)
  const decisionOn = (db: DatabaseSync, ts: string, cardId: number): number | undefined =>
    rules.decisionsAt(db, ts).filter(decision => decision.cards.includes(cardId)).map(decision => decision.decisionId).sort((a, b) => a - b).at(-1)
  return {
    eitherJournal: EITHER_JOURNAL,
    withdrawn: WITHDRAWN,
    questionOpen: QUESTION_OPEN,
    cardReads,
    byId: (db, id) => storeOf(db).events({ ids: [id], legacy: EITHER_JOURNAL })[0] ?? null,
    events: (db, query) => storeOf(db).events(query),
    tasksOfQueue: (db, queue) => db.prepare('SELECT * FROM tasks WHERE queue = ? ORDER BY id').all(queue) as unknown as TaskRow[],
    ...orderReadsOn(storeOf),
    rowsWithAPass: (db, pulls, mergedCards) => mergeRowsIn(storeOf(db), pulls, mergedCards, true),
    rowsWithoutAPass: (db, pulls, mergedCards) => mergeRowsIn(storeOf(db), pulls, mergedCards, false),
    decidedPastRoundLimit: (db, ts) => row => rules.mergeDecided(db, ts, row.pr, row.head) !== null,
    openMerges: (db, ts, rows) => rows
      .filter(row => rules.mayRequeue(db, ts, { queue: 'merge', pr: row.pr, head: row.head }))
      .map(row => ({ cardId: row.card_id, pr: row.pr ?? undefined, head: row.head ?? undefined, prBody: BODY_SHA.test(row.body_sha ?? '') ? row.body_sha! : undefined, decision: decisionOn(db, ts, row.card_id) })),
  }
}

export const FAKE_REVIEW_ROUNDS = 3
export const FAKE_OWNER_QUESTION_ANSWERED = 'owner_question_answered'
export const FAKE_REVIEWS_OF_A_PR = `
  SELECT id, head, json_extract(payload, '$.verdict') AS verdict, json_extract(payload, '$.card_body') AS card_body FROM events
  WHERE type = 'review.recorded' AND legacy = 0 AND pr = ? ORDER BY id
`
const OWNER_WAIT_OPENED: EventType = 'owner.wait.opened'
const OWNER_WAIT_CLOSED: EventType = 'owner.wait.closed'
const CARD_MOVED: EventType = 'card.moved'
const CARD_DEFERRED: EventType = 'card.deferred'

export interface FakeRecordedReview {
  id: number
  head: string | null
  verdict: unknown
  card_body: unknown
}

export function roundReadsOnFakeStore(rejection: RejectionClass): RoundReads & { reviewsOfPr: (db: DatabaseSync, pr: number) => FakeRecordedReview[] } {
  const storeOf = (db: DatabaseSync): BusFakeStore => new BusFakeStore(db, rejection)
  return {
    all: (db, types, query) => storeOf(db).events({ ...query, types }),
    ofCard: (db, card, query) => storeOf(db).events({ ...query, card }),
    ofPr: (db, pr, query) => storeOf(db).events({ ...query, pr }),
    reviewsOfPr: (db, pr) => storeOf(db).events({ types: [REVIEW_RECORDED], pr }).map(({ id, head, data }) => ({ id, head, verdict: data?.verdict ?? null, card_body: data?.card_body ?? null })),
    bodiesAdmittedBySourceForAPr: source => source,
    bodiesAdmittedBySource: (db, source, pr) => {
      const store = storeOf(db)
      const reviewed = new Set(store.events({ types: [REVIEW_RECORDED], pr, withCard: true }).map(event => event.card_id))
      return new Set(store.events({ types: [CARD_ADMITTED] }).filter(event => reviewed.has(event.card_id) && event.data?.source === source).flatMap(({ data }) => typeof data?.bodySha === 'string' ? [data.bodySha] : []))
    },
    reviewRounds: FAKE_REVIEW_ROUNDS,
  }
}

const READ_PROJECTIONS: Readonly<Record<string, { inOrder: readonly EventType[], onAppend?: readonly EventType[] }>> = {
  cards: {
    inOrder: ['card.admitted', 'card.answered', 'card.closed', 'card.deferred', 'card.dropped', 'card.fell', 'card.moved', 'card.started', 'card.stopped', 'decision.recorded', 'decisions.imported', 'merge.done', 'pr.closed', 'pr.observed', 'pr.opened', 'review.recorded'],
    onAppend: ['card.stopped', 'merge.done', 'review.recorded'],
  },
  decisions: { inOrder: ['card.closed', 'card.dropped', 'card.moved', 'decision.expired', 'decision.recorded', 'decisions.imported', 'merge.done', 'pr.closed'] },
  [OWNER_WAITS_TABLE]: { inOrder: ['card.admitted', 'card.closed', 'card.dropped', 'card.moved', 'card.waiting', 'decision.recorded', 'decisions.imported', 'merge.done', 'owner.wait.closed', 'owner.wait.opened', 'pr.closed'] },
}

interface StaleReading {
  projection: string
  type: EventType
  latest: number
  through: number
}

function staleReadingIn(store: BusFakeStore, projections: readonly string[]): StaleReading | null {
  const markOf = (mark: string): number => Number((store.db.prepare('SELECT through_event_id AS through FROM projection_watermarks WHERE projection = ?').get(mark) as { through: number } | undefined)?.through ?? 0)
  for (const projection of projections) {
    const { inOrder, onAppend = inOrder } = READ_PROJECTIONS[projection]!
    const through = (type: EventType): number => Math.max(markOf(IN_ORDER_MARK), onAppend.includes(type) ? markOf(projection) : 0)
    const lastOfEachType = new Map(store.events({ types: inOrder }).map(event => [event.type as EventType, event.id]))
    const behind = [...lastOfEachType].sort((a, b) => b[1] - a[1]).find(([type, latest]) => latest > through(type))
    if (behind !== undefined)
      return { projection, type: behind[0], latest: behind[1], through: through(behind[0]) }
  }
  return null
}

function copyEventIn(store: BusFakeStore, projections: readonly string[]): number {
  return store.events({ types: projections.flatMap(projection => READ_PROJECTIONS[projection]!.inOrder) }).at(-1)?.id ?? 0
}

function staleLine({ projection, type, latest, through }: StaleReading): string {
  return `${projection} is stale: reduced through event ${through}, behind ${type} ${latest}`
}

function staleLineIn(store: BusFakeStore, projections: readonly string[]): string | null {
  const stale = staleReadingIn(store, projections)
  return stale === null ? null : staleLine(stale)
}

function lastPerCardIn(store: BusFakeStore, query: EventsQuery): EventRow[] {
  return [...new Map(store.events(query).map(event => [event.card_id, event])).values()].sort((a, b) => a.id - b.id)
}

type StoredCardTask = CardBusTask & { id: number }

function tasksOf(store: BusFakeStore, filter: CardBusTaskFilter & { card?: number }): StoredCardTask[] {
  return (store.db.prepare('SELECT * FROM tasks ORDER BY event_id, id').all() as unknown as StoredCardTask[]).filter(task =>
    (filter.card === undefined || task.card_id === filter.card)
    && (filter.queue === undefined || task.queue === filter.queue)
    && (filter.state === undefined || task.state === filter.state)
    && (filter.after === undefined || task.event_id > filter.after))
}

function cardJournalIn(store: BusFakeStore): CardEventReads {
  return {
    eitherJournal: EITHER_JOURNAL,
    events: query => store.events(query),
    latest: query => store.events({ ...query, newestFirst: true, limit: 1 })[0] ?? null,
    lastLaneTurns: () => new Map(store.events({ types: [CARD_ADMITTED, CARD_MOVED], withCard: true }).flatMap(({ card_id, data }) => typeof data?.lane === 'string' ? [[card_id!, data.lane]] : [])),
    waitIdsClosedByAnEvent: () => new Set(store.events({ types: [OWNER_WAIT_CLOSED] }).map(closed => closed.data?.id)),
    decisionsOfWaitOpenings: ids => new Map(store.events({ types: [OWNER_WAIT_OPENED], keys: ids.map(id => `${OWNER_WAIT_OPENED}:${id}`), legacy: EITHER_JOURNAL }).map(event => [event.dedupe_key.slice(OWNER_WAIT_OPENED.length + 1), (event.data?.decision ?? null) as string | null])),
    latestSessionHeartbeat: card => store.events({ types: [SESSION_HEARTBEAT], card, legacy: EITHER_JOURNAL, newestFirst: true, limit: 1 }).map(beat => ({ ...beat, ts: beat.ts! }))[0] ?? null,
  }
}

function heldCardReadsIn(store: BusFakeStore): ReturnType<HeldCardReads> {
  return { ...cardJournalIn(store), events: query => store.events(query) as CardBusEvent[], tasksOfCard: (card, filter) => tasksOf(store, { ...filter, card }), tasksOfQueue: queue => tasksOf(store, { queue }) }
}

export function cardJournalOnFakeStore(rejection: RejectionClass): (db: DatabaseSync) => CardEventReads {
  return db => cardJournalIn(new BusFakeStore(db, rejection))
}

export interface FakeCardOpsParts extends Pick<CardBusOps, 'mergedCards' | 'pathsOutsideTheBody' | 'decidedOnTheCardAfter'> {
  blocksFunction: string
  prOf: (pr: number) => CardBusPr | null
}

export function cardOpsOnFakeStore(rejection: RejectionClass, db: DatabaseSync, { blocksFunction, ...product }: FakeCardOpsParts): CardBusOps {
  const store = new BusFakeStore(db, rejection)
  const tasks = new TaskQueueFake(store, {})
  return {
    ...product,
    events: query => store.events(query) as ReturnType<CardBusOps['events']>,
    lastPer: (_card, query) => lastPerCardIn(store, query) as ReturnType<CardBusOps['lastPer']>,
    allTasks: () => tasksOf(store, {}),
    tasksOfCard: (card, filter) => tasksOf(store, { ...filter, card }),
    tasksOfQueue: queue => tasksOf(store, { queue }),
    append: event => store.append(event),
    appendTask: event => tasks.appendedAndReduced(event),
    generationOfKey: (key, { queue, cardId, pr, head }) => generationOf({ task_key: key, queue: queue as Queue, card_id: cardId, pr: pr ?? null, head: head ?? null }).generation,
    waitClosedBefore: (id, eventId) => db.prepare(`SELECT 1 FROM ${OWNER_WAITS_TABLE} WHERE id = ? AND state = 'closed' AND event_id < ?`).get(id, eventId) !== undefined,
    blocksOfCardLine: (line) => {
      const { blocks } = db.prepare(`SELECT ${blocksFunction}(?) AS blocks`).get(line) as { blocks: string | null }
      return blocks === null ? null : JSON.parse(blocks) as unknown[]
    },
    staleLineOf: projections => staleLineIn(store, projections),
  }
}

const WINDOW_ACTOR = 'worker:window:'

export interface DecisionRequestBus {
  windowActor: string
  appendEvent: (db: DatabaseSync, event: BusEvent) => boolean
  inTransaction: <T>(db: DatabaseSync, work: () => T) => T
  storedByKey: (db: DatabaseSync, dedupeKey: string) => StoredEvent | undefined
  unanswered: (db: DatabaseSync, type: string, answer: { prefix: string, suffix: string }) => EventRow[]
  events: (db: DatabaseSync, query?: EventsQuery) => EventRow[]
  cardsOf: (db: DatabaseSync) => { cardsWithAState: () => Map<number, string> }
}

function cardStatesIn(db: DatabaseSync): Map<number, string> {
  const rows = db.prepare('SELECT card_id, state FROM cards WHERE state IS NOT NULL ORDER BY card_id').all() as { card_id: number, state: string }[]
  return new Map(rows.map(row => [row.card_id, row.state]))
}

export function decisionRequestsOnFakeStore(rejection: RejectionClass): DecisionRequestBus {
  const storeOf = (db: DatabaseSync): BusFakeStore => new BusFakeStore(db, rejection)
  return {
    windowActor: WINDOW_ACTOR,
    appendEvent: (db, event) => storeOf(db).append(event),
    inTransaction: (db, work) => storeOf(db).within(work),
    storedByKey: (db, dedupeKey) => storeOf(db).byKey(dedupeKey) ?? undefined,
    unanswered: (db, type, { prefix, suffix }) => {
      const store = storeOf(db)
      return store.events({ types: [type] }).filter(asked => store.byKey(`${prefix}${asked.id}${suffix}`) === null)
    },
    events: (db, query) => storeOf(db).events(query),
    cardsOf: db => ({ cardsWithAState: () => cardStatesIn(db) }),
  }
}

const DECISIONS_PROJECTED: EventType = 'decisions.projected'
const DECISION_EXPIRED: EventType = 'decision.expired'
const DECISION_RECORDED: EventType = 'decision.recorded'
const OWNER_ACTOR = 'owner'
const NETWATCH_ACTOR = 'netwatch'
const ENDED_CARD_STATES: readonly (string | null)[] = ['merged', 'closed', 'dropped']

export function decisionEventReadsOnFakeStore(Database: StoreDatabase, rejection: RejectionClass): DecisionEventReads {
  const { openBus, reduce } = busOnFakeStore(Database, rejection)
  const storeOf = (db: DatabaseSync): BusFakeStore => new BusFakeStore(db, rejection)
  return {
    actorOf: (db, eventId) => storeOf(db).events({ ids: [eventId], legacy: EITHER_JOURNAL })[0]?.actor ?? null,
    projectedBefore: (db, eventId) => storeOf(db).events({ types: [DECISIONS_PROJECTED], legacy: EITHER_JOURNAL, before: eventId }).length > 0,
    expiredDecisionIds: db => storeOf(db).events({ types: [DECISION_EXPIRED], legacy: EITHER_JOURNAL }).map(event => event.data?.decision_id),
    recordedByTheOwner: db => storeOf(db).events({ types: [DECISION_RECORDED] }).filter(event => event.actor === OWNER_ACTOR),
    tsOf: (db, eventIds) => new Map(storeOf(db).events({ ids: eventIds, legacy: EITHER_JOURNAL }).map(event => [event.id, event.ts])),
    cardEnded: state => ENDED_CARD_STATES.includes(state),
    waitIdsAmong: (db, ids) => (db.prepare(`SELECT id FROM ${OWNER_WAITS_TABLE} ORDER BY id`).all() as { id: string }[]).map(row => row.id).filter(id => ids.includes(id)),
    appendEvent: (db, event) => storeOf(db).append(event),
    netwatch: NETWATCH_ACTOR,
    cardStates: db => new Map((db.prepare('SELECT card_id, state FROM cards ORDER BY card_id').all() as { card_id: number, state: string | null }[]).map(row => [row.card_id, row.state] as const)),
    reducePending: (db, projections) => void reduce(db, 'pending', projections),
    openBus,
  }
}

function notOnTheFake(duty: string): () => never {
  return () => {
    throw new Error(`the start on the fake store never reaches ${duty}`)
  }
}

function retiringPidsIn(store: BusFakeStore, tasks: TaskQueueFake): Set<number> {
  return new Set(store.journal([WORKER_RETIRING]).filter(event => tasks.holdsALease(String(event.data.worker))).flatMap(event => event.data.pids as number[]))
}

function lastPerKeyIn(store: BusFakeStore, key: string, query: EventsQuery): EventRow[] {
  if (key === 'pr')
    return [...new Map(store.events(query).map(event => [event.pr, event])).values()].sort((a, b) => a.id - b.id)
  return key === 'card_id' ? lastPerCardIn(store, query) : [...new Map(store.events(query).map(event => [event.data?.[key.slice('$.'.length)], event])).values()].sort((a, b) => a.id - b.id)
}

export const REVIEW_INSTANCE_FILE = 'bus-review.pid'

export function fakeReviewLaunch(worker: string, switchFlag: string, preflight: () => string[] = () => []): DetachedLaunch {
  return { prefix: '[bus:review:bg] ', script: 'bus:review', args: [switchFlag], markers: [`${worker} ${switchFlag}`, `--silent bus:review ${switchFlag}`], instanceFile: REVIEW_INSTANCE_FILE, startLock: 'bus-review-bg.lock', log: 'review.log', preflight }
}

export function supervisorProcessBusOnFakeStore(Database: StoreDatabase, rejection: RejectionClass, review: DetachedLaunch, defaultBusPath: () => string, cards: SupervisorProcessBus['cards'] = notOnTheFake('the card transitions')): SupervisorProcessBus {
  const storeOf = (db: DatabaseSync): BusFakeStore => new BusFakeStore(db, rejection)
  const { openBus, appendEvent, recordWorkerIdentity, leasesHeldBy, expireLeasesHeldBy, judgeHolders, retireHolders, queueHeldByGeneration } = busOnFakeStore(Database, rejection)
  const { openDrain, closeDrain } = drainsOnFakeStore(rejection)
  return {
    review,
    cards,
    startReviewWorker: notOnTheFake('the review worker'),
    supervisor: {
      openBus,
      appendEvent,
      defaultBusPath,
      recordWorkerIdentity: (db, ts, identity) => recordWorkerIdentity(db, ts, identity),
      executorModes: ['child', 'inline'],
      matchingEvents: (db, types, after, through) => storeOf(db).events({ types, since: after, legacy: EITHER_JOURNAL }).filter(event => event.id <= through).map(storedOf),
      heartbeats: {
        BY_CARD: 'card_id',
        lastPer: (db, key, query = {}) => lastPerKeyIn(storeOf(db), key, query as EventsQuery) as ReturnType<SupervisorProcessBus['supervisor']['heartbeats']['lastPer']>,
        processBeats: db => db.prepare(`SELECT process, ts FROM ${HEARTBEATS} WHERE type = ? ORDER BY process`).all(PROCESS_HEARTBEAT) as { process: string, ts: string }[],
      },
      retiringPids: db => retiringPidsIn(storeOf(db), new TaskQueueFake(storeOf(db), {})),
      EITHER_JOURNAL,
      latest: (db, query) => storeOf(db).events({ ...query, newestFirst: true, limit: 1 })[0] ?? null,
      events: (db, query) => storeOf(db).events(query) as ReturnType<SupervisorProcessBus['supervisor']['events']>,
      judgeHolders,
      leasesHeldBy,
      expireLeasesHeldBy,
      retireHolders,
      openDrain,
      closeDrain,
      queueHeldByGeneration,
    },
  }
}

const ANY_VALUE = 'any'

type SliceTake = 'all' | 'last' | 'last-per-card' | 'newest'

interface SliceWhere {
  card?: number | typeof ANY_VALUE
  pr?: number | typeof ANY_VALUE
  from?: number
  actor?: string
  present?: readonly string[]
  legacy?: boolean
  limit?: number
}

interface FakeSlice {
  id: number
  ts: string | null
  actor: string | null
  card: number | null
  pr: number | null
  head: string | null
  fields: Record<string, unknown>
}

export class FakeSlices {
  constructor(private readonly store: BusFakeStore, private readonly filter: SliceWhere = {}) {}

  where(filter: SliceWhere): FakeSlices {
    return new FakeSlices(this.store, { ...this.filter, ...filter })
  }

  slice(type: string, fields: readonly string[], take: SliceTake = 'all'): FakeSlice[] {
    return this.taken(type, take).map(({ id, ts, actor, card_id: card, pr, head, data }) => ({ id, ts, actor, card, pr, head, fields: Object.fromEntries(Object.entries(data ?? {}).filter(([field]) => fields.includes(field))) }))
  }

  stale(projection: string): StaleReading | null {
    return staleReadingIn(this.store, [projection])
  }

  current(projections: readonly string[]): { stale: StaleReading } | { stale: null, at: number } {
    const stale = staleReadingIn(this.store, projections)
    return stale === null ? { stale, at: copyEventIn(this.store, projections) } : { stale }
  }

  private taken(type: string, take: SliceTake): EventRow[] {
    const { card, pr, from, actor, present, legacy, limit } = this.filter
    const match: EventsQuery = {
      types: [type],
      card: card === ANY_VALUE ? undefined : card,
      withCard: card === ANY_VALUE,
      pr: pr === ANY_VALUE ? undefined : pr,
      withPr: pr === ANY_VALUE,
      since: from === undefined ? undefined : from - 1,
      actorPrefix: actor,
      legacy: legacy === true ? EITHER_JOURNAL : false,
    }
    if (take === 'last-per-card') {
      const lastOfEach = new Map(this.store.events(match).map(row => [row.card_id, row]))
      return [...lastOfEach.values()].filter(row => matches(row, { ...match, present })).sort((a, b) => (a.card_id ?? -1) - (b.card_id ?? -1) || a.id - b.id)
    }
    if (take === 'all')
      return this.store.events({ ...match, present })
    return this.store.events({ ...match, present, newestFirst: true, limit: take === 'last' ? 1 : limit })
  }
}

export function slicesOnFakeStore(rejection: RejectionClass): (db: DatabaseSync) => FakeSlices {
  return db => new FakeSlices(new BusFakeStore(db, rejection))
}

const OPEN_OWNER_WAIT = 'open'
const OWNER_WAIT_ID = /^Q(\d+)$/
const SCOPE_WIDENED: EventType = 'scope.widened'
const SHARD_ISSUED: EventType = 'shard.issued'
const SHARD_USED: EventType = 'shard.used'
const ENDS_OF_A_SHARD: readonly EventType[] = ['shard.revoked', 'shard.expired']

export function contractOnFakeStore(rejection: RejectionClass, product: Pick<BusContract, 'openReadOnly' | 'cardVersion'>): BusContract {
  const storeOf = (db: DatabaseSync): BusFakeStore => new BusFakeStore(db, rejection)
  return {
    ...product,
    appendEvent: (db, event) => storeOf(db).append(event),
    events: (db, query) => storeOf(db).events(query),
    latest: (db, query) => storeOf(db).events({ ...query, newestFirst: true, limit: 1 })[0] ?? null,
    byId: (db, id) => storeOf(db).events({ ids: [id], legacy: EITHER_JOURNAL })[0] ?? null,
    ofCard: (db, card, query) => storeOf(db).events({ ...query, card }),
    perCard: (db, query) => {
      const grouped = new Map<number, EventRow[]>()
      for (const row of storeOf(db).events({ ...query, withCard: true }))
        grouped.set(row.card_id!, [...grouped.get(row.card_id!) ?? [], row])
      return new Map([...grouped].sort(([a], [b]) => a - b))
    },
    tasksOfCard: (db, card, filter) => tasksOf(storeOf(db), { ...filter, card }),
    lastEventId: db => storeOf(db).lastEventId(),
    watermarkOf: (db, table) => storeOf(db).watermarkOf(table),
    markReduced: (db, table, through) => storeOf(db).mark([table], through),
    reduceProjection: (db, projection) => storeOf(db).reduceProjection(projection),
    openWait: OPEN_OWNER_WAIT,
  }
}

const GHOST_LINE: EventType = 'ghost.line'

export interface FileReadsOnFakeStore {
  open: (file: string) => DatabaseSync
  events: (db: DatabaseSync, query?: EventsQuery) => EventRow[]
  latest: (db: DatabaseSync, query: EventsQuery) => EventRow | null
  ghostLinesText: (busPath: string) => string
}

export function busContractOnFakeStore<Contract extends BusContract>(Database: StoreDatabase, rejection: RejectionClass, contract: Contract): Omit<Contract, keyof FileReadsOnFakeStore> & FileReadsOnFakeStore {
  const { openBus } = busOnFakeStore(Database, rejection)
  const eventsIn = (db: DatabaseSync, query?: EventsQuery): EventRow[] => new BusFakeStore(db, rejection).events(query)
  return {
    ...contract,
    open: openBus,
    events: eventsIn,
    latest: (db, query) => eventsIn(db, { ...query, newestFirst: true, limit: 1 })[0] ?? null,
    ghostLinesText: (busPath) => {
      const db = openBus(busPath)
      try {
        return eventsIn(db, { types: [GHOST_LINE] }).map(line => `${JSON.stringify(line.data)}\n`).join('')
      }
      finally {
        db.close()
      }
    },
  }
}

export function busCardSessionsOnFakeStore(contract: BusContract & Pick<FileReadsOnFakeStore, 'open'>, sessionsIn: typeof cardSessionsIn): (busPath: string) => (cardId: number) => string[] {
  return busPath => (cardId) => {
    const db = contract.open(busPath)
    try {
      return [...new Set(sessionsIn(contract, db, cardId))]
    }
    finally {
      db.close()
    }
  }
}

export function boardFormatOf(args: readonly string[]): BoardFormat {
  if (args.includes('--json'))
    return 'json'
  return args.includes('--html') ? 'html' : 'text'
}

export function boardRequestOf(args: readonly string[]): BoardRequest {
  const plan = args.indexOf('--plan')
  return { plan: plan === -1 ? undefined : args[plan + 1] ?? null, all: args.includes('--all'), format: boardFormatOf(args), live: args.includes('--live') }
}

export function cardRequestOf<Contract extends string>(args: readonly string[], contracts: readonly Contract[], usage: string): { kind: 'md' | 'chain', card: number } | { kind: 'contract', card: number, contract: Contract } | string {
  const card = Number(/^#?([1-9]\d*)$/.exec(args[0] ?? '')?.[1])
  const [, flag, name] = args
  if (Number.isNaN(card) || args.length > 3)
    return usage
  if (name === undefined && (flag === '--md' || flag === '--chain'))
    return { kind: flag === '--md' ? 'md' : 'chain', card }
  if (name === undefined || flag !== '--contract')
    return usage
  const contract = contracts.find(each => each === name)
  return contract === undefined ? `no contract ${name}; ${usage}` : { kind: 'contract', card, contract }
}

export interface TreeOriginsOnFake<Origin extends string> {
  note: (worktree: string, taskStartOutput: string) => void
  take: (worktree: string) => Origin | null
}

export function cutTreeOriginsOnFake<Origin extends string>(originIn: (output: string) => Origin | null): TreeOriginsOnFake<Origin> {
  const noted = new Map<string, Origin>()
  return {
    note: (worktree, output) => {
      const origin = originIn(output)
      if (origin !== null)
        noted.set(worktree, origin)
    },
    take: (worktree) => {
      const origin = noted.get(worktree) ?? null
      noted.delete(worktree)
      return origin
    },
  }
}

const RATCHET_THRESHOLD_SET: EventType = 'ratchet.threshold.set'

export function ratchetThresholdSetsOnFakeStore(rejection: RejectionClass): (db: DatabaseSync) => (cardId: number) => ThresholdSet[] {
  return db => card => new BusFakeStore(db, rejection).events({ types: [RATCHET_THRESHOLD_SET], card }).flatMap(({ data }) => {
    const { decision, row, to } = data ?? {}
    return typeof decision === 'string' && typeof row === 'string' && typeof to === 'number' ? [{ decision, row, to }] : []
  })
}

export function releaseWaitBusOnFakeStore(rejection: RejectionClass): ReleaseWaitBus {
  return {
    slicesOf: slicesOnFakeStore(rejection) as unknown as ReleaseWaitBus['slicesOf'],
    inTransaction: (db, work) => new BusFakeStore(db, rejection).within(work),
    openOwnerWait: openOwnerWaitOnFakeStore(rejection),
    ownerAnswerLift: { on: ['owner-answer'] },
  }
}

const FAKE_WAIT_ROW = `SELECT id, state, need, card_id, pr FROM ${OWNER_WAITS_TABLE}`

export function answerReadsOnFakeStore(rejection: RejectionClass): AnswerReadsOf {
  return db => ({
    ownerWaitOf: id => (db.prepare(`${FAKE_WAIT_ROW} WHERE id = ?`).get(id) ?? null) as OwnerWaitRow | null,
    openWaitsOfCard: cardId => db.prepare(`${FAKE_WAIT_ROW} WHERE card_id = ? AND state = '${OPEN_OWNER_WAIT}' ORDER BY event_id`).all(cardId) as unknown as OwnerWaitRow[],
    events: query => new BusFakeStore(db, rejection).events(query) as CardBusEvent[],
  })
}

export function treePrBusOnFakeStore(Database: StoreDatabase, rejection: RejectionClass): TreePrBus {
  const { openBus } = busOnFakeStore(Database, rejection)
  return {
    ...contractOnFakeStore(rejection, { openReadOnly: openBus, cardVersion: { current: UNRECORDED_VERSION, of: () => UNRECORDED_VERSION } }),
    open: openBus,
    cardReads: cardJournalOnFakeStore(rejection),
  }
}

function ownerWaitOpenedOn(store: BusFakeStore, closedWaits: readonly string[], ts: string, actor: string, ask: BusOwnerAsk | BusWaitAsk): string {
  const opened = store.events({ types: [OWNER_WAIT_OPENED] })
  const closedByEvent = new Set(store.events({ types: [OWNER_WAIT_CLOSED], legacy: EITHER_JOURNAL }).map(event => event.data?.id))
  const refused = (id: string): boolean => store.byKey(`${REJECTED}:${OWNER_WAIT_OPENED}:${id}`) !== null
  const standing = opened.filter(({ data }) => data?.need === ask.need && (data.command ?? null) === (ask.command ?? null)).filter(({ data }) => {
    const id = String(data?.id)
    return !closedWaits.includes(id) && !closedByEvent.has(id) && !refused(id)
  })
  const same = standing.find(({ data }) => (data?.pr ?? null) === (ask.pr ?? null))
    ?? standing.find(({ card_id, data }) => ask.card !== undefined && card_id === ask.card && data?.text === ask.text)
  return same === undefined ? newOwnerWaitOn(store, ts, actor, ask) : String(same.data?.id)
}

export function openBusWaitOnFakeStore(rejection: RejectionClass): (db: DatabaseSync, closedWaits: readonly string[], ts: string, actor: string, ask: BusWaitAsk) => string {
  return (db, closedWaits, ts, actor, ask) => ownerWaitOpenedOn(new BusFakeStore(db, rejection), closedWaits, ts, actor, ask)
}

export type OwnerWaitOpenerOnFakeStore = (...asked: [...Parameters<BusOpenOwnerWait>, closedWaits?: readonly string[] | null]) => string

export function openOwnerWaitOnFakeStore(rejection: RejectionClass): OwnerWaitOpenerOnFakeStore {
  return (db, ts, actor, ask, closedWaits = null) => {
    const store = new BusFakeStore(db, rejection)
    const isClosed = (id: string): boolean => (closedWaits ?? []).includes(id) || store.events({ types: [OWNER_WAIT_CLOSED], legacy: EITHER_JOURNAL }).some(closed => closed.data?.id === id) || store.byKey(`${REJECTED}:${OWNER_WAIT_OPENED}:${id}`) !== null
    const sameReason = ask.card === undefined || closedWaits === null ? [] : store.events({ types: [OWNER_WAIT_OPENED], card: ask.card }).filter(({ data }) => data?.need === ask.need && (data.command ?? null) === (ask.command ?? null) && data.text === ask.text)
    return sameReason.map(({ data }) => String(data?.id)).find(id => !isClosed(id)) ?? newOwnerWaitOn(store, ts, actor, ask)
  }
}

const FAKE_LIFT_KINDS: Readonly<Record<WaitLiftKind, true>> = { 'new-head': true, 'amend': true, 'passed-on-head': true, 'decision': true, 'pr-merged': true, 'dependency-merged': true, 'card-merged': true, 'touches-cover': true, 'owner-answer': true }

function refuseALiftThatNamesNoCondition(lift: WaitLift | undefined): void {
  if (lift !== undefined && (lift.on.length === 0 || lift.on.some(kind => !Object.hasOwn(FAKE_LIFT_KINDS, kind))))
    throw new Error(`an owner wait names a lift that is not one of ${Object.keys(FAKE_LIFT_KINDS).join(' | ')}: ${JSON.stringify(lift)}; nothing written`)
}

function newOwnerWaitOn(store: BusFakeStore, ts: string, actor: string, ask: BusOwnerAsk | BusWaitAsk): string {
  refuseALiftThatNamesNoCondition('lift' in ask ? ask.lift : undefined)
  const numbers = store.events({ types: [OWNER_WAIT_OPENED], legacy: EITHER_JOURNAL }).map(({ data }) => Number(OWNER_WAIT_ID.exec(String(data?.id))?.[1] ?? 0))
  const id = `Q${Math.max(0, ...numbers) + 1}`
  const { need, text, ...named } = ask
  store.append({ ts, type: OWNER_WAIT_OPENED, actor, cardId: ask.card ?? null, pr: ask.pr ?? null, head: null, dedupeKey: `${OWNER_WAIT_OPENED}:${id}`, payload: { id, need, text, ...named }, legacy: false })
  return id
}

export function shardReadsOnFakeStore(rejection: RejectionClass): ShardReads {
  const storeOf = (db: DatabaseSync): BusFakeStore => new BusFakeStore(db, rejection)
  const idsOf = (store: BusFakeStore, types: readonly string[]): Set<unknown> => new Set(store.events({ types, legacy: EITHER_JOURNAL }).map(event => event.data?.id))
  const issuedIn = (store: BusFakeStore): EventRow[] => store.events({ types: [SHARD_ISSUED], legacy: EITHER_JOURNAL })
  return {
    unendedWindowShardRows: (db) => {
      const ended = idsOf(storeOf(db), ENDS_OF_A_SHARD)
      return issuedIn(storeOf(db)).filter(({ data }) => (data?.window === true || data?.window === 1) && !ended.has(data.id)).reverse().map(({ data }) => ({ id: data?.id, by: data?.by, scope: data?.scope, until: data?.until }))
    },
    unspentShardRows: (db, cardId, pr) => {
      const used = idsOf(storeOf(db), [SHARD_USED])
      return issuedIn(storeOf(db)).filter(row => (row.card_id === cardId || (pr !== null && row.pr === pr)) && !used.has(row.data?.id)).map(({ data }) => ({ id: data?.id, under: data?.under ?? null }))
    },
    shardUsedByRun: (db, run) => storeOf(db).events({ types: [SHARD_USED], legacy: EITHER_JOURNAL }).some(({ data }) => data?.run === run),
  }
}

export type MergeExecutorBus = BusContract & ShardReads & BusTaskContract<Queue, QueuedTask>

export function mergeExecutorBusOnFakeStore(rejection: RejectionClass, contract: BusContract, product: Pick<MergeExecutorBus, 'openDecisionWaitsOfCard' | 'messageOf'>): MergeExecutorBus {
  const storeOf = (db: DatabaseSync): BusFakeStore => new BusFakeStore(db, rejection)
  const { assertHeld, completeTask, waitTask, failTask, releaseTask } = taskBusOn(db => new TaskQueueFake(storeOf(db), {}))
  return {
    ...contract,
    ...shardReadsOnFakeStore(rejection),
    ...product,
    assertHeld,
    completeTask,
    waitTask,
    failTask,
    releaseTask,
    isStaleLease: error => error instanceof FakeStaleLease,
    keyOf,
    openOwnerWait: (db, closedWaits, ts, actor, ask) => ownerWaitOpenedOn(storeOf(db), closedWaits, ts, actor, ask),
    reviewsInFlightOn: (db, pr, head) => tasksOf(storeOf(db), { queue: 'review' }).filter(task => [QUEUED, LEASED].includes(task.state) && task.pr === pr && task.head === head).sort((a, b) => a.id - b.id).map(task => task.task_key),
    widenedOnTheAdmission: (db, cardId, admission) => storeOf(db).events({ types: [SCOPE_WIDENED], card: cardId }).flatMap(({ data }) => data?.admission === admission && Array.isArray(data.paths) ? data.paths as string[] : []),
    queueActor: POLICY,
    needsUpdate: 'needs_update',
    questionOpen: QUESTION_OPEN,
  }
}

const FAKE_SQL = { cardBody: 'fake_card_body', latestTurn: 'fake_latest_turn', sentToUpdate: 'fake_merge_sent_to_update', updateDue: 'fake_dependency_update_due', held: 'fake_held_by_a_dependency', rerunDue: 'fake_rerun_due' }

function cardBodyAdmissionIn(store: BusFakeStore, card: number): BodyAdmission | null {
  const admitted = store.events({ types: [CARD_ADMITTED, INTAKE_EVENT, INTAKE_MOVE_EVENT], card, legacy: EITHER_JOURNAL })
    .filter(event => typeof event.data?.bodySha === 'string' && event.legacy === (event.type !== CARD_ADMITTED))
    .at(-1)
  return admitted === undefined ? null : { bodySha: admitted.data!.bodySha as string, event: admitted.dedupe_key }
}

function cardBodyIn(store: BusFakeStore, card: number): string | null {
  return cardBodyAdmissionIn(store, card)?.bodySha ?? null
}

function latestTurnIn(store: BusFakeStore, card: number): number | null {
  return store.events({ types: [CARD_STOPPED, CARD_ANSWERED, CARD_STARTED, UPDATE_DONE], card })
    .filter(({ type, data }) => type !== UPDATE_DONE || (data?.clean === true && data.to != null))
    .at(-1)
    ?.id ?? null
}

function mergeSentToUpdateIn(store: BusFakeStore, pr: number, head: string): number | null {
  return store.events({ types: [POLICY_DENIED], pr, head }).filter(({ data }) => data?.command === 'merge' && data.reason === 'needs_update').at(-1)?.id ?? null
}

function rerunDueIn(store: BusFakeStore, pr: number, head: string): boolean {
  const seen = store.events({ types: [PR_OBSERVED], pr, head, legacy: EITHER_JOURNAL }).at(-1)?.data
  const sizeOf = (checks: unknown): number => Array.isArray(checks) ? checks.length : 0
  const cancelledOnly = seen?.ci === 'red' && sizeOf(seen.failed_checks) > 0 && sizeOf(seen.cancelled_checks) === sizeOf(seen.failed_checks)
  return cancelledOnly && store.events({ types: [CI_RERUN_REQUESTED], pr, head }).length === 0
}

const MERGED_CARDS_OF_THE_QUERY = new WeakMap<DatabaseSync, readonly number[]>()

function rowsUnderMergedCards<Row>(db: DatabaseSync, query: string, mergedCards: readonly number[]): Row[] {
  MERGED_CARDS_OF_THE_QUERY.set(db, mergedCards)
  try {
    return db.prepare(query).all() as Row[]
  }
  finally {
    MERGED_CARDS_OF_THE_QUERY.delete(db)
  }
}

export function registerFakeQueueFunctions(rejection: RejectionClass, db: DatabaseSync, mergedCards: (db: DatabaseSync) => readonly number[]): void {
  const store = new BusFakeStore(db, rejection)
  const tasks = new TaskQueueFake(store, {})
  const merged = (): readonly number[] => MERGED_CARDS_OF_THE_QUERY.get(db) ?? mergedCards(db)
  const unmerged = (card: number): boolean => tasks.unmergedDependenciesOf(merged(), card).length > 0
  const due = (card: number, pr: unknown, head: unknown): boolean => pr !== null && head !== null && tasks.dependencyUpdateDueOn(merged(), { card, pr: Number(pr), head: String(head) })
  db.function(FAKE_SQL.cardBody, card => card === null ? null : cardBodyIn(store, Number(card)))
  db.function(FAKE_SQL.latestTurn, card => card === null ? null : latestTurnIn(store, Number(card)))
  db.function(FAKE_SQL.sentToUpdate, (pr, head) => pr === null || head === null ? null : mergeSentToUpdateIn(store, Number(pr), String(head)))
  db.function(FAKE_SQL.updateDue, (card, pr, head) => card === null ? 0 : Number(due(Number(card), pr, head)))
  db.function(FAKE_SQL.held, (card, pr, head) => card === null ? 0 : Number(unmerged(Number(card)) || due(Number(card), pr, head)))
  db.function(FAKE_SQL.rerunDue, (pr, head) => pr === null || head === null ? 0 : Number(rerunDueIn(store, Number(pr), String(head))))
}

const fakeEventsWhere = (alias: string, columns: string, condition: string): string => `SELECT ${columns} FROM events AS ${alias} WHERE ${condition} ORDER BY ${alias}.id`

export const FAKE_QUEUE_SQL = {
  eventsWhere: fakeEventsWhere,
  anEventWhere: (alias: string, condition: string): string => `EXISTS (${fakeEventsWhere(alias, '1', condition)})`,
  latestEventIdWhere: (alias: string, condition: string): string => `(SELECT max(${alias}.id) FROM events AS ${alias} WHERE ${condition})`,
  cardBodyShaOf: (card: string): string => `${FAKE_SQL.cardBody}(${card})`,
  latestTurnOf: (card: string): string => `${FAKE_SQL.latestTurn}(${card})`,
  aTaskInFlight: (queue: string, match: string): string => `EXISTS (SELECT 1 FROM tasks AS live WHERE live.queue = '${queue}' AND ${match} AND live.state IN ('queued', 'leased'))`,
  anOpenQuestion: (answered: (stop: string) => string): string => `(json_extract(stop.payload, '$.reason') = '${QUESTION_AGENT}' OR (json_extract(stop.payload, '$.reason') = '${QUESTION_OWNER}' AND NOT ${answered('stop')}))`,
  aMergeSentToUpdate: `${FAKE_SQL.sentToUpdate}(prs.pr, prs.head)`,
  aDependencyUpdateDue: `${FAKE_SQL.updateDue}(prs.card_id, prs.pr, prs.head)`,
  heldByADependency: `${FAKE_SQL.held}(prs.card_id, prs.pr, prs.head)`,
  aRerunDue: `(${FAKE_SQL.rerunDue}(prs.pr, prs.head) = 1)`,
}

const UNENDED_WINDOW_SHARDS = `SELECT issued.id AS event_id, json_extract(issued.payload, '$.id') AS id, json_extract(issued.payload, '$.until') AS until FROM events issued
  WHERE issued.type = 'shard.issued' AND json_extract(issued.payload, '$.window') = 1
    AND NOT EXISTS (SELECT 1 FROM events ended WHERE ended.type IN ('shard.revoked', 'shard.expired') AND json_extract(ended.payload, '$.id') = json_extract(issued.payload, '$.id'))`
export const FAKE_LATER_SHARDS = {
  named: `SELECT issued.id AS event_id, json_extract(issued.payload, '$.id') AS id FROM events issued
  WHERE issued.type = 'shard.issued' AND (issued.card_id = tasks.card_id OR issued.pr = tasks.pr)
    AND NOT EXISTS (SELECT 1 FROM events used WHERE used.type = 'shard.used' AND json_extract(used.payload, '$.id') = json_extract(issued.payload, '$.id'))`,
  window: `${UNENDED_WINDOW_SHARDS} AND json_extract(issued.payload, '$.until') > ?`,
}

function identityOfRow(row: BusQueueRow): QueuedTask {
  const queue = row.queue as Queue
  return { queue, cardId: row.card_id, pr: row.pr ?? undefined, head: row.head ?? undefined, ...generationOf({ ...row, queue }), ...segmentsOfKey(queue, row.task_key) }
}

function admissionsIn(store: BusFakeStore, card: number): string[] {
  return store.events({ types: [CARD_ADMITTED], card }).map(({ data, dedupe_key }) => typeof data?.admission === 'string' && data.admission !== '' ? data.admission : dedupe_key)
}

function replacesTheAdmission(admissions: readonly string[], generation: string): boolean {
  const of = (admission: string): boolean => generation === admission || generation.startsWith(`${admission}:`)
  return admissions.length > 0 && !of(admissions.at(-1)!) && admissions.some(of)
}

function ofAnEarlierAdmission(store: BusFakeStore, row: BusQueueRow): boolean {
  const { generation } = identityOfRow(row)
  return generation !== undefined && replacesTheAdmission(admissionsIn(store, row.card_id), generation)
}

function requeued(store: BusFakeStore, ts: string, row: BusRequeueRow, mayRequeue: BusMayRequeue): boolean {
  const continuesADecision = row.cause === undefined && row.queue === 'answer' && identityOfRow(row).decision !== undefined
  if (ofAnEarlierAdmission(store, row) || !(continuesADecision || mayRequeue(store.db, ts, row)))
    return false
  const event = queueEvent(ts, TASK_REQUEUED, identityOfRow(row), undefined, { failure: row.failure, ...(row.fault === true ? { fault: true } : {}), ...(row.cause === undefined ? {} : { cause: row.cause }) })
  return store.within(() => new TaskQueueFake(store, {}).appendedAndReduced({ ...event, dedupeKey: `${event.dedupeKey}:${row.failure}` }))
}

function derivedOn(store: BusFakeStore, ts: string, sources: readonly BusQueueSource[], mayRequeue: BusMayRequeue): BusDerived {
  const { db } = store
  const tasks = new TaskQueueFake(store, {})
  const queued: string[] = []
  for (const row of tasksOf(store, {}).filter(task => [QUEUED, LEASED, STOPPED].includes(task.state) && task.pr === null && task.head === null) as unknown as BusQueueRow[]) {
    if (ofAnEarlierAdmission(store, row))
      tasks.withdrawTask(ts, identityOfRow(row), STALE_ADMISSION)
  }
  for (const source of sources)
    queued.push(...(source.requeue?.(db, ts) ?? []).filter(row => requeued(store, ts, row, mayRequeue)).map(row => row.task_key))
  for (const source of sources)
    source.settle?.(db, ts)
  for (const source of sources)
    queued.push(...(source.enqueue?.(db, ts) ?? []).filter(task => tasks.queueTask(ts, task as QueuedTask)).map(task => keyOf(task as QueuedTask)))
  return { queued, superseded: [] }
}

const latestDecisionOf = (decisions: readonly BusBoundDecision[], card: number): number | undefined => decisions.filter(each => each.cards.includes(card)).map(each => each.decisionId).sort((a, b) => a - b).at(-1)
const KEYED_ON_THE_CARD_DECISION = ['merge', 'update']
const reviewInputOf = (prBody: string | null, cardBody: unknown): BusReviewInput | undefined => prBody !== null && BODY_SHA.test(prBody) ? { prBody, cardBody: answerCardBodyOf({ card_body: cardBody }) ?? null } : undefined

function openCandidatesOn(db: DatabaseSync, ts: string, queue: BusQueueName, rows: BusCandidate[], rules: BusCandidateRules): BusQueuedTask[] {
  return rows.filter(row => rules.mayRequeue(db, ts, { queue, pr: row.pr, head: row.head })).map((row) => {
    const cardBody = QUEUES_OF_A_CARD_BODY.includes(queue as Queue) ? answerCardBodyOf(row) : undefined
    return {
      queue,
      cardId: row.card_id,
      pr: row.pr ?? undefined,
      head: row.head ?? undefined,
      stop: row.stop ?? undefined,
      cardBody,
      input: queue === 'review' && row.body_sha !== undefined ? reviewInputOf(row.body_sha, row.card_body) : undefined,
      base: queue === 'witness' && cardBody !== undefined ? row.witness_base ?? undefined : undefined,
      prBody: queue === 'merge' && BODY_SHA.test(row.body_sha ?? '') ? row.body_sha! : undefined,
      action: QUEUES_OF_AN_ACTION.includes(queue as Queue) ? row.action : undefined,
      decision: KEYED_ON_THE_CARD_DECISION.includes(queue) ? latestDecisionOf(rules.decisionsAt(db, ts), row.card_id) : undefined,
    }
  })
}

function closedWaitsIn(db: DatabaseSync): string[] {
  return (db.prepare(`SELECT id FROM ${OWNER_WAITS_TABLE} WHERE state = 'closed'`).all() as { id: string }[]).map(wait => wait.id)
}

const SLICE_PARENTS_BACKFILLED: EventType = 'slice.parents.backfilled'

export function sliceParentsOnceOnFakeStore(rejection: RejectionClass, contract: BusContract, backfill: typeof backfillPendingSliceParents): (db: DatabaseSync, ts: string) => ReturnType<typeof backfillPendingSliceParents> | null {
  return (db, ts) => new BusFakeStore(db, rejection).events({ types: [SLICE_PARENTS_BACKFILLED] }).length > 0 ? null : backfill(contract, db, ts)
}

export function queueBusOnFakeStore(rejection: RejectionClass, contract: BusContract, cards: QueueBus['cards']): QueueBus {
  const storeOf = (db: DatabaseSync): BusFakeStore => new BusFakeStore(db, rejection)
  const byKey = <Row extends { task_key: string }>(rows: Row[]): Row[] => rows.sort((a, b) => a.task_key < b.task_key ? -1 : 1)
  const withTheCardBody: QueueBus['withTheCardBody'] = (db, row) => ({ ...row, card_body: cardBodyIn(storeOf(db), row.card_id) })
  return {
    events: (db, query) => storeOf(db).events(query),
    byId: contract.byId,
    latest: (db, query) => storeOf(db).events({ ...query, newestFirst: true, limit: 1 })[0] ?? null,
    appendEvent: contract.appendEvent,
    inTransaction: (db, work) => storeOf(db).within(work),
    openOwnerWait: (db, ts, actor, ask) => ownerWaitOpenedOn(storeOf(db), closedWaitsIn(db), ts, actor, ask),
    allTasks: db => tasksOf(storeOf(db), {}),
    tasksOfQueue: (db, queue) => tasksOf(storeOf(db), { queue }),
    cards,
    reviewTasks: db => byKey(tasksOf(storeOf(db), { queue: 'review' }) as BusReviewTaskRow[]),
    withTheCardBody,
    openCandidates: openCandidatesOn,
    mergeCandidateRows: (db, prs, mergedCards) => mergeRowsIn(storeOf(db), prs, mergedCards, true).map(row => withTheCardBody(db, row)),
    closeCandidateRows: (db, prs) => {
      const store = storeOf(db)
      const revives = store.events({ types: [CARD_ADMITTED] }).filter(event => event.data?.source === REVIVED)
      const closed = new Set(store.events({ types: [CARD_CLOSED], legacy: EITHER_JOURNAL }).filter(end => !revives.some(revived => revived.card_id === end.card_id && revived.id > end.id)).map(event => event.card_id))
      const verified = store.events({ types: [CARD_VERIFIED], withCard: true, withPr: true })
      const rows = new Map(verified.map(event => [`${event.pr}:${event.card_id}`, { pr: event.pr!, card: event.card_id! }]))
      return [...rows.values()].sort((a, b) => a.pr - b.pr || a.card - b.card).flatMap(({ pr, card }) => {
        const pull = prs.find(each => each.pr === pr && each.state === 'merged' && each.card_id !== null && each.head !== null)
        const shared = verified.some(event => event.pr === pr && event.card_id === card && typeof event.data?.sharedBy === 'string')
        return pull !== undefined && (pull.card_id === card || shared) && !closed.has(card) ? [{ pr, card_id: card, head: pull.head }] : []
      })
    },
    answersOfAnOldCardBody: db => byKey(tasksOf(storeOf(db), { queue: 'answer' }) as BusReviewTaskRow[]).filter((task) => {
      const current = answerCardBodyOf({ card_body: cardBodyIn(storeOf(db), task.card_id) })
      const keyed = segmentsOfKey('answer', task.task_key).cardBody
      return current !== undefined && keyed !== current && (task.state === QUEUED || (task.state === LEASED && keyed !== undefined))
    }),
    deriveQueues: (db, ts, sources, mayRequeue) => derivedOn(storeOf(db), ts, sources, mayRequeue),
    supersedeTask: (db, ts, task) => new TaskQueueFake(storeOf(db), {}).supersedeTask(ts, task as QueuedTask),
    withdrawTask: (db, ts, task, reason) => new TaskQueueFake(storeOf(db), {}).withdrawTask(ts, task as QueuedTask, reason),
    identityOfRow,
    keyOf: task => keyOf(task as QueuedTask),
    reviewInputOf,
    inPrOrder: prs => [...prs].sort((a, b) => a.pr - b.pr),
    onTheHead: (task, pr) => task.pr === pr.pr && task.head !== null && task.head === pr.head,
    supersededByTheHeadOrTheCardDecision: (rows, decisions, identityOf) => rows.filter((row) => {
      const task = identityOf(row)
      return row.head_moved === 1 || (KEYED_ON_THE_CARD_DECISION.includes(task.queue) && task.decision !== latestDecisionOf(decisions, task.cardId))
    }),
    states: { leased: LEASED, completed: COMPLETED, stopped: STOPPED, superseded: SUPERSEDED, fault: 'fault' },
    liveStates: [QUEUED, LEASED],
    underAPrBody: ':pr-body-',
    failuresToStop: FAILURES_TO_STOP,
    downgradeWaitOpen: DOWNGRADE_WAIT_OPEN,
    launchStopKey: LAUNCH_STOP_WITH_NO_PULL_REQUEST,
  }
}

class FakeCursorFold<S> {
  private readonly held = new WeakMap<DatabaseSync, { through: number, state: S }>()
  constructor(private readonly parts: { start: () => S, advance: (db: DatabaseSync, state: S, after: number, through: number) => void }) {}
  cursorOf(db: DatabaseSync): number { return this.held.get(db)?.through ?? 0 }
  of(db: DatabaseSync): S {
    const through = Number((db.prepare('SELECT max(id) AS n FROM events').get() as { n: number | null }).n ?? 0)
    const was = this.held.get(db)
    const kept = was !== undefined && was.through <= through ? was : { through: 0, state: this.parts.start() }
    if (kept.through < through)
      this.parts.advance(db, kept.state, kept.through, through)
    this.held.set(db, { through, state: kept.state })
    return kept.state
  }
}

function admittedRows<Row>(db: DatabaseSync, query: string, admits: (row: Row) => boolean): Row[] {
  return (db.prepare(query).all() as Row[]).filter(admits)
}

export function updateBusOnFakeStore(rejection: RejectionClass, contract: BusContract, cardReads: UpdateBusReads['cardReads'], rules: BusCandidateRules): UpdateBusReads {
  const storeOf = (db: DatabaseSync): BusFakeStore => new BusFakeStore(db, rejection)
  const { holdsTheTurn, noTurnHeldBeside, recordedOrder } = orderReadsOn(storeOf)
  const decidedPastRoundLimit: UpdateBusReads['decidedPastRoundLimit'] = (db, ts) => row => rules.mergeDecided(db, ts, row.pr, row.head) !== null
  return {
    cardReads,
    events: contract.events,
    taskRow: (db, key) => tasksOf(storeOf(db), {}).find(task => task.task_key === key),
    keyOf,
    decisionKeyOf: (db, ts, cardId) => latestDecisionOf(rules.decisionsAt(db, ts), cardId),
    recordedOrder,
    holdsTheTurn,
    noTurnHeldBeside,
    rerunDueOn: (db, pull, head) => pull !== null && pull.head === head && pull.ci === 'red' && rerunDueIn(storeOf(db), pull.pr, head),
    withTheHeadsARerunIsDueOn: (db, pulls, taken) => {
      const due = pulls.flatMap(({ pr, card_id, head, state, ci }) => state === 'open' && ci === 'red' && card_id !== null && head !== null && rerunDueIn(storeOf(db), pr, head) ? [{ pr, card_id, head }] : [])
      return [...taken, ...due.sort((a, b) => a.pr - b.pr).filter(row => !taken.some(each => each.pr === row.pr && each.head === row.head))]
    },
    aMergeCandidate: (db, ts) => {
      const decided = decidedPastRoundLimit(db, ts)
      return row => (row.verdict_on_head === 'pass' || decided(row)) && rules.mayRequeue(db, ts, { queue: 'merge', pr: row.pr, head: row.head })
    },
    decidedPastRoundLimit,
    rowsAdmitted: admittedRows,
    openUpdates: (db, ts, rows) => openCandidatesOn(db, ts, 'update', rows, rules),
    aDependencyUpdateDue: FAKE_QUEUE_SQL.aDependencyUpdateDue,
    aMergeSentToUpdate: FAKE_QUEUE_SQL.aMergeSentToUpdate,
    aTaskInFlight: FAKE_QUEUE_SQL.aTaskInFlight,
    completed: COMPLETED,
    mergeRefused: MERGE_REFUSED,
  }
}

export function witnessBusOnFakeStore(rejection: RejectionClass, contract: BusContract, rules: BusCandidateRules): WitnessReads {
  const { cardBodyShaOf, anEventWhere, eventsWhere, latestEventIdWhere } = FAKE_QUEUE_SQL
  return {
    cardBodyShaOf,
    anEventWhere,
    eventsWhere,
    latestEventIdWhere,
    events: contract.events,
    allTasks: db => tasksOf(new BusFakeStore(db, rejection), {}),
    rowsAdmitted: admittedRows,
    openWitnesses: (db, ts, rows) => openCandidatesOn(db, ts, 'witness', rows, rules),
  }
}

export function answerBusOnFakeStore(rejection: RejectionClass, cardsOf: AnswerCandidateBus['cardsOf']): AnswerCandidateBus {
  const storeOf = (db: DatabaseSync): BusFakeStore => new BusFakeStore(db, rejection)
  const { eventsWhere, latestEventIdWhere, anOpenQuestion, cardBodyShaOf, latestTurnOf, aRerunDue, heldByADependency } = FAKE_QUEUE_SQL
  return {
    cardsOf,
    slicesOf: slicesOnFakeStore(rejection) as unknown as AnswerCandidateBus['slicesOf'],
    unmergedDependenciesOf: (db, mergedCards, card) => new TaskQueueFake(storeOf(db), {}).unmergedDependenciesOf(mergedCards, card),
    cardJournal: db => ({ events: query => storeOf(db).events(query), lastPer: (_card, query) => lastPerCardIn(storeOf(db), query) }) as ReturnType<AnswerCandidateBus['cardJournal']>,
    eventsWhere,
    latestEventIdWhere,
    anOpenQuestion,
    cardBodyShaOf,
    cardBodyShaOfCard: (db, cardId) => cardBodyIn(storeOf(db), cardId),
    answerCardBodyOf,
    latestTurnOf,
    dependencyUpdateDueOn: (db, mergedCards, head) => new TaskQueueFake(storeOf(db), {}).dependencyUpdateDueOn(mergedCards, head),
    rowsOf: rowsUnderMergedCards,
    openAnswers: (db, ts, rows, rules) => openCandidatesOn(db, ts, 'answer', rows, rules as unknown as BusCandidateRules) as ReturnType<AnswerCandidateBus['openAnswers']>,
    tasksOfQueue: (db, queue) => tasksOf(storeOf(db), { queue }),
    keyOf,
    aRerunDue,
    heldByADependency,
    launchStopKey: LAUNCH_STOP_WITH_NO_PULL_REQUEST,
    mergeRefused: MERGE_REFUSED,
  }
}

export function continuationReadsOnFakeStore(rejection: RejectionClass, openPrOf: ContinuationReads['openPrOf']): ContinuationReads {
  const storeOf = (db: DatabaseSync): BusFakeStore => new BusFakeStore(db, rejection)
  return {
    events: (db, query) => storeOf(db).events(query),
    taskOf: (db, key) => tasksOf(storeOf(db), {}).find(task => task.task_key === key) ?? null,
    answersOfCard: (db, card) => tasksOf(storeOf(db), { queue: 'answer', card }),
    answers: db => tasksOf(storeOf(db), { queue: 'answer' }),
    openPrOf,
  }
}

const OPEN_PR = 'open'

export interface FakeAnswerParts extends Pick<AnswerParts, 'rules' | 'windowWho'> {
  cardsOf: (db: DatabaseSync) => ReturnType<AnswerCandidateBus['cardsOf']> & ReturnType<AnswerParts['nobodyHolds']>
  continued: (...planned: [...Parameters<AnswerParts['continuations']>, ContinuationReads]) => ReturnType<AnswerParts['continuations']>
  pullsOfCard: (db: DatabaseSync, card: number) => readonly (NonNullable<ReturnType<ContinuationReads['openPrOf']>> & { state: string | null })[]
}

export function answerPartsOnFakeStore(rejection: RejectionClass, { cardsOf, rules, continued, pullsOfCard, windowWho }: FakeAnswerParts): AnswerParts {
  const reads = continuationReadsOnFakeStore(rejection, (db, card) => pullsOfCard(db, card).filter(row => row.state === OPEN_PR).at(-1) ?? null)
  return {
    bus: answerBusOnFakeStore(rejection, cardsOf),
    rules,
    answered: stop => `(${FAKE_OWNER_QUESTION_ANSWERED}(${stop}.id) = 1)`,
    continuations: (db, planned, how) => continued(db, planned, how, reads),
    windowWho,
    nobodyHolds: cardsOf,
  }
}

function currentLaneIn(store: BusFakeStore, card: number): string | null {
  const assigned = store.events({ types: [LANE_ASSIGNED], card }).at(-1)
  const ended = assigned !== undefined && store.events({ types: [CARD_DROPPED, CARD_CLOSED, MERGE_DONE], card, since: assigned.id }).length > 0
  return typeof assigned?.data?.lane === 'string' && !ended ? assigned.data.lane : null
}

function asExtractedJson(value: unknown): unknown {
  return value !== null && typeof value === 'object' ? JSON.stringify(value) : value ?? null
}

export function launchReadsOnFakeStore(rejection: RejectionClass, contract: BusContract, writtenBeforeHistoryEnds: (payload: Record<string, unknown>) => boolean): LaunchReads {
  const storeOf = (db: DatabaseSync): BusFakeStore => new BusFakeStore(db, rejection)
  const ofCard = (db: DatabaseSync, card: number, filter?: CardBusTaskFilter): StoredCardTask[] => tasksOf(storeOf(db), { ...filter, card })
  const ofQueue = (db: DatabaseSync, queue: string): StoredCardTask[] => tasksOf(storeOf(db), { queue })
  return {
    ...contract,
    BY_CARD: 'card_id',
    EITHER_JOURNAL,
    CursorFold: FakeCursorFold,
    events: (db, query) => storeOf(db).events(query),
    latest: (db, query) => storeOf(db).events({ ...query, newestFirst: true, limit: 1 })[0] ?? null,
    lastPer: (db, _card, query) => lastPerCardIn(storeOf(db), query),
    slicesOf: slicesOnFakeStore(rejection) as unknown as LaunchReads['slicesOf'],
    cardReads: db => ({ ...cardJournalIn(storeOf(db)), events: query => storeOf(db).events(query) as CardBusEvent[], tasksOfCard: (card, filter) => ofCard(db, card, filter), tasksOfQueue: queue => ofQueue(db, queue) }),
    tasksOfCard: ofCard,
    tasksOfQueue: ofQueue,
    allTasks: db => tasksOf(storeOf(db), {}),
    currentLane: (db, card) => currentLaneIn(storeOf(db), card),
    latestAssignment: (db, card) => {
      const assigned = storeOf(db).events({ types: [LANE_ASSIGNED], card }).at(-1)
      return assigned === undefined ? undefined : { id: assigned.id, lane: assigned.data?.lane ?? null, reason: assigned.data?.reason ?? null, after: asExtractedJson(assigned.data?.after) } as ReturnType<LaunchReads['latestAssignment']>
    },
    archivedInState: () => [],
    legacyHistory: db => storeOf(db).events({ legacy: true }).flatMap(({ data }) => data !== null && writtenBeforeHistoryEnds(data) ? [data] : []),
  }
}

const CARD_RELEASED: EventType = 'card.released'
const DECISION_SUFFIX = /:decision-([1-9]\d*)$/
const RED_OUTSIDE_THE_CHANGE = /^[\s>*`-]*(outside the change: (\S+) > .+ — .+; CI judges)/gm
const RED_OF_THE_CARD = /^[\s>*`-]*failed: /m
const BESIDE_THE_QUESTION = /^[\s>*`-]*(?:no PR|PR #\d+|verification: (?:measurement|code-reading|run|review|mutation|browser|human-gate))[\s.*`]*$/
const MESSAGE_OF_A_RED = / — (?:Error: )?(.+); CI judges$/
const TEST_SUFFIX = /(?:\.(?:test|spec))?\.\w+$/
const SAID_AS_A_RED = /^\s*(?::|,|(?:and|is|are|was|were|timed)\b)/
const GATE_PHRASES = [
  /\b(?:may|can|could|should) the bus push(?: it| the tree)?(?: anyway)?\b/gi,
  /\boutside the (?:touches|change)(?: of (?:the|this) card)?\b/gi,
  /\b(?:all )?(?:the )?witness(?:es)? (?:is|are|stay|stayed) green\b/gi,
  /\bCI judges\b/gi,
  /\b\d+ ?m?s\b/gi,
  /свидетели зел[её]ные/gi,
]
const GATE_WORDS = new Set('a an the is are was were and both in on at of by with under test tests file files red reds time timed out timeout timeouts time-out time-outs sandbox machine load loaded overload overloaded refusal refusals gate prepush pre-push в на и из-за под тест тесты гейт красный красная красные песочница песочнице песочницы таймаут таймауты нагрузка нагрузки нагрузкой'.split(' '))
const TREE_CARRIER_QUEUE: Queue = 'answer'
const MACHINE_OVERLOADED = 'machine-overloaded'

const isGateWord = (word: string): boolean => GATE_WORDS.has(word.toLowerCase())
const stemOfFile = (file: string): string => file.slice(file.lastIndexOf('/') + 1).replace(TEST_SUFFIX, '')
const redsOutsideTheChange = (gate: string): { line: string, file: string }[] => [...gate.matchAll(RED_OUTSIDE_THE_CHANGE)].map(([, line, file]) => ({ line, file }))

function timeoutUnderLoadOutside(question: string, outsideTouches: (paths: readonly string[]) => readonly string[], gate: string): boolean {
  const reds = redsOutsideTheChange(gate)
  const files = [...new Set(reds.map(red => red.file))]
  if (files.length === 0 || RED_OF_THE_CARD.test(gate) || outsideTouches(files).length !== files.length)
    return false
  const [first = '', ...rest] = question.trim().split('\n')
  let asked = [first, ...rest.filter(line => !BESIDE_THE_QUESTION.test(line))].join('\n')
  if (asked === '')
    return true
  for (const { file, line } of reds)
    asked = asked.split(line).join(file).split(MESSAGE_OF_A_RED.exec(line)?.[1] ?? line).join(' ')
  let named = false
  let left = asked.replace(/[\w@./-]*\w/g, (word, at: number) => {
    const isARed = files.some(file => file === word || file.endsWith(`/${word}`) || (stemOfFile(file) === word && !isGateWord(word) && (word.includes('-') || SAID_AS_A_RED.test(asked.slice(at + word.length)))))
    named ||= isARed
    return isARed ? ' ' : word
  })
  for (const phrase of GATE_PHRASES)
    left = left.replace(phrase, ' ')
  return named && (left.match(/[\p{L}\p{N}_@#./-]*[\p{L}\p{N}_]/gu) ?? []).every(isGateWord)
}

export function answerExecutorBusOnFakeStore(rejection: RejectionClass, contract: MergeExecutorBus, cardsOf: AnswerBus['cardsOf']): AnswerBus & StalledBus {
  const storeOf = (db: DatabaseSync): BusFakeStore => new BusFakeStore(db, rejection)
  const tasks = taskBusOn(db => new TaskQueueFake(storeOf(db), {}))
  const lastOfCard = (db: DatabaseSync, type: EventType, card: number, admits: (data: EventData) => boolean = () => true): EventRow | undefined =>
    storeOf(db).events({ types: [type], card }).filter(event => admits(event.data ?? {})).at(-1)
  return {
    ...contract,
    ...tasks as unknown as Pick<AnswerBus, 'assertHeld' | 'completeTask' | 'waitTask' | 'failTask' | 'releaseTask' | 'supersedeLease' | 'cutByRestart' | 'liftHeldAtOpen'>,
    unmergedDependenciesOf: tasks.unmergedDependenciesOf,
    events: (db, query) => storeOf(db).events(query),
    latest: (db, query) => storeOf(db).events({ ...query, newestFirst: true, limit: 1 })[0] ?? null,
    cardsOf,
    decisionOfKey: (key) => {
      const decision = typeof key === 'string' ? DECISION_SUFFIX.exec(key)?.[1] : undefined
      return decision === undefined ? undefined : Number(decision)
    },
    restartCut: RESTART_CUT,
    leased: LEASED,
    heartbeats: { events: (db, query) => storeOf(db).events(query) },
    tasksOfQueue: (db, queue) => tasksOf(storeOf(db), { queue }) as ReturnType<StalledBus['tasksOfQueue']>,
    read: slicesOnFakeStore(rejection) as unknown as StalledBus['read'],
    inTransaction: (db, work) => storeOf(db).within(work),
    openOwnerWait: (db, closedWaits, ts, actor, ask) => ownerWaitOpenedOn(storeOf(db), closedWaits, ts, actor, ask),
    slicesOf: slicesOnFakeStore(rejection) as unknown as AnswerBus['slicesOf'],
    timeoutUnderLoadOutside,
    answerOnAnOldCardBody: (db, { taskKey: key, cardId }) => {
      const keyed = segmentsOfKey('answer', key).cardBody
      const current = answerCardBodyOf({ card_body: cardBodyIn(storeOf(db), cardId) })
      return keyed !== undefined && current !== undefined && keyed !== current
    },
    latestAnswerOf: (db, card) => tasksOf(storeOf(db), { queue: 'answer', card }).sort((a, b) => a.id - b.id).at(-1) as ReturnType<AnswerBus['latestAnswerOf']> | undefined ?? null,
    latestReleaseOf: (db, card) => {
      const released = lastOfCard(db, CARD_RELEASED, card)
      return released === undefined ? null : { id: released.id, request: typeof released.data?.request === 'number' ? released.data.request : null }
    },
    latestWidenStopOf: (db, card) => {
      const stop = lastOfCard(db, CARD_STOPPED, card, ({ reason, widen }) => reason === QUESTION_OWNER && Array.isArray(widen) && widen.length > 0)
      return stop === undefined ? null : { id: stop.id, detail: stop.data?.detail ?? null, widen: (stop.data?.widen as unknown[]).filter((each): each is string => typeof each === 'string') }
    },
    supersededAnswerWithinItsLease: (db, card, ts) => tasksOf(storeOf(db), { queue: 'answer', card, state: SUPERSEDED }).some(({ lease_until: until }) => typeof until === 'string' && until > ts),
    treeCarrierQueue: TREE_CARRIER_QUEUE,
    cardTree: cardTreeOf,
    downgradeWaitOpen: DOWNGRADE_WAIT_OPEN,
    reviewRounds: FAKE_REVIEW_ROUNDS,
    failuresToStop: FAILURES_TO_STOP,
  }
}

const FAKE_INSTANCE_VARIABLE = 'BUS_INSTANCE'
const FAKE_GENERATION_VARIABLE = 'BUS_GENERATION'
const FAKE_UNHANDED = 'unhanded'

function handedInstance(env: NodeJS.ProcessEnv): Pick<ExecutorStart, 'instance' | 'generation'> {
  return { instance: env[FAKE_INSTANCE_VARIABLE] || FAKE_UNHANDED, generation: env[FAKE_GENERATION_VARIABLE] || FAKE_UNHANDED }
}

type FakeBusWrite = <T>(write: (db: DatabaseSync) => T) => T
type FakeIdentity = (pid: number) => Pick<ExecutorStart, 'pid' | 'pgid' | 'lstart'> | null

interface FakeChildRun extends Pick<ExecutorStart, 'taskKey' | 'kind' | 'tree'> {
  actor: string
}

export class FakeChildLog {
  constructor(private readonly write: FakeBusWrite, private readonly tasks: TaskBusOnFakeStore, private readonly identity: FakeIdentity, private readonly clock: () => Date = () => new Date(), private readonly env: NodeJS.ProcessEnv = {}) {}

  started({ actor, kind, taskKey: key, tree }: FakeChildRun, pid: number): boolean {
    return this.recorded((db) => {
      const identity = this.identity(pid)
      return identity !== null && this.tasks.recordChildStarted(db, this.clock().toISOString(), actor, { mode: 'child', ...handedInstance(this.env), ...identity, kind, taskKey: key, tree })
    })
  }

  ended({ actor, taskKey: key }: FakeChildRun, pid: number, exit: number | null, signal: string | null): boolean {
    return this.recorded(db => this.tasks.recordChildEnded(db, this.clock().toISOString(), actor, { instance: handedInstance(this.env).instance, pid, taskKey: key, exit, signal }))
  }

  async around(run: FakeChildRun, spawn: (started: (pid: number) => (signal: NodeJS.Signals) => void) => Promise<number>): Promise<number> {
    const child: { pid: number | null, exit: number | null, signal: NodeJS.Signals | null } = { pid: null, exit: null, signal: null }
    try {
      child.exit = await spawn((pid) => {
        child.pid = this.started(run, pid) ? pid : null
        return (signal) => {
          child.signal = signal
        }
      })
      return child.exit
    }
    finally {
      if (child.pid !== null)
        this.ended(run, child.pid, child.signal === null ? child.exit : null, child.signal)
    }
  }

  private recorded(record: (db: DatabaseSync) => boolean): boolean {
    try {
      return this.write(record)
    }
    catch {
      return false
    }
  }
}

function childLogOn(tasks: TaskBusOnFakeStore): new (write: FakeBusWrite, identity: FakeIdentity, clock?: () => Date, env?: NodeJS.ProcessEnv) => FakeChildLog {
  return class extends FakeChildLog {
    constructor(write: FakeBusWrite, identity: FakeIdentity, clock?: () => Date, env?: NodeJS.ProcessEnv) {
      super(write, tasks, identity, clock, env)
    }
  }
}

function machineOverloadedLine(cardId: number, question: string, gate: string): string {
  const said = [question, ...redsOutsideTheChange(gate).map(red => red.line)].filter(part => part !== '')
  return `машина перегружена: the gate of card #${cardId} named every red as outside the change, a sandbox refusal or a timeout under load; that is not a card failure and not a question for the owner — the bus pushes the tree and CI judges: ${said.join('; ')}`
}

export function launchBusOnFakeStore(rejection: RejectionClass, reads: LaunchReads, openExisting: LaunchBus['openExisting']): Omit<LaunchBus, 'ChildLog'> & { ChildLog: ReturnType<typeof childLogOn> } {
  const storeOf = (db: DatabaseSync): BusFakeStore => new BusFakeStore(db, rejection)
  const tasks = taskBusOn(db => new TaskQueueFake(storeOf(db), {}))
  return {
    ...reads,
    ...tasks,
    LEASED,
    COMPLETED,
    STOPPED,
    STALE_ADMISSION,
    LAUNCH_STOP_WITH_NO_PULL_REQUEST,
    MACHINE_OVERLOADED,
    StaleLease: FakeStaleLease,
    ChildLog: childLogOn(tasks),
    openExisting,
    inTransaction: (db, work) => storeOf(db).within(work),
    generationOfKey: (key, { queue, cardId, pr, head }) => generationOf({ task_key: key, queue, card_id: cardId, pr: pr ?? null, head: head ?? null }).generation,
    replacingAdmission: (db, card, generation) => {
      const admissions = admissionsIn(storeOf(db), card)
      return generation !== undefined && replacesTheAdmission(admissions, generation) ? admissions.at(-1)! : null
    },
    appendTask: tasks.appendedAndReduced,
    instanceOf: handedInstance,
    ownerWait: openOwnerWaitOnFakeStore(rejection),
    machineOverloadedLine,
    timeoutUnderLoadOutside,
  }
}

function busWriteOn(openBus: (file: string) => DatabaseSync): (busPath: string) => FakeBusWrite {
  return busPath => (write) => {
    const db = openBus(busPath)
    try {
      return write(db)
    }
    finally {
      db.close()
    }
  }
}

type AnswererSide = Pick<AnswererBus, 'open' | 'machineOverloadedLine' | 'childLog'> & { heartbeats: Parameters<typeof busSessionPulseOn>[0] }

export function answererBusOnFakeStore<Bus extends AnswerBus>(Database: StoreDatabase, rejection: RejectionClass, bus: Bus): Omit<Bus, keyof AnswererSide> & AnswererSide {
  const { openBus, appendEvent: _appendEvent, ...tasks } = busOnFakeStore(Database, rejection)
  const ChildLog = childLogOn(tasks)
  return {
    ...bus,
    open: openBus,
    machineOverloadedLine,
    childLog: (busPath, identity, env) => new ChildLog(busWriteOn(openBus)(busPath), identity, undefined, env),
    heartbeats: heartbeatBusOnFakeStore(Database, rejection),
  }
}

export function heartbeatBusOnFakeStore(Database: StoreDatabase, rejection: RejectionClass): HeartbeatBus {
  const { openBus, appendEvent } = busOnFakeStore(Database, rejection)
  const { inTransaction } = decisionRequestsOnFakeStore(rejection)
  const { BY_CARD, lastPer, processBeats } = supervisorProcessBusOnFakeStore(Database, rejection, fakeReviewLaunch('', ''), notOnTheFake('the default bus')).supervisor.heartbeats
  return {
    BY_CARD,
    lastPer,
    processBeats,
    openBus,
    appendEvent,
    inTransaction,
    recordBeat: (db, beat) => new BusFakeStore(db, rejection).recordBeat(beat),
    storedByKey: (db, dedupeKey) => storedOf(new BusFakeStore(db, rejection).byKey(dedupeKey)!),
    busCardReads: cardJournalOnFakeStore(rejection),
    events: (db, query) => new BusFakeStore(db, rejection).events(query) as ReturnType<HeartbeatBus['events']>,
    LEASE_FOLDS: { [SESSION_HEARTBEAT]: taskFoldsOnFakeStore(rejection)[SESSION_HEARTBEAT]! },
  }
}

export interface FakeReportParts {
  pullRequests: ReportBus['pullRequests']
  projections: FakeStoreProjections
}

export function reportBusOnFakeStore(Database: StoreDatabase, rejection: RejectionClass, { pullRequests, projections }: FakeReportParts): ReportBus {
  const storeOf = (db: DatabaseSync): BusFakeStore => new BusFakeStore(db, rejection)
  const { openBus, projectionDump, reduce } = busOnFakeStore(Database, rejection)
  const { [SESSION_HEARTBEAT]: heartbeat, ...taskFolds } = taskFoldsOnFakeStore(rejection)
  return {
    EITHER_JOURNAL,
    LEASE_FOLDS: { [SESSION_HEARTBEAT]: heartbeat },
    TASK_FOLDS: taskFolds,
    allTasks: db => tasksOf(storeOf(db), {}),
    archivedInState: () => [],
    eventLog: db => db.prepare('SELECT * FROM events ORDER BY id').all(),
    events: (db, query) => storeOf(db).events(query).map(storedOf),
    openBus,
    projectionDump,
    projectionKeys: () => PROJECTION_ORDER,
    pullRequests,
    reducedThrough: db => Number(db.prepare('PRAGMA user_version').get()!.user_version),
    reducePending: db => void reduce(db, 'pending', projections),
    watermarkOf: (db, table) => storeOf(db).watermarkOf(table),
  }
}

type ReviewBusOnFakeStore = CloseBus & ReopenBus & RerunBus & DivergenceBus & ReviewStartBus

export interface FakeReviewParts {
  cardsOf: (db: DatabaseSync) => ReturnType<CloseBus['cardsOf']> & ReturnType<ReopenBus['cardsOf']>
  defaultPath: () => string
}

export function reviewBusOnFakeStore(Database: StoreDatabase, rejection: RejectionClass, { cardsOf, defaultPath }: FakeReviewParts): ReviewBusOnFakeStore {
  const storeOf = (db: DatabaseSync): BusFakeStore => new BusFakeStore(db, rejection)
  const { openBus, appendEvent, renewLease, ...tasks } = busOnFakeStore(Database, rejection)
  return {
    EITHER_JOURNAL,
    RENEW_MS,
    ChildLog: childLogOn({ ...tasks, renewLease }),
    appendEvent,
    busWriteAt: busWriteOn(openBus),
    cardsOf,
    closedKey: closedKeyOf,
    defaultPath,
    events: (db: DatabaseSync, query?: EventsQuery) => storeOf(db).events(query),
    isStaleLease: error => error instanceof FakeStaleLease,
    leasedOn: (db, queue, pr) => tasksOf(storeOf(db), { queue, state: LEASED }).some(task => task.pr === pr),
    open: openBus,
    renewLease,
    reopeningOf: db => pr => reopeningIn(storeOf(db), pr),
  }
}

export type FakeNodeKind = Exclude<Queue, 'restart'>

const FAKE_SLOTS: Readonly<Record<FakeNodeKind, number>> = { quality: 2, vitest: 2, review: 3, answer: 3, merge: 1, update: 1, close: 1, launch: 3, witness: 2 }
const FAKE_SLOTS_VARIABLE_PREFIX = 'CONSTRUCT_BUS_SLOTS_'
const POSITIVE_SLOTS = /^[1-9]\d*$/
const FAKE_NODE_PID = 1
const NODE_EQUIVALENCE: EventType = 'node.equivalence'

export interface NodeSupplyOnFakeStore {
  cards: BusCardTransitions
  cadence: { checkMs: number, tickMs: number }
  slotsOf: (kind: FakeNodeKind, env: NodeJS.ProcessEnv) => number
  pullRequests: (db: DatabaseSync) => readonly PullHead[]
  busVersion?: number
  refuses?: ForeignCardRefusal
  timers?: Pick<typeof globalThis, 'setInterval' | 'clearInterval'>
  identityOf?: NonNullable<LiveIdentity>
  ownIdentity?: () => BusProcessIdentity | null
}

function workerStartOf(worker: string, { pid, started }: HolderStart, env: NodeJS.ProcessEnv, own: BusProcessIdentity | null): WorkerStart {
  const ofThisPid = own?.pid === pid ? own : null
  return { worker, pid, started, ...handedInstance(env), pgid: ofThisPid?.pgid ?? null, lstart: ofThisPid?.lstart ?? started }
}

export interface FakeOwnProcess {
  ownStart: () => HolderStart
  ownIdentity: () => BusProcessIdentity | null
  uuid: () => string
}

export interface WorkerRecordsOnFakeStore {
  workerIdentity: (worker: string, start: HolderStart, env: NodeJS.ProcessEnv, own?: () => BusProcessIdentity | null) => WorkerStart
  recordOwnStart: (db: DatabaseSync, kind: string, env: NodeJS.ProcessEnv) => boolean
}

export function workerRecordsOnFakeStore(rejection: RejectionClass, { ownStart, ownIdentity, uuid }: FakeOwnProcess): WorkerRecordsOnFakeStore {
  const workerIdentity: WorkerRecordsOnFakeStore['workerIdentity'] = (worker, start, env, own = ownIdentity) => workerStartOf(worker, start, env, own())
  return {
    workerIdentity,
    recordOwnStart: (db, kind, env) => {
      try {
        const { instance } = handedInstance(env)
        const tasks = new TaskQueueFake(new BusFakeStore(db, rejection), {})
        return tasks.recordWorkerIdentity(new Date().toISOString(), workerIdentity(`worker:${kind}:${instance === FAKE_UNHANDED ? uuid() : instance}`, ownStart(), env))
      }
      catch {
        return false
      }
    },
  }
}

function slotsOnTheFake(kind: FakeNodeKind, env: NodeJS.ProcessEnv): number {
  const variable = `${FAKE_SLOTS_VARIABLE_PREFIX}${kind.toUpperCase()}`
  const slots = env[variable] || String(FAKE_SLOTS[kind])
  if (!POSITIVE_SLOTS.test(slots))
    throw new Error(`${variable} is not a positive integer: ${slots}`)
  return Number(slots)
}

export function nodeSupplyOnFakeStore(cards: BusCardTransitions, pullRequests: NodeSupplyOnFakeStore['pullRequests'] = () => []): NodeSupplyOnFakeStore {
  return { cards, cadence: { checkMs: 5_000, tickMs: 60_000 }, slotsOf: slotsOnTheFake, pullRequests }
}

export interface FakeNodeRun extends FakeNodeTurns {
  supply: NodeSupplyOnFakeStore
}

const UNSUPPLIED_CARDS = new Proxy({} as BusCardTransitions, { get: notOnTheFake('a card transition before the node runs') })

type BoardReadings = Parameters<typeof boardBusBindingOf<string, string>>[0]
type BoardReads = ReturnType<BoardReadings['busCardReads']>
type PanelQuery = Parameters<BoardReads['busPanelRow']>[0]
type PanelRow = ReturnType<BoardReads['busPanelRow']>

const PR_LIFECYCLE_ENDS: readonly string[] = [MERGE_DONE, CARD_RELEASED] satisfies readonly EventType[]
const FAKE_BOARD_STALE_TICKS = 3
export const FAKE_BOARD_PERIOD_MS = 10_000

function beatsIn(db: DatabaseSync, type: string): { process: string, ts: string, data: EventData }[] {
  return (db.prepare(`SELECT process, ts, payload FROM ${HEARTBEATS} WHERE type = ?`).all(type) as { process: string, ts: string, payload: string }[]).map(({ process, ts, payload }) => ({ process, ts, data: dataOf(payload) ?? {} }))
}

function processBeatsIn(db: DatabaseSync, prefix = ''): { process: string, ts: string }[] {
  return beatsIn(db, PROCESS_HEARTBEAT).filter(beat => beat.process.startsWith(prefix)).map(({ process, ts }) => ({ process, ts }))
}

function standingAlarmIn(journal: readonly EventRow[], { alarm, cleared }: PanelQuery): EventRow | undefined {
  const answers = (raised: EventRow, later: EventRow): boolean => {
    if (later.card_id === null || later.card_id !== raised.card_id || later.id <= raised.id)
      return false
    const seenBefore = journal.some(event => event.card_id === raised.card_id && event.id < raised.id && event.head === later.head)
    return PR_LIFECYCLE_ENDS.includes(later.type) || (later.type === PR_CLOSED && later.data?.merged === true) || (later.type === PR_OBSERVED && later.head !== null && !seenBefore)
  }
  return journal.filter(raised => raised.type === alarm
    && !journal.some(event => event.type === cleared && event.data !== null && event.data.alarm === raised.dedupe_key)
    && !journal.some(later => answers(raised, later))).at(-1)
}

function panelRowIn(store: BusFakeStore, query: PanelQuery): PanelRow {
  const journal = store.events({ legacy: EITHER_JOURNAL })
  const newest = journal.at(-1)
  const alarm = standingAlarmIn(journal, query)
  const mark = store.db.prepare('SELECT through_event_id AS through FROM projection_watermarks WHERE projection = ?').get(query.mark) as { through: number } | undefined
  return {
    last: newest === undefined ? null : JSON.stringify({ id: newest.id, ts: newest.ts }),
    half_hour: JSON.stringify(journal.filter(event => event.ts !== null && event.ts >= query.since).map(({ ts, type }) => ({ ts, type }))),
    through: mark?.through ?? null,
    ticks: JSON.stringify(journal.filter(event => event.type === query.pulse).reverse().slice(0, 2).map(({ id, ts, payload }) => ({ id, ts, payload }))),
    recent: JSON.stringify(journal.filter(event => !query.quiet.includes(event.type)).reverse().slice(0, query.recent).map(({ id, ts, type, card_id: card, payload }) => ({ id, ts, type, card, payload }))),
    workers: JSON.stringify(beatsIn(store.db, query.heartbeat).filter(({ data }) => (data[RETIRED_FIELD] ?? null) === null).map(({ process, ts }) => ({ process, ts }))),
    alarm: alarm === undefined ? null : JSON.stringify({ ts: alarm.ts, card: alarm.card_id, payload: alarm.payload }),
  }
}

function boardReadsIn(store: BusFakeStore): BoardReads {
  return {
    ...cardJournalIn(store),
    events: query => store.events(query),
    latest: query => store.events({ ...query, newestFirst: true, limit: 1 })[0] ?? null,
    lastPer: (key, query = {}) => lastPerKeyIn(store, key, query),
    lastObjectFieldPerCard: (type, field) => new Map(store.events({ types: [type], withCard: true }).flatMap(({ card_id, data }) => {
      const value = data?.[field]
      return value !== null && typeof value === 'object' && !Array.isArray(value) ? [[card_id!, JSON.stringify(value)] as const] : []
    })),
    lastSlotsPerQueue: (heartbeat) => {
      const oldestFirst = beatsIn(store.db, heartbeat).filter(({ data }) => typeof data.queue === 'string').sort((a, b) => a.ts < b.ts ? -1 : 1)
      return [...new Map(oldestFirst.map(({ data }) => [data.queue as string, { queue: data.queue as string, slots: data.slots }])).values()]
    },
    newestEventsOfEachCard: (perCard) => {
      const grouped = new Map<number, EventRow[]>()
      for (const event of store.events({ withCard: true, legacy: EITHER_JOURNAL }))
        grouped.set(event.card_id!, [...grouped.get(event.card_id!) ?? [], event])
      return [...grouped].sort(([a], [b]) => a - b).flatMap(([card, rows]) => rows.slice(-perCard).map(({ id, ts, type, pr }) => ({ id, ts, type, card, pr })))
    },
    busPanelRow: query => panelRowIn(store, query),
    tasksInStates: states => (store.db.prepare('SELECT * FROM tasks ORDER BY id').all() as unknown as ReturnType<BoardReads['tasksInStates']>).filter(task => states.includes(task.state)),
    stampsAmong: ids => new Map(store.events({ ids, legacy: EITHER_JOURNAL }).map(event => [event.id, event.ts])),
    latestSessionHeartbeat: card => store.events({ types: [SESSION_HEARTBEAT], card, legacy: EITHER_JOURNAL }).at(-1) ?? null,
  }
}

function behindLineIn(store: BusFakeStore, projection: string): string | null {
  const stale = staleReadingIn(store, [projection])
  if (stale === null)
    return null
  const tsOf = (id: number): number => Date.parse(store.events({ ids: [id], legacy: EITHER_JOURNAL })[0]?.ts ?? '')
  const lag = tsOf(stale.latest) - tsOf(stale.through)
  const seconds = Number.isNaN(lag) ? '' : ` and ${Math.max(0, Math.round(lag / 1000))} s`
  return `${projection} shows the last reduced list, behind by ${stale.latest - stale.through} events${seconds}: reduced through event ${stale.through}, behind ${stale.type} ${stale.latest}`
}

type CurrentDecisions = Extract<BoardDecisions, { stale: null }>

export interface FakeBoardParts {
  binding: (readings: BoardReadings) => BoardPageBus['board']
  launch: BoardPageBus['launch']
  contract: BusContract
  openReadOnly: (file: string) => DatabaseSync
  serviceEvents: ReadonlySet<string>
  currentDecisions: (db: DatabaseSync, reading: (db: DatabaseSync, read: () => CurrentDecisions['rows']) => BoardDecisions) => BoardDecisions
  version: number
}

export function boardPageBusOnFakeStore(Database: StoreDatabase, rejection: RejectionClass, parts: FakeBoardParts): BoardPageBus {
  const storeOf = (db: DatabaseSync): BusFakeStore => new BusFakeStore(db, rejection)
  const { recordBoardBeat } = busOnFakeStore(Database, rejection)
  const slicesOf = slicesOnFakeStore(rejection)
  const storeHoldingEvents = (db: DatabaseSync): BusFakeStore => {
    db.prepare('SELECT id FROM events LIMIT 0').all()
    return storeOf(db)
  }
  return {
    board: parts.binding({
      busCardReads: db => boardReadsIn(storeHoldingEvents(db as DatabaseSync)),
      EITHER_JOURNAL,
      IN_ORDER_MARK,
      eventsWhere: fakeEventsWhere,
      latestOfEachType: (db, types) => types.flatMap(type => storeOf(db as DatabaseSync).events({ types: [type] }).slice(-1)).sort((a, b) => b.id - a.id).map(event => ({ at: event.ts })),
      CARDS: 'cards',
      OWNER_WAITS: OWNER_WAITS_TABLE,
      readLastReduced: (db, projections, read) => ({ rows: read(), behind: projections.map(projection => behindLineIn(storeOf(db as DatabaseSync), projection)).find(line => line !== null) ?? null }),
      behindLine: line => line,
      currentLane: (db, card) => currentLaneIn(storeOf(db as DatabaseSync), card),
    }),
    launch: parts.launch,
    heldCardReads: db => heldCardReadsIn(storeOf(db)),
    chain: { ...parts.contract, ofPr: (db, pr, query) => storeOf(db).events({ ...query, pr }) },
    withArchivedCards: facts => facts,
    rounds: { read: slicesOf } as unknown as BoardPageBus['rounds'],
    slices: (db, where, type, fields, take) => slicesOf(db).where(where).slice(type, fields, take),
    decisions: db => parts.currentDecisions(db, (bus, read) => {
      const stale = staleLineIn(storeOf(bus), ['decisions'])
      return stale === null ? { stale, rows: read(), at: storeOf(bus).events({ types: READ_PROJECTIONS.decisions!.inOrder }).at(-1)?.id ?? 0 } : { stale }
    }),
    cursorReads: db => ({
      lastEventId: () => storeOf(db).lastEventId(),
      eventsSince: (since, limit) => storeOf(db).events({ since, limit, legacy: EITHER_JOURNAL }),
      serviceEvents: parts.serviceEvents,
    }),
    openReadOnly: parts.openReadOnly,
    openBeats: (busPath) => {
      const beats = new Database(busPath)
      return { record: ts => recordBoardBeat(beats, ts), close: () => beats.close() }
    },
    staleTicks: FAKE_BOARD_STALE_TICKS,
    periodMs: FAKE_BOARD_PERIOD_MS,
    version: parts.version,
  }
}

const FAKE_QUEUES_HELD_BY_A_SESSION: readonly Queue[] = ['review']
const WAITING_FOR_THE_LOCK = 'PRAGMA busy_timeout = 30000;'

export interface FakeWindowBoardProduct {
  cardsOf: (db: DatabaseSync) => ReturnType<typeof cardReadsOf>
  stillSilent: (db: DatabaseSync) => ReturnType<WindowBoardReads['stillSilent']>
}

export function windowBoardReadsOnFakeStore(rejection: RejectionClass, { cardsOf, stillSilent }: FakeWindowBoardProduct): (db: DatabaseSync) => WindowBoardReads {
  return (db) => {
    const store = new BusFakeStore(db, rejection)
    const reads = boardReadsIn(store)
    return {
      ...reads,
      db,
      cards: cardsOf(db) as WindowBoardReads['cards'],
      slices: new FakeSlices(store) as unknown as WindowBoardReads['slices'],
      shardRows: shardReadsOnFakeStore(rejection),
      lastPer: (key, query) => lastPerKeyIn(store, key, query),
      countOf: query => store.events(query).length,
      latestTs: query => store.events(query).map(event => event.ts).filter(ts => ts !== null).sort().at(-1) ?? null,
      lastTsPerActor: () => new Map(store.events({ withCard: false }).filter(event => event.actor !== null).sort((a, b) => a.ts! < b.ts! ? -1 : 1).map(event => [event.actor!, event.ts!])),
      stillSilent: () => stillSilent(db),
      inGrantOrder: (pulls, orders) => QUEUE_NAMES.map(queue => ({ queue, waiting: new TaskQueueFake(store, {}).grantOrder(pulls, queue, orders[queue]) })),
    }
  }
}

export interface WindowSessionBusOnFakeStore extends Omit<TurnWatchBus<string>, 'events' | 'readCurrent'>, Pick<BusOnFakeStore, 'openBus' | 'appendEvent' | 'reduce'> {
  readCurrent: <Rows>(db: DatabaseSync, projections: readonly string[], read: () => Rows) => { stale: StaleReading } | { stale: null, rows: Rows, at: number }
  windowActor: string
  EITHER_JOURNAL: typeof EITHER_JOURNAL
  HEARTBEAT_QUEUES: readonly Queue[]
  openStore: OpenStore
  events: (db: DatabaseSync, query?: EventsQuery) => EventRow[]
  slicesOf: (db: DatabaseSync) => FakeSlices
  tasksOfQueue: (db: DatabaseSync, queue: string) => StoredCardTask[]
}

export function windowSessionBusOnFakeStore(Database: StoreDatabase, rejection: RejectionClass): WindowSessionBusOnFakeStore {
  const storeOf = (db: DatabaseSync): BusFakeStore => new BusFakeStore(db, rejection)
  const { openBus, appendEvent, reduce } = busOnFakeStore(Database, rejection)
  return {
    openBus,
    appendEvent,
    reduce,
    windowActor: WINDOW_ACTOR,
    EITHER_JOURNAL,
    HEARTBEAT_QUEUES: FAKE_QUEUES_HELD_BY_A_SESSION,
    OWNER_WAITS: OWNER_WAITS_TABLE,
    CARDS: 'cards',
    openStore: (file) => {
      const db = new Database(file)
      db.exec(WAITING_FOR_THE_LOCK)
      return db
    },
    busCardReads: cardJournalOnFakeStore(rejection),
    readCurrent: (db, projections, read) => {
      const stale = staleReadingIn(storeOf(db), projections)
      return stale === null ? { stale, rows: read(), at: copyEventIn(storeOf(db), projections) } : { stale }
    },
    events: (db, query) => storeOf(db).events(query),
    slicesOf: slicesOnFakeStore(rejection),
    tasksOfQueue: (db, queue) => tasksOf(storeOf(db), { queue }),
    busWorktreeHome: busWorktreeHomeOf,
  }
}

export interface FakeHandoffReadingParts {
  exists: (busPath: string) => boolean
  bus: WindowSessionBusOnFakeStore
  requests: WindowRequestBus
  countOf: typeof windowOf
  ask: typeof openWindowQuestion
  errorLine: (error: unknown) => string
}

export interface HandoffReadingsOnFakeStore {
  busMerged: (busPath: string, since: string) => MergedReading
  busOpenQuestion: (busPath: string, session: string, now: Date, question: string) => QuestionReading
}

export function handoffReadingsOnFakeStore({ exists, bus, requests, countOf, ask, errorLine }: FakeHandoffReadingParts): HandoffReadingsOnFakeStore {
  const readOn = <Reading>(busPath: string, broken: string, read: (db: DatabaseSync) => Reading): Reading | { kind: 'unread', why: string } => {
    if (!exists(busPath))
      return { kind: 'unread', why: `no bus at ${busPath}` }
    try {
      return busWriteOn(bus.openBus)(busPath)(read)
    }
    catch (error) {
      return { kind: 'unread', why: `bus at ${busPath} ${broken} (${errorLine(error)})` }
    }
  }
  return {
    busMerged: (busPath, since) => readOn<MergedReading>(busPath, 'unreadable', (db) => {
      const merged = bus.events(db, { types: [MERGE_DONE], from: since, withCard: true, legacy: EITHER_JOURNAL }).map(event => event.card_id!)
      const [merges, updates] = (['merge', 'update'] as const).map(queue => countOf(bus, db, queue).run.length)
      return { kind: 'read', cards: [...new Set(merged)].sort((a, b) => a - b), merges: merges!, updates: updates! }
    }),
    busOpenQuestion: (busPath, session, now, question) => readOn<QuestionReading>(busPath, 'unwritable', db => ({ kind: 'read', id: ask(requests, db, now.toISOString(), session, question) })),
  }
}

type ClosedPrOnTheBus = Parameters<WindowRequestBus['closedPrEvent']>[2]

function cardIdsIn(store: BusFakeStore): number[] {
  return [...new Set(store.events({ withCard: true, legacy: EITHER_JOURNAL }).map(event => event.card_id!))]
}

function openOwnerStopIn(db: DatabaseSync, cardId: number | null): OpenOwnerStop | undefined {
  return db.prepare(`
    SELECT stop.id, stop.payload FROM events AS stop
    WHERE stop.legacy = 0 AND stop.card_id = ? AND stop.type = '${CARD_STOPPED}'
      AND json_extract(stop.payload, '$.reason') = '${QUESTION_OWNER}' AND ${FAKE_OWNER_QUESTION_ANSWERED}(stop.id) = 0
    ORDER BY stop.id DESC LIMIT 1
  `).get(cardId) as OpenOwnerStop | undefined
}

function ownerWaitClosedOn(store: BusFakeStore, ts: string, actor: string, id: string, answer: string, request: number): boolean {
  const { user_version: reducedThrough } = store.db.prepare('PRAGMA user_version').get() as { user_version: number }
  if (store.events({ types: [OWNER_WAIT_CLOSED], since: reducedThrough }).some(closed => closed.data?.id === id))
    return false
  return store.append({ ts, type: OWNER_WAIT_CLOSED, actor, cardId: null, pr: null, head: null, dedupeKey: `${OWNER_WAIT_CLOSED}:${id}:${request}`, payload: { id, answer, request }, legacy: false })
}

function reopeningIn(store: BusFakeStore, pr: number): number | null {
  const closedAt = store.events({ types: [PR_CLOSED], pr, legacy: EITHER_JOURNAL }).at(-1)?.id
  return closedAt === undefined ? null : store.events({ types: [PR_OBSERVED], pr, since: closedAt, legacy: EITHER_JOURNAL })[0]?.id ?? null
}

function closedKeyOf(pr: number, reopening: number | null): string {
  return `pr:${pr}:closed${reopening === null ? '' : `:after-${reopening}`}`
}

function prClosedAfter(reopening: number | null, ts: string, { pr, cardId, merged, branch, commit, mergedBy, mergedAt }: ClosedPrOnTheBus): BusEvent {
  const named = Object.entries({ branch, commit, merged_by: mergedBy, merged_at: mergedAt }).filter(([, value]) => value !== null && value !== undefined)
  return { ts, type: PR_CLOSED, actor: NETWATCH_ACTOR, cardId, pr, head: null, dedupeKey: closedKeyOf(pr, reopening), payload: { merged, ...Object.fromEntries(named) }, legacy: false }
}

function prClosedOn(store: BusFakeStore, ts: string, closed: ClosedPrOnTheBus): BusEvent {
  return prClosedAfter(reopeningIn(store, closed.pr), ts, closed)
}

interface ObservationOnTheBus {
  id: number
  dedupeKey: string
  payload: string
  event?: StoredEvent
}

export interface NetWatchBusOnFakeStore {
  open: (busPath: string) => DatabaseSync
  appendEvent: (db: DatabaseSync, event: BusEvent) => boolean
  inTransaction: <T>(db: DatabaseSync, work: () => T) => T
  pathsOfTheLastObservation: (previous: ObservationOnTheBus | null, head: string) => { paths: string[], pathsTruncated: boolean } | null
  prClosed: (ts: string, closed: ClosedPrOnTheBus, reopening?: number | null) => BusEvent
  reopeningOf: (db: DatabaseSync) => (pr: number) => number | null
  heartbeats: Pick<HeartbeatBus, 'appendEvent' | 'recordBeat'>
}

export interface PrHistoryOnFakeStore {
  knownOpenPrs: (db: DatabaseSync) => number[]
  lastMainSha: (db: DatabaseSync) => string | null
  lastObservation: (db: DatabaseSync, pr: number) => ObservationOnTheBus | null
}

export function netWatchBusOnFakeStore(Database: StoreDatabase, rejection: RejectionClass): NetWatchBusOnFakeStore {
  const storeOf = (db: DatabaseSync): BusFakeStore => new BusFakeStore(db, rejection)
  const appendEvent = (db: DatabaseSync, event: BusEvent): boolean => storeOf(db).append(event)
  return {
    open: busOnFakeStore(Database, rejection).openBus,
    appendEvent,
    inTransaction: (db, work) => storeOf(db).within(work),
    heartbeats: { appendEvent, recordBeat: (db, beat) => storeOf(db).recordBeat(beat) },
    prClosed: (ts, closed, reopening = null) => prClosedAfter(reopening, ts, closed),
    reopeningOf: db => pr => reopeningIn(storeOf(db), pr),
    pathsOfTheLastObservation: (previous, head) => {
      const seen = previous?.event
      const { paths, pathsTruncated } = (seen?.type === PR_OBSERVED && seen.head === head ? dataOf(seen.payload) : null) ?? {}
      return Array.isArray(paths) && paths.every(each => typeof each === 'string') ? { paths, pathsTruncated: pathsTruncated === true } : null
    },
  }
}

export function prHistoryOnFakeStore(rejection: RejectionClass, pullRequests: (db: DatabaseSync) => readonly { pr: number }[]): PrHistoryOnFakeStore {
  const lifecycleIn = (db: DatabaseSync, query: EventsQuery = {}): EventRow[] => new BusFakeStore(db, rejection).events({ ...query, types: [PR_OBSERVED, PR_CLOSED], withPr: true, legacy: EITHER_JOURNAL })
  return {
    knownOpenPrs: (db) => {
      const last = new Map(lifecycleIn(db).map(event => [Number(event.pr), event.type]))
      const closedOnce = new Set(lifecycleIn(db).filter(event => event.type === PR_CLOSED).map(event => Number(event.pr)))
      const recorded = pullRequests(db).map(row => row.pr).filter(pr => !closedOnce.has(pr))
      return [...new Set([...recorded, ...[...last].flatMap(([pr, type]) => type === PR_OBSERVED ? [pr] : [])])].sort((a, b) => a - b)
    },
    lastMainSha: (db) => {
      const sha = new BusFakeStore(db, rejection).events({ types: [MAIN_ADVANCED], legacy: EITHER_JOURNAL }).at(-1)?.data?.sha
      return typeof sha === 'string' ? sha : null
    },
    lastObservation: (db, pr) => {
      const last = lifecycleIn(db, { pr }).at(-1)
      return last === undefined ? null : { id: last.id, dedupeKey: last.dedupe_key, payload: last.payload, event: storedOf(last) }
    },
  }
}

function currentHeadIn(store: BusFakeStore, pr: number): string | null {
  return store.events({ types: [PR_OBSERVED], pr, withHead: true }).at(-1)?.head ?? null
}

type CardsOnTheBus = (db: DatabaseSync) => Pick<ReturnType<typeof cardReadsOf>, 'closedWaitIds' | 'openOwnerWaits' | 'cardsWithAState' | 'openDecisionWaitsOfCard'>

interface BoundDecision {
  decisionId: number
  cards: readonly number[]
}

export interface FakeWaitLiftProduct {
  cardsOf: CardsOnTheBus
  holdsOf: (db: DatabaseSync) => WaitLiftParts['holds']
  mergedCards: (db: DatabaseSync) => readonly number[]
  decisionsAt: (db: DatabaseSync, at: Date) => readonly BoundDecision[]
  pathsOutsideTheBody: (db: DatabaseSync, card: number, named: string | readonly string[]) => string[]
  launchGenerationOf: (db: DatabaseSync, card: number) => string | null
  liftOfAnUnliftedWait?: WaitLiftParts['liftOfAnUnliftedWait']
}

const STATES_A_LIFTED_STOP_QUEUES: readonly (string | undefined)[] = ['stopped', QUEUED]

export function waitLiftPartsOnFakeStore(rejection: RejectionClass, db: DatabaseSync, clock: () => Date, product: FakeWaitLiftProduct): WaitLiftParts {
  const store = new BusFakeStore(db, rejection)
  const tasks = new TaskQueueFake(store, {})
  const latestVerdict = (type: EventType, pr: number, head: string): unknown => store.events({ types: [type], pr, head }).at(-1)?.data?.verdict
  const taskAfterALiftedStop = ({ card, pr, actor, event }: Parameters<WaitLiftParts['taskAfterALiftedStop']>[0]): ReturnType<WaitLiftParts['taskAfterALiftedStop']> => {
    if (!STATES_A_LIFTED_STOP_QUEUES.includes(product.cardsOf(db).cardsWithAState().get(card)))
      return null
    if (actor?.startsWith('worker:answer:') === true) {
      const head = pr === null ? null : currentHeadIn(store, pr)
      return { queue: 'answer', cardId: card, ...(pr === null ? {} : { pr }), ...(head === null ? {} : { head }), stop: event }
    }
    const generation = product.launchGenerationOf(db, card)
    return generation === null ? null : { queue: 'launch', cardId: card, generation }
  }
  return {
    bus: {
      events: (_db, query) => store.events(query),
      appendEvent: (_db, event) => store.append(event as BusEvent),
      cards: product.cardsOf,
      closeOwnerWait: (_db, ...closing) => ownerWaitClosedOn(store, ...closing),
      currentHeadOf: (_db, pr) => currentHeadIn(store, pr),
      headPassed: (_db, pr) => {
        const head = currentHeadIn(store, pr)
        return head !== null && latestVerdict(WITNESS_RECORDED, pr, head) === 'green' && latestVerdict(REVIEW_RECORDED, pr, head) === 'pass' ? head : null
      },
      mergeOfPr: (_db, pr) => store.events({ types: [PR_CLOSED], pr }).find(closed => closed.data?.merged === true)?.id ?? null,
      inTransaction: (_db, work) => store.within(work),
      queueTask: (_db, ts, task) => tasks.queueTask(ts, task as QueuedTask),
    },
    decidedForTheCardSince: (card, eventId) => {
      const recorded = store.events({ types: [DECISION_RECORDED], since: eventId }).map(event => Number(event.data?.decision_id))
      return product.decisionsAt(db, clock()).some(each => each.cards.includes(card) && recorded.includes(each.decisionId))
    },
    unmergedDependencies: card => tasks.unmergedDependenciesOf(product.mergedCards(db), card),
    liftOfAnUnliftedWait: product.liftOfAnUnliftedWait ?? (() => null),
    cardMerged: card => product.mergedCards(db).includes(card) || store.events({ types: [MERGE_DONE], card }).length > 0,
    pathsOutsideTheTouches: (card, paths) => product.pathsOutsideTheBody(db, card, paths),
    taskAfterALiftedStop,
    holds: product.holdsOf(db),
  }
}

export interface FakeTick {
  step: () => string[]
}

export interface FakeSupervisorTicks {
  order: FakeTick
  sweep: typeof WaitLifts
  product: FakeWaitLiftProduct
}

export function orderAndShardTermTicksOnFakeStore(rejection: RejectionClass, db: DatabaseSync, { order, sweep: Sweep, product }: FakeSupervisorTicks): FakeTick {
  const now = (): Date => new Date()
  const lifts = new Sweep(db, now, waitLiftPartsOnFakeStore(rejection, db, now, product))
  return { step: () => [...order.step(), ...lifts.step()] }
}

const SHARD_EXPIRED: typeof SHARD_EXPIRED_TYPE = 'shard.expired'
const BEFORE_ANY_SHARD_MS = 0
const FAKE_OWNER_ANSWER_LIFT: WaitLift = { on: ['owner-answer'] }

export interface FakeShardTermProduct {
  term: typeof ShardTerm
  namesNoticeOf: typeof namesNoticeOf
  shards: Pick<typeof shardRules, 'activeWindowShards' | 'expiredWindowShards' | 'windowShardEnded'>
  actor: string
  noticeHours: number
  renewal: string
  prefix: string
  termEnd?: Pick<TermEndParts, 'ended' | 'ready'> & { namesTermEndOf: typeof namesTermEndOf, closeStandingWaits: typeof closeStandingWaits }
}

export function shardTermTickOnFakeStore(rejection: RejectionClass, db: DatabaseSync, { term: Term, shards, actor, prefix, termEnd, ...product }: FakeShardTermProduct): FakeTick {
  const store = new BusFakeStore(db, rejection)
  const standing: Parameters<typeof closeStandingWaits>[0] = { events: (_db, query) => store.events(query), cards: () => ({ closedWaitIds: () => closedWaitsIn(db) }), closeOwnerWait: (_db, ...closing) => ownerWaitClosedOn(store, ...closing) }
  const askedTexts = (): string[] => store.events({ types: [OWNER_WAIT_OPENED], actorPrefix: actor }).map(opened => String(opened.data?.text ?? ''))
  const reads = shardReadsOnFakeStore(rejection)
  const retire = (id: string, now: Date): void => void store.append(shards.windowShardEnded(SHARD_EXPIRED, actor, id, now))
  return new Term({
    noticeHours: product.noticeHours,
    renewal: product.renewal,
    active: now => shards.activeWindowShards(db, reads, now),
    expired: (now) => {
      const ended = new Set(shards.expiredWindowShards(db, reads, now, actor).map(each => each.payload.id))
      return shards.activeWindowShards(db, reads, new Date(BEFORE_ANY_SHARD_MS)).filter(shard => ended.has(shard.id))
    },
    noticed: id => askedTexts().some(text => product.namesNoticeOf(text, id)),
    ...(termEnd === undefined ? {} : { termEnd: { ended: termEnd.ended, ready: termEnd.ready, asked: since => askedTexts().some(text => termEnd.namesTermEndOf(text, since)) } }),
    ask: (wait, now, expiring, closingOlder) => store.within(() => {
      termEnd?.closeStandingWaits(standing, db, now, actor, closingOlder)
      if (expiring !== null)
        retire(expiring, now)
      return ownerWaitOpenedOn(store, closedWaitsIn(db), now.toISOString(), actor, { need: 'command', ...wait, lift: FAKE_OWNER_ANSWER_LIFT })
    }),
    retire,
  }, () => new Date(), prefix)
}

const STATES_THAT_HAVE_NOT_ENDED: readonly string[] = [QUEUED, STOPPED]

export interface FakeMergesProduct {
  cardsOf: FakeWaitLiftProduct['cardsOf']
  branchOf: (db: DatabaseSync, card: number) => string | null
  gh: Pick<typeof ghReadings, 'isMerged' | 'mergedPullRequestsOfBranch' | 'mergeOfTheCard' | 'pullRequestState'>
}

function mergeSeenOn({ gh }: FakeMergesProduct, ask: MergeAsk, caller: GhCaller): MergeSeen | null {
  const seen = (pull: PullRequestState): MergeSeen => {
    const commit = pull.mergeCommit?.oid ?? null
    return { pr: pull.number, card: ask.card, branch: pull.headRefName, commit: commit !== null && FULL_SHA.test(commit) ? commit : null, mergedBy: pull.mergedBy?.login ?? null, mergedAt: pull.mergedAt }
  }
  if (ask.pr !== null) {
    const read = gh.pullRequestState(caller, ask.pr)
    return read.kind === 'read' && gh.isMerged(read.value) ? seen(read.value) : null
  }
  const read = ask.card === null || ask.branch === null ? null : gh.mergedPullRequestsOfBranch(caller, ask.branch)
  const pull = read?.kind === 'read' ? gh.mergeOfTheCard(read.value, ask.card!, ask.admittedAt) : null
  return pull === null ? null : seen(pull)
}

export function mergeReadingPartsOnFakeStore(rejection: RejectionClass, db: DatabaseSync, caller: GhCaller, product: FakeMergesProduct): MergeReadingParts {
  const store = new BusFakeStore(db, rejection)
  return {
    bus: { events: (_db, query) => store.events(query), cards: product.cardsOf, inTransaction: (_db, work) => store.within(work) },
    unendedCards: () => [...product.cardsOf(db).cardsWithAState()].flatMap(([card, state]) => STATES_THAT_HAVE_NOT_ENDED.includes(state) ? [card] : []),
    branchOf: card => product.branchOf(db, card),
    mergeOnGitHub: ask => mergeSeenOn(product, ask, caller),
    recordMerge: (ts, seen) => store.append(prClosedAfter(null, ts, { pr: seen.pr, cardId: seen.card, branch: seen.branch, merged: true, commit: seen.commit, mergedBy: seen.mergedBy, mergedAt: seen.mergedAt })),
  }
}

export function roleBusOnFakeStore(rejection: RejectionClass, roles: BusProjection): RolePort {
  const storeOf = (db: DatabaseSync): BusFakeStore => new BusFakeStore(db, rejection)
  return {
    appendEvent: (db, event) => storeOf(db).append(event),
    events: (db, query) => storeOf(db).events(query),
    inTransaction: (db, work) => storeOf(db).within(work),
    leaseMs: LEASE_MS,
    openOwnerWait: openBusWaitOnFakeStore(rejection),
    ownerAnswerLift: FAKE_OWNER_ANSWER_LIFT,
    processBeats: processBeatsIn,
    reduceRoles: db => storeOf(db).reduceProjection(roles),
    signStampsSince: (db, since, { types, actorPrefix }) => storeOf(db).events({ since, legacy: EITHER_JOURNAL }).filter(event => types.includes(event.type) || event.actor?.startsWith(actorPrefix) === true).map(({ id, ts }) => ({ id, ts })),
    windowActor: WINDOW_ACTOR,
  }
}

export type ForeignCardRefusal = (db: DatabaseSync, lease: Pick<Lease, 'cardId' | 'taskKey'>, understands: UnderstoodVersions) => string | null

function foreignVersionLine(understands: UnderstoodVersions, record: keyof UnderstoodVersions, version: number, whose: string): string | null {
  return understands[record].includes(version) ? null : `${whose} carries ${record} version ${version}, and this node understands ${record} versions ${understands[record].join(', ')}; it takes no work from it`
}

export function refusesForeignCardOnFakeStore(admittedVersionOf: (db: DatabaseSync, cardId: number) => number | null): ForeignCardRefusal {
  return (db, { cardId, taskKey: key }, understands) => {
    const version = admittedVersionOf(db, cardId)
    return version === null ? null : foreignVersionLine(understands, 'card', version, `card #${cardId} (${key})`)
  }
}

export interface FakeDeadEndProduct extends Pick<FakeWaitLiftProduct, 'holdsOf' | 'mergedCards' | 'decisionsAt'> {
  cardsOf: DeadEndBus['cards']
  openOwnerWait: DeadEndBus['openOwnerWait']
  nobodyHolds: (db: DatabaseSync, ...asked: Parameters<DeadEndEvents['cardsNobodyHolds']>) => ReturnType<DeadEndEvents['cardsNobodyHolds']>
}

export function deadEndEventsOnFakeStore(rejection: RejectionClass, db: DatabaseSync, product: FakeDeadEndProduct): DeadEndEvents {
  const storeOf = (at: DatabaseSync): BusFakeStore => new BusFakeStore(at, rejection)
  const store = storeOf(db)
  const tasks = new TaskQueueFake(store, {})
  return {
    bus: {
      appendEvent: (at, event) => storeOf(at).append(event),
      inTransaction: (at, work) => storeOf(at).within(work),
      byId: (at, id) => storeOf(at).events({ ids: [id], legacy: EITHER_JOURNAL })[0] ?? null,
      events: (at, query) => storeOf(at).events(query),
      ofCard: (at, card, query) => storeOf(at).events({ ...query, card }),
      currentHeadOf: (at, pr) => currentHeadIn(storeOf(at), pr),
      liftHeldAtOpen: (at, ask) => new TaskQueueFake(storeOf(at), {}).liftHeldAtOpen(ask),
      openOwnerWait: product.openOwnerWait,
      tasksOfCard: (at, card) => tasksOf(storeOf(at), { card }) as unknown as ReturnType<DeadEndBus['tasksOfCard']>,
      cards: product.cardsOf,
      ownerWaitsReduced: (at, read) => ({ rows: read(), behind: staleReadingIn(storeOf(at), [OWNER_WAITS_TABLE]) }),
      leased: LEASED,
      read: slicesOnFakeStore(rejection) as unknown as DeadEndBus['read'],
    },
    lastStopReason: (card) => {
      const reason = store.events({ types: [CARD_STOPPED], card }).filter(event => (event.data?.reason ?? null) !== null).at(-1)?.data?.reason
      return typeof reason === 'string' ? reason : null
    },
    cardsOfUnclosedOwnerWaits: () => unclosedOwnerWaitCardsIn(store),
    cardsNobodyHolds: (heldElsewhere, ignoredActor) => product.nobodyHolds(db, heldElsewhere, ignoredActor),
    latestTaskKey: (card) => {
      const key = store.events({ types: [TASK_ENQUEUED, TASK_REQUEUED], card, present: ['task_key'] }).at(-1)?.data?.task_key
      return typeof key === 'string' ? key : null
    },
    routedByADecision: card => product.decisionsAt(db, new Date()).some(decision => decision.cards.includes(card)),
    unmergedDependencies: card => tasks.unmergedDependenciesOf(product.mergedCards(db), card),
    holds: product.holdsOf(db),
  }
}

const PID_OF_A_PROCESS = /:([1-9]\d*)$/

export function retirePreviousGenerationOnFakeStore(db: DatabaseSync, generationStart: string, ts: string, pidGone: (pid: number) => boolean): string[] {
  const beats = beatsIn(db, PROCESS_HEARTBEAT).filter(beat => beat.ts < generationStart && (beat.data[RETIRED_FIELD] ?? null) === null)
  const gone = beats.filter(({ process }) => {
    const pid = PID_OF_A_PROCESS.exec(process)?.[1]
    return pid !== undefined && pidGone(Number(pid))
  })
  for (const { process, data } of gone)
    db.prepare(`UPDATE ${HEARTBEATS} SET payload = ? WHERE process = ? AND type = ?`).run(JSON.stringify({ ...data, [RETIRED_FIELD]: ts }), process, PROCESS_HEARTBEAT)
  return gone.map(beat => beat.process).sort()
}

export interface FakeWindowRequestParts<Contract extends BusContract> {
  contract: Contract & FileReadsOnFakeStore
  cardBusOf: (db: DatabaseSync) => ReturnType<WindowRequestBus['holdsOf']> & ReturnType<WindowRequestBus['cardsOf']>
  launch: WindowRequestBus['launch']
  archivedCardOf?: WindowRequestBus['archivedCardOf']
  baseWitnesses?: WindowRequestBus['baseWitnesses']
  closedPaths?: WindowRequestBus['closedPaths']
}

export function windowRequestBusOnFakeStore<Contract extends BusContract>(rejection: RejectionClass, { contract, cardBusOf, launch, archivedCardOf = () => null, baseWitnesses = () => null, closedPaths = () => [] }: FakeWindowRequestParts<Contract>): WindowRequestBus {
  const storeOf = (db: DatabaseSync): BusFakeStore => new BusFakeStore(db, rejection)
  const queueOf = (db: DatabaseSync): TaskQueueFake => new TaskQueueFake(storeOf(db), {})
  const { storedByKey, unanswered, inTransaction } = decisionRequestsOnFakeStore(rejection)
  return {
    ...contract,
    ...roundReadsOnFakeStore(rejection),
    unendedWindowShardRows: shardReadsOnFakeStore(rejection).unendedWindowShardRows,
    holdsOf: cardBusOf,
    cardsOf: cardBusOf,
    launch,
    slicesOf: slicesOnFakeStore(rejection) as unknown as WindowRequestBus['slicesOf'],
    events: (db, query) => storeOf(db).events(query),
    latest: (db, query) => storeOf(db).events({ ...query, newestFirst: true, limit: 1 })[0] ?? null,
    storedByKey,
    unanswered,
    inTransaction,
    cardIdsInEvents: db => cardIdsIn(storeOf(db)),
    archivedCardOf,
    baseWitnesses,
    closedPaths,
    tasksOfCard: (db, card) => tasksOf(storeOf(db), { card }) as (StoredCardTask & NonNullable<ReturnType<WindowRequestBus['taskOf']>>)[],
    taskOf: (db, key) => (tasksOf(storeOf(db), {}).find(task => task.task_key === key) ?? null) as ReturnType<WindowRequestBus['taskOf']>,
    cardBodyShaOfCard: (db, cardId) => cardBodyIn(storeOf(db), cardId),
    openOwnerStopOf: openOwnerStopIn,
    reviewInputOf,
    cardTree: cardTreeOf,
    latestAnswerOf: (db, card) => tasksOf(storeOf(db), { queue: 'answer', card }).sort((a, b) => a.id - b.id).map(({ task_key, queue, card_id, pr, head, state }) => ({ task_key, queue, card_id, pr, head, state })).at(-1) ?? null,
    latestTurnIdOf: (db, cardId) => latestTurnIn(storeOf(db), cardId),
    failuresToStop: FAILURES_TO_STOP,
    windowActor: WINDOW_ACTOR,
    appendedAndReduced: (db, event) => queueOf(db).appendedAndReduced(event),
    queueTask: (db, ts, task) => queueOf(db).queueTask(ts, task),
    queueTaskWithin: (db, ts, task) => queueOf(db).queueTaskWithin(ts, task),
    withdrawLaunchWithin: (db, ts, task, reason) => queueOf(db).withdrawTaskWithin(ts, identityOfRow({ ...task, queue: 'launch' }), reason),
    ownerWaits: {
      openOwnerWait: openOwnerWaitOnFakeStore(rejection),
      closeOwnerWait: (db, ts, actor, id, answer, request) => ownerWaitClosedOn(storeOf(db), ts, actor, id, answer, request),
    },
    closedPrEvent: (db, ts, closed) => prClosedOn(storeOf(db), ts, closed),
  }
}

export function leaseHolderReadsOnFakeStore(rejection: RejectionClass): Pick<BusLeaseHolders, 'appendEvent' | 'read'> {
  return {
    appendEvent: (db, event) => new BusFakeStore(db, rejection).append(event),
    read: slicesOnFakeStore(rejection) as unknown as BusLeaseHolders['read'],
  }
}

export interface LeaseHoldersOnFakeStore extends Omit<BusLeaseHolders, 'openReadOnly' | 'defaultBusPath'> {
  heartbeats: SupervisorProcessBus['supervisor']['heartbeats'] & Pick<HeartbeatBus, 'appendEvent' | 'recordBeat'>
}

export function leaseHoldersOnFakeStore(Database: StoreDatabase, rejection: RejectionClass): LeaseHoldersOnFakeStore {
  const storeOf = (db: DatabaseSync): BusFakeStore => new BusFakeStore(db, rejection)
  const queueOf = (db: DatabaseSync): TaskQueueFake => new TaskQueueFake(storeOf(db), {})
  const { openBus, appendEvent, recordWorkerIdentity, codeHandedSinceStart, workerRetiring, expireLeases, expireLeasesHeldBy, judgeHolders, leasesHeldBy, leaseWhileFree, renewLease, completeTask } = busOnFakeStore(Database, rejection)
  const { executorModes, heartbeats, matchingEvents } = supervisorProcessBusOnFakeStore(Database, rejection, fakeReviewLaunch('', ''), notOnTheFake('the default bus')).supervisor
  return {
    ...leaseHolderReadsOnFakeStore(rejection),
    openBus,
    executorModes,
    heartbeats: { ...heartbeats, appendEvent, recordBeat: (db, beat) => storeOf(db).recordBeat(beat) },
    matchingEvents,
    recordWorkerIdentity,
    codeHandedSinceStart,
    workerRetiring,
    expireLeases,
    expireLeasesHeldBy,
    leasesHeldBy,
    renewMs: RENEW_MS,
    leaseWhileFree: (db, ts, task, actor, slots) => leaseWhileFree(db, ts, task, actor, slots),
    renewLease: (db, ts, lease) => renewLease(db, ts, lease as Lease),
    completeTask: (db, cards, ts, lease, outcome) => completeTask(db, cards, ts, lease as Lease, outcome),
    isStaleLease: error => error instanceof FakeStaleLease,
    cardsWithAState: cardStatesIn,
    lastStartOfEachCard: (db, types) => lastPerCardIn(storeOf(db), { types, legacy: EITHER_JOURNAL }).map(({ card_id: card, ts }) => ({ card, ts: ts ?? '' })),
    judgeHolders,
    generationStartedAt: (db, generation) => queueOf(db).generationStartedAt(generation),
    leasedBy: (db, actor) => queueOf(db).holders().filter(each => each.holder === actor).map(each => each.taskKey),
    retireHolders: (db, ts, retirement) => queueOf(db).retireHolders(ts, retirement),
  }
}

export interface DrainsOnFakeStore extends Pick<BusLeaseHolders, 'appendEvent'> {
  openDrain: (db: DatabaseSync, ts: string, sha: string, until: string, node: string, from?: string | null) => void
  closeDrain: (db: DatabaseSync, ts: string, sha: string, node: string) => void
}

export function drainsOnFakeStore(rejection: RejectionClass): DrainsOnFakeStore {
  const { appendEvent } = leaseHolderReadsOnFakeStore(rejection)
  const openDrain: DrainsOnFakeStore['openDrain'] = (db, ts, sha, until, node, from = null) => {
    appendEvent(db, { ts, type: LEASES_DRAINING, actor: POLICY, cardId: null, pr: null, head: null, dedupeKey: `${LEASES_DRAINING}:${node}:${sha}:${until}`, payload: { sha, until, node, ...(from === null ? {} : { from }) }, legacy: false })
  }
  return { appendEvent, openDrain, closeDrain: (db, ts, sha, node) => openDrain(db, ts, sha, ts, node) }
}

export function readOnlyPortOnFakeStore(exists: (file: string) => boolean, openReadOnly: BusContract['openReadOnly']): (busPath: string) => BusReadOnlyPort {
  return busPath => (absent, read) => {
    if (!exists(busPath))
      return absent
    const db = openReadOnly(busPath)
    try {
      return read(db)
    }
    finally {
      db.close()
    }
  }
}

export interface FakeNodeParts {
  rejection: RejectionClass
  db: DatabaseSync
  clock: () => Date
  session: string
  mode: DetectionMode
  env: NodeJS.ProcessEnv
  silentMs: number
  supply: NodeSupplyOnFakeStore
  self?: HolderStart
}

export interface FakeNodeTurns {
  codeSha?: () => string | null
  pause: (ms: number) => Promise<unknown>
  signal?: AbortSignal
  eventsMark?: () => string | null
}

interface FakeNodeSubscription {
  pattern: readonly string[]
  scopeOf: (event: StoredEvent) => DetectionScope | undefined
}

const IDLE_STEP: NodeStep = { kind: 'idle' }
const FAKE_WHOLE_QUEUE: FakeNodeSubscription['scopeOf'] = () => undefined

interface DeniedNodeStep extends NodeStep {
  denial: { kind: string, reason?: string, rule?: string, detail: string }
  next: string
}

interface WaitingNodeStep extends NodeStep {
  until: string
  reason: string
}

const isDeniedStep = (step: NodeStep): step is DeniedNodeStep => step.kind === 'denied'
const isWaitingStep = (step: NodeStep): step is WaitingNodeStep => step.kind === 'waiting'

function inDetectionScope(task: Pick<QueuedTask, 'pr' | 'cardId'>, scope: DetectionScope | undefined): boolean {
  return scope === undefined || ((scope.pr === undefined || task.pr === scope.pr) && (scope.cardId === undefined || task.cardId === scope.cardId))
}

export class FakeNodeRefused extends Error {}

export class FakeForeignVersion extends FakeNodeRefused {}

export class FakeQueueHeld extends FakeNodeRefused {}

class SecondSubscription extends Error {}

const FAKE_DATABASE_LOCKED = 'database is locked'
const FAKE_FOREIGN_CARD = 'foreign-card-version'
const PATTERN_WILDCARD = '*'

function checkedPattern(pattern: readonly string[]): readonly string[] {
  const misread = pattern.find(type => type === '' || type === PATTERN_WILDCARD || type.slice(0, -1).includes(PATTERN_WILDCARD))
  if (misread !== undefined)
    throw new Error(`an event pattern is an event type, or a type prefix ending in a trailing ${PATTERN_WILDCARD}: ${JSON.stringify(misread)}`)
  return pattern
}

function matchesPattern(pattern: readonly string[], type: string): boolean {
  return pattern.some(each => each.endsWith(PATTERN_WILDCARD) ? type.startsWith(each.slice(0, -1)) : type === each)
}

export interface FakeNodeDeclaration {
  kind: string
  on: readonly string[]
  understands: UnderstoodVersions
}

export interface FakeNodeState {
  kind: string
  actor: string
  mode: DetectionMode
  slots: number
  cursor: number | null
  leased: string[]
  lastStep: NodeStep | null
  startedAt: string | null
}

export abstract class NodeOnFakeStore {
  readonly actor: string
  readonly slots: number
  protected readonly db: DatabaseSync
  protected readonly tasks: TaskQueueFake
  private readonly store: BusFakeStore
  private subscription: FakeNodeSubscription | null = null
  private declaration: FakeNodeDeclaration | null = null
  private lastStep: NodeStep | null = null
  private startedAt: string | null = null
  private started = false
  private codeSha: string | null = null
  private ticksUntilDerive = 0

  constructor(private readonly kind: FakeNodeKind, private readonly parts: FakeNodeParts) {
    this.actor = `worker:${kind}:${parts.session}`
    this.db = parts.db
    this.store = new BusFakeStore(parts.db, parts.rejection)
    this.tasks = new TaskQueueFake(this.store, {})
    this.slots = parts.supply.slotsOf(kind, parts.env)
  }

  protected abstract candidates(scope?: DetectionScope): QueuedTask[]

  protected abstract handle(lease: Lease): NodeStep | Promise<NodeStep>

  log(message: string): void {
    console.log(`[${nodeProcess(this.kind)}] ${message}`)
  }

  getState(): FakeNodeState {
    const leased = this.tasks.holders().filter(each => each.holder === this.actor).map(each => each.taskKey)
    return { kind: this.kind, actor: this.actor, mode: this.parts.mode, slots: this.slots, cursor: this.cursor(), leased, lastStep: this.lastStep, startedAt: this.startedAt }
  }

  subscribe(pattern: readonly string[], scopeOf: FakeNodeSubscription['scopeOf'] = FAKE_WHOLE_QUEUE): () => void {
    if (this.subscription !== null)
      throw new SecondSubscription(`the ${this.kind} node already holds its one subscription`)
    const subscription = { pattern: checkedPattern(pattern), scopeOf }
    this.subscription = subscription
    return () => {
      if (this.subscription === subscription)
        this.subscription = null
    }
  }

  declared(): FakeNodeDeclaration | null {
    return this.declaration
  }

  emit(event: BusEvent): void {
    this.store.append({ ...event, actor: event.actor ?? this.actor, ts: event.ts ?? this.ts() })
  }

  async run({ pause, signal, eventsMark, codeSha }: FakeNodeTurns): Promise<void> {
    const { checkMs, tickMs } = this.parts.supply.cadence
    this.refuseAForeignBus()
    this.refuseAHeldQueue()
    this.before()
    this.codeSha = codeSha?.() ?? null
    this.start()
    this.log(`the ${this.kind} node ${this.actor} takes the ${this.kind} queue, detection ${this.parts.mode}, ${this.slots} slot(s)`)
    const inFlight = new Map<string, Promise<NodeStep>>()
    let lastTick: number | null = null
    let seenMark: string | null = null
    let checkWake: Promise<null> | null = null
    const nextCheckWake = async (): Promise<null> => {
      await pause(checkMs)
      checkWake = null
      return null
    }
    while (signal?.aborted !== true) {
      const now = this.parts.clock().getTime()
      const tickDue = lastTick === null || now - lastTick >= tickMs
      const mark = inFlight.size === 0 && this.started ? eventsMark?.() ?? null : null
      if (tickDue || mark === null || mark !== seenMark) {
        if (this.retiring())
          break
        this.recordStart()
        this.retriedWhenLocked('deliver', () => this.deliver())
        if (tickDue && this.retriedWhenLocked('tick', () => this.tick()))
          lastTick = now
        this.fill(inFlight)
      }
      seenMark = inFlight.size === 0 ? mark : null
      if (inFlight.size === 0) {
        this.lastStep = IDLE_STEP
        await pause(checkMs)
        continue
      }
      const settled = await Promise.race([...inFlight.values(), new Promise<null>(resolve => setImmediate(resolve, null))])
      const step = settled ?? await Promise.race([...inFlight.values(), checkWake ??= nextCheckWake()])
      if (step !== null)
        await Promise.race([pause(this.pauseAfter(step)), ...inFlight.values(), checkWake ??= nextCheckWake()])
    }
    await Promise.all(inFlight.values())
  }

  protected pauseAfter(_step: NodeStep): number {
    return this.parts.supply.cadence.tickMs
  }

  protected ts(): string {
    return this.parts.clock().toISOString()
  }

  protected declare(declaration: FakeNodeDeclaration, scopeOf?: FakeNodeSubscription['scopeOf']): void {
    if (declaration.kind !== this.kind)
      throw new Error(`the ${this.kind} node was handed the declaration of the ${declaration.kind} node`)
    this.subscribe(declaration.on, scopeOf)
    this.declaration = declaration
  }

  protected before(): void {}

  protected derivedCandidates(_ts: string): QueuedTask[] | null {
    return null
  }

  protected executes(): boolean {
    return true
  }

  protected renewsByTimer(): boolean {
    return true
  }

  protected leaseOrder(): LeaseOrder | undefined {
    return undefined
  }

  protected waitOn(lease: Lease, reason: string, until: string): WaitingNodeStep & { kind: 'waiting', taskKey: string } {
    this.tasks.waitTask(this.parts.supply.cards, this.ts(), lease, { reason, until })
    return { kind: 'waiting', taskKey: lease.taskKey, reason, until }
  }

  protected stepLine(step: NodeStep): string | null {
    if (step.kind === 'fenced')
      return `${step.taskKey}: the lease moved on; nothing written`
    if (!isDeniedStep(step))
      return null
    const { denial, next } = step
    return `${step.taskKey}: denied (${denial.kind}, ${denial.kind === 'technical' ? denial.reason : denial.rule}): ${denial.detail}; the task is ${next}`
  }

  private refuseAForeignBus(): void {
    const { busVersion } = this.parts.supply
    if (this.declaration === null || busVersion === undefined)
      return
    if ((this.db.prepare(BUS_VERSION_RECORD).get() as { application_id: number }).application_id === NO_APPLICATION_ID)
      stampBusVersion(this.db, busVersion)
    const refusal = foreignVersionLine(this.declaration.understands, 'bus', busVersionOf(this.db), 'the bus')
    if (refusal !== null)
      throw new FakeForeignVersion(refusal)
  }

  identity(): WorkerStart {
    const start = this.parts.self ?? { pid: FAKE_NODE_PID, started: this.ts() }
    return workerStartOf(this.actor, start, this.parts.env, this.parts.supply.ownIdentity?.() ?? null)
  }

  private refuseAHeldQueue(): void {
    const held = this.tasks.refusedForAHeldQueue(this.ts(), this.kind, this.identity(), this.parts.supply.identityOf)
    if (held !== null)
      throw new FakeQueueHeld(held)
  }

  private retiring(): boolean {
    let retiring = false
    this.retriedWhenLocked('retirement read', () => {
      retiring = this.tasks.workerRetiring(this.actor)
      if (retiring)
        this.tasks.releaseUnstarted(this.tasks.eventsIn(), this.ts(), this.actor)
    })
    if (retiring)
      this.log(`${this.actor} is retiring: it takes no new lease, finishes the rounds it holds on the code it started with, and exits`)
    return retiring
  }

  private refusedForeignCard(lease: Lease): boolean {
    const refusal = this.declaration === null ? null : this.parts.supply.refuses?.(this.db, lease, this.declaration.understands) ?? null
    if (refusal === null)
      return false
    const stopped = { ts: this.ts(), type: CARD_STOPPED, actor: this.actor, cardId: lease.cardId, pr: lease.pr, head: lease.head, dedupeKey: `${CARD_STOPPED}:${FAKE_FOREIGN_CARD}:${lease.taskKey}`, payload: { reason: 'fault', detail: refusal }, legacy: false }
    this.tasks.failTask(this.parts.supply.cards, this.ts(), lease, { reason: refusal, withdraw: true }, this.parts.silentMs, [stopped])
    return true
  }

  private retriedWhenLocked(step: string, work: () => void): boolean {
    try {
      work()
      return true
    }
    catch (error) {
      if (!(error instanceof Error && error.message.includes(FAKE_DATABASE_LOCKED)))
        throw error
      this.log(`the ${step} hit ${FAKE_DATABASE_LOCKED}; it is retried on the next turn, and the leases in flight keep running`)
      return false
    }
  }

  private recordStart(): void {
    if (!this.started)
      this.started = this.retriedWhenLocked('start record', () => void this.tasks.recordWorkerIdentity(this.ts(), this.identity()))
  }

  private start(): void {
    this.startedAt = this.ts()
    this.recordStart()
    this.db.prepare(`INSERT INTO ${NODE_CURSORS} (kind, event_id) VALUES (?, ?) ON CONFLICT (kind) DO NOTHING`).run(this.kind, this.store.lastEventId())
  }

  private cursor(): number | null {
    const row = this.db.prepare(`SELECT event_id FROM ${NODE_CURSORS} WHERE kind = ?`).get(this.kind) as { event_id: number } | undefined
    return row?.event_id ?? null
  }

  private deliver(): void {
    if (this.subscription === null)
      return
    const { pattern, scopeOf } = this.subscription
    const cursor = this.cursor()
    const through = this.store.lastEventId()
    if (through <= (cursor ?? 0))
      return
    const delivered = this.store.events({ since: cursor ?? 0, before: through + 1, legacy: EITHER_JOURNAL }).filter(event => matchesPattern(pattern, event.type)).map(event => ({ id: event.id, scope: scopeOf(storedOf(event)) }))
    const first = new Map<string, { task: QueuedTask, eventId: number }>()
    for (const task of delivered.length === 0 ? [] : this.candidates()) {
      const named = delivered.find(({ scope }) => inDetectionScope(task, scope))
      if (named !== undefined && !first.has(keyOf(task)))
        first.set(keyOf(task), { task, eventId: named.id })
    }
    this.store.within(() => {
      if (this.cursor() !== cursor)
        return
      for (const { task, eventId } of [...first.values()].sort((a, b) => a.eventId - b.eventId)) {
        if (this.stillStands(task, through))
          this.detected(task, 'event', eventId)
      }
      this.db.prepare(`UPDATE ${NODE_CURSORS} SET event_id = ? WHERE kind = ?`).run(through, this.kind)
    })
  }

  private stillStands(task: QueuedTask, through: number): boolean {
    const taken = this.db.prepare('SELECT 1 FROM tasks WHERE task_key = ? AND event_id > ?').get(keyOf(task), through) !== undefined
    const concerns = (event: EventRow): boolean => event.card_id === task.cardId || (task.pr !== undefined && event.pr === task.pr)
    return !taken && !this.store.events({ since: through, legacy: EITHER_JOURNAL }).some(event => event.actor !== this.actor && concerns(event))
  }

  private tick(): void {
    const process = nodeProcess(this.kind)
    const through = this.store.lastEventId()
    const cursor = this.cursor()
    const found = this.candidates()
    const derives = this.ticksUntilDerive === 0
    const derived = derives ? this.derivedCandidates(this.ts()) : null
    this.store.within(() => {
      const standing = this.cursor() === cursor ? found.filter(task => this.stillStands(task, through)) : []
      this.store.recordBeat({ process, type: PROCESS_HEARTBEAT, ts: this.ts(), payload: { process, queue: this.kind, slots: this.slots } })
      for (const task of standing)
        this.detected(task, 'tick', through)
      if (derived !== null)
        this.compared(new Set(found.map(keyOf)), new Set(derived.map(keyOf)), through)
    })
    this.ticksUntilDerive = derives ? DERIVE_EVERY_TICKS - 1 : this.ticksUntilDerive - 1
  }

  private compared(found: ReadonlySet<string>, derived: ReadonlySet<string>, through: number): void {
    const ts = this.ts()
    const sides = { same: [...found].filter(key => derived.has(key)).sort(), only_node: [...found].filter(key => !derived.has(key)).sort(), only_derive: [...derived].filter(key => !found.has(key)).sort() }
    this.store.append({ ts, type: NODE_EQUIVALENCE, actor: this.actor, cardId: null, pr: null, head: null, dedupeKey: `${NODE_EQUIVALENCE}:${this.kind}:${this.actor}:${through}:${ts}`, payload: { ...sides, event_id: through }, legacy: false })
  }

  private detected(task: QueuedTask, via: 'event' | 'tick', eventId: number): void {
    const key = keyOf(task)
    const live = this.parts.mode === 'live'
    const outcome = live ? { outcome: this.tasks.queueTaskWithin(this.ts(), task) ? 'queued' : 'already' } : {}
    this.store.append({ ts: this.ts(), type: NODE_DETECTED, actor: this.actor, cardId: task.cardId, pr: task.pr ?? null, head: task.head ?? null, dedupeKey: `${NODE_DETECTED}:${this.kind}:${key}${live ? '' : `:${via}`}`, payload: { key, via, event_id: eventId, ...outcome }, legacy: false })
  }

  private fill(inFlight: Map<string, Promise<NodeStep>>): void {
    const taken: Lease[] = []
    this.retriedWhenLocked('take', () => {
      const elsewhere = this.tasks.slotsHeldInHandover(this.kind, this.slots, this.identity(), this.parts.supply.identityOf)
      while (elsewhere + inFlight.size + taken.length < this.slots) {
        const lease = this.take()
        if (lease === null)
          break
        taken.push(lease)
      }
    })
    for (const lease of taken)
      inFlight.set(lease.taskKey, this.settled(lease, inFlight))
  }

  private take(): Lease | null {
    if (!this.executes() || !this.started)
      return null
    this.tasks.expireLeases(this.parts.supply.cards, this.ts(), this.parts.silentMs)
    if (this.tasks.drainOpen(this.ts(), this.kind, this.codeSha))
      return null
    const lease = this.tasks.leaseHandedOver(this.parts.supply.pullRequests(this.db), this.tasks.eventsIn(), this.ts(), this.kind, this.actor, this.leaseOrder(), aliveBy(this.parts.supply.identityOf))
    return lease !== null && this.refusedForeignCard(lease) ? null : lease
  }

  private renewed(lease: Lease, heartbeat: NodeJS.Timeout | undefined): void {
    try {
      this.tasks.renewLease(this.ts(), lease)
    }
    catch (error) {
      if (error instanceof FakeStaleLease)
        this.parts.supply.timers?.clearInterval(heartbeat)
      else
        this.log(`${lease.taskKey}: the lease was not renewed this beat, the heartbeat keeps running: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  private async settled(lease: Lease, inFlight: Map<string, Promise<NodeStep>>): Promise<NodeStep> {
    const { timers } = this.parts.supply
    const heartbeat = this.renewsByTimer() ? timers?.setInterval(() => this.renewed(lease, heartbeat), RENEW_MS) : undefined
    try {
      const step = await this.handledOrWaiting(lease)
      const line = isWaitingStep(step) ? `${step.taskKey}: waits until ${step.until} (${step.reason}); no failure counted` : this.stepLine(step)
      if (line !== null)
        this.log(line)
      this.lastStep = step
      return step
    }
    finally {
      timers?.clearInterval(heartbeat)
      inFlight.delete(lease.taskKey)
    }
  }

  private async handledOrWaiting(lease: Lease): Promise<NodeStep> {
    try {
      return await this.handle(lease)
    }
    catch (error) {
      if (!mustWait(error))
        throw error
      return this.waitOn(lease, error.message, new Date(this.parts.clock().getTime() + error.retryAfterSeconds * 1000).toISOString())
    }
  }
}

export interface FakeLaunchWiring {
  rejection: RejectionClass
  bus: LaunchBus
  duty: typeof LaunchDuty
  declared?: FakeNodeDeclaration
}

export class LaunchNodeOnFakeStore extends NodeOnFakeStore {
  private readonly duty: LaunchDuty
  private readonly supplied: NodeSupplyOnFakeStore

  constructor({ rejection, bus, duty: Duty, declared }: FakeLaunchWiring, parts: LaunchNodeParts) {
    const { db, clock, session, mode, env, silentMs } = parts
    const supplied = nodeSupplyOnFakeStore(UNSUPPLIED_CARDS)
    super('launch', { rejection, supply: supplied, db, clock, session, mode, env, silentMs })
    this.supplied = supplied
    this.duty = new Duty({ ...bus, heartbeats: { busCardReads: cardJournalOnFakeStore(rejection) } }, {
      actor: this.actor,
      cards: () => supplied.cards,
      waitOn: (lease, reason, until) => this.waitOn(lease as Lease, reason, until),
    }, parts)
    if (declared !== undefined)
      this.declare(declared)
  }

  override async run({ supply, ...turns }: FakeNodeRun): Promise<void> {
    Object.assign(this.supplied, supply)
    await super.run(turns)
  }

  stopOverdue(): number[] {
    return this.duty.stopOverdue()
  }

  expireUnstartedLeases(): string[] {
    return this.duty.expireUnstartedLeases()
  }

  nextCard(ending: StartedCard, cardId: number): ReturnType<LaunchDuty['nextCard']> {
    return this.duty.nextCard(ending, cardId)
  }

  candidates(): ReturnType<LaunchDuty['candidates']> {
    return this.duty.candidates()
  }

  protected override executes(): boolean {
    return this.duty.executes()
  }

  protected override leaseOrder(): ReturnType<LaunchDuty['leaseOrder']> {
    return this.duty.leaseOrder()
  }

  protected override derivedCandidates(): ReturnType<LaunchDuty['derivedCandidates']> {
    return this.duty.derivedCandidates()
  }

  protected handle(lease: Lease): LaunchStep {
    return this.duty.handle(lease)
  }

  protected override stepLine(step: NodeStep): string | null {
    return this.duty.stepLine(step as LaunchStep) ?? super.stepLine(step)
  }
}

export interface FakeNodeWiring {
  rejection: RejectionClass
  supply: NodeSupplyOnFakeStore
  declared: { on: readonly string[] }
  scopeOf: FakeNodeSubscription['scopeOf']
  candidates: (db: DatabaseSync, ts: string) => readonly BusQueuedTask[]
}

type FakeQueueNodeParts = Omit<FakeNodeParts, 'rejection' | 'supply'>

abstract class QueueNodeOnFakeStore extends NodeOnFakeStore {
  constructor(kind: FakeNodeKind, private readonly queue: FakeNodeWiring, { db, clock, session, mode, env, silentMs }: FakeQueueNodeParts) {
    super(kind, { rejection: queue.rejection, supply: queue.supply, db, clock, session, mode, env, silentMs })
    this.subscribe(queue.declared.on, queue.scopeOf)
  }

  protected candidates(scope: DetectionScope = {}): QueuedTask[] {
    return this.candidatesAt(this.ts()).filter(task => inDetectionScope(task, scope))
  }

  protected override derivedCandidates(ts: string): QueuedTask[] {
    return this.candidatesAt(ts)
  }

  protected candidatesAt(ts: string): QueuedTask[] {
    return [...this.queue.candidates(this.db, ts)] as QueuedTask[]
  }
}

export interface FakeAnswerNodeWiring extends FakeNodeWiring {
  executor: typeof AnswerExecutor
  cards: AnswerExecutorParts['cards']
  contract: BusContract
  notMine: (db: DatabaseSync, cardId: number) => string | null
  headOf: typeof headOf
  bodyNotFoldedYet: typeof bodyNotFoldedYet
  sourceOf: typeof answerSourceOf
  leaseOrder: typeof answerLeaseOrderAmong
  lineOf: typeof answerStepLine
  reasons: { notMine: NotMineDenial['reason'], staleHead: StaleHeadDenial['reason'], verdictNotRecorded: string, amendNotFolded: string }
}

export function queuedAnswerCardsOnFakeStore(db: DatabaseSync): number[] {
  return (db.prepare(`SELECT DISTINCT card_id FROM tasks WHERE queue = 'answer' AND state = ?`).all(QUEUED) as { card_id: number }[]).map(row => row.card_id)
}

export class AnswerNodeOnFakeStore extends QueueNodeOnFakeStore {
  private readonly executor: AnswerExecutor

  constructor(private readonly wiring: FakeAnswerNodeWiring, private readonly answer: AnswerNodeParts) {
    super('answer', wiring, answer)
    const { executor: Executor, cards } = wiring
    this.executor = new Executor({ ...answer, cards })
  }

  protected override leaseOrder(): LeaseOrder {
    return this.wiring.leaseOrder(queuedAnswerCardsOnFakeStore(this.db), this.answer.cardText)
  }

  protected async handle(lease: Lease): Promise<AnswerStep> {
    try {
      return this.withdrawnIfNotMine(lease) ?? this.supersededOnAStaleHead(lease) ?? this.waitingForTheBus(lease) ?? await this.executor.answer(lease as Parameters<AnswerExecutor['answer']>[0])
    }
    catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      console.error(`[${nodeProcess('answer')}] ${this.actor}: the round on ${lease.taskKey} threw, its lease lapses and is expired as a failure; the other slots go on: ${detail}`)
      return { kind: 'faulted', taskKey: lease.taskKey, detail }
    }
  }

  protected override stepLine(step: NodeStep): string | null {
    return step.kind === 'faulted' ? null : this.wiring.lineOf(step as AnswerStep) ?? super.stepLine(step)
  }

  private withdrawnIfNotMine(lease: Lease): AnswerStep | null {
    try {
      this.tasks.assertHeld(lease)
      const detail = this.wiring.notMine(this.db, lease.cardId)
      if (detail === null)
        return null
      const { notMine: reason } = this.wiring.reasons
      const denial: NotMineDenial = { kind: 'technical', reason, detail }
      const next = this.tasks.failTask(this.wiring.supply.cards, this.ts(), lease, { reason, withdraw: true }, this.answer.silentMs, [this.deniedOn(lease, denial)])
      return { kind: 'denied', taskKey: lease.taskKey, denial, next }
    }
    catch (error) {
      if (error instanceof FakeStaleLease)
        return { kind: 'fenced', taskKey: lease.taskKey }
      throw error
    }
  }

  private supersededOnAStaleHead(lease: Lease): AnswerStep | null {
    const head = lease.pr === null || lease.head === null ? null : this.wiring.headOf(this.db, lease.pr)
    if (head === null || head === lease.head)
      return null
    const denial: StaleHeadDenial = { kind: 'technical', reason: this.wiring.reasons.staleHead, detail: `pull request #${lease.pr} moved from ${lease.head} to ${head} before this answer ran; no session runs on the old head and no review round is spent` }
    return { kind: 'denied', taskKey: lease.taskKey, denial, next: this.tasks.supersedeLease(this.wiring.supply.cards, this.ts(), lease, [this.deniedOn(lease, denial)]) }
  }

  private waitingForTheBus(lease: Lease): AnswerStep | null {
    const { amendNotFolded, verdictNotRecorded } = this.wiring.reasons
    const untilTheNextTick = new Date(this.answer.clock().getTime() + this.wiring.supply.cadence.tickMs).toISOString()
    if (this.wiring.bodyNotFoldedYet(this.wiring.contract, this.db, lease.cardId))
      return this.waitOn(lease, amendNotFolded, untilTheNextTick)
    return this.verdictNotRecordedYet(lease) ? this.waitOn(lease, verdictNotRecorded, untilTheNextTick) : null
  }

  private verdictNotRecordedYet(lease: Lease): boolean {
    const source = this.wiring.sourceOf(this.wiring.cards.bus, this.db, lease as Parameters<typeof answerSourceOf>[2])
    const reviews = lease.head === null ? [] : new BusFakeStore(this.db, this.wiring.rejection).events({ types: [REVIEW_RECORDED], card: lease.cardId, head: lease.head, legacy: EITHER_JOURNAL })
    return source?.kind === 'changes' && !reviews.some(review => review.data?.verdict === 'changes')
  }

  private deniedOn(lease: Lease, denial: NotMineDenial | StaleHeadDenial): BusEventDraft {
    return { ts: this.ts(), type: POLICY_DENIED, actor: POLICY, cardId: lease.cardId, pr: lease.pr, head: lease.head, dedupeKey: `${POLICY_DENIED}:${lease.taskKey}:${lease.leaseGen}`, payload: { command: 'answer', ...denial }, legacy: false }
  }
}

export interface FakeAnswerRunWiring {
  node: FakeAnswerNodeWiring
  compose: (db: DatabaseSync) => DatabaseSync
  silentMs: number
  promptsDirOf: (busPath: string) => string
  allowances: (db: DatabaseSync) => NonNullable<AnswerNodeParts['allowances']>
  windowDecision: AnswerNodeParts['windowDecision']
}

export function answerNodeOfOnFakeStore({ node, compose, silentMs, promptsDirOf, allowances, windowDecision }: FakeAnswerRunWiring, env: NodeJS.ProcessEnv): (run: AnswerRun, bus: DatabaseSync, mode: DetectionMode) => AnswerNodeOnFakeStore {
  return ({ busPath, pause: _pause, publishing, ...run }, bus, mode) => {
    const db = compose(bus)
    const waits: LauncherWaits = ask => void openBusWaitOnFakeStore(node.rejection)(db, closedWaitsIn(db), new Date().toISOString(), `worker:answer:${run.session}`, { ...ask, lift: ask.lift })
    return new AnswerNodeOnFakeStore(node, { ...run, publishing: publishing?.(waits), silentMs, db, clock: () => new Date(), mode, env, prompts: promptsDirOf(busPath), allowances: allowances(db), windowDecision })
  }
}

export interface FakeLiveVerdict {
  read: typeof firstLiveVerdict
  absent: typeof noLiveVerdictLine
}

const FAKE_LIVE_REVIEWER = 'worker:review:'

function refuseWithoutALiveVerdict(rejection: RejectionClass, db: DatabaseSync, { read, absent }: FakeLiveVerdict, worker: string): void {
  const bus = { LIVE_REVIEWER: FAKE_LIVE_REVIEWER, DRY_RUN_ACTOR: `${FAKE_LIVE_REVIEWER}dry-run`, events: (at: DatabaseSync, query: Parameters<LiveVerdictBus['events']>[1]) => new BusFakeStore(at, rejection).events(query) }
  if (read(bus, db) === null)
    throw new FakeNodeRefused(absent(bus, worker))
}

export interface FakeCatalogWatch {
  mainTip: string
  rebuildFailed: string
  isEmpty: (db: DatabaseSync) => boolean
  changedBy: (gitHub: MergeNodeParts['gitHub'], now: () => number, pr: number) => boolean
}

export interface FakeMergeWiring extends FakeNodeWiring, Pick<MergeExecutorParts, 'bus' | 'rules' | 'overlaps' | 'requiredCheck' | 'windowDecision'> {
  executor: typeof MergeExecutor
  cards: MergeExecutorParts['cards']
  verdict: FakeLiveVerdict
  catalog?: FakeCatalogWatch
  versionHeads?: { watch: typeof VersionHeadWatch, duty: string }
  driftLine?: typeof driftLine
}

export class MergeNodeOnFakeStore extends QueueNodeOnFakeStore {
  private readonly executor: MergeExecutor
  private readonly heads: VersionHeadWatch | null

  constructor(private readonly wiring: FakeMergeWiring, private readonly run_: MergeNodeParts) {
    super('merge', wiring, run_)
    this.heads = this.versionHeadWatch()
    if (run_.weights !== undefined && wiring.driftLine === undefined)
      throw new Error('a merge node handed the weights watch needs the drift line in its wiring')
    const { bus, cards, rules, requiredCheck, windowDecision, executor: Executor } = wiring
    const { db, gitHub, put, publish, clock, run, silentMs, pushPolicy, overlaps = wiring.overlaps } = run_
    this.executor = new Executor({ bus, cards, rules, requiredCheck, windowDecision, db, gitHub, put, publish, clock, run, silentMs, pushPolicy, overlaps })
  }

  protected override before(): void {
    refuseWithoutALiveVerdict(this.wiring.rejection, this.db, this.wiring.verdict, 'merge')
    const { catalog } = this.wiring
    if (catalog?.isEmpty(this.db) === true)
      this.rebuilt(catalog, catalog.mainTip, () => true)
  }

  protected override derivedCandidates(ts: string): QueuedTask[] {
    this.smokeVersionHeads(ts)
    return super.derivedCandidates(ts)
  }

  protected handle(lease: Lease): NodeStep {
    const step = this.executor.merge(lease)
    const { catalog } = this.wiring
    if (step.kind === 'merged' && catalog !== undefined)
      this.rebuilt(catalog, step.commit, () => catalog.isEmpty(this.db) || catalog.changedBy(this.run_.gitHub, () => this.run_.clock().getTime(), lease.pr!))
    if (step.kind === 'merged')
      this.watchWeights()
    return step
  }

  private watchWeights(): void {
    const { weights } = this.run_
    if (weights === undefined)
      return
    try {
      this.log(this.wiring.driftLine!(weights.watch()))
    }
    catch (error) {
      this.log(`test weights: nothing admitted: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  private versionHeadWatch(): VersionHeadWatch | null {
    const { versionSmoke, gitHub, clock } = this.run_
    if (versionSmoke === undefined)
      return null
    if (this.wiring.versionHeads === undefined)
      throw new Error('a merge node handed a version smoke needs the version heads in its wiring')
    const { watch: Watch } = this.wiring.versionHeads
    return new Watch(versionSmoke, gitHub, () => clock().getTime())
  }

  private smokeVersionHeads(ts: string): void {
    const duty = this.wiring.versionHeads?.duty
    try {
      for (const { pr, head, cause, detail } of this.heads?.watch() ?? [])
        this.emit({ ts, type: BOARD_ALARM, actor: this.actor, cardId: null, pr, head, dedupeKey: `${BOARD_ALARM}:${duty}:${cause}`, payload: { reason: duty, detail }, legacy: false })
    }
    catch (error) {
      this.log(`version heads: not read: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  private rebuilt({ rebuildFailed }: FakeCatalogWatch, ref: string, due: () => boolean): void {
    const { rebuildCatalog } = this.run_
    if (rebuildCatalog === undefined)
      return
    try {
      const rebuilt = due() ? rebuildCatalog(ref) : undefined
      if (rebuilt?.kind === 'skipped')
        this.log(`the check catalog is not rebuilt at ${ref}: ${rebuilt.reason}`)
    }
    catch (error) {
      const ts = this.ts()
      this.emit({ ts, type: BOARD_ALARM, actor: this.actor, cardId: null, pr: null, head: null, dedupeKey: `${BOARD_ALARM}:${rebuildFailed}:${ref}:${ts}`, payload: { reason: rebuildFailed, ref, detail: error instanceof Error ? error.message : String(error) }, legacy: false })
    }
  }
}

export interface FakeUpdateWiring extends FakeNodeWiring {
  executor: typeof UpdateExecutor
  source: UpdateExecutorParts['source']
  verdict: FakeLiveVerdict
  lineOf: typeof updateStepLine
}

export class UpdateNodeOnFakeStore extends QueueNodeOnFakeStore {
  private readonly executor: UpdateExecutor

  constructor(private readonly wiring: FakeUpdateWiring, parts: UpdateNodeParts) {
    super('update', wiring, parts)
    const { executor: Executor, source, supply: { cards } } = wiring
    const { db, gitHub, put, publish, clock, settle, silentMs, pushPolicy, mergeMain, post, thresholds, derived } = parts
    this.executor = new Executor({ source, cards, db, gitHub, put, publish, clock, settle, silentMs, pushPolicy, mergeMain, post, thresholds, derived })
  }

  protected override before(): void {
    refuseWithoutALiveVerdict(this.wiring.rejection, this.db, this.wiring.verdict, 'update')
  }

  protected handle(lease: Lease): NodeStep {
    return this.executor.update(lease as Parameters<UpdateExecutor['update']>[0])
  }

  protected override stepLine(step: NodeStep): string | null {
    return this.wiring.lineOf(step as Parameters<typeof updateStepLine>[0]) ?? super.stepLine(step)
  }
}

export interface FakeWitnessWiring extends FakeNodeWiring, Pick<WitnessExecutorParts, 'identity'> {
  bus: WitnessExecutorParts['bus']
  executor: typeof WitnessExecutor
}

export class WitnessNodeOnFakeStore extends QueueNodeOnFakeStore {
  private readonly executor: WitnessExecutor

  constructor({ bus, executor: Executor, identity, ...wiring }: FakeWitnessWiring, parts: WitnessNodeParts) {
    super('witness', wiring, parts)
    const { db, clock, silentMs, trees, shell } = parts
    this.executor = new Executor({ bus, cards: wiring.supply.cards, db, clock, silentMs, trees, shell, log: line => this.log(line), identity })
  }

  protected handle(lease: Lease): Promise<NodeStep> {
    return this.executor.run(lease as Parameters<WitnessExecutor['run']>[0])
  }

  protected override stepLine(step: NodeStep): string | null {
    const { kind, taskKey: key, verdict, base, detail, why } = step as NodeStep & Record<string, unknown>
    if (kind === 'recorded')
      return `${key}: witness ${String(verdict)} on the base ${String(base)}: ${String(detail)}`
    return kind === 'skipped' ? `${key}: no witness run: ${String(why)}` : super.stepLine(step)
  }
}

export interface FakeCloseWiring extends FakeNodeWiring {
  bus: CardCloseBus
  executor: typeof CloseExecutor
  recordEndedTrees: typeof recordEndedTrees
  reports: { closing: typeof probeClosingCardIds, closed: typeof cardClosed }
  keeping?: { recordFreed: typeof recordFreedArtifacts, alarmOver: typeof alarmOverBudget }
}

export class CloseNodeOnFakeStore extends QueueNodeOnFakeStore {
  private readonly executor: CloseExecutor
  private homeMeasuredAt = Number.NEGATIVE_INFINITY

  constructor(private readonly wiring: FakeCloseWiring, private readonly close: CloseNodeParts) {
    super('close', wiring, close)
    if ((close.artifacts !== undefined || close.home !== undefined) && wiring.keeping === undefined)
      throw new Error('a close node handed artifacts or a home needs the keeping of the home in its wiring')
    const { bus, supply: { cards }, executor: Executor } = wiring
    const { db, reported, clock, parking, silentMs, trees, cwds, mergeDiff } = close
    this.executor = new Executor({ bus, cards, db, reported, clock, parking, silentMs, trees, cwds, mergeDiff })
  }

  freeEndedTrees(): void {
    const { endedTrees } = this.close
    if (endedTrees === undefined)
      return
    try {
      this.wiring.recordEndedTrees(this.wiring.bus, this.db, this.actor, this.ts(), endedTrees())
    }
    catch (error) {
      console.error(`[${nodeProcess('close')}] the pass over ended cards' trees failed, the close goes on: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  freeEndedArtifacts(): void {
    const { artifacts } = this.close
    if (artifacts === undefined)
      return
    try {
      this.wiring.keeping!.recordFreed(this.wiring.bus, this.db, this.actor, this.ts(), artifacts())
    }
    catch (error) {
      console.error(`[${nodeProcess('close')}] the pass over ended artifacts failed, the close goes on: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  measureHome(): void {
    const { home, clock } = this.close
    const now = clock().getTime()
    if (home === undefined || now - this.homeMeasuredAt < home.everyMs)
      return
    this.homeMeasuredAt = now
    try {
      this.wiring.keeping!.alarmOver(this.wiring.bus, this.db, this.actor, this.ts(), home.path, home.budget, home.sizes)
    }
    catch (error) {
      console.error(`[${nodeProcess('close')}] measuring the construct home failed, the close goes on: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  private keepTheHome(): void {
    this.freeEndedTrees()
    this.freeEndedArtifacts()
    this.measureHome()
  }

  protected override before(): void {
    this.keepTheHome()
  }

  protected override candidatesAt(ts: string): QueuedTask[] {
    return [...super.candidatesAt(ts), ...this.ofReports()]
  }

  protected handle(lease: Lease): NodeStep {
    this.keepTheHome()
    const outcome = this.executor.close(lease)
    if (outcome.kind === 'closed' && outcome.cycle.treeLeft !== null)
      this.wiring.recordEndedTrees(this.wiring.bus, this.db, this.actor, this.ts(), [{ cardId: lease.cardId, ...outcome.cycle.treeLeft }])
    return outcome
  }

  private ofReports(): QueuedTask[] {
    const { bus, rejection, reports: { closing, closed } } = this.wiring
    return closing(bus, this.db).map((cardId) => {
      const cardBody = closed(bus, this.db, cardId) ? answerCardBodyOf({ card_body: cardBodyIn(new BusFakeStore(this.db, rejection), cardId) }) : undefined
      return cardBody === undefined ? { queue: 'close', cardId } : { queue: 'close', cardId, cardBody }
    })
  }
}

export function witnessExecutorBusOnFakeStore(rejection: RejectionClass, contract: MergeExecutorBus): WitnessExecutorParts['bus'] {
  const { recordChildStarted, recordChildEnded } = taskBusOn(db => new TaskQueueFake(new BusFakeStore(db, rejection), {}))
  return {
    ...contract,
    baseOfKey: key => segmentsOfKey('witness', key).base,
    instanceOf: handedInstance,
    recordChildStarted,
    recordChildEnded,
    witnessBudgetMs: LEASE_MS - RENEW_MS,
  }
}

const FAKE_STAMP_FILE = 'bus-events.stamp'
const UNWAKING_EVENTS: readonly string[] = [SESSION_HEARTBEAT, 'card.pulse', 'window.heartbeat', PROCESS_HEARTBEAT, 'netwatch.tick', 'netwatch.skipped', 'reducer.reduced', NODE_DETECTED, NODE_EQUIVALENCE, TASK_RENEWED] satisfies readonly EventType[]

export interface StampFiles {
  read: (file: string) => string | null
  write: (file: string, text: string) => void
}

export interface EventsStampOnFakeStore extends NotifierBus {
  readEventsStamp: (busPath: string) => () => string | null
}

export function eventsStampOnFakeStore(rejection: RejectionClass, { read, write }: StampFiles): EventsStampOnFakeStore {
  const stampOf = (busPath: string): string => `${busPath.slice(0, busPath.lastIndexOf('/') + 1)}${FAKE_STAMP_FILE}`
  return {
    readEventsStamp: busPath => () => read(stampOf(busPath))?.trim() || null,
    writeEventsStamp: (busPath, through) => write(stampOf(busPath), `${through}\n`),
    wakingEventsNotifier: (db, notify) => {
      let scanned: number | null = null
      return (through) => {
        const since = scanned
        scanned = through
        const woken = since === null || new BusFakeStore(db, rejection).events({ since, before: through + 1, legacy: EITHER_JOURNAL }).some(event => !UNWAKING_EVENTS.includes(event.type))
        if (woken)
          notify(through)
      }
    },
  }
}

const PR_STATUS_SET: EventType = 'pr.status.set'

export function statusBusOnFakeStore(rejection: RejectionClass): StatusBus {
  const storeOf = (db: DatabaseSync): BusFakeStore => new BusFakeStore(db, rejection)
  return {
    events: (db, { pr, ...query }) => storeOf(db).events({ ...query, pr: pr ?? undefined }),
    lastStatusSetOnHead: (db, pr, head) => {
      const last = storeOf(db).events({ types: [PR_STATUS_SET], pr, head }).at(-1)
      return last === undefined ? null : { step: last.data?.step ?? null, state: last.data?.state ?? null }
    },
    appendEvent: (db, event) => storeOf(db).append(event),
    openCursor: (db, kind) => {
      db.prepare(`INSERT INTO ${NODE_CURSORS} (kind, event_id) VALUES (?, ?) ON CONFLICT (kind) DO NOTHING`).run(kind, storeOf(db).lastEventId())
      return Number((db.prepare(`SELECT event_id FROM ${NODE_CURSORS} WHERE kind = ?`).get(kind) as { event_id: number }).event_id)
    },
    moveCursor: (db, kind, eventId) => void db.prepare(`UPDATE ${NODE_CURSORS} SET event_id = ? WHERE kind = ?`).run(eventId, kind),
  }
}

export function supervisorDbOnFakeStore(Database: StoreDatabase, rejection: RejectionClass, stamp: EventsStampOnFakeStore): BusSupervisorDb<FakeStoreProjections> {
  const storeOf = (db: DatabaseSync): BusFakeStore => new BusFakeStore(db, rejection)
  const { openBus, appendEvent, reduce } = busOnFakeStore(Database, rejection)
  return {
    openBus,
    appendEvent,
    reduce,
    openReadOnly: notOnTheFake('a read-only bus'),
    openExisting: notOnTheFake('an existing bus'),
    defaultBusPath: notOnTheFake('the default bus'),
    inTransaction: (db, work) => storeOf(db).within(work),
    openOwnerWait: openOwnerWaitOnFakeStore(rejection),
    ownerAnswerLift: FAKE_OWNER_ANSWER_LIFT,
    lastEventId: db => storeOf(db).lastEventId(),
    lastIdOfEither: (db, types) => storeOf(db).events({ types, legacy: EITHER_JOURNAL }).at(-1)?.id ?? 0,
    lastEventIdUnindexed: notOnTheFake('a check past the indexes'),
    eventRowsUnindexed: notOnTheFake('a check past the indexes'),
    duplicateKeyUnindexed: notOnTheFake('a check past the indexes'),
    watermarkRows: notOnTheFake('the watermarks of a snapshot'),
    eventsCountUnindexed: 'SELECT count(*) AS n FROM events',
    reducedThrough: db => Number(db.prepare('PRAGMA user_version').get()!.user_version),
    wakingEventsNotifier: stamp.wakingEventsNotifier,
    writeEventsStamp: stamp.writeEventsStamp,
    isLocked: error => error instanceof Error && error.message.includes(FAKE_DATABASE_LOCKED),
    lockedText: FAKE_DATABASE_LOCKED,
    reviewProcess: nodeProcess('review'),
  }
}

export type FakeRunProduct = Pick<RunBus<FakeStoreProjections>, 'cards' | 'client' | 'compose' | 'deadEndParts' | 'deriveQueues' | 'netWatchOf' | 'pollLine' | 'projections' | 'windowRequests'>

export function runBusOnFakeStore(Database: StoreDatabase, rejection: RejectionClass, stamp: EventsStampOnFakeStore, product: FakeRunProduct): RunBus<FakeStoreProjections> {
  return {
    ...product,
    supervisor: supervisorDbOnFakeStore(Database, rejection, stamp),
    statusBus: statusBusOnFakeStore(rejection),
    holders: leaseHoldersOnFakeStore(Database, rejection),
    dirOf: notOnTheFake('the directory of a bus'),
    answersSignal: notOnTheFake('a signal to a process'),
    ownerWait: notOnTheFake('the wait on a run lock'),
    cardReads: notOnTheFake('the standings of the cards'),
    endedCardBus: notOnTheFake('the waits of ended cards'),
    boardTimer: notOnTheFake('the board thread'),
    boardThread: BOARD_TIMER_PROCESS,
    boardPeriodMs: FAKE_BOARD_PERIOD_MS,
  }
}

export function runLockBusOnFakeStore(Database: StoreDatabase, rejection: RejectionClass, stamp: EventsStampOnFakeStore, product: Pick<RunBus<FakeStoreProjections>, 'dirOf' | 'answersSignal'>): RunBus<FakeStoreProjections> {
  const starting = notOnTheFake('a tick while it takes the run lock')
  return {
    ...runBusOnFakeStore(Database, rejection, stamp, { cards: starting, client: starting, compose: starting, deadEndParts: starting, deriveQueues: starting, netWatchOf: starting, pollLine: starting, projections: starting, windowRequests: starting }),
    ...product,
    ownerWait: (db, ts, text, command) => ownerWaitOpenedOn(new BusFakeStore(db, rejection), closedWaitsIn(db), ts, POLICY, { need: 'command', text, command, lift: FAKE_OWNER_ANSWER_LIFT }),
  }
}

export async function runNodeOnFakeStore(open: (file: string) => DatabaseSync, stamp: EventsStampOnFakeStore, busPath: string, build: (db: DatabaseSync) => Pick<NodeOnFakeStore, 'run'>, turns: FakeNodeTurns): Promise<number> {
  const db = open(busPath)
  try {
    await build(db).run({ eventsMark: stamp.readEventsStamp(busPath), ...turns })
    return 0
  }
  finally {
    db.close()
  }
}

const FAKE_SWITCH_FLAG = '--on'
const FAKE_LIVE_FLAG = '--live'

export interface FakeNodeEntry {
  argv: readonly string[]
  kind: FakeNodeKind
  busPath: string
  build: (db: DatabaseSync, mode: DetectionMode) => Pick<NodeOnFakeStore, 'run'>
}

export async function runSwitchedNodeOnFakeStore(open: (file: string) => DatabaseSync, stamp: EventsStampOnFakeStore, { argv, kind, busPath, build }: FakeNodeEntry, turns: FakeNodeTurns): Promise<number> {
  const prefix = `[${nodeProcess(kind)}] `
  if (!argv.includes(FAKE_SWITCH_FLAG)) {
    console.log(`${prefix}switched off; start it with ${FAKE_SWITCH_FLAG}`)
    return 0
  }
  const mode = argv.includes(FAKE_LIVE_FLAG) ? 'live' : 'shadow'
  try {
    return await runNodeOnFakeStore(open, stamp, busPath, db => build(db, mode), turns)
  }
  catch (error) {
    if (!(error instanceof FakeNodeRefused))
      throw error
    console.error(`${prefix}${error instanceof FakeForeignVersion ? 'stopped on a foreign version' : 'refused to switch on'}: ${error.message}`)
    return 1
  }
}

const FAKE_TREE_LEFT = 'tree_left'
const TRUE_IN_JSON: readonly unknown[] = [1, true]

export interface FakeCloseParts {
  contract: MergeExecutorBus & Pick<FileReadsOnFakeStore, 'open'>
  readOnlyPortAt: CardCloseBus['readOnlyPortAt']
  worktreeHome: (env: NodeJS.ProcessEnv) => string
  writtenBeforeHistoryEnds: (payload: Record<string, unknown>) => boolean
}

function cardTreeRootsOnFake(worktreeHome: FakeCloseParts['worktreeHome']): CardCloseBus['cardTreeRoots'] {
  return (env, busPath, repo) => {
    const perBus = busWorktreeHomeOf(busPath)
    return { homes: [worktreeHome(env), worktreeHome({}), perBus, repo.slice(0, repo.lastIndexOf('/'))], perBus }
  }
}

export function reviewPulseOnFakeStore(bus: HeartbeatBus, product: { pulseOn: typeof busSessionPulseOn, lineOf: typeof reviewBeatLine }): (busPath: string, clock: () => Date, say: (line: string) => void, measure: Parameters<typeof busSessionPulseOn>[3]) => (lease: BusLease, session: string) => void {
  return (busPath, clock, say, measure) => {
    const pulse = product.pulseOn(bus, busPath, clock, measure)
    return (lease, session) => say(product.lineOf(lease as Lease, session, pulse(lease, session)))
  }
}

export function gateRunSpoolPlacesOnFake(worktreeHome: FakeCloseParts['worktreeHome'], spool: string): (env: NodeJS.ProcessEnv, busPath: string, repo: string) => SpoolPlaces {
  const rootsOf = cardTreeRootsOnFake(worktreeHome)
  return (env, busPath, repo) => ({ homes: rootsOf(env, busPath, repo).homes, spool })
}

export interface FakeMeasuresProduct {
  measures: typeof measures
  measureLines: typeof measureLines
  openReadOnly: BusContract['openReadOnly']
}

export const FAKE_MEASURES_USAGE = 'usage: conveyor:measures --from <ts> --to <ts> [--bus <bus.db>] [--json]'

export interface MeasuresOnFakeStore {
  measures: (db: DatabaseSync, window: MeasureWindow) => Measures
  runMeasures: (args: readonly string[], busPath: string, write: (line: string) => void) => number
}

export function measuresOnFakeStore(rejection: RejectionClass, product: FakeMeasuresProduct): MeasuresOnFakeStore {
  const bus = { slicesOf: slicesOnFakeStore(rejection), restartCut: RESTART_CUT } as unknown as MeasuresBus
  const taken = (db: DatabaseSync, window: MeasureWindow): Measures => product.measures(bus, db, window)
  return {
    measures: taken,
    runMeasures: (args, busPath, write) => {
      const named = (flag: string): string | undefined => args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined
      const [from, to] = [named('--from'), named('--to')]
      if (from === undefined || to === undefined) {
        write(FAKE_MEASURES_USAGE)
        return 2
      }
      const db = product.openReadOnly(named('--bus') ?? busPath)
      try {
        const read = taken(db, { from, to })
        const lines = args.includes('--json') ? [JSON.stringify(read)] : product.measureLines(read)
        lines.forEach(write)
        return 0
      }
      finally {
        db.close()
      }
    },
  }
}

const FAKE_QUEUE_SOURCE_NODES = {
  noCardTree: 'answer',
  witness: 'witness',
  merge: 'merge',
  downgradeParked: 'answer',
  dueAgain: 'merge',
  update: 'update',
  causeGone: 'review',
  stopNoLongerHolds: 'answer',
  settle: 'window',
  restart: 'restart',
  answer: 'answer',
  launch: 'launch',
} as const

export type FakeQueueSources = Record<keyof typeof FAKE_QUEUE_SOURCE_NODES, BusQueueSource>

export interface FakeNamedQueueSource {
  node: string
  source: BusQueueSource
}

export function namedQueueSourcesOnFake(sources: FakeQueueSources): FakeNamedQueueSource[] {
  return Object.entries(FAKE_QUEUE_SOURCE_NODES).map(([name, node]) => ({ node, source: sources[name as keyof FakeQueueSources] }))
}

type FakeCandidatesOf = (db: DatabaseSync, ts: string) => readonly { cardId: number }[]

export interface FakeNodeCandidatesProduct {
  review: FakeCandidatesOf
  merge: FakeCandidatesOf
  close: FakeCandidatesOf
  unendedStarts: (db: DatabaseSync) => readonly { card_id: number }[]
}

function cardsDeferredIn(store: BusFakeStore): number[] {
  const moved = new Map(lastPerCardIn(store, { types: [CARD_MOVED], withCard: true }).map(event => [event.card_id, event.id]))
  return lastPerCardIn(store, { types: [CARD_DEFERRED], withCard: true }).filter(event => (moved.get(event.card_id) ?? 0) < event.id).map(event => event.card_id!)
}

function unclosedOwnerWaitCardsIn(store: BusFakeStore): number[] {
  const closed = new Set(store.events({ types: [OWNER_WAIT_CLOSED] }).map(event => event.data?.id))
  return store.events({ types: [OWNER_WAIT_OPENED], withCard: true }).filter(opened => !closed.has(opened.data?.id)).map(opened => opened.card_id!)
}

export function nodeCandidatesOnFakeStore(rejection: RejectionClass, { review, merge, close, unendedStarts }: FakeNodeCandidatesProduct): (sources: readonly FakeNamedQueueSource[]) => NodeCandidates[] {
  const cardsOf = (candidates: FakeCandidatesOf): NodeCandidates['selects'] => (db, ts) => candidates(db, ts).map(task => task.cardId)
  return sources => [
    ...sources.map(({ node, source }): NodeCandidates => ({ node, selects: (db, ts) => [...(source.requeue?.(db, ts) ?? []).map(row => row.card_id), ...(source.enqueue?.(db, ts) ?? []).map(task => task.cardId)] })),
    { node: 'review', selects: cardsOf(review) },
    { node: 'merge', selects: cardsOf(merge) },
    { node: 'close', selects: cardsOf(close) },
    { node: 'supervisor', selects: db => unendedStarts(db).map(start => start.card_id) },
    { node: OWNER_ACTOR, selects: (db) => {
      const store = new BusFakeStore(db, rejection)
      return [...unclosedOwnerWaitCardsIn(store), ...cardsDeferredIn(store)]
    } },
  ]
}

const FAKE_CARD_CONDITIONS = [
  ['queued', 'admitted'],
  ['running', 'session launched'],
  ['running', 'session started by hand'],
  ['in_review', 'pull request open'],
  ['in_review', 'ci red'],
  ['changes', 'verdict changes'],
  ['ready', 'verdict pass'],
  ['merged', 'pull request merged'],
  ['fallen', 'fell'],
  ['deferred', 'deferred by the owner'],
  ['stopped', 'stopped on an owner question'],
  ['stopped', 'stopped on an agent question'],
] as const

export const CARD_AUTOMATON_ON_FAKE: CardAutomaton = {
  states: ['queued', 'running', 'in_review', 'changes', 'ready', 'merged', 'closed', 'fallen', 'stopped', 'dropped', 'deferred'],
  ends: ['closed', 'dropped'],
  conditions: FAKE_CARD_CONDITIONS.map(([state, condition]) => ({ state, condition })),
}

export function closeBusOnFakeStore(rejection: RejectionClass, { contract, readOnlyPortAt, worktreeHome, writtenBeforeHistoryEnds }: FakeCloseParts): CardCloseBus {
  const storeOf = (db: DatabaseSync): BusFakeStore => new BusFakeStore(db, rejection)
  const { legacyHistory } = launchReadsOnFakeStore(rejection, contract, writtenBeforeHistoryEnds)
  const mergeRecordOf: CardCloseBus['mergeRecordOf'] = (db, pr) => {
    const ofThePr = storeOf(db).events({ types: [MERGE_DONE, PR_CLOSED], pr, legacy: EITHER_JOURNAL })
    const record = ofThePr.find(event => event.type === MERGE_DONE) ?? ofThePr.find(event => event.type === PR_CLOSED && TRUE_IN_JSON.includes(event.data?.merged))
    return record === undefined ? null : record.data ?? {}
  }
  return {
    ...contract,
    ...taskBusOn(db => new TaskQueueFake(storeOf(db), {})) as unknown as Pick<CardCloseBus, 'assertHeld' | 'completeTask' | 'failTask'>,
    eventsOf: (db, query) => storeOf(db).events(query),
    mergeRecordOf,
    mergeCommitOf: (db, pr) => {
      const commit = mergeRecordOf(db, pr)?.commit
      return typeof commit === 'string' ? commit : null
    },
    leasedTasksOfCard: (db, card) => tasksOf(storeOf(db), { card, state: LEASED }) as unknown as ReturnType<CardCloseBus['leasedTasksOfCard']>,
    treeLeft: FAKE_TREE_LEFT,
    cardTreeRoots: cardTreeRootsOnFake(worktreeHome),
    legacyHistory: db => legacyHistory(db).map(line => ({ ...line })),
    ghostLines: busPath => readOnlyPortAt(busPath)<Record<string, unknown>[]>([], db => storeOf(db).events({ types: [GHOST_LINE] }).map(line => line.data ?? {})),
    readOnlyPortAt,
    cardJournal: cardJournalOnFakeStore(rejection),
  }
}

export function reviewExecutorBusOnFakeStore(rejection: RejectionClass, contract: MergeExecutorBus): ReviewExecutorBus & ReadOnlyOpener {
  const storeOf = (db: DatabaseSync): BusFakeStore => new BusFakeStore(db, rejection)
  const { supersedeLease } = taskBusOn(db => new TaskQueueFake(storeOf(db), {}))
  return {
    ...contract,
    ...roundReadsOnFakeStore(rejection),
    EITHER_JOURNAL,
    TREE_LEFT: FAKE_TREE_LEFT,
    slicesOf: slicesOnFakeStore(rejection) as unknown as ReviewExecutorBus['slicesOf'],
    reviewInputOfKey: key => segmentsOfKey('review', key).input,
    events: (db: DatabaseSync, query: EventsQuery) => storeOf(db).events(query),
    latest: (db, query) => storeOf(db).events({ ...query, newestFirst: true, limit: 1 })[0] ?? null,
    inTransaction: (db, work) => storeOf(db).within(work),
    openOwnerWait: openBusWaitOnFakeStore(rejection),
    supersedeLease,
  }
}

export function sessionsUnderLiveLeasesOnFakeStore(rejection: RejectionClass): (db: DatabaseSync) => Set<string> {
  return (db) => {
    const store = new BusFakeStore(db, rejection)
    const leases = tasksOf(store, { queue: 'review', state: LEASED })
    return new Set(store.events({ types: [SESSION_HEARTBEAT] }).flatMap(({ card_id, data }) => {
      const underALease = leases.some(lease => lease.card_id === card_id && lease.task_key === data?.task_key && lease.lease_gen === data.lease_gen)
      return underALease && typeof data?.session === 'string' ? [data.session] : []
    }))
  }
}

export interface FakeReviewWiring {
  rejection: RejectionClass
  bus: ReviewExecutorBus
  executor: typeof ReviewExecutor
  cards: BusCardTransitions
  pullRequests: (db: DatabaseSync) => readonly PullHead[]
  requiredCheck: () => string
  decisionsOnTheCard: typeof decisionsOnTheCard
  textSha: (text: string) => string
}

function keyedBodyOnFakeStore({ bus, rejection, textSha }: FakeReviewWiring, db: DatabaseSync, lease: BusLease<BusQueueName>, held: string | null): string | null {
  const named = bus.reviewInputOfKey(lease.taskKey)?.cardBody ?? null
  if (named === null)
    return held
  const admitted = new BusFakeStore(db, rejection).events({ types: [CARD_ADMITTED], card: lease.cardId, valid: true, newestFirst: true }).map(event => event.data ?? {}).find(({ bodySha, text }) => bodySha === named && typeof text === 'string')
  return admitted !== undefined && admitted.textSha === textSha(admitted.text as string) ? admitted.text as string : null
}

function reviewExecutorOnFakeStore(wiring: FakeReviewWiring, parts: Omit<WorkerParts, 'session'>): ReviewExecutor {
  const { bus, cards, requiredCheck, executor: Executor } = wiring
  return new Executor({
    ...parts,
    bus,
    cards,
    requiredCheck,
    reviewer: (lease, plan, card, proven) => parts.reviewer(lease, plan, keyedBodyOnFakeStore(wiring, parts.db, lease, card ?? null), proven, wiring.decisionsOnTheCard(parts.db, lease.cardId, parts.clock(), lease.pr)),
  })
}

export interface FakeReviewNodeWiring extends FakeNodeWiring {
  review: FakeReviewWiring
  lineOf: typeof reviewStepLine
  gate?: (db: DatabaseSync, actor: string, ts: string) => void
  recordLeftovers?: typeof recordLeftovers
}

export class ReviewNodeOnFakeStore extends QueueNodeOnFakeStore {
  private readonly executor: ReviewExecutor

  constructor(private readonly wiring: FakeReviewNodeWiring, private readonly reviewParts: ReviewNodeParts) {
    super('review', wiring, reviewParts)
    this.executor = reviewExecutorOnFakeStore(wiring.review, reviewParts)
  }

  protected override before(): void {
    this.wiring.gate?.(this.db, this.actor, this.ts())
    const leftovers = this.reviewParts.clearLeftovers?.()
    if (leftovers !== undefined)
      this.wiring.recordLeftovers?.(this.wiring.review.bus, this.db, this.actor, this.ts(), leftovers)
  }

  protected handle(lease: Lease): Promise<NodeStep> {
    return this.executor.review(lease)
  }

  protected override renewsByTimer(): boolean {
    return false
  }

  protected override pauseAfter(step: NodeStep): number {
    return step.kind === 'recorded' ? 0 : super.pauseAfter(step)
  }

  protected override stepLine(step: NodeStep): string | null {
    return this.wiring.lineOf(step as ReviewStep)?.slice(`[${nodeProcess('review')}] `.length) ?? null
  }
}

export interface FakeReviewRunWiring {
  node: FakeReviewNodeWiring
  open: (file: string) => DatabaseSync
  stamp: EventsStampOnFakeStore
  silentMs: number
  portAt: (busPath: string) => BusReadOnlyPort
  failed: typeof ReviewFailed
  worker: Pick<typeof reviewWorkerModule, 'dryRunLines' | 'planned' | 'releasedLines' | 'reviewMode' | 'ShadowNotClean'>
  shapes: Pick<typeof identifierShapes, 'cardIdOfDescription' | 'prBodySha'>
}

export const FAKE_DRY_RUN_ACTOR = `${FAKE_LIVE_REVIEWER}dry-run`

export interface FakeDryRun extends Pick<ReviewRun, 'gitHub' | 'reviewer' | 'plan'> {
  pr: number
  cardBodyOf?: CardBodyOf
  keep?: KeepDryRun
}

export function busCardBodyOnFakeStore(rejection: RejectionClass, portAt: (busPath: string) => BusReadOnlyPort, busPath: string): CardBodyOf {
  return cardId => portAt(busPath)<string | null>(null, db => cardBodyIn(new BusFakeStore(db, rejection), cardId))
}

export function sparingLiveLeasesOnFakeStore(rejection: RejectionClass, portAt: (busPath: string) => BusReadOnlyPort, busPath: string, tools: TreeTools): TreeTools {
  return {
    ...tools,
    worktrees: (repo) => {
      const live = portAt(busPath)(new Set<string>(), sessionsUnderLiveLeasesOnFakeStore(rejection))
      return tools.worktrees(repo).filter(tree => !live.has(tree.slice(tree.lastIndexOf('/') + 1)))
    },
  }
}

function dryRunLeaseOnFakeStore({ shapes }: Pick<FakeReviewRunWiring, 'shapes'>, { gitHub, pr, cardBodyOf }: FakeDryRun): Lease {
  const { head, body } = gitHub(`repos/{owner}/{repo}/pulls/${pr}`).body as { head: { sha: string }, body: string }
  const cardId = shapes.cardIdOfDescription(body)
  if (cardId === null)
    throw new Error(`the first line of pull request #${pr} names no card`)
  const input = reviewInputOf(shapes.prBodySha(body), cardBodyOf?.(cardId) ?? null)
  return { taskKey: taskKey({ queue: 'review', cardId, pr, head: head.sha, input }), queue: 'review', cardId, pr, head: head.sha, leaseGen: 0, actor: FAKE_DRY_RUN_ACTOR }
}

export async function dryRunOnFakeStore(wiring: Pick<FakeReviewRunWiring, 'shapes' | 'worker' | 'failed'>, run: FakeDryRun): Promise<string[]> {
  const { dryRunLines, planned, releasedLines } = wiring.worker
  const lease = dryRunLeaseOnFakeStore(wiring, run)
  const plan = planned(run.plan, lease, null)
  const review = await run.reviewer(lease, plan).catch((error: unknown) => {
    if (error instanceof wiring.failed)
      releasedLines(error.held).forEach(line => console.error(line))
    throw error
  })
  run.keep?.(review.session, { pr: run.pr, head: lease.head! })
  return [...dryRunLines(lease, plan, review), ...(review.tree === undefined ? [] : releasedLines(review.tree))]
}

export async function runReviewOnFakeStore(wiring: FakeReviewRunWiring, argv: string[], run: ReviewRun): Promise<number> {
  const prefix = `[${nodeProcess('review')}] `
  const { reviewMode, ShadowNotClean } = wiring.worker
  const mode = reviewMode(argv)
  if (mode.kind === 'refused') {
    console.error(`${prefix}${mode.reason}`)
    return 1
  }
  if (mode.kind === 'dry-run') {
    const isolated = run.isolation()
    if (isolated.level === 'none') {
      console.error(`${prefix}--dry-run ${mode.pr}: no runtime isolation: ${isolated.why}; nothing reviewed`)
      return 1
    }
    for (const line of await dryRunOnFakeStore(wiring, { ...run, pr: mode.pr, cardBodyOf: busCardBodyOnFakeStore(wiring.node.rejection, wiring.portAt, run.busPath), keep: run.keepDryRun }))
      console.log(line)
    return 0
  }
  const { busPath, gitHub, publish, reviewer, plan, session, isolation, pause, clearLeftovers } = run
  const env = { [`${FAKE_SLOTS_VARIABLE_PREFIX}REVIEW`]: String(run.slots) }
  const build = (db: DatabaseSync, detection: DetectionMode): ReviewNodeOnFakeStore => new ReviewNodeOnFakeStore(wiring.node, { silentMs: wiring.silentMs, db, gitHub, publish, reviewer, plan, clock: () => new Date(), session, clearLeftovers, isolation, mode: detection, env })
  try {
    return await runSwitchedNodeOnFakeStore(wiring.open, wiring.stamp, { argv, kind: 'review', busPath, build }, { pause })
  }
  catch (error) {
    if (!(error instanceof ShadowNotClean))
      throw error
    console.error(`${prefix}refused to start, the shadow report is not clean:\n${error.problems.map(problem => `  ${problem}`).join('\n')}`)
    return 1
  }
}

export class ReviewWorkerOnFakeStore {
  readonly actor: string
  private readonly executor: ReviewExecutor
  private readonly tasks: TaskQueueFake

  constructor(private readonly wiring: FakeReviewWiring, private readonly parts: WorkerParts) {
    this.actor = `worker:review:${parts.session}`
    this.tasks = new TaskQueueFake(new BusFakeStore(parts.db, wiring.rejection), {})
    this.executor = reviewExecutorOnFakeStore(wiring, parts)
  }

  async step(): Promise<ReviewStep> {
    const lease = this.leased(() => this.tasks.leaseNext(this.wiring.pullRequests(this.parts.db), this.ts(), 'review', this.actor))
    return lease === null ? { kind: 'idle' } : this.executor.review(lease)
  }

  async stepOn(key: string): Promise<ReviewStep> {
    const lease = this.leased(() => this.tasks.leaseQueued(this.ts(), key, this.actor))
    return lease === null ? { kind: 'idle' } : this.executor.review(lease)
  }

  private ts(): string {
    return this.parts.clock().toISOString()
  }

  private leased(take: () => Lease | null): Lease | null {
    this.tasks.expireLeases(this.wiring.cards, this.ts(), this.parts.silentMs)
    return take()
  }
}

export function startReviewWorkersOnFakeStore(wiring: FakeReviewWiring, gate: (db: DatabaseSync) => void, parts: WorkerParts, slots: number): ReviewWorkerOnFakeStore[] {
  gate(parts.db)
  return Array.from({ length: slots }, (_, slot) => new ReviewWorkerOnFakeStore(wiring, { ...parts, session: `${parts.session}-${slot + 1}` }))
}

export interface FakeRestartWiring {
  rejection: RejectionClass
  contract: MergeExecutorBus
  roles: RolePort
  role: Pick<typeof roleModule, 'returnSilentRole' | 'roleToOwner'>
  repositories: { roleRepositoryOf: typeof roleRepositoryOf, chainRepositoryOf: typeof chainRepositoryOf, cardReadsOf: typeof cardReadsOf }
  executor: typeof RestartExecutor
  cards: BusCardTransitions
  pullRequests: (db: DatabaseSync) => readonly PullHead[]
  thresholds: readonly string[]
}

export interface FakeRestartParts extends Omit<RestartWorkerParts, keyof RestartRepositories> {
  db: DatabaseSync
  silentMs: number
}

export function restartRepositoriesOnFakeStore({ rejection, contract, roles, repositories, cards, pullRequests }: Omit<FakeRestartWiring, 'role' | 'executor' | 'thresholds'>, db: DatabaseSync, silentMs: number): RestartRepositories {
  const queue = new TaskQueueFake(new BusFakeStore(db, rejection), {})
  return {
    chains: repositories.chainRepositoryOf(db, { ...contract, ...roles }),
    cards: repositories.cardReadsOf(db, cardJournalOnFakeStore(rejection)(db)),
    roles: repositories.roleRepositoryOf(db, roles),
    tasks: {
      assertHeld: lease => contract.assertHeld(db, lease),
      complete: (ts, lease, outcome) => contract.completeTask(db, cards, ts, lease, outcome),
      fail: (ts, lease, failure, context) => contract.failTask(db, cards, ts, lease, failure, silentMs, context),
      release: (ts, lease, reason) => contract.releaseTask(db, cards, ts, lease, reason),
      inTransaction: work => roles.inTransaction(db, work),
      isStaleLease: contract.isStaleLease,
      recordStart: (ts, identity) => void queue.recordWorkerIdentity(ts, identity),
      expireLeases: ts => void queue.expireLeases(cards, ts, silentMs),
      leaseNext: (ts, actor) => queue.leaseNext(pullRequests(db), ts, 'restart', actor),
      isLocked: error => error instanceof Error && error.message.includes(FAKE_DATABASE_LOCKED),
    },
  }
}

const FAKE_RESTART_PREFIX = '[bus:restart] '

export function restartStepLineOnFakeStore(checkMs: number): (step: RestartStep) => string | null {
  const said = (step: RestartStep): string[] => {
    switch (step.kind) {
      case 'idle':
        return []
      case 'locked':
        return [`the step hit ${FAKE_DATABASE_LOCKED}; it is retried in ${checkMs / 1000} s, and the worker stays up`]
      case 'dead_chains':
        return step.chains.map(({ cardId, dir, state }) => `#${cardId}: the chain in ${dir} died with no restart task; observed ${state}, nothing started`)
      case 'returned':
        return [`relaunch:${step.role}: back from the owner on ${step.handoff}: the owner's window went silent after ${step.lastSign}, ${LEASE_MS / 60_000} minutes without a sign, so its stop goes to the owner again`]
      case 'to_owner':
        return [`relaunch:${step.role}: to the owner${step.wait === null ? ' with no wait' : ` as owner wait ${step.wait}`}: ${step.detail}`]
      case 'handed':
        return [`${step.taskKey}: the chain in ${step.dir} is stopped and retired; card #${step.cardId} ${step.cardStopped ? 'is stopped as a fault' : 'was not running'} and the launch node takes the lane`]
      case 'waiting':
        return [`${step.taskKey}: the chain in ${step.dir} waits (${step.why}); nothing started`]
      case 'fenced':
        return [`${step.taskKey}: the lease moved on; nothing written`]
      case 'denied':
        return [`${step.taskKey}: denied (${step.reason}): ${step.detail}; the task is ${step.next}`]
    }
  }
  return (step) => {
    const lines = said(step)
    return lines.length === 0 ? null : lines.map(line => `${FAKE_RESTART_PREFIX}${line}`).join('\n')
  }
}

export interface FakeRestartRun extends FakeRestartWiring {
  open: (busPath: string) => DatabaseSync
  silentMs: number
  cadence: NodeSupplyOnFakeStore['cadence']
}

export async function runRestartOnFakeStore({ open, silentMs, cadence: { checkMs, tickMs }, ...wiring }: FakeRestartRun, argv: readonly string[], { busPath, processes, launchSwitchedOn, session, pause }: RestartRun): Promise<number> {
  if (!argv.includes(FAKE_SWITCH_FLAG)) {
    console.log(`${FAKE_RESTART_PREFIX}switched off; start it with ${FAKE_SWITCH_FLAG}`)
    return 0
  }
  const db = open(busPath)
  try {
    const worker = new RestartWorkerOnFakeStore(wiring, { db, processes, launchSwitchedOn, session, silentMs, clock: () => new Date() })
    console.log(`${FAKE_RESTART_PREFIX}${busPath}: the restart worker ${worker.actor} takes the restart queue`)
    for (;;) {
      const step = worker.step()
      const line = restartStepLineOnFakeStore(checkMs)(step)
      if (line !== null)
        console.log(line)
      await pause(['idle', 'locked'].includes(step.kind) ? checkMs : tickMs)
    }
  }
  finally {
    db.close()
  }
}

export class RestartWorkerOnFakeStore {
  readonly actor: string
  private readonly executor: RestartExecutor
  private readonly repositories: RestartRepositories
  private startRecorded = false

  constructor(private readonly wiring: FakeRestartWiring, private readonly parts: FakeRestartParts) {
    this.actor = `worker:restart:${parts.session}`
    this.repositories = restartRepositoriesOnFakeStore(wiring, parts.db, parts.silentMs)
    const { executor: Executor } = wiring
    this.executor = new Executor({ ...parts, ...this.repositories })
  }

  step(): RestartStep {
    try {
      return this.next()
    }
    catch (error) {
      if (!this.repositories.tasks.isLocked(error))
        throw error
      return { kind: 'locked' }
    }
  }

  private recordStart(ts: string): void {
    if (!this.startRecorded)
      this.repositories.tasks.recordStart(ts, workerStartOf(this.actor, this.parts.self ?? { pid: FAKE_NODE_PID, started: ts }, {}, null))
    this.startRecorded = true
  }

  private next(): RestartStep {
    const { role, thresholds } = this.wiring
    const { roles, tasks } = this.repositories
    const ts = this.parts.clock().toISOString()
    this.recordStart(ts)
    tasks.expireLeases(ts)
    const lease = tasks.leaseNext(ts, this.actor)
    if (lease !== null)
      return this.executor.restart(lease)
    const chains = this.executor.deadChains(this.actor)
    if (chains.length > 0)
      return { kind: 'dead_chains', chains }
    const returned = role.returnSilentRole(roles, ts, this.actor)
    if (returned !== null)
      return { kind: 'returned', ...returned }
    const toOwner = role.roleToOwner(roles, ts, this.actor, thresholds)
    return toOwner === null ? { kind: 'idle' } : { kind: 'to_owner', ...toOwner }
  }
}

export interface FakeIntakeParts {
  intake: Pick<typeof busIntake, 'busCardAdmissions' | 'busCardEvents' | 'busCardHistory' | 'busHeldCards'>
  contract: BusContract
  cardsOf: (db: DatabaseSync) => IntakeCardReads['cards']
}

type AfterTheBus<Call> = Call extends (bus: never, ...args: infer Args) => infer Answer ? (...args: Args) => Answer : never

export interface IntakeOnFakeStore {
  bus: IntakeBus
  busCardAdmissions: AfterTheBus<typeof busIntake.busCardAdmissions>
  busCardEvents: AfterTheBus<typeof busIntake.busCardEvents>
  busCardHistory: AfterTheBus<typeof busIntake.busCardHistory>
  cardStatesOfTheBus: (db: DatabaseSync) => ReturnType<typeof busIntake.busHeldCards>
}

export function intakeOnFakeStore(rejection: RejectionClass, { intake, contract, cardsOf }: FakeIntakeParts): IntakeOnFakeStore {
  const slicesOf = slicesOnFakeStore(rejection) as unknown as IntakeBus['slicesOf']
  const { inTransaction } = decisionRequestsOnFakeStore(rejection)
  const bus: IntakeBus = { ...contract, inTransaction, slicesOf }
  return {
    bus,
    busCardAdmissions: db => intake.busCardAdmissions(bus, db),
    busCardEvents: (db, ...admitting) => intake.busCardEvents(bus, db, ...admitting),
    busCardHistory: db => intake.busCardHistory(bus, db),
    cardStatesOfTheBus: db => intake.busHeldCards(db, { cards: cardsOf(db), cardIdsInEvents: () => cardIdsIn(new BusFakeStore(db, rejection)), slicesOf }),
  }
}

export interface IntakePortsOnFakeStore<Decisions, Waits> {
  cardEvents: ReturnType<typeof busIntake.busCardEvents>
  cardStates: () => ReturnType<typeof busIntake.busHeldCards>
  cardHistory: () => ReturnType<typeof busIntake.busCardHistory>
  cardAdmissions: ReturnType<typeof busIntake.busCardAdmissions>
  decisions: Decisions
  cardWaits: Waits
}

export type BusIntakePortsOnFakeStore<Decisions, Waits> = (...asked: Parameters<IntakeOnFakeStore['busCardEvents']>) => IntakePortsOnFakeStore<Decisions, Waits>

export function intakePortsOnFakeStore<Decisions, Waits>(intake: IntakeOnFakeStore, product: { decisionsOf: (db: DatabaseSync) => Decisions, waitsOf: (db: DatabaseSync) => Waits }): BusIntakePortsOnFakeStore<Decisions, Waits> {
  return (db, ...admitting) => ({
    cardEvents: intake.busCardEvents(db, ...admitting),
    cardStates: () => intake.cardStatesOfTheBus(db),
    cardHistory: () => intake.busCardHistory(db),
    cardAdmissions: intake.busCardAdmissions(db),
    decisions: product.decisionsOf(db),
    cardWaits: product.waitsOf(db),
  })
}

const FAKE_RELEASE_FLAG = '--release'

export interface FakeIntakeRun<Ports> {
  ports: (...asked: Parameters<IntakeOnFakeStore['busCardEvents']>) => Ports
  isOpen: (db: DatabaseSync, release: string) => boolean
  run: (ports: Ports, rawArgs: string[]) => Promise<void>
  refused: (line: string) => void
}

export function runBusIntakeOnFakeStore<Ports>({ ports, isOpen, run, refused }: FakeIntakeRun<Ports>): (db: DatabaseSync, argv: readonly string[], session?: string, declarationsRoot?: string) => Promise<void> {
  return async (db, argv, session, declarationsRoot) => {
    const at = argv.indexOf(FAKE_RELEASE_FLAG)
    const release = at === -1 ? undefined : argv[at + 1] ?? ''
    if (release !== undefined && !isOpen(db, release)) {
      refused(`Refused: ${FAKE_RELEASE_FLAG} ${release} names no open release in the bus. Nothing was admitted.`)
      return
    }
    await run(ports(db, session, release, declarationsRoot), ['intake', ...argv.filter((_word, index) => at === -1 || (index !== at && index !== at + 1))])
  }
}

export interface FakeComposition {
  cardFunctions: (db: DatabaseSync) => void
  questionAnswered: (db: DatabaseSync, stop: number) => boolean
}

export function composeBusOnFakeStore({ cardFunctions, questionAnswered }: FakeComposition): (db: DatabaseSync) => DatabaseSync {
  return (db) => {
    cardFunctions(db)
    db.function(FAKE_OWNER_QUESTION_ANSWERED, stop => stop === null ? 0 : Number(questionAnswered(db, Number(stop))))
    return db
  }
}

type RecutBusOnFakeStore = RecutBus & IntakeBus & SliceBus & { cardBodyShaOfCard: (db: DatabaseSync, card: number) => string | null }

export function recutBusOnFakeStore(rejection: RejectionClass, contract: BusContract, cardsOf: RecutBus['cardsOf']): RecutBusOnFakeStore {
  const storeOf = (db: DatabaseSync): BusFakeStore => new BusFakeStore(db, rejection)
  return {
    ...contract,
    EITHER_JOURNAL,
    cardsOf,
    closedKey: closedKeyOf,
    events: (db: DatabaseSync, query?: EventsQuery) => storeOf(db).events(query),
    inTransaction: (db, work) => storeOf(db).within(work),
    latestPrInTheBus: db => Math.max(0, ...storeOf(db).events({ withPr: true, legacy: EITHER_JOURNAL }).map(event => event.pr!)),
    leasedOn: (db, queue, pr) => tasksOf(storeOf(db), { queue, state: LEASED }).some(task => task.pr === pr),
    openOwnerWait: openBusWaitOnFakeStore(rejection),
    reopeningOf: db => pr => reopeningIn(storeOf(db), pr),
    slicesOf: slicesOnFakeStore(rejection) as unknown as RecutBusOnFakeStore['slicesOf'],
    cardBodyShaOfCard: (db, card) => cardBodyIn(storeOf(db), card),
  }
}

export const TASK_START_FLAGS: TaskStartFlags = { card: '--card', adopt: '--adopt', withoutIntake: '--without-intake' }

export interface FakeTaskStartParts<Contract extends BusContract> {
  contract: Contract & FileReadsOnFakeStore
  writtenBeforeHistoryEnds: (payload: Record<string, unknown>) => boolean
  archivedInState?: LaunchReads['archivedInState']
}

export type TaskStartContractOnFakeStore<Contract extends BusContract> = Contract & FileReadsOnFakeStore & TaskStartContract

export function taskStartContractOnFakeStore<Contract extends BusContract>(rejection: RejectionClass, { contract, writtenBeforeHistoryEnds, archivedInState = () => [] }: FakeTaskStartParts<Contract>): TaskStartContractOnFakeStore<Contract> {
  return {
    ...contract,
    inTransaction: decisionRequestsOnFakeStore(rejection).inTransaction,
    archivedInState,
    legacyHistory: launchReadsOnFakeStore(rejection, contract, writtenBeforeHistoryEnds).legacyHistory,
    cardBodyAdmissionOf: (db: DatabaseSync, card: number) => cardBodyAdmissionIn(new BusFakeStore(db, rejection), card),
    leased: LEASED,
  }
}

export interface SessionBusOnFakeStore extends Pick<BusOnFakeStore, 'appendEvent' | 'reduce'>, Pick<HeartbeatBus, 'recordBeat'> {
  storedByKey: (db: DatabaseSync, dedupeKey: string) => StoredEvent
  TASK_FOLDS: Record<string, Fold>
}

export function sessionBusOnFakeStore(Database: StoreDatabase, rejection: RejectionClass, payloads: Readonly<Record<string, readonly string[]>>): SessionBusOnFakeStore {
  const { appendEvent, reduce } = busOnFakeStore(Database, rejection)
  const folds = taskFoldsOnFakeStore(rejection)
  return {
    appendEvent,
    recordBeat: (db, beat) => new BusFakeStore(db, rejection).recordBeat(beat),
    reduce: (db, scope, projections) => {
      const undeclared = projections.folds.flatMap(folds => Object.keys(folds)).find(type => !Object.hasOwn(payloads, type))
      if (undeclared !== undefined)
        throw new Error(`${undeclared} declares no payload in EVENT_PAYLOADS of scripts/core/events.ts, so nothing may write or fold it`)
      return reduce(db, scope, projections)
    },
    storedByKey: (db, dedupeKey) => storedOf(new BusFakeStore(db, rejection).byKey(dedupeKey)!),
    TASK_FOLDS: Object.fromEntries([TASK_ENQUEUED, TASK_SUPERSEDED, TASK_WITHDRAWN, TASK_REQUEUED].map(type => [type, folds[type]!])),
  }
}

const BUS_PULSE: EventType = 'netwatch.tick'
const WINDOW_REQUEST: EventType = 'window.request'
const WINDOW_WOKEN: EventType = 'window.woken'
const FAKE_BY_PR = 'pr'
const FAKE_BY_CARD = 'card_id'

export interface WatchBusOnFakeStore extends WindowSessionBusOnFakeStore, BusActivityReads, BeatsBus, BoardTimer {
  busCardReads: HeldCardReads
  BY_PR: typeof FAKE_BY_PR
  lastEventId: (db: DatabaseSync) => number
  latest: (db: DatabaseSync, query: EventsQuery) => EventRow | null
  lastPer: (db: DatabaseSync, key: typeof FAKE_BY_PR | typeof FAKE_BY_CARD | `$.${string}`, query?: EventsQuery) => EventRow[]
  lastBoardBeat: (db: DatabaseSync) => string | undefined
  processBeats: (db: DatabaseSync, prefix?: string) => { process: string, ts: string }[]
}

export function watchBusOnFakeStore(Database: StoreDatabase, rejection: RejectionClass, exists: (file: string) => boolean): WatchBusOnFakeStore {
  const storeOf = (db: DatabaseSync): BusFakeStore => new BusFakeStore(db, rejection)
  return {
    ...windowSessionBusOnFakeStore(Database, rejection),
    busCardReads: db => heldCardReadsIn(storeOf(db)),
    BY_PR: FAKE_BY_PR,
    BY_CARD: FAKE_BY_CARD,
    BOARD_STALE_TICKS: FAKE_BOARD_STALE_TICKS,
    BOARD_TIMER_PERIOD_MS: FAKE_BOARD_PERIOD_MS,
    lastEventId: db => storeOf(db).lastEventId(),
    latest: (db, query) => storeOf(db).events({ ...query, newestFirst: true, limit: 1 })[0] ?? null,
    lastPer: (db, key, query = {}) => lastPerKeyIn(storeOf(db), key, query),
    processBeats: processBeatsIn,
    lastBoardBeat: db => beatsIn(db, PROCESS_HEARTBEAT).find(beat => beat.process === BOARD_TIMER_PROCESS)?.ts,
    portAt: readOnlyPortOnFakeStore(exists, file => new Database(file)),
    eventsSince: (db, ts) => {
      const since = storeOf(db).events({ from: ts, legacy: EITHER_JOURNAL })
      return { events: since.length, cards: new Set(since.flatMap(event => event.card_id ?? [])).size }
    },
  }
}

export interface FakeWatchParts {
  watch: typeof watchModule
  store: typeof watchStore
  holds: Pick<typeof cardHold, 'cardHoldOn' | 'holdLayersOn'>
  holdsReadBy: typeof holdsReadBy
  cardReadsOf: typeof cardReadsOf
  prsOfCard: (db: DatabaseSync, card: number) => readonly { state: string | null }[]
  prs: Pick<typeof windowPrs, 'startedByTheWindow' | 'windowOpenPrs'>
  heartbeat: Pick<typeof windowHeartbeat, 'windowBeat' | 'windowOf'>
  lastProcessBeatsOn: typeof lastProcessBeatsOn
  ownerAnswersOfWaits: typeof ownerAnswersOfWaits
  requestActor: typeof requestActor
  quiet: () => boolean
  env: NodeJS.ProcessEnv
}

type WatchedEvent = ReturnType<WatchDeps['busEventsAfter']>[number]

const untimedEvent = (row: EventRow): WatchedEvent => ({ id: row.id, type: row.type, cardId: row.card_id, pr: row.pr, head: row.head, payload: row.payload })
const watchedEvent = (row: EventRow): WatchedEvent => ({ ...untimedEvent(row), ts: row.ts })

export function watchDepsOnFakeStore(bus: WatchBusOnFakeStore, parts: FakeWatchParts): (handoff: string, busPath: string, client: Parameters<typeof requestActor>[1]) => WatchDeps {
  const { watch, store, holds, holdsReadBy: holdsOf, prs } = parts
  const stalledCards = (db: DatabaseSync, now: number): ReturnType<WatchDeps['stalls']> => {
    const inFlight = parts.cardReadsOf(db, bus.busCardReads(db)).stateEventsOfCardsIn(watch.IN_FLIGHT_CARDS)
    const since = Math.min(...inFlight.values()) - 1
    const rows = inFlight.size === 0 ? [] : bus.lastPer(db, bus.BY_CARD, { since, withCard: true, legacy: EITHER_JOURNAL }).filter(row => inFlight.has(row.card_id!))
    const heldWithItsPullRequestClosed = (card: number): boolean => {
      const states = parts.prsOfCard(db, card).map(row => row.state)
      return holds.cardHoldOn(holdsOf(bus.busCardReads, db), card) !== null && states.includes(watch.CLOSED_PR) && !states.includes(watch.OPEN_PR)
    }
    const pulse = bus.latest(db, { types: [BUS_PULSE], legacy: EITHER_JOURNAL })
    return watch.stalledOf(rows.map(row => ({ cardId: row.card_id!, lastEventId: row.id, lastType: row.type, lastTs: row.ts })), pulse?.ts, now).filter(card => !heldWithItsPullRequestClosed(card.cardId))
  }
  return (handoff, busPath, client) => {
    const read = <T>(reading: (db: DatabaseSync) => T): T => busWriteOn(bus.openBus)(busPath)(reading)
    const actor = parts.requestActor(bus, client, parts.env)
    const stallsFile = `${handoff}/${watch.WOKEN_STALLS}`
    const signalsFile = `${handoff}/${watch.WOKEN_SIGNALS}`
    const ofTypes = (types: readonly string[], range: EventsQuery): WatchedEvent[] => read(db => bus.events(db, { ...range, types, legacy: EITHER_JOURNAL }).map(watchedEvent))
    const lastPerPr = (type: EventType, id: number): WatchedEvent[] => read(db => bus.lastPer(db, bus.BY_PR, { types: [type], before: id + 1, legacy: EITHER_JOURNAL }).map(untimedEvent))
    const openPrs = (): ReturnType<typeof prs.windowOpenPrs> => read(db => prs.windowOpenPrs(bus.latest, db))
    let beats: { at: number, worker: string | undefined, board: string | undefined } | undefined
    return {
      bus: busPath,
      heldQueues: bus.HEARTBEAT_QUEUES,
      openStore: bus.openStore,
      lastBusId: () => read(bus.lastEventId),
      busEventsAfter: id => parts.ownerAnswersOfWaits(ofTypes([...watch.WAKING_BUS_EVENTS, ...watch.RELEASE_LOOP_TYPES], { since: id }), (types, since) => ofTypes(types, { since }), watch.OWNER_ANSWER_TYPES),
      observedUpTo: id => lastPerPr(PR_OBSERVED, id),
      witnessedUpTo: id => lastPerPr(WITNESS_RECORDED, id),
      deniedUpTo: id => ofTypes([POLICY_DENIED], { before: id + 1 }),
      releasedUpTo: id => ofTypes(watch.RELEASE_LOOP_TYPES, { before: id + 1 }),
      windowPrs: () => new Set(openPrs().map(open => open.pr)),
      ownRequest: request => read(db => bus.events(db, { ids: [request], types: [WINDOW_REQUEST], legacy: EITHER_JOURNAL }).some(row => row.actor === actor)),
      observedHeads: (pr, before) => {
        const lastAt = new Map(ofTypes([PR_OBSERVED], { pr, before }).flatMap(event => event.head === null ? [] : [[event.head, event.id] as const]))
        return [...lastAt].sort((a, b) => a[1] - b[1]).map(([head]) => head)
      },
      stalls: () => read(db => stalledCards(db, Date.now())),
      stuck: () => watch.stuckOf(openPrs()),
      wokenStalls: () => store.readWokenStalls(stallsFile),
      rememberStalls: stalls => store.rememberStalls(stallsFile, stalls),
      signals: (now) => {
        if (beats === undefined || Math.abs(now - beats.at) >= watch.DOWNS_READ_MS)
          beats = { at: now, ...read(db => ({ worker: watch.lastWorkerBeat(parts.lastProcessBeatsOn(bus, db)), board: bus.lastBoardBeat(db) })) }
        return [...watch.downsOf(beats.worker, now), ...watch.boardStaleOf(bus, beats.board, beats.at)]
      },
      wokenSignals: () => store.readWokenSignals(signalsFile),
      rememberSignals: signals => store.rememberSignals(signalsFile, signals),
      quiet: parts.quiet,
      windowHolds: card => read(db => prs.startedByTheWindow(bus.latest(db, { card, types: [CARD_STARTED] })) || holds.holdLayersOn(holdsOf(bus.busCardReads, db), card).takeover !== null),
      woken: (wake) => {
        const ts = new Date().toISOString()
        read(db => bus.appendEvent(db, { ts, type: WINDOW_WOKEN, actor, cardId: wake.card ?? null, pr: null, head: null, dedupeKey: watch.wakeKey(actor, wake, ts), payload: { through: wake.through, lines: wake.lines, quiet: wake.quiet }, legacy: false }))
      },
      emit: watch.emitLine,
      beforeCommit: async () => {},
      beat: parts.heartbeat.windowBeat(bus, busPath, parts.heartbeat.windowOf(client, parts.env), Date.now),
    }
  }
}

export interface FakeStarterParts {
  client: ClientAdapter
  bodyOf?: StarterPorts['read']
  header?: { text: string, render: typeof renderPrompt, decided?: (task: Parameters<typeof renderPrompt>[1]) => Parameters<typeof renderPrompt>[1] }
  report?: { treeFile: StarterPorts['treeFile'], written: typeof sessionWrittenPart }
  session?: { repo: string, env: NodeJS.ProcessEnv, originEnv: Readonly<Record<string, string>>, sizeIn: typeof cardSizeIn, overlay: typeof cardSessionOverlay, sessionEnv: typeof sessionEnv, heartbeatEnv: typeof heartbeatEnv }
  spawn?: { prepare: TreePreparer, ready: typeof readyForSession, detached: StarterPorts['spawnDetached'] }
  cut?: { env: NodeJS.ProcessEnv, busPath: string, windowMarks: readonly string[], taskStart: (args: string[], env: NodeJS.ProcessEnv) => string }
  carry?: StarterPorts['carry']
}

export function starterPortsOnFakeStore({ client, bodyOf = () => null, header, report, session, spawn, cut, carry }: FakeStarterParts): StarterPorts {
  return {
    client,
    read: bodyOf,
    cut: cut === undefined
      ? notOnTheFake('the cut of a tree')
      : ({ branch, card }) => {
          cut.taskStart(['--silent', 'task:start', branch, '--card', card.line], { ...cut.env, ...Object.fromEntries(cut.windowMarks.map(mark => [mark, ''])) })
          return cardTreeOf(cut.env, cut.busPath, String(card.id))
        },
    base: notOnTheFake('the base of a tree'),
    spawnDetached: spawn === undefined
      ? notOnTheFake('the spawn of a session')
      : (detached) => {
          const unprepared = spawn.ready(detached.cwd, spawn.prepare)
          if (unprepared !== null)
            console.error(`[${nodeProcess('launch')}] card session in ${detached.cwd}: ${unprepared}`)
          return spawn.detached(detached)
        },
    pgidOf: notOnTheFake('the group of a session'),
    kill: notOnTheFake('the kill of a session'),
    uuid: notOnTheFake('the id of a session'),
    envOf: session === undefined
      ? notOnTheFake('the environment of a session')
      : cardId => ({ ...session.sessionEnv(client, session.env, cardId, session.overlay(session.repo, session.env, session.sizeIn(bodyOf(cardId)))), ...session.heartbeatEnv({ cardId, pr: null, head: null, queue: 'launch' }), ...session.originEnv }),
    prompt: header === undefined ? notOnTheFake('the prompt of a session') : (task, places) => header.render(header.text, header.decided?.(task) ?? task, places),
    changedPaths: notOnTheFake('the changed paths of a tree'),
    readReport: report === undefined
      ? notOnTheFake('the report of a session')
      : (file) => {
          const saved = report.treeFile(file)
          return saved === null ? null : report.written(saved.content)
        },
    cardSessions: () => [],
    readTranscript: notOnTheFake('the transcript of a session'),
    treeFile: notOnTheFake('a file of a tree'),
    ...(carry === undefined ? {} : { carry }),
  }
}

export interface FakeOldTrees {
  oldHome: string
  exists: (tree: string) => boolean
  portAt: (busPath: string) => BusReadOnlyPort
}

export type CardTreeOnFakeStore = (env: NodeJS.ProcessEnv, busPath: string, id: string, oldHome?: string, exists?: (tree: string) => boolean) => string

export function cardTreeOnFakeStore(rejection: RejectionClass, old: FakeOldTrees): CardTreeOnFakeStore {
  return (env, busPath, id, oldHome = old.oldHome, exists = old.exists) => {
    const now = cardTreeOf(env, busPath, id)
    const before = `${oldHome}/mc-${id}`
    if ((env[FAKE_WORKTREE_HOME_VARIABLE] ?? '') !== '' || !exists(before))
      return now
    const servesTheOldHome = busPath === `${oldHome.slice(0, oldHome.lastIndexOf('/'))}/bus.db`
    const startedThere = (): boolean => old.portAt(busPath)<unknown>(null, db => new BusFakeStore(db, rejection).events({ types: [CARD_STARTED], card: Number(id), present: ['worktree'] }).at(-1)?.data?.worktree) === before
    return servesTheOldHome || startedThere() ? before : now
  }
}

export interface FakeLaunchReports {
  reportPath: (launchDir: string, card: string) => string
  treeFile: StarterPorts['treeFile']
}

function savedSince({ treeFile }: FakeLaunchReports, launchDir: string, start: SessionStart): boolean {
  const files = [`report-${start.cardId}.md`, `report-${start.cardId}-brief.md`].flatMap(file => treeFile(`${launchDir}/${file}`) ?? [])
  return files.some(file => file.mtimeMs >= Date.parse(start.ts))
}

export function reportSinceOnFakeStore(reports: FakeLaunchReports): (launchDir: string) => (start: SessionStart) => string | null {
  return launchDir => (start) => {
    const saved = reports.treeFile(reports.reportPath(launchDir, String(start.cardId)))
    return saved !== null && savedSince(reports, launchDir, start) ? saved.content : null
  }
}

export interface FakeReportCollection extends FakeLaunchReports {
  collect: (worktree: string, saved: string) => ReturnType<typeof collectReport>
  missing: typeof missingReportDetail
  exitCode: typeof recordedExitCode
}

export function reportCollectorOnFakeStore(reports: FakeReportCollection): (launchDir: string) => (card: StartedCard, start: SessionStart) => string | null {
  return launchDir => (card, start) => {
    const collection = reports.collect(card.worktree, reports.reportPath(launchDir, String(start.cardId)))
    const leftBefore = collection.kind === 'absent' && savedSince(reports, launchDir, start)
    return collection.kind === 'collected' || leftBefore ? null : reports.missing(start.cardId, collection, reports.exitCode(launchDir, start.cardId, Date.parse(start.ts)))
  }
}

export interface FakeHandoffParts extends FakeLaunchReports {
  built: typeof builtHandoff
  write: (file: string, text: string) => void
  changedPaths: (worktree: string) => readonly string[]
  diff: (worktree: string, base: string) => string
  lastSteps: (worktree: string, session: string) => string[] | null
}

export function handoffBuilderOnFakeStore(parts: FakeHandoffParts): (launchDir: string) => (card: StartedCard, start: SessionStart, body: string | null) => void {
  const diffOf = ({ worktree, base }: StartedCard): string => {
    try {
      return `${parts.changedPaths(worktree).join('\n')}\n\n${parts.diff(worktree, base)}`
    }
    catch (error) {
      return `the tree diff cannot be read: ${error instanceof Error ? error.message : String(error)}`
    }
  }
  return launchDir => (card, start, body) => {
    const saved = parts.reportPath(launchDir, String(start.cardId))
    parts.write(saved, parts.built({ cardId: start.cardId, session: card.session, report: parts.treeFile(saved)?.content ?? null, diff: diffOf(card), body, steps: parts.lastSteps(card.worktree, card.session) }))
  }
}

export type AdmissionReader = (cardId: number) => Record<string, unknown> | null

export function admissionInOnFakeStore(rejection: RejectionClass, cardsOf: (db: DatabaseSync) => Pick<ReturnType<typeof cardReadsOf>, 'admittedBodyOf'>): (db: DatabaseSync, cardId: number) => ReturnType<AdmissionReader> {
  return (db, cardId) => {
    const body = cardsOf(db).admittedBodyOf(cardId)
    return body === null ? null : new BusFakeStore(db, rejection).events({ ids: [body.admission_event_id], card: cardId, types: [CARD_ADMITTED] })[0]?.data ?? null
  }
}

export function busAdmissionOnFakeStore(portAt: (busPath: string) => BusReadOnlyPort, admissionIn: ReturnType<typeof admissionInOnFakeStore>): (busPath: string) => AdmissionReader {
  return busPath => cardId => portAt(busPath)<ReturnType<AdmissionReader>>(null, db => admissionIn(db, cardId))
}

export interface FakeLegacyWithdrawal {
  open: (busPath: string) => DatabaseSync
  withdraw: (db: DatabaseSync, ts: string) => readonly string[]
  reason: string
}

export function runWithdrawLegacyOnFakeStore({ open, withdraw, reason }: FakeLegacyWithdrawal): (busPath: string, clock: () => Date) => number {
  return (busPath, clock) => {
    const keys = busWriteOn(open)(busPath)(db => withdraw(db, clock().toISOString()))
    for (const line of [...keys.map(key => `${key}: withdrawn (${reason}); nothing started`), `${keys.length} withdrawn`])
      console.log(`[${nodeProcess('launch')}] ${line}`)
    return 0
  }
}

export function ladderTreeOnFakeStore(exists: (tree: string) => boolean, env: NodeJS.ProcessEnv, busPath: string, treeOf: CardTreeOnFakeStore = cardTreeOf): LadderSteps['tree'] {
  return ({ card }) => {
    const tree = treeOf(env, busPath, String(card.id))
    return exists(tree) ? tree : null
  }
}

export interface FakeLadderFiles {
  variable: string
  dirOf: typeof handoffDirOf
  briefPathOf: typeof briefPathOf
  tasksFilePathOf: typeof tasksFilePathOf
  tasksFileText: typeof tasksFileText
  read: (file: string) => string | null
  write: (file: string, text: string) => void
}

export interface LadderHandoffOnFakeStore {
  repoHandoffEnv: (env: NodeJS.ProcessEnv, repo: string, home: string) => NodeJS.ProcessEnv
  repoLadderSteps: (repo: string, env: NodeJS.ProcessEnv, busPath: string, home: string) => Pick<LadderSteps, 'brief' | 'tasksFile'>
}

type FakeHandoffFiles = Omit<FakeLadderFiles, 'variable' | 'dirOf'>

function handoffFilesOf(files: FakeHandoffFiles, handoffDir: string, repo: string): Pick<LadderSteps, 'brief' | 'tasksFile'> {
  return {
    brief: ({ card }) => files.briefPathOf(handoffDir, card),
    tasksFile: ({ card }) => {
      const file = files.tasksFilePathOf(handoffDir, card)
      const text = files.tasksFileText(card, { repo, handoffDir, brief: files.briefPathOf(handoffDir, card) })
      const saved = files.read(file)
      if (saved !== null && saved !== text)
        throw new Error(`${file} exists and holds another tasks file; nothing launched`)
      if (saved === null)
        files.write(file, text)
      return file
    },
  }
}

export function ladderHandoffOnFakeStore(files: FakeLadderFiles): LadderHandoffOnFakeStore {
  return {
    repoHandoffEnv: (env, repo, home) => ({ ...env, [files.variable]: files.dirOf(env, home, repo) }),
    repoLadderSteps: (repo, env, _busPath, home) => handoffFilesOf(files, files.dirOf(env, home, repo), repo),
  }
}

export interface FakeLadderBodies extends FakeHandoffFiles {
  ghostLinesText: (busPath: string) => string
  exists: (tree: string) => boolean
  step: typeof ladderStep
  briefBody: typeof briefBody
  reviewBody: typeof reviewBody
  reviewOf: typeof reviewOf
}

export function handoffLadderStepsOnFakeStore(files: FakeLadderBodies): (handoffDir: string, repo: string, env: NodeJS.ProcessEnv, busPath: string) => LadderSteps {
  return (handoffDir, repo, env, busPath) => ({
    ...handoffFilesOf(files, handoffDir, repo),
    tree: ladderTreeOnFakeStore(files.exists, env, busPath),
    stepOf: ({ card }) => files.step({ journal: files.ghostLinesText(busPath), brief: files.read(files.briefPathOf(handoffDir, card)) }, card),
    body: ({ card, touches }, step) => {
      const brief = files.briefPathOf(handoffDir, card)
      return step === 'brief' ? files.briefBody(card, brief) : files.reviewBody(card, brief, files.reviewOf(touches))
    },
  })
}

export interface FakeSessionResults extends FakeLaunchReports {
  refusal: typeof continuationRefusal
  commitsAhead: (worktree: string, base: string) => string
  eddiesJournalPath: (worktree: string) => string
  evidence: typeof eddiesEvidence
}

export interface SessionResultsOnFake {
  hasCommitsAhead: (card: StartedCard) => boolean
  reportWrittenSince: (launchDir: string, start: SessionStart) => boolean
  handoffWrittenSince: (launchDir: string) => (start: SessionStart) => boolean
  reportResultLine: (launchDir: string) => (start: SessionStart) => string | null
  eddiesWarned: (card: StartedCard) => boolean
}

const RESULT_LINE = 'result: '

export function sessionResultsOnFake(parts: FakeSessionResults): SessionResultsOnFake {
  const reportOf = (launchDir: string, { cardId }: SessionStart): ReturnType<StarterPorts['treeFile']> => parts.treeFile(parts.reportPath(launchDir, String(cardId)))
  return {
    hasCommitsAhead: ({ worktree, base }) => {
      try {
        return Number(parts.commitsAhead(worktree, base)) > 0
      }
      catch {
        return true
      }
    },
    reportWrittenSince: (launchDir, start) => savedSince(parts, launchDir, start),
    handoffWrittenSince: launchDir => (start) => {
      const report = reportOf(launchDir, start)
      return report !== null && report.mtimeMs >= Date.parse(start.ts) && parts.refusal(report.content) === null
    },
    reportResultLine: launchDir => (start) => {
      const report = savedSince(parts, launchDir, start) ? reportOf(launchDir, start) : null
      return report?.content.split('\n').find(line => line.startsWith(RESULT_LINE)) ?? null
    },
    eddiesWarned: ({ worktree, session }) => {
      const journal = parts.treeFile(parts.eddiesJournalPath(worktree))
      return journal !== null && parts.evidence(journal.content, session).warned
    },
  }
}

export const FAKE_CARD_TEXT_HEADING = 'The card text this session runs on:'

export interface FakeCardText {
  continuePrompt: string
  parse: typeof parseParkingFile
}

export function continuedOnCardTextOnFake({ continuePrompt, parse }: FakeCardText, bodyOf: StarterPorts['read']): (task: ShiftTask) => ShiftTask {
  return (task) => {
    const text = task.body.startsWith(continuePrompt) ? bodyOf(task.card.id) : null
    const parsed = text === null ? null : parse(`${task.card.id}.md`, text)
    return parsed?.kind === 'parked' ? { ...task, body: `${task.body}\n\n${FAKE_CARD_TEXT_HEADING}\n\n${parsed.parked.task.body}` } : task
  }
}

export interface FakeLaunchPlaces {
  launchDirOf: (home: string, busPath: string) => string
  machineBusPath: (home: string) => string
  treePr: (repo: string) => string
}

export function launchPlacesOnFake({ launchDirOf, machineBusPath, treePr }: FakeLaunchPlaces): (home: string, repo: string, busPath?: string) => StarterPlaces {
  return (home, repo, busPath = machineBusPath(home)) => ({ launchDir: launchDirOf(home, busPath), treePr: treePr(repo) })
}

export interface FakeTakingRun {
  starter: CardStarter
  continuer?: SessionContinuer
  taking?: ShiftCardStarter
}

export interface FakeLaunchRun extends FakeTakingRun {
  busPath: string
  session: string
  pause: (ms: number) => Promise<unknown>
  isolation: LaunchNodeParts['isolation']
  launchDir: string
}

export function shiftLaunchRunOnFake(starter: ShiftCardStarter, run: Omit<FakeLaunchRun, keyof FakeTakingRun>): FakeLaunchRun {
  return { ...run, starter, continuer: starter, taking: starter }
}

export function takingPartsOnFake(Taking: typeof SessionTaking): (run: FakeTakingRun, nextCard: NextCardOf) => Pick<FakeTakingRun, 'starter' | 'continuer'> {
  return ({ starter, continuer, taking }, nextCard) => {
    const wrapped = taking === undefined ? null : new Taking(taking, nextCard)
    return { starter: wrapped ?? starter, continuer: wrapped ?? continuer }
  }
}

export interface FakeLaunchBuild {
  wiring: FakeLaunchWiring
  taking: typeof SessionTaking
  silentMs: number
  partsOf: (run: FakeLaunchRun) => Partial<LaunchNodeParts>
}

export interface LaunchNodeBuilderOnFakeStore {
  build: (db: DatabaseSync, mode: DetectionMode) => LaunchNodeOnFakeStore
  built: () => LaunchNodeOnFakeStore | undefined
}

export function launchNodeBuilderOnFakeStore({ wiring, taking, silentMs, partsOf }: FakeLaunchBuild): (run: FakeLaunchRun, over?: Partial<LaunchNodeParts>) => LaunchNodeBuilderOnFakeStore {
  return (run, over = {}) => {
    let node: LaunchNodeOnFakeStore | undefined
    const { starter, continuer } = takingPartsOnFake(taking)(run, (ending, cardId) => node?.nextCard(ending, cardId) ?? null)
    return {
      build: (db, mode) => {
        node = new LaunchNodeOnFakeStore(wiring, { silentMs, clock: () => new Date(), env: {}, session: run.session, isolation: run.isolation, ...partsOf(run), ...over, db, mode, starter, continuer })
        return node
      },
      built: () => node,
    }
  }
}

const SHARD_VALUE_FLAGS = { '--by': 'by', '--card': 'card', '--pr': 'pr', '--under': 'under', '--hours': 'hours', '--scope': 'scope' } as const

export function runShardCliOnFakeStore(run: typeof runShard): (argv: readonly string[], deps: ShardDeps) => number {
  return (argv, deps) => {
    const request: ShardRequest = { by: undefined, card: undefined, pr: undefined, under: undefined, hours: undefined, scope: undefined, window: false, stop: false, positional: [], valueMissing: false }
    const valueAt = new Map(Object.entries(SHARD_VALUE_FLAGS).flatMap(([flag, field]) => argv.includes(flag) ? [[argv.indexOf(flag), field] as const] : []))
    argv.forEach((word, at) => {
      const field = valueAt.get(at)
      if (field !== undefined) {
        request[field] = argv[at + 1]
        request.valueMissing ||= argv[at + 1] === undefined || argv[at + 1]!.startsWith('-')
      }
      else if (word === '--window' || word === '--stop') {
        request[word === '--window' ? 'window' : 'stop'] ||= !valueAt.has(at - 1)
      }
      else if (!valueAt.has(at - 1)) {
        request.positional = [...request.positional, word]
      }
    })
    return run(request, deps)
  }
}

export type FakeRequestRun = (argv: readonly string[], db: DatabaseSync, now: Date, session: string, out: (line: string) => void) => number

export interface FakeDecisionDoor {
  writer: Pick<typeof decisionWriter, 'parseArgs' | 'sourceRefusal'>
  headRefusal: typeof roundLimitHeadRefusal
  headsOf: typeof observedHeadsOnTheBus
  say: typeof sayToOwnerChannel
}

export interface DecisionDoorOnFakeStore {
  requestDecision: (args: readonly string[], db: DatabaseSync, now: Date, session: string, out: (line: string) => void, run: FakeRequestRun) => number
  requestFromOwnerShell: (args: string[], channel: string, db: DatabaseSync, now: Date, out: (line: string) => void, err: (line: string) => void, run: FakeRequestRun) => number
}

const DECISIONS_PREFIX = '[decisions] '
const OWNER_WORD_SOURCE = '[owner]'
const FLAGS_ONLY_THE_BUS_PASSES = ['--file', '--settled']
const OWNER_SHELL_FORM = `${DECISIONS_PREFIX}usage: pnpm decisions:add [--supersedes D-M]... [--card #N]... [--creates <path>]... [--until <YYYY-MM-DDTHH:MMZ>] "[owner] <decision>"`

export function decisionDoorOnFakeStore(rejection: RejectionClass, { writer, headRefusal, headsOf, say }: FakeDecisionDoor): DecisionDoorOnFakeStore {
  const rounds = roundReadsOnFakeStore(rejection)
  const refusedHead = (words: readonly string[], db: DatabaseSync): string | null => words.filter(word => !word.startsWith('--')).map(word => headRefusal(word.trim(), pr => headsOf(db, rounds, pr))).find(line => line !== null) ?? null
  const isCreated = (args: readonly string[], at: number): boolean => args[at] === '--creates' && args[at + 1] !== undefined && !args[at + 1]!.startsWith('--')
  const withoutCreates = (args: readonly string[]): string[] => args.filter((_word, at) => !isCreated(args, at) && !isCreated(args, at - 1))
  const ownerWords = (args: readonly string[]): ReturnType<typeof writer.parseArgs> => {
    const rest = withoutCreates(args)
    return FLAGS_ONLY_THE_BUS_PASSES.some(flag => rest.includes(flag)) ? null : writer.parseArgs(rest)
  }
  const requestDecision: DecisionDoorOnFakeStore['requestDecision'] = (args, db, now, session, out, run) => {
    const rest = withoutCreates(args)
    const created = args.filter((_word, at) => isCreated(args, at - 1))
    const refusal = refusedHead(rest, db)
    if (refusal !== null) {
      out(refusal)
      return 1
    }
    const cards = rest.flatMap((word, at) => word === '--card' ? /^#?([1-9]\d*)$/.exec(rest[at + 1] ?? '')?.[1] ?? [] : [])
    if (created.length > 0 && cards.length === 0) {
      out(`${DECISIONS_PREFIX}--creates names a file a card's decision requires and needs --card; nothing requested`)
      return 2
    }
    const widened = created.length === 0 || cards.every(card => run(['amend', '--card', card, '--touches', created.map(file => `+${file}`).join(','), '--auto-confirm'], db, now, session, out) === 0)
    if (!widened)
      return 1
    const said: string[] = []
    const code = run(['decisions:add', ...rest], db, now, session, line => said.push(line))
    said.forEach(line => out(line))
    if (code === 0)
      out(`${DECISIONS_PREFIX}not written yet: ${/window\.request \d+/.exec(said[0] ?? '')?.[0] ?? 'the request'} waits for bus:run, which records it in the bus, rebuilds owner-decisions.md from the bus and answers window.request.done or window.request.refused; while bus:run is down nothing is written`)
    return code
  }
  return {
    requestDecision,
    requestFromOwnerShell: (args, channel, db, now, out, err, run) => {
      const words = ownerWords(args)
      if (words === null) {
        err(OWNER_SHELL_FORM)
        return 2
      }
      const refusal = writer.sourceRefusal(words.text) ?? refusedHead([words.text], db)
      if (refusal !== null) {
        err(refusal)
        return 1
      }
      say(channel, words.text.slice(OWNER_WORD_SOURCE.length), now)
      return requestDecision(['--from', 'answer', ...args], db, now, 'owner-shell', out, run)
    },
  }
}

export const FAKE_ARCHIVED_CARDS = 'archived_cards'
export const FAKE_ARCHIVE_GRACE_MS = 24 * 60 * 60_000
const FAKE_ARCHIVED_STATES: readonly (string | null)[] = ['merged', 'closed', 'dropped']
const FAKE_LIVE_TASK_STATES = ['queued', 'leased']
const FAKE_CARD_TABLES = ['cards', 'card_bodies', 'card_releases', 'tasks', 'prs'] as const
const FAKE_KEPT_LIVE_TYPES: readonly string[] = ['owner.wait.opened', 'owner.wait.closed', 'decision.recorded'] satisfies readonly EventType[]
const ARCHIVE_STORE_SCHEMA = `
CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY, ts TEXT, type TEXT NOT NULL, actor TEXT, card_id INTEGER, pr INTEGER, head TEXT, dedupe_key TEXT NOT NULL, payload TEXT NOT NULL, legacy INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS ${FAKE_ARCHIVED_CARDS} (card_id INTEGER PRIMARY KEY, state TEXT NOT NULL, pr INTEGER, events INTEGER NOT NULL, archived_at TEXT NOT NULL);
`
const EVENTS_HELD_BY_A_ROW = `
  SELECT m.name AS tbl, f."from" AS col FROM main.sqlite_master AS m, pragma_foreign_key_list(m.name) AS f
  WHERE m.type = 'table' AND f."table" = 'events'
`

export interface FakeCardStanding {
  card: number
  state: string | null
  prs: readonly number[]
  openPr: boolean
  openWait: boolean
}

export interface FakeArchivedCard {
  card: number
  state: string
  pr: number | null
}

interface EndedCard {
  card: number
  state: string
  prs: readonly number[]
}

interface ArchivedEventRow {
  id: number
  ts: string | null
  type: string
  actor: string | null
  card_id: number | null
  pr: number | null
  head: string | null
  dedupe_key: string
  payload: string
  legacy: number
}

export class FakeArchiveStore {
  constructor(private readonly Database: StoreDatabase) {}

  index(archiveFile: string, cards: readonly FakeArchivedCard[], archivedAt: string, events: (card: number) => number = () => 1): void {
    this.within(archiveFile, (archive) => {
      const indexed = archive.prepare(`INSERT OR REPLACE INTO ${FAKE_ARCHIVED_CARDS} (card_id, state, pr, events, archived_at) VALUES (?, ?, ?, ?, ?)`)
      for (const each of cards)
        indexed.run(each.card, each.state, each.pr, events(each.card), archivedAt)
    })
  }

  archiveClosedCards(db: DatabaseSync, archiveFile: string, standings: (db: DatabaseSync) => readonly FakeCardStanding[], nowMs: number, graceMs: number = FAKE_ARCHIVE_GRACE_MS): number {
    const before = new Date(nowMs - graceMs).toISOString()
    const ended = standings(db)
      .filter((standing): standing is FakeCardStanding & { state: string } => FAKE_ARCHIVED_STATES.includes(standing.state) && !standing.openPr && !standing.openWait)
      .filter(standing => this.quietSince(db, standing.card, before))
      .map(({ card, state, prs }) => ({ card, state, prs }))
    if (ended.length === 0)
      return 0
    const moving = this.movingEvents(db, ended)
    this.within(archiveFile, (archive) => {
      const copied = archive.prepare('INSERT OR IGNORE INTO events (id, ts, type, actor, card_id, pr, head, dedupe_key, payload, legacy) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      for (const row of moving)
        copied.run(row.id, row.ts, row.type, row.actor, row.card_id, row.pr, row.head, row.dedupe_key, row.payload, row.legacy)
    })
    this.index(archiveFile, ended.map(({ card, state, prs }) => ({ card, state, pr: prs.at(-1) ?? null })), new Date(nowMs).toISOString(), card => moving.filter(row => row.card_id === card).length)
    this.deleteFromLive(db, ended, moving)
    return ended.length
  }

  archivedCards(archiveFile: string): number[] {
    return this.within(archiveFile, archive => (archive.prepare(`SELECT card_id FROM ${FAKE_ARCHIVED_CARDS} ORDER BY card_id`).all() as { card_id: number }[]).map(row => Number(row.card_id)))
  }

  archivedInState(exists: (file: string) => boolean, archivePathOf: (busPath: string) => string): LaunchReads['archivedInState'] {
    return (db, state) => {
      const { file } = db.prepare(`SELECT file FROM pragma_database_list WHERE name = 'main'`).get() as { file: string }
      const archiveFile = archivePathOf(file)
      if (file === '' || !exists(archiveFile))
        return []
      const archived = this.within(archiveFile, archive => archive.prepare(`SELECT card_id, state, archived_at FROM ${FAKE_ARCHIVED_CARDS} ORDER BY card_id`).all() as { card_id: number, state: string, archived_at: string }[])
      return archived.filter(card => (state === undefined || card.state === state) && !this.revivedSince(db, card.card_id, card.archived_at)).map(card => card.card_id)
    }
  }

  archivedCardOf(exists: (file: string) => boolean, archivePathOf: (busPath: string) => string): WindowRequestBus['archivedCardOf'] {
    return (db, cardId) => {
      const { file } = db.prepare(`SELECT file FROM pragma_database_list WHERE name = 'main'`).get() as { file: string }
      const archiveFile = archivePathOf(file)
      if (file === '' || !exists(archiveFile))
        return null
      return this.within(archiveFile, (archive) => {
        const card = archive.prepare(`SELECT state, pr FROM ${FAKE_ARCHIVED_CARDS} WHERE card_id = ?`).get(cardId) as { state: string, pr: number | null } | undefined
        if (card === undefined)
          return null
        const rows = archive.prepare('SELECT * FROM events ORDER BY id').all() as unknown as ArchivedEventRow[]
        const prs = new Set([card.pr, ...rows.filter(row => row.card_id === cardId).map(row => row.pr)].filter(pr => pr !== null))
        const own = rows.filter(row => row.card_id === cardId || (row.card_id === null && row.pr !== null && prs.has(row.pr)))
        return { state: card.state, events: own.map(row => ({ ...row, ts: row.ts ?? '', legacy: row.legacy === 1, data: dataOf(row.payload) })) }
      })
    }
  }

  private revivedSince(db: DatabaseSync, card: number, archivedAt: string): boolean {
    const admissions = db.prepare(`SELECT ts, payload FROM events WHERE type = ? AND legacy = 0 AND card_id = ?`).all(CARD_ADMITTED, card) as { ts: string, payload: string }[]
    return admissions.some(row => row.ts >= archivedAt && dataOf(row.payload)?.source === REVIVED)
  }

  private within<T>(archiveFile: string, work: (archive: DatabaseSync) => T): T {
    const archive = new this.Database(archiveFile)
    try {
      archive.exec(ARCHIVE_STORE_SCHEMA)
      return work(archive)
    }
    finally {
      archive.close()
    }
  }

  private quietSince(db: DatabaseSync, card: number, before: string): boolean {
    const { last } = db.prepare('SELECT max(ts) AS last FROM events WHERE card_id = ?').get(card) as { last: string | null }
    const live = db.prepare(`SELECT 1 FROM tasks WHERE card_id = ? AND state IN (${FAKE_LIVE_TASK_STATES.map(() => '?').join(', ')})`).get(card, ...FAKE_LIVE_TASK_STATES)
    return (last === null || last <= before) && live === undefined
  }

  private movingEvents(db: DatabaseSync, ended: readonly EndedCard[]): ArchivedEventRow[] {
    const cards = ended.map(each => each.card)
    const prs = ended.flatMap(each => each.prs)
    const kept = new Set(FAKE_KEPT_LIVE_TYPES)
    const rows = db.prepare('SELECT id, ts, type, actor, card_id, pr, head, dedupe_key, payload, legacy FROM events WHERE legacy = 0 ORDER BY id').all() as unknown as ArchivedEventRow[]
    return rows.filter(row => !kept.has(row.type) && (cards.includes(row.card_id ?? -1) || (row.card_id === null && prs.includes(row.pr ?? -1))))
  }

  private deleteFromLive(db: DatabaseSync, ended: readonly EndedCard[], moving: readonly ArchivedEventRow[]): void {
    const cards = ended.map(each => each.card)
    for (const table of FAKE_CARD_TABLES)
      db.prepare(`DELETE FROM ${table} WHERE card_id IN (${cards.map(() => '?').join(', ')})`).run(...cards)
    const held = new Set((db.prepare(EVENTS_HELD_BY_A_ROW).all() as { tbl: string, col: string }[])
      .flatMap(({ tbl, col }) => (db.prepare(`SELECT "${col}" AS id FROM main."${tbl}"`).all() as { id: number }[]).map(row => Number(row.id))))
    const leaving = moving.map(row => row.id).filter(id => !held.has(id))
    const guard = db.prepare(`SELECT sql FROM main.sqlite_master WHERE type = 'trigger' AND name = 'events_no_delete'`).get() as { sql: string } | undefined
    if (guard !== undefined)
      db.exec('DROP TRIGGER main.events_no_delete')
    const gone = db.prepare('DELETE FROM events WHERE id = ?')
    for (const id of leaving)
      gone.run(id)
    if (guard !== undefined)
      db.exec(guard.sql)
  }
}
