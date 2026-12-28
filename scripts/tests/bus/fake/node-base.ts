import type { DatabaseSync } from 'node:sqlite'
import type { StoredEvent } from '../../../core/events/stored-event.js'
import type { BusCardTransitions, BusProcessIdentity, BusQueuedTask } from '../../../core/ports/bus-contract.js'
import type { firstLiveVerdict, LiveVerdictBus, noLiveVerdictLine } from '../../../core/pr/pr-live-verdict.js'
import type { UnderstoodVersions } from '../../../nodes/node-rows.js'
import type { HolderStart, Lease, LeaseOrder, LiveIdentity, PullHead, Queue, QueuedTask, WorkerStart } from './names.js'
import type { BusEvent, DetectionMode, DetectionScope, EventRow, NodeStep, RejectionClass } from './store.js'
import { keyOf } from './keys.js'
import { aliveBy, FakeStaleLease, mustWait, nodeProcess } from './lease.js'
import { CARD_STOPPED, DERIVE_EVERY_TICKS, NODE_DETECTED, PROCESS_HEARTBEAT, RENEW_MS } from './names.js'
import { TaskQueueFake } from './queue.js'
import { FAKE_DATABASE_LOCKED, FAKE_NODE_PID, FAKE_SLOTS_VARIABLE_PREFIX, FAKE_UNHANDED, handedInstance, NODE_EQUIVALENCE, workerStartOf } from './readings.js'
import { BUS_VERSION_RECORD, BusFakeStore, busVersionOf, EITHER_JOURNAL, NO_APPLICATION_ID, NODE_CURSORS, stampBusVersion, storedOf } from './store.js'

export type FakeNodeKind = Exclude<Queue, 'restart'>

const FAKE_SLOTS: Readonly<Record<FakeNodeKind, number>> = { quality: 2, vitest: 2, review: 3, answer: 3, merge: 1, update: 1, close: 1, launch: 3, witness: 2 }
const POSITIVE_SLOTS = /^[1-9]\d*$/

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

export interface FakeOwnProcess {
  ownStart: () => HolderStart
  ownIdentity: () => BusProcessIdentity | null
  uuid: () => string
}

export interface WorkerRecordsOnFakeStore {
  workerIdentity: (worker: string, start: HolderStart, env: NodeJS.ProcessEnv, own: () => BusProcessIdentity | null) => WorkerStart
  recordOwnStart: (db: DatabaseSync, kind: string, env: NodeJS.ProcessEnv) => boolean
}

export function workerRecordsOnFakeStore(rejection: RejectionClass, { ownStart, ownIdentity, uuid }: FakeOwnProcess): WorkerRecordsOnFakeStore {
  const workerIdentity: WorkerRecordsOnFakeStore['workerIdentity'] = (worker, start, env, own) => workerStartOf(worker, start, env, own())
  return {
    workerIdentity,
    recordOwnStart: (db, kind, env) => {
      try {
        const { instance } = handedInstance(env)
        const tasks = new TaskQueueFake(new BusFakeStore(db, rejection), {})
        return tasks.recordWorkerIdentity(new Date().toISOString(), workerIdentity(`worker:${kind}:${instance === FAKE_UNHANDED ? uuid() : instance}`, ownStart(), env, ownIdentity))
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

export interface FakeNodeRepository {
  busVersion: (current: number) => number
  append: (event: BusEvent) => boolean
  inTransaction: (work: () => void) => void
  lastEventId: () => number
  matchingEvents: (pattern: readonly string[], after: number, through: number) => StoredEvent[]
  openCursor: (kind: FakeNodeKind) => number
  cursorAt: (kind: FakeNodeKind) => number | null
  moveCursor: (kind: FakeNodeKind, eventId: number) => void
  stillStands: (task: QueuedTask, actor: string, through: number) => boolean
  queueTask: (ts: string, task: QueuedTask) => boolean
  recordStart: (ts: string, identity: WorkerStart) => boolean
  beat: (ts: string, process: string, capacity: { queue: string, slots: number, completed_pass: string }) => void
  refusedForAHeldQueue: (ts: string, kind: FakeNodeKind, starter: WorkerStart, identityOf: LiveIdentity) => string | null
  refusedCard: (supply: NodeSupplyOnFakeStore, lease: Lease, understands: UnderstoodVersions) => string | null
  isRetiring: (actor: string) => boolean
  releaseUnstarted: (ts: string, actor: string) => void
  leasedBy: (actor: string) => string[]
  slotsHeldInHandover: (kind: FakeNodeKind, slots: number, starter: WorkerStart, identityOf: LiveIdentity) => number
  expireLeases: (supply: NodeSupplyOnFakeStore, ts: string, silentMs: number) => void
  drainOpen: (ts: string, kind: FakeNodeKind, codeSha: string | null) => boolean
  leaseNext: (supply: NodeSupplyOnFakeStore, ts: string, kind: FakeNodeKind, actor: string, order: LeaseOrder | undefined) => Lease | null
  renew: (ts: string, lease: Lease) => void
  wait: (supply: NodeSupplyOnFakeStore, ts: string, lease: Lease, wait: { reason: string, until: string }) => void
  withdraw: (supply: NodeSupplyOnFakeStore, ts: string, lease: Lease, reason: string, silentMs: number, context: BusEvent[]) => void
}

function cursorOnTheFake(db: DatabaseSync, kind: FakeNodeKind): number | null {
  const row = db.prepare(`SELECT event_id FROM ${NODE_CURSORS} WHERE kind = ?`).get(kind) as { event_id: number } | undefined
  return row?.event_id ?? null
}

function nodeRepositoryOnFakeStore(store: BusFakeStore, tasks: TaskQueueFake): FakeNodeRepository {
  const { db } = store
  return {
    busVersion: (current) => {
      if ((db.prepare(BUS_VERSION_RECORD).get() as { application_id: number }).application_id === NO_APPLICATION_ID)
        stampBusVersion(db, current)
      return busVersionOf(db)
    },
    append: event => store.append(event),
    inTransaction: work => void store.within(work),
    lastEventId: () => store.lastEventId(),
    matchingEvents: (pattern, after, through) => store.events({ since: after, before: through + 1, legacy: EITHER_JOURNAL }).filter(event => matchesPattern(pattern, event.type)).map(storedOf),
    openCursor: (kind) => {
      db.prepare(`INSERT INTO ${NODE_CURSORS} (kind, event_id) VALUES (?, ?) ON CONFLICT (kind) DO NOTHING`).run(kind, store.lastEventId())
      return cursorOnTheFake(db, kind)!
    },
    cursorAt: kind => cursorOnTheFake(db, kind),
    moveCursor: (kind, eventId) => void db.prepare(`UPDATE ${NODE_CURSORS} SET event_id = ? WHERE kind = ?`).run(eventId, kind),
    stillStands: (task, actor, through) => {
      const taken = db.prepare('SELECT 1 FROM tasks WHERE task_key = ? AND event_id > ?').get(keyOf(task), through) !== undefined
      const concerns = (event: EventRow): boolean => event.card_id === task.cardId || (task.pr !== undefined && event.pr === task.pr)
      return !taken && !store.events({ since: through, legacy: EITHER_JOURNAL }).some(event => event.actor !== actor && concerns(event))
    },
    queueTask: (ts, task) => tasks.queueTaskWithin(ts, task),
    recordStart: (ts, identity) => tasks.recordWorkerIdentity(ts, identity),
    beat: (ts, process, capacity) => void store.recordBeat({ process, type: PROCESS_HEARTBEAT, ts, payload: { process, ...capacity } }),
    refusedForAHeldQueue: (ts, kind, starter, identityOf) => tasks.refusedForAHeldQueue(ts, kind, starter, identityOf),
    refusedCard: (supply, lease, understands) => supply.refuses?.(db, lease, understands) ?? null,
    isRetiring: actor => tasks.workerRetiring(actor),
    releaseUnstarted: (ts, actor) => void tasks.releaseUnstarted(tasks.eventsIn(), ts, actor),
    leasedBy: actor => tasks.holders().filter(each => each.holder === actor).map(each => each.taskKey),
    slotsHeldInHandover: (kind, slots, starter, identityOf) => tasks.slotsHeldInHandover(kind, slots, starter, identityOf),
    expireLeases: (supply, ts, silentMs) => void tasks.expireLeases(supply.cards, ts, silentMs),
    drainOpen: (ts, kind, codeSha) => tasks.drainOpen(ts, kind, codeSha),
    leaseNext: (supply, ts, kind, actor, order) => tasks.leaseHandedOver(supply.pullRequests(db), tasks.eventsIn(), ts, kind, actor, order, aliveBy(supply.identityOf)),
    renew: (ts, lease) => tasks.renewLease(ts, lease),
    wait: (supply, ts, lease, wait) => void tasks.delayTask(supply.cards, ts, lease, wait),
    withdraw: (supply, ts, lease, reason, silentMs, context) => void tasks.failTask(supply.cards, ts, lease, { reason, withdraw: true }, silentMs, context),
  }
}

export interface FakeNodeOwnParts {
  clock: () => Date
  session: string
  mode: DetectionMode
  env: NodeJS.ProcessEnv
  silentMs: number
  supply: NodeSupplyOnFakeStore
  self?: HolderStart
}

export interface FakeNodeParts extends FakeNodeOwnParts {
  rejection: RejectionClass
  db: DatabaseSync
}

export interface FakeNodeRepositoryParts extends FakeNodeOwnParts {
  repository: FakeNodeRepository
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

export abstract class NodeOnFakeRepository {
  readonly actor: string
  readonly slots: number
  private subscription: FakeNodeSubscription | null = null
  private declaration: FakeNodeDeclaration | null = null
  private lastStep: NodeStep | null = null
  private startedAt: string | null = null
  private started = false
  private completedPass = ''
  private codeSha: string | null = null
  private ticksUntilDerive = 0

  constructor(private readonly kind: FakeNodeKind, private readonly parts: FakeNodeRepositoryParts) {
    this.actor = `worker:${kind}:${parts.session}`
    this.slots = parts.supply.slotsOf(kind, parts.env)
  }

  protected abstract candidates(scope?: DetectionScope): QueuedTask[]

  protected abstract handle(lease: Lease): NodeStep | Promise<NodeStep>

  log(message: string): void {
    console.log(`[${nodeProcess(this.kind)}] ${message}`)
  }

  getState(): FakeNodeState {
    const leased = this.parts.repository.leasedBy(this.actor)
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
    this.parts.repository.append({ ...event, actor: event.actor ?? this.actor, ts: event.ts ?? this.ts() })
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
      let turned = true
      if (tickDue || mark === null || mark !== seenMark) {
        if (this.retiring())
          break
        this.recordStart()
        const delivered = this.retriedWhenLocked('deliver', () => this.deliver())
        const ticked = !tickDue || this.retriedWhenLocked('tick', () => this.tick())
        if (tickDue && ticked)
          lastTick = now
        turned = this.fill(inFlight) && this.started && delivered && ticked
      }
      const passed = this.retriedWhenLocked('pass duty', () => this.passDuty()) && turned
      if (passed)
        this.completedPass = this.ts()
      seenMark = passed && inFlight.size === 0 ? mark : null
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

  protected passDuty(): void {}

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

  protected delayOn(lease: Lease, reason: string, until: string): WaitingNodeStep & { kind: 'waiting', taskKey: string } {
    this.parts.repository.wait(this.parts.supply, this.ts(), lease, { reason, until })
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
    const refusal = foreignVersionLine(this.declaration.understands, 'bus', this.parts.repository.busVersion(busVersion), 'the bus')
    if (refusal !== null)
      throw new FakeForeignVersion(refusal)
  }

  identity(): WorkerStart {
    const start = this.parts.self ?? { pid: FAKE_NODE_PID, started: this.ts() }
    return workerStartOf(this.actor, start, this.parts.env, this.parts.supply.ownIdentity?.() ?? null)
  }

  private refuseAHeldQueue(): void {
    const held = this.parts.repository.refusedForAHeldQueue(this.ts(), this.kind, this.identity(), this.parts.supply.identityOf)
    if (held !== null)
      throw new FakeQueueHeld(held)
  }

  private retiring(): boolean {
    let retiring = false
    this.retriedWhenLocked('retirement read', () => {
      retiring = this.parts.repository.isRetiring(this.actor)
      if (retiring)
        this.parts.repository.releaseUnstarted(this.ts(), this.actor)
    })
    if (retiring)
      this.log(`${this.actor} is retiring: it takes no new lease, finishes the rounds it holds on the code it started with, and exits`)
    return retiring
  }

  private refusedForeignCard(lease: Lease): boolean {
    const refusal = this.declaration === null ? null : this.parts.repository.refusedCard(this.parts.supply, lease, this.declaration.understands)
    if (refusal === null)
      return false
    const stopped = { ts: this.ts(), type: CARD_STOPPED, actor: this.actor, cardId: lease.cardId, pr: lease.pr, head: lease.head, dedupeKey: `${CARD_STOPPED}:${FAKE_FOREIGN_CARD}:${lease.taskKey}`, payload: { reason: 'fault', detail: refusal }, legacy: false }
    this.parts.repository.withdraw(this.parts.supply, this.ts(), lease, refusal, this.parts.silentMs, [stopped])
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
      this.started = this.retriedWhenLocked('start record', () => void this.parts.repository.recordStart(this.ts(), this.identity()))
  }

  private start(): void {
    this.startedAt = this.ts()
    this.completedPass = this.startedAt
    this.recordStart()
    this.parts.repository.openCursor(this.kind)
  }

  private cursor(): number | null {
    return this.parts.repository.cursorAt(this.kind)
  }

  private deliver(): void {
    if (this.subscription === null)
      return
    const { pattern, scopeOf } = this.subscription
    const cursor = this.cursor()
    const through = this.parts.repository.lastEventId()
    if (through <= (cursor ?? 0))
      return
    const delivered = this.parts.repository.matchingEvents(pattern, cursor ?? 0, through).map(event => ({ id: event.id, scope: scopeOf(event) }))
    const first = new Map<string, { task: QueuedTask, eventId: number }>()
    for (const task of delivered.length === 0 ? [] : this.candidates()) {
      const named = delivered.find(({ scope }) => inDetectionScope(task, scope))
      if (named !== undefined && !first.has(keyOf(task)))
        first.set(keyOf(task), { task, eventId: named.id })
    }
    this.parts.repository.inTransaction(() => {
      if (this.cursor() !== cursor)
        return
      for (const { task, eventId } of [...first.values()].sort((a, b) => a.eventId - b.eventId)) {
        if (this.parts.repository.stillStands(task, this.actor, through))
          this.detected(task, 'event', eventId)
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
    this.parts.repository.inTransaction(() => {
      const standing = this.cursor() === cursor ? found.filter(task => this.parts.repository.stillStands(task, this.actor, through)) : []
      this.parts.repository.beat(this.ts(), nodeProcess(this.kind), { queue: this.kind, slots: this.slots, completed_pass: this.completedPass })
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
    this.parts.repository.append({ ts, type: NODE_EQUIVALENCE, actor: this.actor, cardId: null, pr: null, head: null, dedupeKey: `${NODE_EQUIVALENCE}:${this.kind}:${this.actor}:${through}:${ts}`, payload: { ...sides, event_id: through }, legacy: false })
  }

  private detected(task: QueuedTask, via: 'event' | 'tick', eventId: number): void {
    const key = keyOf(task)
    const live = this.parts.mode === 'live'
    const outcome = live ? { outcome: this.parts.repository.queueTask(this.ts(), task) ? 'queued' : 'already' } : {}
    this.parts.repository.append({ ts: this.ts(), type: NODE_DETECTED, actor: this.actor, cardId: task.cardId, pr: task.pr ?? null, head: task.head ?? null, dedupeKey: `${NODE_DETECTED}:${this.kind}:${key}${live ? '' : `:${via}`}`, payload: { key, via, event_id: eventId, ...outcome }, legacy: false })
  }

  private fill(inFlight: Map<string, Promise<NodeStep>>): boolean {
    const taken: Lease[] = []
    const filled = this.retriedWhenLocked('take', () => {
      const elsewhere = this.parts.repository.slotsHeldInHandover(this.kind, this.slots, this.identity(), this.parts.supply.identityOf)
      while (elsewhere + inFlight.size + taken.length < this.slots) {
        const lease = this.take()
        if (lease === null)
          break
        taken.push(lease)
      }
    })
    for (const lease of taken)
      inFlight.set(lease.taskKey, this.settled(lease, inFlight))
    return filled
  }

  private take(): Lease | null {
    if (!this.executes() || !this.started)
      return null
    this.parts.repository.expireLeases(this.parts.supply, this.ts(), this.parts.silentMs)
    if (this.parts.repository.drainOpen(this.ts(), this.kind, this.codeSha))
      return null
    const lease = this.parts.repository.leaseNext(this.parts.supply, this.ts(), this.kind, this.actor, this.leaseOrder())
    return lease !== null && this.refusedForeignCard(lease) ? null : lease
  }

  private renewed(lease: Lease, heartbeat: NodeJS.Timeout | undefined): void {
    try {
      this.parts.repository.renew(this.ts(), lease)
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
      return this.delayOn(lease, error.message, new Date(this.parts.clock().getTime() + error.retryAfterSeconds * 1000).toISOString())
    }
  }
}

export abstract class NodeOnFakeStore extends NodeOnFakeRepository {
  protected readonly db: DatabaseSync
  protected readonly tasks: TaskQueueFake

  constructor(kind: FakeNodeKind, { rejection, db, ...parts }: FakeNodeParts) {
    const store = new BusFakeStore(db, rejection)
    const tasks = new TaskQueueFake(store, {})
    super(kind, { ...parts, repository: nodeRepositoryOnFakeStore(store, tasks) })
    this.db = db
    this.tasks = tasks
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

export abstract class QueueNodeOnFakeStore extends NodeOnFakeStore {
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

export interface FakeLiveVerdict {
  read: typeof firstLiveVerdict
  absent: typeof noLiveVerdictLine
}

export const FAKE_LIVE_REVIEWER = 'worker:review:'

export function refuseWithoutALiveVerdict(rejection: RejectionClass, db: DatabaseSync, { read, absent }: FakeLiveVerdict, worker: string): void {
  const bus = { LIVE_REVIEWER: FAKE_LIVE_REVIEWER, DRY_RUN_ACTOR: `${FAKE_LIVE_REVIEWER}dry-run`, events: (at: DatabaseSync, query: Parameters<LiveVerdictBus['events']>[1]) => new BusFakeStore(at, rejection).events(query) }
  if (read(bus, db) === null)
    throw new FakeNodeRefused(absent(bus, worker))
}
