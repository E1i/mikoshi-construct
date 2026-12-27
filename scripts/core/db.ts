import type { DatabaseSync } from 'node:sqlite'
import type { BusEvent } from '../ports/bus-shapes.js'
import type { BusWaitAsk } from './bus-contract.js'
import type { WordedAsk } from './bus-questions.js'
import type { BoundReadOnlyBus } from './bus-readings.js'
import type { OwnerWaitNeed, WaitLift, WaitLiftKind } from './stored-event.js'
import { appendFileSync, existsSync, mkdirSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { BUSY_TIMEOUT_MS } from '../ports/bus-shapes.js'
import { isFullSha } from '../ports/identifier-shapes.js'
import { busIdOfPath, codeStandsInLinkedWorktree } from './bus-path.js'
import { wordedAsk } from './bus-questions.js'
import { OPEN_OWNER_STOP_OF_CARD, OWNER_WAITS, readOnlyBusAt } from './bus-readings.js'
import { events, lastStartedTree } from './events-query.js'
import { OWNER_WAIT_CLOSED, OWNER_WAIT_OPENED, PR_CLOSED, PR_OBSERVED, PROCESS_HEARTBEAT, REJECTED, REVIEW_RECORDED, WITNESS_RECORDED } from './events.js'
import { isActor, prOf } from './identifiers.js'
import { openDatabase } from './sqlite.js'
import { CLOSED_WAIT, isOwnerWaitNeed, isWaitLift, OPEN_WAIT, OWNER_WAIT_NEEDS, WAIT_ID, WAIT_LIFT_KINDS } from './stored-event.js'

export { BUS_DB_VARIABLE, defaultBusPath } from './bus-path.js'
export { BUSY_TIMEOUT_MS }
export type { BusEvent }

export function readOnlyBusPortAt(busPath: string): BoundReadOnlyBus {
  return readOnlyBusAt(busPath, file => openDatabase(file, { readOnly: true, timeout: BUSY_TIMEOUT_MS }))
}

export function busStartedTree(busPath: string, id: string): string | null {
  if (!existsSync(busPath))
    return null
  const db = openDatabase(busPath, { readOnly: true, timeout: BUSY_TIMEOUT_MS })
  try {
    return lastStartedTree(db, Number(id))
  }
  finally {
    db.close()
  }
}

const IN_MEMORY = ':memory:'
export const CACHE_KIB = 262_144

const SCHEMA = `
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

export const HEARTBEATS = 'heartbeats'

export interface Beat {
  process: string
  type: string
  ts: string
  payload: unknown
}

const LATEST_BEAT = `
  INSERT INTO ${HEARTBEATS} (process, type, ts, payload) VALUES (?, ?, ?, ?)
  ON CONFLICT (process, type) DO UPDATE SET ts = excluded.ts, payload = excluded.payload WHERE excluded.ts >= ${HEARTBEATS}.ts
`

function writeBeat(db: DatabaseSync, statement: string, beat: Beat): boolean {
  const result = db.prepare(statement).run(beat.process, beat.type, beat.ts, JSON.stringify(beat.payload))
  return Number(result.changes) === 1
}

export function recordBeat(db: DatabaseSync, beat: Beat): boolean {
  return writeBeat(db, LATEST_BEAT, beat)
}

export const BOARD_TIMER_PROCESS = 'bus:board-timer'
export const BOARD_TIMER_PERIOD_MS = 10_000
export const BOARD_STALE_TICKS = 3

const BUILDING_FIELD = 'building'
const FIRST_UNENDED_START = `${LATEST_BEAT} AND json_extract(${HEARTBEATS}.payload, '$.${BUILDING_FIELD}') IS NULL`

export function recordBoardBeat(db: DatabaseSync, ts: string, building = false): boolean {
  const beat = { process: BOARD_TIMER_PROCESS, type: PROCESS_HEARTBEAT, ts, payload: { process: BOARD_TIMER_PROCESS } }
  return building ? writeBeat(db, FIRST_UNENDED_START, { ...beat, payload: { ...beat.payload, [BUILDING_FIELD]: true } }) : recordBeat(db, beat)
}

export function openBoardBeatWriter(file: string): DatabaseSync {
  return openDatabase(file, { timeout: BUSY_TIMEOUT_MS })
}

export function lastBoardBeat(db: DatabaseSync): { ts: string, building: boolean } | undefined {
  const last = db.prepare(`SELECT ts, json_extract(payload, '$.${BUILDING_FIELD}') IS NOT NULL AS building FROM ${HEARTBEATS} WHERE process = ? AND type = ?`).get(BOARD_TIMER_PROCESS, PROCESS_HEARTBEAT) as { ts: string, building: number } | undefined
  return last && { ts: last.ts, building: last.building === 1 }
}

export const RETIRED_FIELD = 'retired'

const PREVIOUS_GENERATION_BEATS = `
  SELECT process, ts FROM ${HEARTBEATS}
  WHERE type = '${PROCESS_HEARTBEAT}' AND ts < ? AND json_extract(payload, '$.${RETIRED_FIELD}') IS NULL
  ORDER BY process
`

const RETIRE_BEAT = `
  UPDATE ${HEARTBEATS} SET payload = json_set(payload, '$.${RETIRED_FIELD}', ?)
  WHERE process = ? AND type = '${PROCESS_HEARTBEAT}' AND ts = ? AND json_extract(payload, '$.${RETIRED_FIELD}') IS NULL
`

export function retirePreviousGenerationBeats(db: DatabaseSync, generationStart: string, ts: string, processGone: (process: string) => boolean): string[] {
  const rows = db.prepare(PREVIOUS_GENERATION_BEATS).all(generationStart) as { process: string, ts: string }[]
  const retire = db.prepare(RETIRE_BEAT)
  return rows.filter(row => processGone(row.process) && Number(retire.run(ts, row.process, row.ts).changes) === 1).map(row => row.process)
}

const PID_OF_PROCESS = /:([1-9]\d*)$/

export function pidOfProcess(name: string): number | null {
  const found = PID_OF_PROCESS.exec(name)
  return found === null ? null : Number(found[1])
}

export function retirePreviousGeneration(db: DatabaseSync, generationStart: string, ts: string, pidGone: (pid: number) => boolean): string[] {
  return retirePreviousGenerationBeats(db, generationStart, ts, (name) => {
    const pid = pidOfProcess(name)
    return pid !== null && pidGone(pid)
  })
}

const ADDED_COLUMNS: readonly (readonly [string, string, string])[] = [['prs', 'body_sha', 'TEXT'], ['plans', 'gate', 'TEXT'], ['decisions', 'until', 'TEXT'], ['decisions', 'supersedes', 'TEXT'], ['decisions', 'release', 'TEXT'], ['decisions', 'standing', 'INTEGER'], ['mutation_records', 'reason', 'TEXT'], ['mutation_records', 'run', 'INTEGER']]

function addMissingColumns(db: DatabaseSync): void {
  for (const [table, column, type] of ADDED_COLUMNS) {
    const columns = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]
    if (!columns.some(each => each.name === column))
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`)
  }
}

const COLUMNS_BY_TABLE = `
  SELECT tables.name AS tbl, columns.name AS col FROM sqlite_master AS tables JOIN pragma_table_info(tables.name) AS columns
  WHERE tables.type = 'table' AND tables.name NOT LIKE 'sqlite_%'
  ORDER BY tables.name, columns.cid
`

function columnsByTable(db: DatabaseSync): Map<string, string[]> {
  const tables = new Map<string, string[]>()
  for (const { tbl, col } of db.prepare(COLUMNS_BY_TABLE).all() as { tbl: string, col: string }[])
    tables.set(tbl, [...tables.get(tbl) ?? [], col])
  return tables
}

function schemaOfThisCode(): Map<string, string[]> {
  const db = openDatabase(IN_MEMORY, { timeout: BUSY_TIMEOUT_MS })
  try {
    db.exec(SCHEMA)
    return columnsByTable(db)
  }
  finally {
    db.close()
  }
}

function missingFromSchema(db: DatabaseSync): string[] {
  const standing = columnsByTable(db)
  return [...schemaOfThisCode()].flatMap(([table, columns]) => {
    const present = standing.get(table)
    return present === undefined ? [`table ${table}`] : columns.filter(column => !present.includes(column)).map(column => `column ${table}.${column}`)
  })
}

function nameWhatIsMissing(db: DatabaseSync, file: string): void {
  const missing = missingFromSchema(db)
  if (missing.length > 0)
    console.error(`the live bus ${file} is opened as it is by the code of a linked worktree; missing: ${missing.join(', ')}; the bus of main adds them once the card has merged`)
}

export interface BusOpener {
  home: string
  codeDir: string
}

export function openBus(file: string, { home = os.homedir(), codeDir = import.meta.dirname }: Partial<BusOpener> = {}): DatabaseSync {
  mkdirSync(path.dirname(file), { recursive: true })
  const reclaimableFromBirth = !existsSync(file)
  const schemaIsLeftToMain = !reclaimableFromBirth && busIdOfPath(home, file) !== null && codeStandsInLinkedWorktree(codeDir)
  const db = openDatabase(file, { timeout: BUSY_TIMEOUT_MS })
  if (reclaimableFromBirth)
    db.exec('PRAGMA auto_vacuum = INCREMENTAL;')
  db.exec(`PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA cache_size = -${CACHE_KIB};`)
  if (schemaIsLeftToMain) {
    nameWhatIsMissing(db, file)
  }
  else {
    db.exec(SCHEMA)
    addMissingColumns(db)
  }
  if (file !== IN_MEMORY)
    watchLocks(db, { now: () => performance.now(), observe: lockLogger(locksLogOf(file)) })
  return db
}

function checked(event: BusEvent): BusEvent {
  if (event.type === '')
    throw new Error('an event needs a type')
  if (event.dedupeKey === '')
    throw new Error('an event needs a dedupe_key')
  if (!event.legacy && (event.actor === null || !isActor(event.actor)))
    throw new Error(`actor is not one of netwatch | reducer | worker:<kind>:<session> | owner | policy: ${event.actor}`)
  if (!event.legacy && event.ts === null)
    throw new Error('an event needs a ts')
  if (event.pr !== null && prOf(event.pr) === null)
    throw new Error(`pr is not a positive integer: ${event.pr}`)
  if (event.head !== null && !isFullSha(event.head))
    throw new Error(`head is not a full sha: ${event.head}`)
  return event
}

export function appendEvent(db: DatabaseSync, event: BusEvent): boolean {
  const valid = checked(event)
  const result = db.prepare(`
    INSERT INTO events (ts, type, actor, card_id, pr, head, dedupe_key, payload, legacy)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (dedupe_key) DO NOTHING
  `).run(
    valid.ts,
    valid.type,
    valid.actor,
    valid.cardId,
    valid.pr,
    valid.head,
    valid.dedupeKey,
    typeof valid.payload === 'string' ? valid.payload : JSON.stringify(valid.payload),
    valid.legacy ? 1 : 0,
  )
  return Number(result.changes) === 1
}

export { CLOSED_WAIT, isOwnerWaitNeed, isWaitLift, OPEN_OWNER_STOP_OF_CARD, OPEN_WAIT, OWNER_WAIT_NEEDS, OWNER_WAITS, WAIT_ID }
export type { OwnerWaitNeed, WaitLift, WaitLiftKind }
export const OWNER_ANSWER_LIFT: WaitLift = { on: ['owner-answer'] }

const HELD_AT_OPEN: readonly WaitLiftKind[] = ['passed-on-head', 'pr-merged']

export type OwnerWaitAsk = BusWaitAsk

const UNCLOSED_WAIT_OF = `
  SELECT json_extract(opened.payload, '$.id') AS id FROM events AS opened
  WHERE opened.type = '${OWNER_WAIT_OPENED}' AND opened.legacy = 0
    AND json_extract(opened.payload, '$.need') = ? AND json_extract(opened.payload, '$.command') IS ? AND json_extract(opened.payload, '$.pr') IS ?
    AND NOT EXISTS (SELECT 1 FROM events AS closed WHERE closed.type = '${OWNER_WAIT_CLOSED}' AND json_extract(closed.payload, '$.id') = json_extract(opened.payload, '$.id'))
  ORDER BY opened.id
`

const GREEN_WITNESS = 'green'
const PASSED_REVIEW = 'pass'

function refusedByTheReducer(db: DatabaseSync, id: string): boolean {
  return events(db, { types: [REJECTED], keys: [`${REJECTED}:${OWNER_WAIT_OPENED}:${id}`], limit: 1 }).length > 0
}

export function currentHeadOf(db: DatabaseSync, pr: number): string | null {
  return events(db, { types: [PR_OBSERVED], pr, newestFirst: true }).find(observed => observed.head !== null)?.head ?? null
}

function latestVerdict(db: DatabaseSync, type: string, pr: number, head: string): unknown {
  return events(db, { types: [type], pr, head, newestFirst: true, limit: 1 })[0]?.data?.verdict
}

export function headPassed(db: DatabaseSync, pr: number): string | null {
  const head = currentHeadOf(db, pr)
  if (head === null)
    return null
  return latestVerdict(db, WITNESS_RECORDED, pr, head) === GREEN_WITNESS && latestVerdict(db, REVIEW_RECORDED, pr, head) === PASSED_REVIEW ? head : null
}

export function mergeOfPr(db: DatabaseSync, pr: number): number | null {
  return events(db, { types: [PR_CLOSED], pr }).find(closed => closed.data?.merged === true)?.id ?? null
}

export function liftHeldAtOpen(db: DatabaseSync, ask: Pick<OwnerWaitAsk, 'lift' | 'pr'>): WaitLiftKind | null {
  const pr = ask.pr
  if (pr === undefined || ask.lift === undefined)
    return null
  const held: Record<string, () => boolean> = {
    'passed-on-head': () => headPassed(db, pr) !== null,
    'pr-merged': () => mergeOfPr(db, pr) !== null,
  }
  return ask.lift.on.find(kind => HELD_AT_OPEN.includes(kind) && held[kind]!()) ?? null
}

function nextWaitId(db: DatabaseSync): string {
  const ids = db.prepare(`SELECT json_extract(payload, '$.id') AS id FROM events WHERE type = '${OWNER_WAIT_OPENED}'`).all() as { id: unknown }[]
  const numbers = ids.map(row => WAIT_ID.exec(typeof row.id === 'string' ? row.id : '')?.[1]).filter(found => found !== undefined).map(Number)
  return `Q${Math.max(0, ...numbers) + 1}`
}

function openForTheSameReason(db: DatabaseSync, ask: WordedAsk, closedWaits: readonly string[] | null): string | null {
  if (ask.card === undefined || closedWaits === null)
    return null
  const sameReason = events(db, { types: [OWNER_WAIT_OPENED], card: ask.card })
    .filter(opened => opened.data?.need === ask.need && (opened.data?.command ?? null) === (ask.command ?? null) && opened.data?.text === ask.text)
    .map(opened => String(opened.data?.id))
  return sameReason.find(id => !closedWaits.includes(id) && !events(db, { types: [OWNER_WAIT_CLOSED] }).some(closed => closed.data?.id === id) && !refusedByTheReducer(db, id)) ?? null
}

export function openOwnerWait(db: DatabaseSync, ts: string, actor: string, ask: OwnerWaitAsk, closedWaits: readonly string[] | null = null): string {
  return openedWait(db, ts, actor, wordedAsk(ask), closedWaits)
}

function openedWait(db: DatabaseSync, ts: string, actor: string, ask: WordedAsk, closedWaits: readonly string[] | null): string {
  if (ask.lift !== undefined && !isWaitLift(ask.lift))
    throw new Error(`an owner wait names a lift that is not one of ${WAIT_LIFT_KINDS.join(' | ')}: ${JSON.stringify(ask.lift)}; nothing written`)
  const standing = openForTheSameReason(db, ask, closedWaits)
  if (standing !== null)
    return standing
  const id = nextWaitId(db)
  const { need, text, ...named } = ask
  appendEvent(db, { ts, type: OWNER_WAIT_OPENED, actor, cardId: ask.card ?? null, pr: ask.pr ?? null, head: null, dedupeKey: `${OWNER_WAIT_OPENED}:${id}`, payload: { id, need, text, ...named }, legacy: false })
  return id
}

export function openBusWait(db: DatabaseSync, closedWaits: readonly string[], ts: string, actor: string, ask: OwnerWaitAsk): string {
  return openWordedWait(db, closedWaits, ts, actor, wordedAsk(ask))
}

export function openWordedWait(db: DatabaseSync, closedWaits: readonly string[], ts: string, actor: string, ask: WordedAsk): string {
  const unclosed = db.prepare(UNCLOSED_WAIT_OF).all(ask.need, ask.command ?? null, ask.pr ?? null) as { id: string }[]
  return unclosed.find(wait => !closedWaits.includes(wait.id) && !refusedByTheReducer(db, wait.id))?.id ?? openedWait(db, ts, actor, ask, closedWaits)
}

const UNREDUCED_CLOSE_OF = `
  SELECT 1 FROM events
  WHERE type = '${OWNER_WAIT_CLOSED}' AND legacy = 0 AND json_extract(payload, '$.id') = ? AND id > (SELECT user_version FROM pragma_user_version)
`

export function closeOwnerWait(db: DatabaseSync, ts: string, actor: string, id: string, answer: string, request: number): boolean {
  if (db.prepare(UNREDUCED_CLOSE_OF).get(id) !== undefined)
    return false
  return appendEvent(db, { ts, type: OWNER_WAIT_CLOSED, actor, cardId: null, pr: null, head: null, dedupeKey: `${OWNER_WAIT_CLOSED}:${id}:${request}`, payload: { id, answer, request }, legacy: false })
}

export const LOCKS_LOG = 'locks.log'
export const LOGGED_HOLD_MS = 2_000
export const LOGGED_WAIT_MS = 5_000

export type LockOutcome = 'commit' | 'rollback' | 'not-taken'

export interface LockReading {
  caller: () => string
  waitMs: number
  holdMs: number | null
  outcome: LockOutcome
}

export interface LockWatch {
  now: () => number
  observe: (reading: LockReading) => void
}

export interface LockHolder {
  pid: number
  argv: readonly string[]
}

const UNWATCHED: LockWatch = { now: () => 0, observe: () => {} }
const watches = new WeakMap<DatabaseSync, LockWatch>()

export function watchLocks(db: DatabaseSync, watch: LockWatch): void {
  watches.set(db, watch)
}

export function locksLogOf(busFile: string): string {
  return path.join(path.dirname(busFile), 'bus', LOCKS_LOG)
}

function callerOf(site: Error): string {
  const frame = site.stack?.split('\n')[2]?.trim() ?? ''
  return frame.startsWith('at ') ? frame.slice(3) : frame
}

function lockLine(holder: LockHolder, reading: LockReading, what: 'wait' | 'hold', ms: number): string {
  return `${JSON.stringify({ ts: new Date().toISOString(), pid: holder.pid, argv: holder.argv.join(' '), caller: reading.caller(), what, ms: Math.round(ms), outcome: reading.outcome })}\n`
}

export function lockLogger(file: string, holder: LockHolder = { pid: process.pid, argv: process.argv }): (reading: LockReading) => void {
  return (reading) => {
    const lines = [
      ...(reading.waitMs > LOGGED_WAIT_MS ? [lockLine(holder, reading, 'wait', reading.waitMs)] : []),
      ...(reading.holdMs !== null && reading.holdMs > LOGGED_HOLD_MS ? [lockLine(holder, reading, 'hold', reading.holdMs)] : []),
    ]
    if (lines.length === 0)
      return
    try {
      mkdirSync(path.dirname(file), { recursive: true })
      appendFileSync(file, lines.join(''))
    }
    catch (error) {
      console.error(`the ${LOCKS_LOG} line was not written: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
}

export function inTransaction<T>(db: DatabaseSync, work: () => T): T {
  const site = new Error('lock site')
  const watch = watches.get(db) ?? UNWATCHED
  const caller = (): string => callerOf(site)
  const asked = watch.now()
  try {
    db.exec('BEGIN IMMEDIATE')
  }
  catch (error) {
    watch.observe({ caller, waitMs: watch.now() - asked, holdMs: null, outcome: 'not-taken' })
    throw error
  }
  const taken = watch.now()
  const settled = (outcome: LockOutcome): void => watch.observe({ caller, waitMs: taken - asked, holdMs: watch.now() - taken, outcome })
  try {
    const result = work()
    db.exec('COMMIT')
    settled('commit')
    return result
  }
  catch (error) {
    db.exec('ROLLBACK')
    settled('rollback')
    throw error
  }
}
