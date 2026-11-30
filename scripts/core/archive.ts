import type { DatabaseSync } from 'node:sqlite'
import type { EventRow } from './events-query.js'
import { existsSync } from 'node:fs'
import { archivePathOf } from './bus-path.js'
import { DIRTY_ROWS, IN_ORDER_MARK } from './bus-readings.js'
import { BUSY_TIMEOUT_MS, inTransaction } from './db.js'
import { EITHER_JOURNAL, events, latestTs } from './events-query.js'
import { DECISION_RECORDED, OWNER_WAIT_CLOSED, OWNER_WAIT_OPENED } from './events.js'
import { openDatabase } from './sqlite.js'
import { ofCard as tasksOfCard } from './tasks-query.js'

export const ARCHIVED_CARDS = 'archived_cards'
export const ARCHIVE_GRACE_MS = 24 * 60 * 60_000
export const ARCHIVE_EVERY_MS = 10 * 60_000
export const ARCHIVED_STATES = ['merged', 'closed', 'dropped'] as const
export const CARD_TABLES = ['cards', 'card_bodies', 'card_releases', 'tasks', 'prs'] as const
export const KEPT_LIVE_TYPES: readonly string[] = [OWNER_WAIT_OPENED, OWNER_WAIT_CLOSED, DECISION_RECORDED]

const LIVE_TASK_STATES = ['queued', 'leased']
const ARCHIVE_SCHEMA = 'archive'
const EVENT_COLUMNS = 'id, ts, type, actor, card_id, pr, head, dedupe_key, payload, legacy'
const APPEND_ONLY_DELETE = 'events_no_delete'
const INCREMENTAL_VACUUM = 2

const ARCHIVE_EVENTS = `
CREATE TABLE IF NOT EXISTS ${ARCHIVE_SCHEMA}.events (
  id INTEGER PRIMARY KEY,
  ts TEXT,
  type TEXT NOT NULL,
  actor TEXT,
  card_id INTEGER,
  pr INTEGER,
  head TEXT,
  dedupe_key TEXT NOT NULL,
  payload TEXT NOT NULL,
  legacy INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS ${ARCHIVE_SCHEMA}.${ARCHIVED_CARDS} (
  card_id INTEGER PRIMARY KEY,
  state TEXT NOT NULL,
  pr INTEGER,
  events INTEGER NOT NULL,
  archived_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ${ARCHIVE_SCHEMA}.archived_by_card ON events (card_id, id);
CREATE TRIGGER IF NOT EXISTS ${ARCHIVE_SCHEMA}.archived_no_update BEFORE UPDATE ON events BEGIN SELECT RAISE(ABORT, 'archived events are append-only'); END;
CREATE TRIGGER IF NOT EXISTS ${ARCHIVE_SCHEMA}.archived_no_delete BEFORE DELETE ON events BEGIN SELECT RAISE(ABORT, 'archived events are append-only'); END;
`

const MOVING = `
  INSERT INTO temp.archive_moving (id, card_id)
  SELECT id, card_id FROM main.events
  WHERE legacy = 0 AND type NOT IN (SELECT value FROM json_each(?))
    AND (card_id IN (SELECT card_id FROM temp.archive_cards) OR (card_id IS NULL AND pr IN (SELECT pr FROM temp.archive_prs)))
`

const EVENT_REFERENCES = `
  SELECT m.name AS tbl, f."from" AS col FROM main.sqlite_master AS m, pragma_foreign_key_list(m.name) AS f
  WHERE m.type = 'table' AND f."table" = 'events'
`

export interface CardStanding {
  card: number
  state: string | null
  prs: readonly number[]
  openPr: boolean
  openWait: boolean
}

export type CardStandings = (db: DatabaseSync) => readonly CardStanding[]

export interface ClosedCard {
  card: number
  state: string
  prs: readonly number[]
}

export interface ArchiveCount {
  cards: number
  events: number
}

export interface ArchivedCard {
  card: number
  state: string
  pr: number | null
  events: number
  archivedAt: string
}

function ended(standing: CardStanding): standing is CardStanding & { state: string } {
  return (ARCHIVED_STATES as readonly (string | null)[]).includes(standing.state) && !standing.openPr && !standing.openWait
}

function quietSince(db: DatabaseSync, card: number, before: string): boolean {
  const last = latestTs(db, { card, legacy: EITHER_JOURNAL })
  return (last === null || last <= before) && !tasksOfCard(db, card).some(task => LIVE_TASK_STATES.includes(task.state))
}

export function closedCardsToArchive(db: DatabaseSync, standings: CardStandings, nowMs: number, graceMs: number = ARCHIVE_GRACE_MS): ClosedCard[] {
  const before = new Date(nowMs - graceMs).toISOString()
  return standings(db)
    .filter(ended)
    .filter(standing => quietSince(db, standing.card, before))
    .map(standing => ({ card: standing.card, state: standing.state, prs: standing.prs }))
    .sort((a, b) => a.card - b.card)
}

function hasTable(db: DatabaseSync, schema: string, table: string): boolean {
  return db.prepare(`SELECT 1 FROM ${schema}.sqlite_master WHERE type = 'table' AND name = ?`).get(table) !== undefined
}

function columnsOf(db: DatabaseSync, schema: string, table: string): string[] {
  return (db.prepare(`PRAGMA ${schema}.table_info(${table})`).all() as { name: string }[]).map(column => column.name)
}

function moveCardRows(db: DatabaseSync, table: string): void {
  if (!hasTable(db, ARCHIVE_SCHEMA, table))
    db.exec(`CREATE TABLE ${ARCHIVE_SCHEMA}.${table} AS SELECT * FROM main.${table} WHERE 0`)
  const live = columnsOf(db, 'main', table)
  const shared = columnsOf(db, ARCHIVE_SCHEMA, table).filter(column => live.includes(column)).join(', ')
  const chosen = `card_id IN (SELECT card_id FROM temp.archive_cards)`
  db.exec(`INSERT INTO ${ARCHIVE_SCHEMA}.${table} (${shared}) SELECT ${shared} FROM main.${table} WHERE ${chosen}; DELETE FROM main.${table} WHERE ${chosen};`)
  const snapshot = `${table}_${IN_ORDER_MARK}`
  if (hasTable(db, 'main', snapshot))
    db.exec(`DELETE FROM main.${snapshot} WHERE ${chosen};`)
}

function keepReferencedEvents(db: DatabaseSync): void {
  for (const { tbl, col } of db.prepare(EVENT_REFERENCES).all() as { tbl: string, col: string }[])
    db.exec(`DELETE FROM temp.archive_moving WHERE id IN (SELECT "${col}" FROM main."${tbl}")`)
}

function deleteMovedEvents(db: DatabaseSync): void {
  const guard = db.prepare(`SELECT sql FROM main.sqlite_master WHERE type = 'trigger' AND name = ?`).get(APPEND_ONLY_DELETE) as { sql: string } | undefined
  if (guard !== undefined)
    db.exec(`DROP TRIGGER main.${APPEND_ONLY_DELETE}`)
  db.exec(`DELETE FROM main.events WHERE id IN (SELECT id FROM temp.archive_moving)`)
  if (guard !== undefined)
    db.exec(guard.sql)
}

function moveInto(db: DatabaseSync, cards: readonly ClosedCard[], archivedAt: string): number {
  db.exec(`CREATE TEMP TABLE IF NOT EXISTS archive_cards (card_id INTEGER PRIMARY KEY); DELETE FROM temp.archive_cards;`)
  db.exec(`CREATE TEMP TABLE IF NOT EXISTS archive_prs (pr INTEGER PRIMARY KEY); DELETE FROM temp.archive_prs;`)
  db.exec(`CREATE TEMP TABLE IF NOT EXISTS archive_moving (id INTEGER PRIMARY KEY, card_id INTEGER); DELETE FROM temp.archive_moving;`)
  const chosen = db.prepare('INSERT INTO temp.archive_cards (card_id) VALUES (?)')
  const pulls = db.prepare('INSERT OR IGNORE INTO temp.archive_prs (pr) VALUES (?)')
  for (const card of cards) {
    chosen.run(card.card)
    card.prs.forEach(pr => pulls.run(pr))
  }
  db.prepare(MOVING).run(JSON.stringify(KEPT_LIVE_TYPES))
  for (const table of CARD_TABLES)
    moveCardRows(db, table)
  keepReferencedEvents(db)
  db.exec(`INSERT OR IGNORE INTO ${ARCHIVE_SCHEMA}.events (${EVENT_COLUMNS}) SELECT ${EVENT_COLUMNS} FROM main.events WHERE id IN (SELECT id FROM temp.archive_moving)`)
  const perCard = new Map((db.prepare('SELECT card_id, count(*) AS n FROM temp.archive_moving WHERE card_id IS NOT NULL GROUP BY card_id').all() as { card_id: number, n: number }[]).map(row => [Number(row.card_id), Number(row.n)]))
  const moved = Number((db.prepare('SELECT count(*) AS n FROM temp.archive_moving').get() as { n: number }).n)
  deleteMovedEvents(db)
  if (hasTable(db, 'main', DIRTY_ROWS))
    db.exec(`DELETE FROM main.${DIRTY_ROWS}`)
  const indexed = db.prepare(`INSERT OR REPLACE INTO ${ARCHIVE_SCHEMA}.${ARCHIVED_CARDS} (card_id, state, pr, events, archived_at) VALUES (?, ?, ?, ?, ?)`)
  for (const card of cards)
    indexed.run(card.card, card.state, card.prs.at(-1) ?? null, perCard.get(card.card) ?? 0, archivedAt)
  return moved
}

export function reclaimSpace(db: DatabaseSync): void {
  const mode = Number((db.prepare('PRAGMA auto_vacuum').get() as { auto_vacuum: number }).auto_vacuum)
  db.exec(mode === INCREMENTAL_VACUUM ? 'PRAGMA incremental_vacuum;' : `PRAGMA auto_vacuum = ${INCREMENTAL_VACUUM}; VACUUM;`)
  db.exec('PRAGMA wal_checkpoint(TRUNCATE);')
}

export function archiveClosedCards(db: DatabaseSync, archiveFile: string, standings: CardStandings, nowMs: number, graceMs: number = ARCHIVE_GRACE_MS): ArchiveCount {
  if (closedCardsToArchive(db, standings, nowMs, graceMs).length === 0)
    return { cards: 0, events: 0 }
  db.prepare(`ATTACH DATABASE ? AS ${ARCHIVE_SCHEMA}`).run(archiveFile)
  let count: ArchiveCount
  try {
    db.exec(ARCHIVE_EVENTS)
    count = inTransaction(db, () => {
      const cards = closedCardsToArchive(db, standings, nowMs, graceMs)
      return cards.length === 0 ? { cards: 0, events: 0 } : { cards: cards.length, events: moveInto(db, cards, new Date(nowMs).toISOString()) }
    })
  }
  finally {
    db.exec(`DETACH DATABASE ${ARCHIVE_SCHEMA}`)
  }
  if (count.cards > 0)
    reclaimSpace(db)
  return count
}

function readArchive<T>(archiveFile: string, read: (archive: DatabaseSync) => T, none: T): T {
  if (!existsSync(archiveFile))
    return none
  const archive = openDatabase(archiveFile, { readOnly: true, timeout: BUSY_TIMEOUT_MS })
  try {
    return read(archive)
  }
  finally {
    archive.close()
  }
}

export function archivedCards(archiveFile: string): Map<number, ArchivedCard> {
  return readArchive(archiveFile, (archive) => {
    if (!hasTable(archive, 'main', ARCHIVED_CARDS))
      return new Map<number, ArchivedCard>()
    const rows = archive.prepare(`SELECT card_id, state, pr, events, archived_at FROM ${ARCHIVED_CARDS} ORDER BY card_id`).all() as { card_id: number, state: string, pr: number | null, events: number, archived_at: string }[]
    return new Map(rows.map(row => [Number(row.card_id), { card: Number(row.card_id), state: String(row.state), pr: row.pr === null ? null : Number(row.pr), events: Number(row.events), archivedAt: String(row.archived_at) }]))
  }, new Map<number, ArchivedCard>())
}

export function archiveOfBus(db: DatabaseSync): string | null {
  const file = (db.prepare(`SELECT file FROM pragma_database_list WHERE name = 'main'`).get() as { file: string } | undefined)?.file
  return file === undefined || file === '' ? null : archivePathOf(file)
}

export function archivedInState(db: DatabaseSync, state: typeof ARCHIVED_STATES[number]): number[] {
  const file = archiveOfBus(db)
  return file === null ? [] : [...archivedCards(file).values()].filter(card => card.state === state).map(card => card.card)
}

export function archivedEventsOf(archiveFile: string, card: number): EventRow[] {
  return readArchive(archiveFile, archive => events(archive, { card, legacy: EITHER_JOURNAL }), [])
}

export interface ArchiveParts {
  db: DatabaseSync
  file: string
  standings: CardStandings
  now: () => number
  prefix: string
  paused?: () => boolean
}

export class BusArchive {
  private ranAt = Number.NEGATIVE_INFINITY

  constructor(private readonly parts: ArchiveParts) {}

  step(): string[] {
    const nowMs = this.parts.now()
    if (this.parts.paused?.() === true || nowMs - this.ranAt < ARCHIVE_EVERY_MS)
      return []
    this.ranAt = nowMs
    try {
      const moved = archiveClosedCards(this.parts.db, this.parts.file, this.parts.standings, nowMs)
      return moved.cards === 0 ? [] : [`${this.parts.prefix}moved ${moved.events} events of ${moved.cards} closed cards into ${this.parts.file}; the live bus holds open cards and the cursors`]
    }
    catch (error) {
      return [`${this.parts.prefix}archiving closed cards into ${this.parts.file} failed: ${error instanceof Error ? error.message.split('\n')[0] : String(error)}; the live bus keeps them and the next archive step retries`]
    }
  }
}
