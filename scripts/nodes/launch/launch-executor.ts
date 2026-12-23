import type { DatabaseSync } from 'node:sqlite'
import type { BusAfterFailure, BusCardTransitions, BusContract, BusEventDraft, BusEventRow, BusEventsQuery, BusFailure, BusLease } from '../../core/bus-contract.js'
import type { DependencySources } from '../../core/card-automaton.js'
import type { HoldReads } from '../../core/card-hold.js'
import type { ByCard, CardBusTask, CardBusTaskFilter, CardEventReads, EitherJournal } from '../../core/card-reads.js'
import type { EventType, PayloadKey } from '../../core/events.js'
import type { OwnerWaitNeed, WaitLift } from '../../core/stored-event.js'
import type { BusEvent } from '../../ports/bus-shapes.js'
import type { DiskReader } from '../../ports/disk.js'
import type { Isolation, IsolationReader } from '../../ports/isolation.js'
import type { SessionInput } from '../../ports/prompt-store.js'
import type { TreeOrigin } from '../../ports/worktree.js'
import type { CardEventReader } from '../../supervisor/readmission.js'
import type { Contour, TreeReader } from './launch-candidates.js'
import { existsSync } from 'node:fs'
import process from 'node:process'
import { launchStartKey, launchStartLease } from '../../core/card-automaton.js'
import { cardBodyText, cardOfBranch } from '../../core/card-bodies.js'
import { messageOf } from '../../core/errors.js'
import { BOARD_ALARM, CARD_ADMITTED, CARD_STARTED, CARD_STOPPED, POLICY_DENIED } from '../../core/events.js'
import { DISK_LOW, diskLowDetail, statfsReader } from '../../ports/disk.js'
import { NO_ISOLATION } from '../../ports/isolation.js'
import { storedInput } from '../../ports/prompt-store.js'
import { fencedSessionEnd } from './fenced-session.js'
import { launchableCard } from './launch-candidates.js'
import { SANDBOX_UNMET } from './sandbox-contract.js'

export const HELD_TREE_CHANGED = 'held_tree_changed'
export const LAUNCH_KIND = 'launch'

export type LaunchQueue = typeof LAUNCH_KIND

export type Lease = BusLease<LaunchQueue>

export function launchLeaseOf(held: BusLease): Lease {
  return { ...held, queue: LAUNCH_KIND }
}

export interface QueuedLaunch {
  queue: LaunchQueue
  cardId: number
  generation: string
}

export interface LaunchEventsQuery extends Omit<BusEventsQuery, 'legacy'> {
  head?: string
  since?: number
  keys?: readonly string[]
  withCard?: boolean
  legacy?: boolean | EitherJournal
}

export interface LaunchTask extends CardBusTask {
  id: number
}

export interface LaneAssignment {
  id: number
  lane: unknown
  reason: unknown
  after: string | null
}

export interface LaunchSliceRow<K extends string> {
  id: number
  card: number | null
  fields: { readonly [P in K]?: unknown }
}

export interface LaunchSlices {
  where: (filter: { card?: number | 'any', from?: number }) => LaunchSlices
  slice: <T extends EventType, K extends PayloadKey<T>>(type: T, fields: readonly K[], take?: 'all' | 'last' | 'last-per-card') => LaunchSliceRow<K>[]
}

export interface CursorFoldOf<S> {
  cursorOf: (db: DatabaseSync) => number
  of: (db: DatabaseSync) => S
}

export interface CursorFoldParts<S> {
  start: () => S
  advance: (db: DatabaseSync, state: S, after: number, through: number) => void
}

export interface LaunchReads extends BusContract {
  BY_CARD: ByCard
  EITHER_JOURNAL: EitherJournal
  CursorFold: new <S>(projection: CursorFoldParts<S>) => CursorFoldOf<S>
  events: (db: DatabaseSync, query?: LaunchEventsQuery) => BusEventRow[]
  latest: (db: DatabaseSync, query: LaunchEventsQuery) => BusEventRow | null
  lastPer: (db: DatabaseSync, key: ByCard, query: LaunchEventsQuery) => BusEventRow[]
  slicesOf: (db: DatabaseSync) => LaunchSlices
  cardReads: (db: DatabaseSync) => CardEventReads & Pick<HoldReads, 'events' | 'tasksOfCard' | 'tasksOfQueue'>
  tasksOfCard: (db: DatabaseSync, cardId: number, filter?: CardBusTaskFilter) => LaunchTask[]
  tasksOfQueue: (db: DatabaseSync, queue: string) => LaunchTask[]
  allTasks: (db: DatabaseSync) => LaunchTask[]
  currentLane: (db: DatabaseSync, cardId: number) => string | null
  latestAssignment: (db: DatabaseSync, cardId: number) => LaneAssignment | undefined
  archivedInState: (db: DatabaseSync, state?: 'merged' | 'closed' | 'dropped') => number[]
  legacyHistory: DependencySources['journal']
}

export interface ProcessIdentity {
  pid: number
  pgid: number
  lstart: string
}

export type IdentityReader = (pid: number) => ProcessIdentity | null

export interface ChildRun {
  actor: string
  taskKey: string
  kind: string
  tree: string | null
}

export interface ChildJournal {
  started: (run: ChildRun, pid: number) => boolean
  ended: (run: ChildRun, pid: number, exit: number | null, signal: string | null) => boolean
}

interface HandedInstance {
  instance: string
  generation: string
}

export interface LaunchWaitAsk {
  need: OwnerWaitNeed
  text: string
  lift?: WaitLift
  command?: string
  card?: number
  decision?: string
  question?: object
}

export interface LaunchBus extends LaunchReads {
  LEASED: string
  COMPLETED: string
  STOPPED: string
  STALE_ADMISSION: 'stale_admission'
  LAUNCH_STOP_WITH_NO_PULL_REQUEST: string
  MACHINE_OVERLOADED: string
  StaleLease: new (why: string) => Error
  ChildLog: new (write: <T>(write: (db: DatabaseSync) => T) => T, identity: IdentityReader, clock?: () => Date, env?: NodeJS.ProcessEnv) => ChildJournal
  openExisting: (busPath: string) => DatabaseSync
  inTransaction: <T>(db: DatabaseSync, work: () => T) => T
  assertHeld: (db: DatabaseSync, lease: Lease) => void
  completeTask: (db: DatabaseSync, cards: BusCardTransitions, ts: string, lease: Lease, outcome: BusEventDraft[], stillDue?: (db: DatabaseSync) => void) => void
  failTask: (db: DatabaseSync, cards: BusCardTransitions, ts: string, lease: Lease, failure: BusFailure, silentMs: number, context?: BusEventDraft[]) => BusAfterFailure
  releaseTask: (db: DatabaseSync, cards: BusCardTransitions, ts: string, lease: Lease, reason: string, context?: BusEventDraft[]) => void
  generationOfKey: (key: string, task: { queue: LaunchQueue, cardId: number, pr?: number, head?: string }) => string | undefined
  replacingAdmission: (db: DatabaseSync, cardId: number, generation: string | undefined) => string | null
  appendTask: (db: DatabaseSync, event: BusEventDraft) => boolean
  appendedAndReduced: (db: DatabaseSync, event: BusEventDraft) => boolean
  instanceOf: (env: NodeJS.ProcessEnv) => HandedInstance
  recordChildStarted: (db: DatabaseSync, ts: string, actor: string, child: HandedInstance & ProcessIdentity & { mode: 'child', kind: string, taskKey: string, tree: string | null }) => boolean
  recordChildEnded: (db: DatabaseSync, ts: string, actor: string, ended: { instance: string, pid: number, taskKey: string, exit: number | null, signal: string | null }) => boolean
  ownerWait: (db: DatabaseSync, ts: string, actor: string, ask: LaunchWaitAsk) => string
  machineOverloadedLine: (cardId: number, question: string, gate: string) => string
  timeoutUnderLoadOutside: (question: string, outsideTouches: (paths: readonly string[]) => readonly string[], gate: string) => boolean
}

export type LaunchTechnicalReason = 'card_not_queued' | 'card_unreadable' | 'start_failed' | 'not_detached' | 'ladder_running' | 'ladder_fault' | typeof HELD_TREE_CHANGED | LaunchBus['STALE_ADMISSION'] | typeof DISK_LOW | typeof NO_ISOLATION | typeof SANDBOX_UNMET

export interface LaunchDenial {
  kind: 'technical'
  reason: LaunchTechnicalReason
  detail: string
  paths?: string[]
}

export interface LaunchedCard {
  session: string
  worktree: string
  branch: string
  base: string
  pid: number
  pgid: number
  step?: string
  input?: SessionInput
}

export interface StartedCard extends LaunchedCard {
  contour: Contour
}

export type CardStart = { kind: 'started', card: LaunchedCard } | { kind: 'refused', denial: LaunchDenial }

export interface HeldTree {
  worktree: string
  base: string | null
}

export type ChildExit = (exit: number | null, signal: NodeJS.Signals | null) => void

export interface QueuedCard {
  cardId: number
  lane: string | null
  continueIn?: HeldTree
}

export interface CardStarter {
  start: (card: QueuedCard, ended?: ChildExit) => CardStart
  stop: (card: StartedCard) => void
  identify?: IdentityReader
}

export type LaunchOutcome
  = | { kind: 'started', taskKey: string, card: StartedCard }
    | { kind: 'denied', taskKey: string, denial: LaunchDenial, next: BusAfterFailure }
    | { kind: 'fenced', taskKey: string }

export interface LaunchParts {
  bus: LaunchBus
  db: DatabaseSync
  cards: BusCardTransitions
  starter: CardStarter
  ladder?: CardStarter
  clock: () => Date
  silentMs: number
  disk?: DiskReader
  isolation: IsolationReader
  prompts?: string
  treeLive?: TreeReader
  treeOrigin?: (worktree: string) => TreeOrigin | null
  identity?: IdentityReader
  log?: (line: string) => void
}

const WITHDRAW_REASONS: ReadonlySet<LaunchTechnicalReason> = new Set(['card_not_queued', HELD_TREE_CHANGED, SANDBOX_UNMET])

export const LAUNCH_REFUSAL_LIFTS_ITSELF: Readonly<Record<LaunchTechnicalReason, boolean>> = {
  held_tree_changed: false,
  sandbox_unmet: false,
  card_not_queued: true,
  card_unreadable: true,
  start_failed: true,
  not_detached: true,
  ladder_running: true,
  ladder_fault: true,
  stale_admission: true,
  disk_low: true,
  no_isolation: true,
}

function staleAdmissionDetail(bus: LaunchBus, db: DatabaseSync, lease: Lease): string | null {
  const current = bus.replacingAdmission(db, lease.cardId, bus.generationOfKey(lease.taskKey, { queue: LAUNCH_KIND, cardId: lease.cardId }))
  return current === null ? null : `task ${lease.taskKey} is of an admission that ${CARD_ADMITTED} ${current} of card #${lease.cardId} replaced`
}

function heldTreeStart(bus: LaunchBus, db: DatabaseSync, cardId: number): { worktree: string, base: unknown, branch: unknown } | undefined {
  const start = bus.events(db, { card: cardId, types: [CARD_STARTED], newestFirst: true }).map(row => row.data ?? {}).find(data => typeof data.worktree === 'string')
  return start === undefined ? undefined : { worktree: String(start.worktree), base: start.base, branch: start.branch }
}

function heldOnAnotherBranch(db: DatabaseSync, cardId: number, heldBranch: unknown): boolean {
  return typeof heldBranch === 'string' && cardBodyText(db, cardId) !== null && cardOfBranch(db, heldBranch) !== cardId
}

const RELEASE_REASONS: ReadonlySet<LaunchTechnicalReason> = new Set([DISK_LOW, NO_ISOLATION])

export function cardEventReader(bus: LaunchReads, db: DatabaseSync): CardEventReader {
  return { events: query => bus.events(db, query) }
}

export function technical(reason: LaunchTechnicalReason, detail: string): LaunchDenial {
  return { kind: 'technical', reason, detail }
}

export const CONTINUED_CHILD = 'continued'

export interface RecordedContinuer {
  continueFrom: (card: QueuedCard, from: StartedCard, ended?: ChildExit) => CardStart
  identify?: IdentityReader
}

export function continuedAndRecorded(bus: LaunchBus, db: DatabaseSync, actor: string, startKey: string, continuer: RecordedContinuer, queued: QueuedCard, from: StartedCard): CardStart {
  const children = new bus.ChildLog(write => write(db), pid => continuer.identify?.(pid) ?? null, () => new Date(), process.env)
  const run: ChildRun = { actor, taskKey: `${CONTINUED_CHILD}:${startKey}`, kind: LAUNCH_KIND, tree: from.worktree }
  const recorded: { pid: number | null } = { pid: null }
  const begun = continuer.continueFrom(queued, from, (exit, signal) => {
    if (recorded.pid !== null)
      children.ended(run, recorded.pid, exit, signal)
  })
  if (begun.kind === 'started' && children.started({ ...run, tree: begun.card.worktree }, begun.card.pid))
    recorded.pid = begun.card.pid
  return begun
}

export class LaunchExecutor {
  private readonly disk: DiskReader

  constructor(private readonly parts: LaunchParts) {
    this.disk = parts.disk ?? statfsReader()
  }

  private ts(): string {
    return this.parts.clock().toISOString()
  }

  launch(held: BusLease): LaunchOutcome {
    const lease = launchLeaseOf(held)
    const { bus } = this.parts
    const begun: { card: StartedCard | null } = { card: null }
    try {
      bus.assertHeld(this.parts.db, lease)
      const launchable = launchableCard(bus, this.parts.db, lease.cardId)
      if (launchable === null)
        return this.denied(lease, technical('card_not_queued', `card #${lease.cardId} is no longer queued`))
      const stale = staleAdmissionDetail(bus, this.parts.db, lease)
      if (stale !== null)
        return this.denied(lease, technical(bus.STALE_ADMISSION, stale))
      const diskLow = diskLowDetail(this.disk)
      if (diskLow !== null)
        return this.denied(lease, technical(DISK_LOW, `card #${lease.cardId} is not started: ${diskLow}`))
      const isolation = this.parts.isolation()
      if (isolation.level === 'none')
        return this.denied(lease, technical(NO_ISOLATION, `card #${lease.cardId} is not started: ${isolation.why}`))
      const starter = this.starterOf(launchable.contour)
      const child: { recorded: number | null } = { recorded: null }
      const ended: ChildExit = (exit, signal) => {
        if (child.recorded !== null)
          this.childEnded(lease, child.recorded, exit, signal)
      }
      const start = starter.start({ cardId: lease.cardId, lane: launchable.lane, ...this.heldTreeOf(lease.cardId, launchable.contour) }, ended)
      if (start.kind === 'refused')
        return this.denied(lease, start.denial)
      const card: StartedCard = { ...start.card, contour: launchable.contour }
      if (card.pgid !== card.pid) {
        starter.stop(card)
        return this.denied(lease, technical('not_detached', `card #${lease.cardId} runs as pid ${card.pid} in process group ${card.pgid}, not as its own group leader; it was stopped`))
      }
      begun.card = card
      const outcome = this.started(lease, card, starter, isolation)
      child.recorded = this.childStarted(lease, card, starter) ? card.pid : null
      return outcome
    }
    catch (error) {
      if (!(error instanceof bus.StaleLease))
        throw error
      if (begun.card !== null)
        this.endRecordedSession(lease, begun.card)
      return { kind: 'fenced', taskKey: lease.taskKey }
    }
  }

  private endRecordedSession(lease: Lease, stopped: StartedCard): void {
    this.parts.bus.inTransaction(this.parts.db, () => {
      const launch = { ts: this.ts(), actor: lease.actor, cardId: lease.cardId, taskKey: lease.taskKey }
      for (const event of fencedSessionEnd(cardEventReader(this.parts.bus, this.parts.db), launch, stopped))
        this.parts.cards.appendedOnCard(this.parts.db, event)
    })
  }

  private heldTreeOf(cardId: number, contour: Contour): { continueIn?: HeldTree } {
    if (contour !== 'cheap')
      return {}
    const row = heldTreeStart(this.parts.bus, this.parts.db, cardId)
    if (row === undefined || !(this.parts.treeLive ?? existsSync)(row.worktree) || heldOnAnotherBranch(this.parts.db, cardId, row.branch))
      return {}
    return { continueIn: { worktree: row.worktree, base: typeof row.base === 'string' ? row.base : null } }
  }

  private starterOf(contour: Contour): CardStarter {
    if (contour === 'cheap')
      return this.parts.starter
    return this.parts.ladder ?? { start: () => ({ kind: 'refused', denial: technical('start_failed', 'no ladder starter is wired into this launch node') }), stop: () => {} }
  }

  private started(lease: Lease, card: StartedCard, starter: CardStarter, isolation: Exclude<Isolation, { level: 'none' }>): LaunchOutcome {
    const { bus } = this.parts
    const { input, ...started } = card
    const treeOrigin = this.parts.treeOrigin?.(card.worktree) ?? null
    const payload = { ...started, ...(treeOrigin === null ? {} : { tree_origin: treeOrigin }), isolation: isolation.level, isolationGaps: isolation.gaps, ...storedInput(this.parts.prompts, input), ...launchStartLease(lease.leaseGen) }
    const event: BusEvent = { ts: this.ts(), type: CARD_STARTED, actor: lease.actor, cardId: lease.cardId, pr: null, head: null, dedupeKey: launchStartKey(lease.taskKey, lease.leaseGen), payload, legacy: false }
    try {
      bus.completeTask(this.parts.db, this.parts.cards, this.ts(), lease, [event], (db) => {
        if (launchableCard(bus, db, lease.cardId) === null || staleAdmissionDetail(bus, db, lease) !== null)
          throw new bus.StaleLease(`task ${lease.taskKey} is no longer due`)
      })
    }
    catch (error) {
      starter.stop(card)
      throw error
    }
    return { kind: 'started', taskKey: lease.taskKey, card }
  }

  private childStarted(lease: Lease, card: StartedCard, starter: CardStarter): boolean {
    try {
      const identify = this.parts.identity ?? starter.identify
      const identity = identify === undefined ? null : identify(card.pid)
      if (identity === null) {
        this.parts.log?.(`${lease.taskKey}: session ${card.session} (pid ${card.pid}) has no identity in the process table, so its start was not recorded`)
        return false
      }
      return this.parts.bus.recordChildStarted(this.parts.db, this.ts(), lease.actor, { mode: 'child', ...this.parts.bus.instanceOf(process.env), ...identity, kind: LAUNCH_KIND, taskKey: lease.taskKey, tree: card.worktree })
    }
    catch (error) {
      this.parts.log?.(`${lease.taskKey}: the start of session ${card.session} (pid ${card.pid}) was not recorded: ${messageOf(error)}`)
      return false
    }
  }

  private childEnded(lease: Lease, pid: number, exit: number | null, signal: NodeJS.Signals | null): void {
    try {
      this.parts.bus.recordChildEnded(this.parts.db, this.ts(), lease.actor, { instance: this.parts.bus.instanceOf(process.env).instance, pid, taskKey: lease.taskKey, exit, signal })
    }
    catch (error) {
      this.parts.log?.(`${lease.taskKey}: the end of pid ${pid} was not recorded: ${messageOf(error)}`)
    }
  }

  private denied(lease: Lease, denial: LaunchDenial): LaunchOutcome {
    const ts = this.ts()
    const event: BusEvent = { ts, type: POLICY_DENIED, actor: 'policy', cardId: lease.cardId, pr: null, head: null, dedupeKey: `${POLICY_DENIED}:${lease.taskKey}:${lease.leaseGen}`, payload: { command: 'launch', ...denial }, legacy: false }
    if (RELEASE_REASONS.has(denial.reason)) {
      this.parts.bus.releaseTask(this.parts.db, this.parts.cards, ts, lease, denial.reason, [event])
      return { kind: 'denied', taskKey: lease.taskKey, denial, next: 'queued' }
    }
    const paths = denial.paths ?? []
    const stopped: BusEvent[] = LAUNCH_REFUSAL_LIFTS_ITSELF[denial.reason]
      ? []
      : [
          { ts, type: CARD_STOPPED, actor: lease.actor, cardId: lease.cardId, pr: null, head: null, dedupeKey: `${CARD_STOPPED}:${denial.reason}:${lease.taskKey}`, payload: { reason: 'fault', detail: `${denial.reason}: ${denial.detail}`, paths }, legacy: false },
          { ts, type: BOARD_ALARM, actor: lease.actor, cardId: lease.cardId, pr: null, head: null, dedupeKey: `${BOARD_ALARM}:${denial.reason}:${lease.taskKey}`, payload: { task_key: lease.taskKey, reason: denial.reason, detail: denial.detail, paths }, legacy: false },
        ]
    const withdraw = WITHDRAW_REASONS.has(denial.reason) || denial.reason === this.parts.bus.STALE_ADMISSION
    const next = this.parts.bus.failTask(this.parts.db, this.parts.cards, ts, lease, { reason: denial.reason, withdraw }, this.parts.silentMs, [event, ...stopped])
    return { kind: 'denied', taskKey: lease.taskKey, denial, next }
  }
}
