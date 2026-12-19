import type { DatabaseSync } from 'node:sqlite'
import type { BusAfterFailure, BusCardTransitions, BusCarriedTree, BusEventDraft, BusFailure, BusLease, BusWait } from '../../core/bus-contract.js'
import type { EventType } from '../../core/events.js'
import type { Fold, StoredEvent, WaitLift, WaitLiftKind } from '../../core/stored-event.js'
import type { MergeBusReads, MergeOrder, MergePr, MergeRow, MergeRules } from '../../nodes/merge/merge-candidates.js'
import type { BACKFILL_SOURCE } from '../../ports/identifier-shapes.js'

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
  ts?: string
  actorPrefix?: string
  mentions?: string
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
  incremental: readonly { table: string }[]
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

function taskKeyOf(payload: string): unknown {
  return dataOf(payload)?.task_key
}

function storedOf(row: EventRow): StoredEvent {
  return { id: row.id, ts: row.ts, type: row.type, card_id: row.card_id, pr: row.pr, head: row.head, dedupe_key: row.dedupe_key, payload: row.payload }
}

function matches(row: EventRow, query: EventsQuery): boolean {
  const legacy = query.legacy ?? false
  return (legacy === EITHER_JOURNAL || row.legacy === legacy)
    && (query.types === undefined || query.types.includes(row.type))
    && (query.card === undefined || row.card_id === query.card)
    && (query.pr === undefined || row.pr === query.pr)
    && (query.task === undefined || taskKeyOf(row.payload) === query.task)
    && (query.since === undefined || row.id > query.since)
    && (query.before === undefined || row.id < query.before)
    && (query.ids === undefined || query.ids.includes(row.id))
    && (query.keys === undefined || query.keys.includes(row.dedupe_key))
    && (query.ts === undefined || row.ts === query.ts)
    && (query.actorPrefix === undefined || (row.actor !== null && row.actor.startsWith(query.actorPrefix)))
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

export class BusFakeStore {
  constructor(readonly db: DatabaseSync, private readonly rejection: RejectionClass) {
    db.exec(STORE_SCHEMA)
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
    const rows = this.db.prepare('SELECT * FROM events ORDER BY id').all() as unknown as (StoredEvent & { actor: string | null, legacy: number })[]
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

  private mark(marks: readonly string[], through: number): void {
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

interface HolderStart {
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
const CHILD_STARTED: EventType = 'child.started'
const CHILD_ENDED: EventType = 'child.ended'
const WORKER_STARTED: EventType = 'worker.started'
const WORKER_RETIRING: EventType = 'worker.retiring'
const GENERATION_ENDED: EventType = 'generation.ended'
const LEASES_DRAINING: EventType = 'leases.draining'
const SUPERVISOR_RESTARTED: EventType = 'supervisor.restarted'
const PROCESS_HEARTBEAT: EventType = 'process.heartbeat'
const WITNESS_RECORDED: EventType = 'witness.recorded'
const REVIEW_RECORDED: EventType = 'review.recorded'
const MERGE_BEFORE_THE_BUS = 'merge'
const BACKFILLED: typeof BACKFILL_SOURCE = 'backfill'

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
const QUEUED = 'queued'
const WITHDRAWN = 'withdrawn'
const SUPERSEDED = 'superseded'
const POLICY = 'policy'
const SAME_START_WITHIN_MS = 2_000
const BOARD_TIMER_PROCESS = 'bus:board-timer'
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
  private readonly folds: Readonly<Record<string, Fold>>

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

  withdrawTask(ts: string, task: QueuedTask, reason?: string): boolean {
    const event = queueEvent(ts, TASK_WITHDRAWN, task, this.row(keyOf(task))?.event_id, reason === undefined ? {} : { reason })
    return this.store.within(() => this.appendedAndReduced(event))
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
      || this.store.journal([CARD_VERIFIED], cardId).some(event => !event.legacy && event.pr === null && (event.data.report ?? null) !== null)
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

  private alarm(ts: string, row: TaskRow, key: string, payload: EventData): void {
    this.store.append({ ts, type: BOARD_ALARM, actor: POLICY, cardId: row.card_id, pr: row.pr, head: row.head, dedupeKey: `${BOARD_ALARM}:${key}`, payload, legacy: false })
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

  private hasAnOpenExecutor(row: TaskRow): boolean {
    const leased = this.leasedEventOf(row)
    if (leased === null)
      return false
    const children = this.store.journal([CHILD_STARTED, CHILD_ENDED]).filter(event => event.id > leased.id && event.data.task_key === row.task_key)
    const sameChild = (a: JournalRow, b: JournalRow): boolean => a.data.instance === b.data.instance && a.data.pid === b.data.pid
    return children.some(child => child.type === CHILD_STARTED && !children.some(ended => ended.type === CHILD_ENDED && ended.id > child.id && sameChild(ended, child)))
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

  private pastTheHandoverDeadline(ts: string, generation: string): boolean {
    const began = this.store.journal([WORKER_STARTED]).filter(event => holderIn(event).generation === generation).map(event => event.ts).sort()[0]
    return began === undefined || Date.parse(ts) - Date.parse(began) >= HANDOVER_DEADLINE_MS
  }

  private waited(cards: BusCardTransitions, ts: string, actor: string, row: TaskRow, wait: BusWait, context: readonly BusEventDraft[], tree?: BusCarriedTree): typeof QUEUED {
    this.onTheCard(cards, context)
    this.appendedAndReduced(leaseEvent(ts, TASK_RELEASED, actor, row, row.lease_gen, { reason: wait.reason, until: wait.until, ...carrying(tree) }))
    return QUEUED
  }

  private supersedeLease(cards: BusCardTransitions, ts: string, lease: Lease, context: readonly BusEventDraft[]): typeof SUPERSEDED {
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

const TASK_BUS_METHODS = ['appendedAndReduced', 'queueTaskWithin', 'queueTask', 'supersedeTask', 'withdrawTask', 'leaseNext', 'leaseQueued', 'leaseWhileFree', 'leasedCount', 'assertHeld', 'renewLease', 'completeTask', 'waitTask', 'failTask', 'releaseTask', 'expireLeases', 'recordWorkerStarted', 'recordWorkerIdentity', 'recordChildStarted', 'recordChildEnded', 'eventsIn', 'leaseHandedOver', 'releaseUnstarted', 'codeHandedSinceStart', 'refusedForAHeldQueue', 'recordBoardBeat', 'liftHeldAtOpen', 'workerRetiring', 'leasedByRetiring', 'slotsHeldInHandover', 'drainOpen', 'unmergedDependenciesOf', 'dependencyUpdateDueOn'] as const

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
    recordedOrder: db => orderRecordedIn(storeOf(db)),
    holdsTheTurn: (order, pr) => pr !== null && order.groups.some(group => group.turn === pr),
    noTurnHeldBeside: (order, pr) => pr !== null && (order.groups.find(group => group.prs.includes(pr))?.turn ?? null) === null,
    rowsWithAPass: (db, pulls, mergedCards) => mergeRowsIn(storeOf(db), pulls, mergedCards, true),
    rowsWithoutAPass: (db, pulls, mergedCards) => mergeRowsIn(storeOf(db), pulls, mergedCards, false),
    decidedPastRoundLimit: (db, ts) => row => rules.mergeDecided(db, ts, row.pr, row.head) !== null,
    openMerges: (db, ts, rows) => rows
      .filter(row => rules.mayRequeue(db, ts, { queue: 'merge', pr: row.pr, head: row.head }))
      .map(row => ({ cardId: row.card_id, pr: row.pr ?? undefined, head: row.head ?? undefined, prBody: BODY_SHA.test(row.body_sha ?? '') ? row.body_sha! : undefined, decision: decisionOn(db, ts, row.card_id) })),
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
