import type { DatabaseSync } from 'node:sqlite'
import type { Question } from './question.js'

export interface BusStoredEvent {
  id: number
  ts: string
  type: string
  card_id: number | null
  pr: number | null
  head: string | null
  dedupe_key: string
  payload: string
}

export type BusFold = (db: DatabaseSync, event: BusStoredEvent) => void

export interface BusEventDraft {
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

export interface BusEventsQuery {
  types?: readonly string[]
  card?: number
  pr?: number | null
  before?: number
  ids?: readonly number[]
  legacy?: boolean
  newestFirst?: boolean
  limit?: number
}

export type BusEventData = Record<string, unknown>

export interface BusEventRow extends BusStoredEvent {
  actor: string | null
  legacy: boolean
  data: BusEventData | null
}

export interface BusTaskRow {
  task_key: string
  state: string
  lease_gen: number
}

export interface BusStoredTask extends BusTaskRow {
  id: number
  queue: string
  card_id: number
  pr: number | null
  head: string | null
  lease_until: string | null
  failures: number
  event_id: number
}

export const EITHER_JOURNAL = 'either'

export type BusJournal = boolean | typeof EITHER_JOURNAL

export interface BusEventsWhere extends Omit<BusEventsQuery, 'legacy'> {
  head?: string
  task?: string
  since?: number
  keys?: readonly string[]
  actorPrefix?: string
  mentions?: string
  valid?: boolean
  present?: readonly string[]
  legacy?: BusJournal
  withCard?: boolean
  withPr?: boolean
  from?: string
}

export type BusEventsOf = (db: DatabaseSync, query?: BusEventsWhere) => BusEventRow[]

export type BusQueueName = 'review' | 'update' | 'merge' | 'answer' | 'launch' | 'restart' | 'close' | 'witness' | 'quality' | 'vitest'

export interface BusReviewInput {
  prBody: string
  cardBody: string | null
}

export interface BusTaskIdentity {
  queue: BusQueueName
  cardId: number
  pr?: number
  head?: string
  generation?: string
  input?: BusReviewInput
}

export interface BusQueuedTask extends BusTaskIdentity {
  stop?: number
  cardBody?: string
  base?: string
  prBody?: string
  action?: string
  decision?: number
}

export interface BusQueueRow {
  task_key: string
  queue: BusQueueName
  card_id: number
  pr: number | null
  head: string | null
}

export interface BusRequeueRow extends BusQueueRow {
  failure: number
  cause?: string
  fault?: boolean
}

export interface BusQueueSource {
  queue?: BusQueueName
  enqueue?: (db: DatabaseSync, ts: string) => BusQueuedTask[]
  requeue?: (db: DatabaseSync, ts: string) => BusRequeueRow[]
  settle?: (db: DatabaseSync, ts: string) => void
}

export interface BusDerived {
  queued: string[]
  superseded: string[]
}

export type BusMayRequeue = (db: DatabaseSync, ts: string, task: { queue: BusQueueName, pr: number | null, head: string | null }) => boolean

export interface BusBoundDecision {
  decisionId: number
  cards: readonly number[]
}

export interface BusCandidatePr {
  pr: number
  card_id: number | null
  base: string | null
  head: string | null
  state: string | null
  mergeable: string | null
  ci: string | null
  verdict_on_head: string | null
  draft: number | null
  body_sha: string | null
}

export interface BusCandidate {
  pr: number | null
  card_id: number
  head: string | null
  verdict_on_head?: string | null
  action?: string
  stop?: number | null
  body_sha?: string | null
  card_body?: unknown
  witness_base?: string | null
  text?: unknown
}

export interface BusCandidateRules {
  prs: (db: DatabaseSync) => readonly BusCandidatePr[]
  mayRequeue: BusMayRequeue
  decisionsAt: (db: DatabaseSync, ts: string) => readonly BusBoundDecision[]
  mergeDecided: (db: DatabaseSync, ts: string, pr: number | null, head: string | null) => number | null
  outOfRounds: (db: DatabaseSync, queue: BusQueueName, pr: number | null) => boolean
  reviewedUnderTheCardDecision: (db: DatabaseSync, ts: string) => (row: { card_id: number, pr: number | null }) => boolean
  mergedCards: (db: DatabaseSync) => readonly number[]
}

export type BusWaitLiftKind = 'new-head' | 'amend' | 'passed-on-head' | 'decision' | 'pr-merged' | 'dependency-merged' | 'card-merged' | 'touches-cover' | 'owner-answer'

export interface BusWaitLift {
  on: readonly BusWaitLiftKind[]
  head?: string
  card?: number
  paths?: readonly string[]
}

export interface BusWaitAsk {
  need: 'decision' | 'merge' | 'command'
  question: Question
  lift?: BusWaitLift
  command?: string
  card?: number
  pr?: number
  request?: number
  decision?: string
}

export type BusOpenOwnerWait = (db: DatabaseSync, ts: string, actor: string, ask: BusWaitAsk) => string

export type BusInTransaction = <T>(db: DatabaseSync, work: () => T) => T

export interface BusReviewTaskRow extends BusQueueRow {
  state: string
  event_id: number
}

export interface BusProjection {
  table: string
  folds: Record<string, BusFold>
}

export interface BusCardVersion {
  current: number
  of: (payload: string | null) => number
}

export interface BusLease<Q extends string = string> {
  taskKey: string
  queue: Q
  cardId: number
  pr: number | null
  head: string | null
  leaseGen: number
  actor: string
}

export interface BusCardTransitions {
  appendedOnCard: (db: DatabaseSync, event: BusEventDraft) => boolean
}

export interface BusCarriedTree {
  path: string
  head: string
  localCommits: string[]
  dirty: boolean
}

export interface BusFailure {
  reason: string
  withdraw: boolean
  tree?: BusCarriedTree
  behind?: boolean
}

export interface BusDelay {
  reason: string
  until: string
}

export type BusQueued = 'queued'

export type BusAfterFailure = BusQueued | 'withdrawn' | 'stopped' | 'superseded'

export type BusNeedsUpdate = 'needs_update'

export type BusQuestionOpen = 'owner_question_open'

export interface BusOwnerAsk {
  need: 'command' | 'merge'
  question: Question
  command?: string
  card?: number
  pr?: number
  decision?: string
}

export type WaitGround
  = | { kind: 'widen', paths: readonly string[] }
    | { kind: 'recomputed-table', file: string }

export type WindowDecisionOf = (ground: WaitGround) => string | null

export const WIDEN_DECIDED_BY_THE_WINDOW = 'D-441'
export const RECOMPUTED_TABLE_DECIDED_BY_THE_WINDOW = 'D-600'
export const SECURITY_INVARIANTS = 'architecture/security-invariants.md'
export const OWNER_EVEN_UNDER_A_DECISION = 'R1'
const UNSANDBOXED_COMMAND = 'unsandboxed_command'
const NO_PATCH_GROUND = /^GitHub gives no patch for (?<file>\S+), so whether it adds a command outside the sandbox is unknown/

export function ownersAuthorityUnder(riskLevelOf: (file: string) => string): (file: string) => boolean {
  return file => file === SECURITY_INVARIANTS || riskLevelOf(file) === OWNER_EVEN_UNDER_A_DECISION
}

export function windowDecisionOf(ground: WaitGround, ownersAuthorityOver: (file: string) => boolean): string | null {
  if (ground.kind === 'recomputed-table')
    return RECOMPUTED_TABLE_DECIDED_BY_THE_WINDOW
  return ground.paths.some(ownersAuthorityOver) ? null : WIDEN_DECIDED_BY_THE_WINDOW
}

export function unpatchedFileOf(rule: string, detail: string): string | null {
  return rule === UNSANDBOXED_COMMAND ? NO_PATCH_GROUND.exec(detail)?.groups?.file ?? null : null
}

export interface BusDecisionWait {
  id: string
  text: string
}

export interface BusTaskContract<Q extends string, T> {
  assertHeld: (db: DatabaseSync, lease: BusLease<Q>) => void
  completeTask: (db: DatabaseSync, cards: BusCardTransitions, ts: string, lease: BusLease<Q>, outcome: BusEventDraft[]) => void
  delayTask: (db: DatabaseSync, cards: BusCardTransitions, ts: string, lease: BusLease<Q>, wait: BusDelay, context?: BusEventDraft[]) => BusQueued
  failTask: (db: DatabaseSync, cards: BusCardTransitions, ts: string, lease: BusLease<Q>, failure: BusFailure, silentMs: number, context?: BusEventDraft[]) => BusAfterFailure
  releaseTask: (db: DatabaseSync, cards: BusCardTransitions, ts: string, lease: BusLease<Q>, reason: string, context?: BusEventDraft[]) => void
  isStaleLease: (error: unknown) => boolean
  keyOf: (task: T) => string
  openOwnerWait: (db: DatabaseSync, closedWaits: readonly string[], ts: string, actor: string, ask: BusOwnerAsk) => string
  openDecisionWaitsOfCard: (db: DatabaseSync, cardId: number) => BusDecisionWait[]
  reviewsInFlightOn: (db: DatabaseSync, pr: number | null, head: string | null) => string[]
  widenedOnTheAdmission: (db: DatabaseSync, cardId: number, admission: number) => string[]
  messageOf: (error: unknown) => string
  queueActor: string
  needsUpdate: BusNeedsUpdate
  questionOpen: BusQuestionOpen
}

export const RESTART_CUT = 'restart_cut'
export const HOLDER_DEAD = 'holder_dead'
export const WORKER_HUNG = 'worker_hung'
export const HOLDER_UNPROVEN = 'holder_unproven'
export const SUPERVISOR_RENEWS = 'worker:supervisor:executor-'
export const QUEUE_HELD = 'queue_held'

export type BusHeavyRun = Extract<BusQueueName, 'quality' | 'vitest'>

export type BusHolderProcess = { state: 'gone' } | { state: 'running', started: string } | { state: 'unreadable' }

export type BusProcessStartOf = (pid: number) => BusHolderProcess

export interface BusHolderReading {
  freed: string[]
  hung: string[]
  unproven: string[]
  renewed?: string[]
  returned?: string[]
}

export interface BusRetirement {
  node: string
  pids: readonly number[]
  sha: string
  from: string
}

export interface BusProcessIdentity {
  pid: number
  pgid: number
  lstart: string
}

export type BusIdentityReader = (pid: number) => BusProcessIdentity | null

export interface BusInstanceOf {
  instance: string
  generation: string
}

export interface BusWorkerIdentity extends BusInstanceOf {
  worker: string
  pid: number
  started: string
  pgid: number | null
  lstart: string
}

export type BusExecutorMode = 'child' | 'inline'

export interface BusChildStart extends BusInstanceOf, BusProcessIdentity {
  mode: BusExecutorMode
  kind: string
  taskKey: string
  tree: string | null
}

export interface BusSlice {
  id: number
  ts: string | null
  card: number | null
  pr: number | null
  head: string | null
  fields: Readonly<Record<string, unknown>>
}

export interface BusSliceWhere {
  card?: number | 'any'
  from?: number
  present?: readonly string[]
}

export interface BusSliceReader {
  where: (filter: BusSliceWhere) => BusSliceReader
  slice: (type: string, fields: readonly string[], take?: 'all' | 'last' | 'last-per-card') => BusSlice[]
}

export interface BusCardStart {
  card: number | null
  ts: string
}

export interface BusLeaseHolders {
  appendEvent: (db: DatabaseSync, event: BusEventDraft) => boolean
  openBus: (file: string) => DatabaseSync
  read: (db: DatabaseSync) => BusSliceReader
  matchingEvents: (db: DatabaseSync, pattern: readonly string[], after: number, through: number) => BusStoredEvent[]
  recordWorkerIdentity: (db: DatabaseSync, ts: string, identity: BusWorkerIdentity) => boolean
  executorModes: readonly BusExecutorMode[]
  cardsWithAState: (db: DatabaseSync) => ReadonlyMap<number, string>
  lastStartOfEachCard: (db: DatabaseSync, types: readonly string[]) => BusCardStart[]
  leasesHeldBy: (db: DatabaseSync, workerKinds: readonly string[]) => string[]
  expireLeasesHeldBy: (db: DatabaseSync, cards: BusCardTransitions, ts: string, workerKinds: readonly string[], silentMs: number) => string[]
  judgeHolders: (db: DatabaseSync, cards: BusCardTransitions, ts: string, startOf: BusProcessStartOf, silentMs: number) => BusHolderReading
  generationStartedAt: (db: DatabaseSync, generation: string) => string | null
  codeHandedSinceStart: (db: DatabaseSync, kind: string, holder: { worker: string, generation: string }) => boolean
  leasedBy: (db: DatabaseSync, actor: string) => string[]
  workerRetiring: (db: DatabaseSync, actor: string) => boolean
  retireHolders: (db: DatabaseSync, ts: string, retirement: BusRetirement) => string[]
  expireLeases: (db: DatabaseSync, cards: BusCardTransitions, ts: string, silentMs: number) => string[]
  leaseWhileFree: (db: DatabaseSync, ts: string, task: { queue: BusHeavyRun, cardId: number, generation: string }, actor: string, slots: number) => BusLease<BusQueueName> | null
  renewLease: (db: DatabaseSync, ts: string, lease: BusLease<BusQueueName>) => void
  completeTask: (db: DatabaseSync, cards: BusCardTransitions, ts: string, lease: BusLease<BusQueueName>, outcome: BusEventDraft[]) => void
  isStaleLease: (error: unknown) => boolean
  renewMs: number
  openReadOnly: (file: string) => DatabaseSync
  defaultBusPath: () => string
}

export type BusReduceScope = 'pending' | 'rebuild'

export interface BusReduceCount {
  applied: number
  rejected: number
}

export interface BusWatermarkRow {
  projection: string
  through_event_id: number
}

export interface BusSupervisorDb<P> extends Pick<BusLeaseHolders, 'appendEvent' | 'openBus' | 'openReadOnly' | 'defaultBusPath'> {
  inTransaction: BusInTransaction
  openExisting: (file: string) => DatabaseSync
  openOwnerWait: BusOpenOwnerWait
  ownerAnswerLift: BusWaitLift
  lastEventId: (db: DatabaseSync) => number
  lastIdOfEither: (db: DatabaseSync, types: readonly string[]) => number
  lastEventIdUnindexed: (db: DatabaseSync) => number
  eventRowsUnindexed: (db: DatabaseSync, throughId: number) => Iterable<Readonly<Record<string, unknown>>>
  duplicateKeyUnindexed: (db: DatabaseSync) => string | null
  watermarkRows: (db: DatabaseSync) => BusWatermarkRow[]
  eventsCountUnindexed: string
  reduce: (db: DatabaseSync, scope: BusReduceScope, projections: P) => BusReduceCount
  reducedThrough: (db: DatabaseSync) => number
  wakingEventsNotifier: (db: DatabaseSync, notify: (through: number) => void) => (through: number) => void
  writeEventsStamp: (busPath: string, through: number) => void
  isLocked: (error: unknown) => boolean
  lockedText: string
  reviewProcess: string
}

export interface BusContract {
  appendEvent: (db: DatabaseSync, event: BusEventDraft) => boolean
  events: (db: DatabaseSync, query?: BusEventsQuery) => BusEventRow[]
  latest: (db: DatabaseSync, query: BusEventsQuery) => BusEventRow | null
  byId: (db: DatabaseSync, id: number) => BusEventRow | null
  ofCard: (db: DatabaseSync, card: number, query?: Omit<BusEventsQuery, 'card'>) => BusEventRow[]
  perCard: (db: DatabaseSync, query?: Omit<BusEventsQuery, 'card'>) => Map<number, BusEventRow[]>
  tasksOfCard: (db: DatabaseSync, card: number, filter?: { queue?: string }) => BusTaskRow[]
  lastEventId: (db: DatabaseSync) => number
  watermarkOf: (db: DatabaseSync, table: string) => number
  markReduced: (db: DatabaseSync, table: string, through: number) => void
  reduceProjection: (db: DatabaseSync, projection: BusProjection) => void
  openReadOnly: (file: string) => DatabaseSync
  openWait: string
  cardVersion: BusCardVersion
}

export type ReadOnlyBusAccess = <T>(absent: T, read: (db: DatabaseSync) => T) => T

export interface BusCloseContract extends BusContract {
  eventsOf: BusEventsOf
  mergeRecordOf: (db: DatabaseSync, pr: number) => BusEventData | null
  mergeCommitOf: (db: DatabaseSync, pr: number) => string | null
  assertHeld: (db: DatabaseSync, lease: BusLease<BusQueueName>) => void
  completeTask: (db: DatabaseSync, cards: BusCardTransitions, ts: string, lease: BusLease<BusQueueName>, outcome: BusEventDraft[], stillDue?: (db: DatabaseSync) => void) => void
  failTask: (db: DatabaseSync, cards: BusCardTransitions, ts: string, lease: BusLease<BusQueueName>, failure: BusFailure, silentMs: number, context?: BusEventDraft[]) => BusAfterFailure
  isStaleLease: (error: unknown) => boolean
  leasedTasksOfCard: (db: DatabaseSync, card: number) => readonly { lease_until: string | null }[]
  treeLeft: string
  cardTreeRoots: (env: NodeJS.ProcessEnv, busPath: string, repo: string) => { homes: string[], perBus: string }
  open: (file: string) => DatabaseSync
  legacyHistory: (db: DatabaseSync) => Record<string, unknown>[]
  ghostLines: (busPath: string) => Record<string, unknown>[]
  readOnlyPortAt: (busPath: string) => ReadOnlyBusAccess
}
