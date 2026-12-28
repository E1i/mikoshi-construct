import type { DatabaseSync } from 'node:sqlite'
import type { Fold, StoredEvent } from '../../../core/events/stored-event.js'
import type { BusProjection } from '../../../core/ports/bus-contract.js'

export const EITHER_JOURNAL = 'either'

export const OWNER_WAITS_TABLE = 'owner_waits'
export const HEARTBEATS = 'heartbeats'
export const NODE_CURSORS = 'node_cursors'
export const BUS_VERSION_RECORD = 'PRAGMA application_id'
export const UNRECORDED_VERSION = 1
export const NO_APPLICATION_ID = 0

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
  release TEXT,
  standing INTEGER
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
CREATE TABLE IF NOT EXISTS mutation_records (
  id TEXT PRIMARY KEY,
  file TEXT NOT NULL,
  line INTEGER NOT NULL,
  operator TEXT NOT NULL,
  source TEXT NOT NULL,
  replacement TEXT NOT NULL,
  card_id INTEGER NOT NULL,
  pr INTEGER NOT NULL,
  release TEXT,
  module TEXT,
  state TEXT NOT NULL,
  event_id INTEGER NOT NULL REFERENCES events(id),
  reason TEXT,
  run INTEGER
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

export const PROJECTION_ORDER: Readonly<Record<string, string>> = { prs: 'pr', cards: 'card_id', tasks: 'task_key', mains: 'sha', chains: 'dir', roles: 'role', decisions: 'decision_id', card_bodies: 'card_id', plans: 'plan_id', card_releases: 'card_id', plan_items: 'plan_id, item_id', [OWNER_WAITS_TABLE]: 'id', mutation_records: 'id' }
export const IN_ORDER_MARK = 'snapshot'
const REDUCED_IN_ORDER_MARKS = [IN_ORDER_MARK, 'decisions', OWNER_WAITS_TABLE]

const BUS_DIR_BESIDE_THE_DB = 'bus'
const BUS_WORKTREES_DIR = 'worktrees'

export function busWorktreeHomeOf(busPath: string): string {
  const slash = busPath.lastIndexOf('/')
  const besideTheDb = slash < 0 ? '' : busPath.slice(0, slash + 1)
  return `${besideTheDb}${BUS_DIR_BESIDE_THE_DB}/${BUS_WORKTREES_DIR}`
}

export const FAKE_WORKTREE_HOME_VARIABLE = 'CONSTRUCT_WORKTREE_HOME'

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

export interface EventsQuery {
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

export type EventData = Record<string, unknown>

export interface EventRow extends StoredEvent {
  actor: string | null
  legacy: boolean
  data: EventData | null
}

export interface JournalRow extends StoredEvent {
  actor: string | null
  legacy: boolean
  data: EventData
}

export type ReduceScope = 'pending' | 'rebuild'

export interface ReduceCount {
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
export const FULL_SHA = /^[0-9a-f]{40}$/
const DECISIONS_CUT_OVER = 'decisions.cut-over'
export const REJECTED = 'reducer.rejected'
const REDUCER_ACTOR = 'reducer'

export function positiveInteger(value: number): boolean {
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

export function dataOf(payload: string): EventData | null {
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

export function taskKeyOf(payload: string): unknown {
  return dataOf(payload)?.task_key
}

export function storedOf(row: EventRow): StoredEvent {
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

export function matches(row: EventRow, query: EventsQuery): boolean {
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
const COLUMNS_ADDED_TO_MUTATION_RECORDS = { reason: 'TEXT', run: 'INTEGER' }

function addTheColumnsOfMutationRecords(db: DatabaseSync): void {
  const present = db.prepare('SELECT name FROM pragma_table_info(\'mutation_records\')').all().map(row => row.name)
  for (const [column, type] of Object.entries(COLUMNS_ADDED_TO_MUTATION_RECORDS)) {
    if (!present.includes(column))
      db.exec(`ALTER TABLE mutation_records ADD COLUMN ${column} ${type}`)
  }
}

function laySchemaWhereWritable(db: DatabaseSync): void {
  try {
    db.exec(STORE_SCHEMA)
    addTheColumnsOfMutationRecords(db)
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
