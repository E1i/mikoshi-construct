import type { DatabaseSync } from 'node:sqlite'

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
  text: string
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

export interface BusWait {
  reason: string
  until: string
}

export type BusQueued = 'queued'

export type BusAfterFailure = BusQueued | 'withdrawn' | 'stopped' | 'superseded'

export type BusNeedsUpdate = 'needs_update'

export type BusQuestionOpen = 'owner_question_open'

export interface BusOwnerAsk {
  need: 'command' | 'merge'
  text: string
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
  waitTask: (db: DatabaseSync, cards: BusCardTransitions, ts: string, lease: BusLease<Q>, wait: BusWait, context?: BusEventDraft[]) => BusQueued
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
