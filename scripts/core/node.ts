import type { DatabaseSync } from 'node:sqlite'
import type { Understood } from './bus-version.js'
import type { BusEvent } from './db.js'
import type { EventsMark } from './every.js'
import type { Queue } from './identifiers.js'
import type { CardTransitions, HolderStart, Lease, LeaseOrder, PullHead } from './lease.js'
import type { QueuedTask } from './queue.js'
import type { StoredEvent } from './stored.js'
import { setImmediate as nextTurn } from 'node:timers/promises'
import { LIVE_FLAG, SWITCH_FLAG } from '../ports/bus-process-flags.js'
import { BUS_VERSION, BUS_VERSION_BEFORE_ADMISSION_CLOSURE, BUS_VERSION_BEFORE_ALARM_PATHS, BUS_VERSION_BEFORE_AMEND_REVIVE, BUS_VERSION_BEFORE_COMPLETED_PASS, BUS_VERSION_BEFORE_GATE_RUN, BUS_VERSION_BEFORE_GATE_TREE, BUS_VERSION_BEFORE_HOLD_LIFT, BUS_VERSION_BEFORE_LADDER_RUN, BUS_VERSION_BEFORE_MAIN_SETTLED, BUS_VERSION_BEFORE_MUTATION_RECORD, BUS_VERSION_BEFORE_QUESTION_RECORD, BUS_VERSION_BEFORE_THRESHOLD_SET, BUS_VERSION_BEFORE_UNCHECKED_MUTATION, BUS_VERSION_BEFORE_WAIT_LIFT, CARD_VERSION, CARD_VERSION_BEFORE_GRAMMAR_READERS, CARD_VERSION_BEFORE_HISTORY_LINE, CARD_VERSION_BEFORE_OWNER_WORDS_READER, CARD_VERSION_BEFORE_PLACEMENT_IMPORTS, CARD_VERSION_BEFORE_TOUCH_SCOPE, UNRECORDED_VERSION } from './bus-version.js'
import { openBus } from './db.js'
import { CARD_STOPPED, NODE_DETECTED, NODE_EQUIVALENCE } from './events/events.js'
import { readEventsStamp } from './every.js'
import { INLINE_QUEUES } from './executor-holds.js'
import { instanceOf, provenIdentity, prTree, recordChildEnded, recordChildStarted } from './handover.js'
import { RENEW_MS, StaleLease } from './lease.js'
import { exactAndPrefixes } from './node-readings.js'
import { keyOf } from './queue.js'
import { mustWait } from './task-must-wait.js'

export { GENERATION_VARIABLE, INSTANCE_VARIABLE, LIVE_FLAG, SWITCH_FLAG, UNHANDED } from '../ports/bus-process-flags.js'
export { aliveBy, instanceOf, leaseHandedOver, provenIdentity, recordChildEnded, recordChildStarted, recordWorkerIdentity, releaseUnstarted } from './handover.js'
export { cursorAt, eventsIn, matchingEvents, moveCursor, NODE_CURSORS, openCursor, stillStands } from './node-readings.js'
export const TREE_LEFT = 'tree_left'
export const LIVE_REVIEWER = 'worker:review:'
export const DRY_RUN_ACTOR = 'worker:review:dry-run'
export const WINDOW_ACTOR = 'worker:window:'
export const EXECUTOR_MODES = ['child', 'inline'] as const

export type NodeKind = Exclude<Queue, 'restart'>
export type EventPattern = readonly string[]
export type Unsubscribe = () => void
export type DetectionMode = 'shadow' | 'live'
export type Via = 'event' | 'tick'

export interface Scope {
  pr?: number
  cardId?: number
}

export interface IdleStep {
  kind: 'idle'
}

export interface NodeStep {
  kind: string
  taskKey?: string
}

export interface DelayStep {
  kind: 'waiting'
  taskKey: string
  reason: string
  until: string
}

interface DeniedStep {
  kind: 'denied'
  taskKey: string
  denial: { kind: string, reason?: string, rule?: string, detail: string }
  next: string
}

export interface NodeSnapshot {
  kind: NodeKind
  actor: string
  mode: DetectionMode
  slots: number
  cursor: number | null
  leased: string[]
  lastStep: NodeStep | null
  startedAt: string | null
}

export type CodeShaReader = () => string | null

export interface NodeCadence {
  checkMs: number
  tickMs: number
}

export interface NodeCapacity {
  queue: string
  slots: number
  completed_pass?: string
}

export type ProcessHeartbeat = (db: DatabaseSync, ts: string, process: string, capacity: NodeCapacity) => unknown

export type NodeSlots = (kind: NodeKind, env: NodeJS.ProcessEnv) => number

export type CardRefusal = (db: DatabaseSync, lease: Lease, understands: Understood) => string | null

export type ExecutorMode = typeof EXECUTOR_MODES[number]

export interface ProcessIdentity {
  pid: number
  pgid: number
  lstart: string
}

export type IdentityReader = (pid: number) => ProcessIdentity | null

export interface InstanceOf {
  instance: string
  generation: string
}

export interface WorkerIdentity extends InstanceOf {
  worker: string
  pid: number
  started: string
  pgid: number | null
  lstart: string
}

export interface ChildStart extends InstanceOf, ProcessIdentity {
  mode: ExecutorMode
  kind: string
  taskKey: string
  tree: string | null
}

export interface ChildEnd {
  instance: string
  pid: number
  taskKey: string
  exit: number | null
  signal: string | null
}

export interface NodeSupply {
  cadence: NodeCadence
  recordProcessHeartbeat: ProcessHeartbeat
  slotsOf: NodeSlots
  ownStart: () => HolderStart
  ownIdentity?: () => ProcessIdentity | null
  identityOf?: IdentityReader
  refuses: CardRefusal
  cards: CardTransitions
  pullRequests: (db: DatabaseSync) => readonly PullHead[]
}

export interface NodeContext {
  pause: (ms: number) => Promise<unknown>
  signal?: AbortSignal
  codeSha?: CodeShaReader
  supply?: NodeSupply
  eventsMark?: EventsMark
}

export interface NodeRepository {
  busVersion: () => number
  append: (event: BusEvent) => boolean
  inTransaction: <T>(work: () => T) => T
  lastEventId: () => number
  matchingEvents: (pattern: EventPattern, after: number, through: number) => StoredEvent[]
  openCursor: (kind: NodeKind) => number
  cursorAt: (kind: NodeKind) => number | null
  moveCursor: (kind: NodeKind, eventId: number) => void
  stillStands: (task: QueuedTask, actor: string, through: number) => boolean
  queueTask: (ts: string, task: QueuedTask) => boolean
  recordStart: (ts: string, identity: WorkerIdentity) => boolean
  beat: (supply: NodeSupply, ts: string, process: string, capacity: NodeCapacity) => void
  refusedForAHeldQueue: (ts: string, kind: NodeKind, starter: WorkerIdentity, identityOf: IdentityReader | undefined) => string | null
  refusedCard: (supply: NodeSupply, lease: Lease, understands: Understood) => string | null
  isRetiring: (actor: string) => boolean
  releaseUnstarted: (ts: string, actor: string) => void
  leasedBy: (actor: string) => string[]
  slotsHeldInHandover: (kind: NodeKind, slots: number, starter: WorkerIdentity, identityOf: IdentityReader | undefined) => number
  expireLeases: (supply: NodeSupply, ts: string, silentMs: number) => void
  drainOpen: (ts: string, kind: NodeKind, codeSha: string | null) => boolean
  leaseNext: (supply: NodeSupply, ts: string, kind: NodeKind, actor: string, order: LeaseOrder | undefined) => Lease | null
  renew: (ts: string, lease: Lease) => void
  wait: (supply: NodeSupply, ts: string, lease: Lease, wait: { reason: string, until: string }) => void
  withdraw: (supply: NodeSupply, ts: string, lease: Lease, reason: string, silentMs: number, context: BusEvent[]) => void
  recordChildStarted: (ts: string, actor: string, child: ChildStart) => boolean
  recordChildEnded: (ts: string, actor: string, ended: ChildEnd) => boolean
}

export type ComposedNodeSupply = NodeSupply & { repositoryOf: (db: DatabaseSync) => NodeRepository }

export type ComposedNodeContext = NodeContext & { codeSha: CodeShaReader, supply: ComposedNodeSupply }

export interface NodeParts {
  repository: NodeRepository
  clock: () => Date
  session: string
  mode: DetectionMode
  env: NodeJS.ProcessEnv
  silentMs: number
  self?: HolderStart
  supply?: NodeSupply
}

export interface Equivalence {
  same: string[]
  only_node: string[]
  only_derive: string[]
}

export type ScopeOf = (event: StoredEvent) => Scope | undefined

interface Subscription {
  pattern: EventPattern
  scopeOf: ScopeOf
}

interface ScopedEvent {
  id: number
  scope: Scope | undefined
}

interface Detection {
  task: QueuedTask
  eventId: number
}

export class SecondSubscription extends Error {}

export class NodeUnsupplied extends Error {}

export class NodeRefused extends Error {}

export class ForeignVersion extends NodeRefused {}

export class QueueHeld extends NodeRefused {}

const FOREIGN_CARD = 'foreign-card-version'

const FOREIGN_CARD_STOP = 'fault'

export interface NodeDeclaration {
  kind: NodeKind
  on: EventPattern
  understands: Understood
}

export type VersionedRecord = keyof Understood

export const UNDERSTOOD_NOW: Understood = { bus: [UNRECORDED_VERSION, BUS_VERSION_BEFORE_LADDER_RUN, BUS_VERSION_BEFORE_GATE_RUN, BUS_VERSION_BEFORE_THRESHOLD_SET, BUS_VERSION_BEFORE_WAIT_LIFT, BUS_VERSION_BEFORE_HOLD_LIFT, BUS_VERSION_BEFORE_GATE_TREE, BUS_VERSION_BEFORE_ADMISSION_CLOSURE, BUS_VERSION_BEFORE_AMEND_REVIVE, BUS_VERSION_BEFORE_ALARM_PATHS, BUS_VERSION_BEFORE_QUESTION_RECORD, BUS_VERSION_BEFORE_MUTATION_RECORD, BUS_VERSION_BEFORE_UNCHECKED_MUTATION, BUS_VERSION_BEFORE_COMPLETED_PASS, BUS_VERSION_BEFORE_MAIN_SETTLED, BUS_VERSION], card: [CARD_VERSION_BEFORE_TOUCH_SCOPE, CARD_VERSION_BEFORE_PLACEMENT_IMPORTS, CARD_VERSION_BEFORE_GRAMMAR_READERS, CARD_VERSION_BEFORE_HISTORY_LINE, CARD_VERSION_BEFORE_OWNER_WORDS_READER, CARD_VERSION] }

export function foreignVersion(understands: Understood, record: VersionedRecord, version: number, whose: string): string | null {
  if (understands[record].includes(version))
    return null
  return `${whose} carries ${record} version ${version}, and this node understands ${record} versions ${understands[record].join(', ')}; it takes no work from it`
}

const IDLE: IdleStep = { kind: 'idle' }

export interface ChildRun {
  actor: string
  taskKey: string
  kind: string
  tree: string | null
}

export function busWriteAt(busPath: string): <T>(write: (db: DatabaseSync) => T) => T {
  return (write) => {
    const db = openBus(busPath)
    try {
      return write(db)
    }
    finally {
      db.close()
    }
  }
}

export type ChildSignalled = (signal: NodeJS.Signals) => void

export class ChildLog {
  constructor(private readonly write: <T>(write: (db: DatabaseSync) => T) => T, private readonly identity: IdentityReader, private readonly clock: () => Date = () => new Date(), private readonly env: NodeJS.ProcessEnv = {}) {}

  started(run: ChildRun, pid: number): boolean {
    try {
      const identity = this.identity(pid)
      return identity !== null && this.write(db => recordChildStarted(db, this.clock().toISOString(), run.actor, { mode: 'child', ...instanceOf(this.env), ...identity, kind: run.kind, taskKey: run.taskKey, tree: run.tree }))
    }
    catch {
      return false
    }
  }

  ended(run: ChildRun, pid: number, exit: number | null, signal: string | null): boolean {
    try {
      return this.write(db => recordChildEnded(db, this.clock().toISOString(), run.actor, { instance: instanceOf(this.env).instance, pid, taskKey: run.taskKey, exit, signal }))
    }
    catch {
      return false
    }
  }

  async around(run: ChildRun, spawn: (started: (pid: number) => ChildSignalled) => Promise<number>): Promise<number> {
    let recorded: number | null = null
    let code: number | null = null
    let signalled: NodeJS.Signals | null = null
    try {
      code = await spawn((pid) => {
        recorded = this.started(run, pid) ? pid : null
        return (name) => {
          signalled = name
        }
      })
      return code
    }
    finally {
      if (recorded !== null)
        this.ended(run, recorded, signalled === null ? code : null, signalled)
    }
  }
}

const WHOLE_QUEUE: ScopeOf = () => undefined

export const DERIVE_EVERY_TICKS = 5

export const DATABASE_LOCKED = 'database is locked'

export function isDatabaseLocked(error: unknown): boolean {
  return error instanceof Error && error.message.includes(DATABASE_LOCKED)
}

export function nodeProcess(kind: NodeKind): string {
  return `bus:${kind}`
}

export function prefixOf(kind: Queue): string {
  return `[bus:${kind}] `
}

export function detectionMode(argv: readonly string[]): DetectionMode {
  return argv.includes(LIVE_FLAG) ? 'live' : 'shadow'
}

function inScope(task: QueuedTask, scope: Scope | undefined): boolean {
  return scope === undefined || ((scope.pr === undefined || task.pr === scope.pr) && (scope.cardId === undefined || task.cardId === scope.cardId))
}

function firstDetections(found: readonly QueuedTask[], events: readonly ScopedEvent[]): Detection[] {
  const first = new Map<string, Detection>()
  for (const event of events) {
    for (const task of found) {
      const key = keyOf(task)
      if (!first.has(key) && inScope(task, event.scope))
        first.set(key, { task, eventId: event.id })
    }
  }
  return [...first.values()]
}

export function equivalenceOf(node: readonly string[], derived: readonly string[]): Equivalence {
  const fromDerive = new Set(derived)
  const fromNode = new Set(node)
  return {
    same: [...fromNode].filter(key => fromDerive.has(key)).sort(),
    only_node: [...fromNode].filter(key => !fromDerive.has(key)).sort(),
    only_derive: [...fromDerive].filter(key => !fromNode.has(key)).sort(),
  }
}

export function isDelay(step: NodeStep): step is DelayStep {
  return step.kind === 'waiting'
}

export function delayLine(step: DelayStep): string {
  return `${step.taskKey}: waits until ${step.until} (${step.reason}); no failure counted`
}

function isDenied(step: NodeStep): step is DeniedStep {
  return step.kind === 'denied'
}

export abstract class Node<S extends NodeStep> {
  readonly actor: string
  private supplied: NodeSupply | null
  private slotCount: number | null = null
  private subscription: Subscription | null = null
  private declaration: NodeDeclaration | null = null
  private lastStep: S | DelayStep | IdleStep | null = null
  private startedAt: string | null = null
  private startRecorded = false
  private completedPass: string | undefined
  private ticksUntilDerive = 0
  private codeSha: string | null = null

  constructor(readonly kind: NodeKind, protected readonly parts: NodeParts) {
    this.actor = `worker:${kind}:${parts.session}`
    this.supplied = parts.supply ?? null
  }

  protected get supply(): NodeSupply {
    if (this.supplied === null)
      throw new NodeUnsupplied(`the ${this.kind} node was handed no supply (cadence, heartbeat, slots): the composition module fills it, through the node's parts or its run context`)
    return this.supplied
  }

  protected get suppliedCards(): CardTransitions {
    return { appendedOnCard: (db, event) => this.supply.cards.appendedOnCard(db, event) }
  }

  get slots(): number {
    this.slotCount ??= this.supply.slotsOf(this.kind, this.parts.env)
    return this.slotCount
  }

  protected ts(): string {
    return this.parts.clock().toISOString()
  }

  log(message: string, meta?: unknown): void {
    console.log(`${prefixOf(this.kind)}${message}${meta === undefined ? '' : ` ${JSON.stringify(meta)}`}`)
  }

  getState(): NodeSnapshot {
    return { kind: this.kind, actor: this.actor, mode: this.parts.mode, slots: this.slots, cursor: this.cursor(), leased: this.parts.repository.leasedBy(this.actor), lastStep: this.lastStep, startedAt: this.startedAt }
  }

  subscribe(pattern: EventPattern, scopeOf: ScopeOf = WHOLE_QUEUE): Unsubscribe {
    if (this.subscription !== null)
      throw new SecondSubscription(`the ${this.kind} node already holds its one subscription`)
    exactAndPrefixes(pattern)
    const subscription = { pattern, scopeOf }
    this.subscription = subscription
    return () => {
      if (this.subscription === subscription)
        this.subscription = null
    }
  }

  protected declare(declaration: NodeDeclaration, scopeOf: ScopeOf = WHOLE_QUEUE): Unsubscribe {
    if (declaration.kind !== this.kind)
      throw new Error(`the ${this.kind} node was handed the declaration of the ${declaration.kind} node`)
    const unsubscribe = this.subscribe(declaration.on, scopeOf)
    this.declaration = declaration
    return unsubscribe
  }

  declared(): NodeDeclaration | null {
    return this.declaration
  }

  private refuseToStart(): void {
    const refusal = this.declaration === null ? null : foreignVersion(this.declaration.understands, 'bus', this.parts.repository.busVersion(), 'the bus')
    if (refusal !== null)
      throw new ForeignVersion(refusal)
    const held = this.parts.repository.refusedForAHeldQueue(this.ts(), this.kind, this.identity(), this.supply.identityOf)
    if (held !== null)
      throw new QueueHeld(held)
  }

  private refusedForeignCard(ts: string, lease: Lease): boolean {
    const refusal = this.declaration === null ? null : this.parts.repository.refusedCard(this.supply, lease, this.declaration.understands)
    if (refusal === null)
      return false
    const stopped: BusEvent = { ts, type: CARD_STOPPED, actor: this.actor, cardId: lease.cardId, pr: lease.pr, head: lease.head, dedupeKey: `${CARD_STOPPED}:${FOREIGN_CARD}:${lease.taskKey}`, payload: { reason: FOREIGN_CARD_STOP, detail: refusal }, legacy: false }
    this.parts.repository.withdraw(this.supply, ts, lease, refusal, this.parts.silentMs, [stopped])
    return true
  }

  emit(event: BusEvent): void {
    this.parts.repository.append({ ...event, actor: event.actor ?? this.actor, ts: event.ts ?? this.ts() })
  }

  async run(ctx: NodeContext): Promise<void> {
    if (ctx.supply !== undefined)
      this.supplied = ctx.supply
    const { checkMs, tickMs } = this.supply.cadence
    this.refuseToStart()
    this.before()
    this.codeSha = ctx.codeSha?.() ?? null
    this.startedAt = this.ts()
    this.completedPass = this.startedAt
    this.recordStart()
    this.parts.repository.openCursor(this.kind)
    this.log(`the ${this.kind} node ${this.actor} takes the ${this.kind} queue, detection ${this.parts.mode}, ${this.slots} slot(s)`)
    const inFlight = new Map<string, Promise<S | DelayStep>>()
    let [lastTick, seenMark, checkWake] = [null as number | null, null as string | null, null as Promise<null> | null]
    const nextCheckWake = async (): Promise<null> => {
      await ctx.pause(checkMs)
      checkWake = null
      return null
    }
    while (ctx.signal?.aborted !== true) {
      const now = this.parts.clock().getTime()
      const tickDue = lastTick === null || now - lastTick >= tickMs
      const mark = inFlight.size === 0 && this.startRecorded ? ctx.eventsMark?.() ?? null : null
      if (!tickDue && mark !== null && mark === seenMark) {
        this.lastStep = IDLE
        this.endPass(true)
        await ctx.pause(this.pauseAfter(IDLE))
        continue
      }
      seenMark = mark
      if (this.retiring())
        break
      this.recordStart()
      const delivered = this.retryWhenLocked('deliver', () => this.deliver())
      const ticked = !tickDue || this.retryWhenLocked('tick', () => this.tick())
      if (tickDue && ticked)
        lastTick = now
      const filled = this.fill(inFlight)
      const passed = this.endPass(this.startRecorded && delivered && ticked && filled)
      if (inFlight.size > 0 || !passed)
        seenMark = null
      if (inFlight.size === 0) {
        this.lastStep = IDLE
        await ctx.pause(this.pauseAfter(IDLE))
        continue
      }
      const settledThisTurn = await Promise.race([...inFlight.values(), nextTurn(null)])
      const step = settledThisTurn ?? await Promise.race([...inFlight.values(), checkWake ??= nextCheckWake()])
      if (step !== null)
        await Promise.race([ctx.pause(this.pauseAfter(step)), ...inFlight.values(), checkWake ??= nextCheckWake()])
    }
    await Promise.all(inFlight.values())
  }

  private endPass(turned: boolean): boolean {
    const passed = this.retryWhenLocked('pass duty', () => this.passDuty()) && turned
    if (passed)
      this.completedPass = this.ts()
    return passed
  }

  private retiring(): boolean {
    let retiring = false
    this.retryWhenLocked('retirement read', () => {
      retiring = this.parts.repository.isRetiring(this.actor)
      if (retiring)
        this.parts.repository.releaseUnstarted(this.ts(), this.actor)
    })
    if (retiring)
      this.log(`${this.actor} is retiring: it takes no new lease, finishes the rounds it holds on the code it started with, and exits`)
    return retiring
  }

  private recordStart(): void {
    if (!this.startRecorded)
      this.startRecorded = this.retryWhenLocked('start record', () => this.parts.repository.recordStart(this.ts(), this.identity()))
  }

  identity(): WorkerIdentity {
    const start = this.parts.self ?? this.supply.ownStart()
    return { worker: this.actor, pid: start.pid, started: start.started, ...instanceOf(this.parts.env), ...provenIdentity(start, this.supply.ownIdentity?.() ?? null) }
  }

  protected before(): void {}

  protected passDuty(): void {}

  protected abstract candidates(scope?: Scope): QueuedTask[]

  protected abstract handle(lease: Lease): S | Promise<S>

  protected derivedCandidates(_ts: string): QueuedTask[] | null {
    return null
  }

  protected leaseOrder(): LeaseOrder | undefined {
    return undefined
  }

  protected pauseAfter(step: S | DelayStep | IdleStep): number {
    return step.kind === 'idle' ? this.supply.cadence.checkMs : this.supply.cadence.tickMs
  }

  protected stepLine(step: S): string | null {
    if (step.kind === 'fenced')
      return `${step.taskKey}: the lease moved on; nothing written`
    if (!isDenied(step))
      return null
    const reason = step.denial.kind === 'technical' ? step.denial.reason : step.denial.rule
    return `${step.taskKey}: denied (${step.denial.kind}, ${reason}): ${step.denial.detail}; the task is ${step.next}`
  }

  protected detectOn(event: StoredEvent, scope?: Scope): void {
    for (const task of this.candidates(scope))
      this.record(task, 'event', event.id)
  }

  private record(task: QueuedTask, via: Via, eventId: number): void {
    const ts = this.ts()
    const key = keyOf(task)
    const live = this.parts.mode === 'live'
    const outcome = live ? { outcome: this.parts.repository.queueTask(ts, task) ? 'queued' : 'already' } : {}
    this.parts.repository.append({ ts, type: NODE_DETECTED, actor: this.actor, cardId: task.cardId, pr: task.pr ?? null, head: task.head ?? null, dedupeKey: `${NODE_DETECTED}:${this.kind}:${key}${live ? '' : `:${via}`}`, payload: { key, via, event_id: eventId, ...outcome }, legacy: false })
  }

  private cursor(): number | null {
    return this.parts.repository.cursorAt(this.kind)
  }

  private deliver(): void {
    const subscription = this.subscription
    if (subscription === null)
      return
    const cursor = this.cursor()
    const after = cursor ?? 0
    const through = this.parts.repository.lastEventId()
    if (through <= after)
      return
    const events = this.parts.repository.matchingEvents(subscription.pattern, after, through).map(event => ({ id: event.id, scope: subscription.scopeOf(event) }))
    const detections = events.length === 0 ? [] : firstDetections(this.candidates(), events)
    this.parts.repository.inTransaction(() => {
      if (this.cursor() !== cursor)
        return
      for (const { task, eventId } of detections) {
        if (this.parts.repository.stillStands(task, this.actor, through))
          this.record(task, 'event', eventId)
      }
      this.parts.repository.moveCursor(this.kind, through)
    })
  }

  private tick(): void {
    const through = this.parts.repository.lastEventId()
    const cursor = this.cursor()
    const found = this.candidates()
    const derives = this.ticksUntilDerive === 0
    const derived = derives ? this.derivedCandidates(this.ts()) : null
    const equivalence = derived === null ? null : equivalenceOf(found.map(keyOf), derived.map(keyOf))
    this.parts.repository.inTransaction(() => {
      const standing = this.cursor() === cursor ? found.filter(task => this.parts.repository.stillStands(task, this.actor, through)) : []
      this.parts.repository.beat(this.supply, this.ts(), nodeProcess(this.kind), { queue: this.kind, slots: this.slots, completed_pass: this.completedPass })
      for (const task of standing)
        this.record(task, 'tick', through)
      if (equivalence !== null) {
        const ts = this.ts()
        this.parts.repository.append({ ts, type: NODE_EQUIVALENCE, actor: this.actor, cardId: null, pr: null, head: null, dedupeKey: `${NODE_EQUIVALENCE}:${this.kind}:${this.actor}:${through}:${ts}`, payload: { ...equivalence, event_id: through }, legacy: false })
      }
    })
    this.ticksUntilDerive = derives ? DERIVE_EVERY_TICKS - 1 : this.ticksUntilDerive - 1
  }

  protected executes(): boolean {
    return true
  }

  private take(): Lease | null {
    if (!this.executes() || !this.startRecorded)
      return null
    const ts = this.ts()
    this.parts.repository.expireLeases(this.supply, ts, this.parts.silentMs)
    if (this.parts.repository.drainOpen(ts, this.kind, this.codeSha))
      return null
    const lease = this.parts.repository.leaseNext(this.supply, ts, this.kind, this.actor, this.leaseOrder())
    return lease !== null && this.refusedForeignCard(ts, lease) ? null : lease
  }

  private retryWhenLocked(step: string, work: () => void): boolean {
    try {
      work()
      return true
    }
    catch (error) {
      if (!isDatabaseLocked(error))
        throw error
      this.log(`the ${step} hit ${DATABASE_LOCKED}; it is retried on the next turn, and the leases in flight keep running`)
      return false
    }
  }

  private fill(inFlight: Map<string, Promise<S | DelayStep>>): boolean {
    const taken: Lease[] = []
    const filled = this.retryWhenLocked('take', () => {
      const elsewhere = this.parts.repository.slotsHeldInHandover(this.kind, this.slots, this.identity(), this.supply.identityOf)
      while (elsewhere + inFlight.size + taken.length < this.slots) {
        const lease = this.take()
        if (lease === null)
          break
        taken.push(lease)
      }
    })
    for (const lease of taken) {
      inFlight.set(lease.taskKey, (async () => {
        try {
          const step = await this.settle(lease)
          this.lastStep = step
          return step
        }
        finally {
          inFlight.delete(lease.taskKey)
        }
      })())
    }
    return filled
  }

  protected renewsByTimer(): boolean {
    return true
  }

  protected delayOn(lease: Lease, reason: string, until: string): DelayStep {
    this.parts.repository.wait(this.supply, this.ts(), lease, { reason, until })
    return { kind: 'waiting', taskKey: lease.taskKey, reason, until }
  }

  private async handleOrWait(lease: Lease): Promise<S | DelayStep> {
    try {
      return await this.handle(lease)
    }
    catch (error) {
      if (!mustWait(error))
        throw error
      const until = new Date(this.parts.clock().getTime() + error.retryAfterSeconds * 1000).toISOString()
      return this.delayOn(lease, error.message, until)
    }
  }

  private async settle(lease: Lease): Promise<S | DelayStep> {
    const heartbeat = this.renewsByTimer() ? setInterval(() => this.renew(lease, heartbeat), RENEW_MS) : undefined
    const inline = INLINE_QUEUES.has(this.kind) ? this.startedInline(lease) : null
    let exit = 1
    try {
      const step = await this.handleOrWait(lease)
      exit = 0
      const line = isDelay(step) ? delayLine(step) : this.stepLine(step)
      if (line !== null)
        this.log(line)
      return step
    }
    finally {
      clearInterval(heartbeat)
      inline?.(exit)
    }
  }

  private startedInline(lease: Lease): (exit: number) => void {
    const own = this.identity()
    const child: ChildStart = { mode: 'inline', instance: own.instance, generation: own.generation, pid: own.pid, pgid: own.pgid ?? own.pid, lstart: own.lstart, kind: this.kind, taskKey: lease.taskKey, tree: prTree(lease.pr) }
    this.retryWhenLocked('inline executor record', () => this.parts.repository.recordChildStarted(this.ts(), this.actor, child))
    return exit => this.retryWhenLocked('inline executor end', () => this.parts.repository.recordChildEnded(this.ts(), this.actor, { instance: own.instance, pid: own.pid, taskKey: lease.taskKey, exit, signal: null }))
  }

  private renew(lease: Lease, heartbeat: NodeJS.Timeout | undefined): void {
    try {
      this.parts.repository.renew(this.ts(), lease)
    }
    catch (error) {
      if (error instanceof StaleLease)
        clearInterval(heartbeat)
      else
        this.log(`${lease.taskKey}: the lease was not renewed this beat, the heartbeat keeps running: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
}

export async function runNode(argv: readonly string[], kind: NodeKind, busPath: string, build: (db: DatabaseSync, mode: DetectionMode, repository: NodeRepository) => Node<NodeStep>, ctx: ComposedNodeContext): Promise<number> {
  const prefix = prefixOf(kind)
  if (!argv.includes(SWITCH_FLAG)) {
    console.log(`${prefix}switched off; start it with ${SWITCH_FLAG}`)
    return 0
  }
  const db = openBus(busPath)
  try {
    await build(db, detectionMode(argv), ctx.supply.repositoryOf(db)).run({ eventsMark: readEventsStamp(busPath), ...ctx })
    return 0
  }
  catch (error) {
    if (!(error instanceof NodeRefused))
      throw error
    console.error(`${prefix}${error instanceof ForeignVersion ? 'stopped on a foreign version' : 'refused to switch on'}: ${error.message}`)
    return 1
  }
  finally {
    db.close()
  }
}
