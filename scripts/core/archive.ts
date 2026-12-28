import type { DatabaseSync } from 'node:sqlite'
import type { EventRow } from './events-query.js'
import { copyFileSync, existsSync, rmSync, statfsSync, statSync } from 'node:fs'
import path from 'node:path'
import { DIRTY_ROWS, IN_ORDER_MARK } from './bus-readings.js'
import { BUSY_TIMEOUT_MS, inTransaction } from './db.js'
import { EITHER_JOURNAL, events, latestTs } from './events-query.js'
import { CARD_ADMITTED, CARD_DROPPED, DECISION_RECORDED, MUTATION_GONE, MUTATION_KILLED, MUTATION_SURVIVED, MUTATION_UNCHECKED, OWNER_WAIT_CLOSED, OWNER_WAIT_OPENED, REVIVE_SOURCE } from './events/events.js'
import { archivePathOf } from './layout/bus-path.js'
import { Slot } from './layout/slot.js'
import { openDatabase } from './sqlite.js'
import { ofCard as tasksOfCard } from './tasks-query.js'

export const ARCHIVED_CARDS = 'archived_cards'
export const ARCHIVE_GRACE_MS = 24 * 60 * 60_000
export const ARCHIVE_EVERY_MS = 10 * 60_000
export const ARCHIVED_STATES = ['merged', 'closed', 'dropped'] as const
export const CARD_TABLES = ['cards', 'card_bodies', 'card_releases', 'tasks', 'prs'] as const
export const KEPT_LIVE_TYPES: readonly string[] = [OWNER_WAIT_OPENED, OWNER_WAIT_CLOSED, DECISION_RECORDED, MUTATION_SURVIVED, MUTATION_UNCHECKED, MUTATION_KILLED, MUTATION_GONE]
export const CARD_ROW_KEYS: Readonly<Record<typeof CARD_TABLES[number], string>> = { cards: 'card_id', card_bodies: 'card_id', card_releases: 'card_id', tasks: 'task_key', prs: 'pr' }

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

const CHOSEN = 'card_id IN (SELECT card_id FROM temp.archive_cards)'

function copyCardRows(db: DatabaseSync, table: string): void {
  if (!hasTable(db, ARCHIVE_SCHEMA, table))
    db.exec(`CREATE TABLE ${ARCHIVE_SCHEMA}.${table} AS SELECT * FROM main.${table} WHERE 0`)
  const live = columnsOf(db, 'main', table)
  const shared = columnsOf(db, ARCHIVE_SCHEMA, table).filter(column => live.includes(column)).join(', ')
  db.exec(`DELETE FROM ${ARCHIVE_SCHEMA}.${table} WHERE ${CHOSEN}; INSERT INTO ${ARCHIVE_SCHEMA}.${table} (${shared}) SELECT ${shared} FROM main.${table} WHERE ${CHOSEN};`)
}

function amongArchivedRows(key: string): string {
  return `${key} IN (SELECT k FROM temp.archive_rows)`
}

function chooseArchivedRows(db: DatabaseSync, table: string, snapshot: string | null, key: string): void {
  db.exec(`CREATE TEMP TABLE IF NOT EXISTS archive_rows (k PRIMARY KEY); DELETE FROM temp.archive_rows;`)
  db.exec(`INSERT INTO temp.archive_rows SELECT ${key} FROM main.${table} WHERE ${CHOSEN};`)
  if (snapshot !== null)
    db.exec(`INSERT OR IGNORE INTO temp.archive_rows SELECT ${key} FROM main.${snapshot} WHERE ${CHOSEN} AND ${key} NOT IN (SELECT ${key} FROM main.${table});`)
}

function deleteCardRows(db: DatabaseSync, table: typeof CARD_TABLES[number]): void {
  const key = CARD_ROW_KEYS[table]
  const inOrder = `${table}_${IN_ORDER_MARK}`
  const snapshot = hasTable(db, 'main', inOrder) ? inOrder : null
  chooseArchivedRows(db, table, snapshot, key)
  db.exec(`DELETE FROM main.${table} WHERE ${amongArchivedRows(key)};`)
  if (snapshot !== null)
    db.exec(`DELETE FROM main.${snapshot} WHERE ${amongArchivedRows(key)};`)
  if (hasTable(db, 'main', DIRTY_ROWS))
    db.exec(`DELETE FROM main.${DIRTY_ROWS} WHERE tbl = '${table}' AND ${amongArchivedRows('k1')};`)
}

function movesWithTheCards(table: string): boolean {
  return (CARD_TABLES as readonly string[]).some(moving => table === moving || table === `${moving}_${IN_ORDER_MARK}`)
}

function keepReferencedEvents(db: DatabaseSync): void {
  for (const { tbl, col } of db.prepare(EVENT_REFERENCES).all() as { tbl: string, col: string }[])
    db.exec(`DELETE FROM temp.archive_moving WHERE id IN (SELECT "${col}" FROM main."${tbl}"${movesWithTheCards(tbl) ? ` WHERE NOT ${CHOSEN}` : ''})`)
}

function deleteArchivedEvents(db: DatabaseSync): void {
  const guard = db.prepare(`SELECT sql FROM main.sqlite_master WHERE type = 'trigger' AND name = ?`).get(APPEND_ONLY_DELETE) as { sql: string } | undefined
  if (guard !== undefined)
    db.exec(`DROP TRIGGER main.${APPEND_ONLY_DELETE}`)
  db.exec(`DELETE FROM main.events WHERE id IN (SELECT id FROM temp.archive_moving) AND id IN (SELECT id FROM ${ARCHIVE_SCHEMA}.events)`)
  if (guard !== undefined)
    db.exec(guard.sql)
}

function chooseMoving(db: DatabaseSync, cards: readonly ClosedCard[]): void {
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
  keepReferencedEvents(db)
}

function copyIntoArchive(db: DatabaseSync, cards: readonly ClosedCard[], archivedAt: string): number {
  for (const table of CARD_TABLES)
    copyCardRows(db, table)
  db.exec(`INSERT OR IGNORE INTO ${ARCHIVE_SCHEMA}.events (${EVENT_COLUMNS}) SELECT ${EVENT_COLUMNS} FROM main.events WHERE id IN (SELECT id FROM temp.archive_moving)`)
  const perCard = new Map((db.prepare('SELECT card_id, count(*) AS n FROM temp.archive_moving WHERE card_id IS NOT NULL GROUP BY card_id').all() as { card_id: number, n: number }[]).map(row => [Number(row.card_id), Number(row.n)]))
  const indexed = db.prepare(`INSERT OR REPLACE INTO ${ARCHIVE_SCHEMA}.${ARCHIVED_CARDS} (card_id, state, pr, events, archived_at) VALUES (?, ?, ?, ?, ?)`)
  for (const card of cards)
    indexed.run(card.card, card.state, card.prs.at(-1) ?? null, perCard.get(card.card) ?? 0, archivedAt)
  return Number((db.prepare('SELECT count(*) AS n FROM temp.archive_moving').get() as { n: number }).n)
}

function deleteFromLive(db: DatabaseSync): void {
  for (const table of CARD_TABLES)
    deleteCardRows(db, table)
  deleteArchivedEvents(db)
}

export function autoVacuumOf(db: DatabaseSync): number {
  return Number((db.prepare('PRAGMA auto_vacuum').get() as { auto_vacuum: number }).auto_vacuum)
}

function busyTimeoutOf(db: DatabaseSync): number {
  return Number(Object.values(db.prepare('PRAGMA busy_timeout').get() as Record<string, number>)[0])
}

function truncateWithoutWaiting(db: DatabaseSync): void {
  const waits = busyTimeoutOf(db)
  db.exec('PRAGMA busy_timeout = 0;')
  try {
    db.exec('PRAGMA wal_checkpoint(TRUNCATE);')
  }
  finally {
    db.exec(`PRAGMA busy_timeout = ${waits};`)
  }
}

export function reclaimSpace(db: DatabaseSync, backlogDrained: boolean = true): void {
  if (autoVacuumOf(db) === INCREMENTAL_VACUUM)
    db.exec('PRAGMA incremental_vacuum;')
  if (backlogDrained)
    truncateWithoutWaiting(db)
  else
    db.exec('PRAGMA wal_checkpoint(PASSIVE);')
}

export const FREE_DISK_FACTOR = 2

export interface ConversionParts {
  now: () => Date
  freeBytes: (dir: string) => number
  backup: (bus: DatabaseSync, from: string, to: string) => void
  prefix: string
}

function diskFree(dir: string): number {
  const fs = statfsSync(dir)
  return Number(fs.bavail) * Number(fs.bsize)
}

function checkpointAndCopy(bus: DatabaseSync, from: string, to: string): void {
  bus.exec('PRAGMA wal_checkpoint(TRUNCATE);')
  copyFileSync(from, to)
}

function bytesOnDisk(busPath: string): number {
  const wal = `${busPath}-wal`
  return statSync(busPath).size + (existsSync(wal) ? statSync(wal).size : 0)
}

export function backupBeforeConversionOf(busPath: string, at: Date): string {
  return path.join(path.dirname(busPath), `${path.basename(busPath)}.before-incremental-${at.toISOString().replace(/[:.]/g, '-')}`)
}

const AT_START: ConversionParts = { now: () => new Date(), freeBytes: diskFree, backup: checkpointAndCopy, prefix: '' }

export function convertBusAtStart(busPath: string, given: Partial<ConversionParts> = {}): string[] {
  const parts = { ...AT_START, ...given }
  if (!existsSync(busPath))
    return []
  const bus = openDatabase(busPath, { timeout: BUSY_TIMEOUT_MS })
  try {
    if (autoVacuumOf(bus) === INCREMENTAL_VACUUM)
      return []
    const before = bytesOnDisk(busPath)
    const free = parts.freeBytes(path.dirname(busPath))
    if (free < FREE_DISK_FACTOR * before)
      return [`${parts.prefix}the one-time conversion of ${busPath} to incremental auto-vacuum is skipped: ${free} bytes free beside it, it needs ${FREE_DISK_FACTOR * before} (${FREE_DISK_FACTOR}x the bus); the bus starts as is and the next start tries again`]
    const backup = backupBeforeConversionOf(busPath, parts.now())
    try {
      parts.backup(bus, busPath, backup)
    }
    catch (error) {
      rmSync(backup, { force: true })
      return [`${parts.prefix}the one-time conversion of ${busPath} to incremental auto-vacuum is skipped: the backup ${backup} failed: ${firstLine(error)}; the bus starts as is and the next start tries again`]
    }
    const started = performance.now()
    bus.exec('PRAGMA auto_vacuum = INCREMENTAL; VACUUM; PRAGMA wal_checkpoint(TRUNCATE);')
    const seconds = ((performance.now() - started) / 1000).toFixed(1)
    return [`${parts.prefix}converted ${busPath} to incremental auto-vacuum once, before any thread started, in ${seconds} s (${before} → ${bytesOnDisk(busPath)} bytes); the copy from before is ${backup}`]
  }
  catch (error) {
    return [`${parts.prefix}the one-time conversion of ${busPath} to incremental auto-vacuum failed: ${firstLine(error)}; the bus starts as is and the next start tries again`]
  }
  finally {
    bus.close()
  }
}

export interface ArchiveChunk extends ArchiveCount {
  waiting: number
}

function eventsPerCard(db: DatabaseSync, cards: readonly ClosedCard[]): Map<number, number> {
  const rows = db.prepare('SELECT card_id, count(*) AS n FROM main.events WHERE card_id IN (SELECT value FROM json_each(?)) GROUP BY card_id').all(JSON.stringify(cards.map(card => card.card))) as { card_id: number, n: number }[]
  return new Map(rows.map(row => [Number(row.card_id), Number(row.n)]))
}

function withinEventBudget(db: DatabaseSync, cards: readonly ClosedCard[], eventBudget: number): ClosedCard[] {
  if (!Number.isFinite(eventBudget))
    return [...cards]
  const sizes = eventsPerCard(db, cards)
  const taken: ClosedCard[] = []
  let spent = 0
  for (const card of cards) {
    const size = sizes.get(card.card) ?? 0
    if (taken.length > 0 && spent + size > eventBudget)
      break
    taken.push(card)
    spent += size
  }
  return taken
}

export function archiveClosedCardsInChunk(db: DatabaseSync, archiveFile: string, standings: CardStandings, nowMs: number, eventBudget: number, graceMs: number = ARCHIVE_GRACE_MS): ArchiveChunk {
  const closed = closedCardsToArchive(db, standings, nowMs, graceMs)
  if (closed.length === 0)
    return { cards: 0, events: 0, waiting: 0 }
  const cards = withinEventBudget(db, closed, eventBudget)
  db.prepare(`ATTACH DATABASE ? AS ${ARCHIVE_SCHEMA}`).run(archiveFile)
  try {
    db.exec(ARCHIVE_EVENTS)
    chooseMoving(db, cards)
    const events = inTransaction(db, () => copyIntoArchive(db, cards, new Date(nowMs).toISOString()))
    inTransaction(db, () => deleteFromLive(db))
    return { cards: cards.length, events, waiting: closed.length - cards.length }
  }
  finally {
    db.exec(`DETACH DATABASE ${ARCHIVE_SCHEMA}`)
  }
}

export function archiveClosedCards(db: DatabaseSync, archiveFile: string, standings: CardStandings, nowMs: number, graceMs: number = ARCHIVE_GRACE_MS): ArchiveCount {
  const { cards, events } = archiveClosedCardsInChunk(db, archiveFile, standings, nowMs, Number.POSITIVE_INFINITY, graceMs)
  return { cards, events }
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

function indexedCards(archive: DatabaseSync): Map<number, ArchivedCard> {
  if (!hasTable(archive, 'main', ARCHIVED_CARDS))
    return new Map<number, ArchivedCard>()
  const rows = archive.prepare(`SELECT card_id, state, pr, events, archived_at FROM ${ARCHIVED_CARDS} ORDER BY card_id`).all() as { card_id: number, state: string, pr: number | null, events: number, archived_at: string }[]
  return new Map(rows.map(row => [Number(row.card_id), { card: Number(row.card_id), state: String(row.state), pr: row.pr === null ? null : Number(row.pr), events: Number(row.events), archivedAt: String(row.archived_at) }]))
}

export function archivedCards(archiveFile: string): Map<number, ArchivedCard> {
  return readArchive(archiveFile, indexedCards, new Map<number, ArchivedCard>())
}

export function archiveOfBus(db: DatabaseSync): string | null {
  const file = (db.prepare(`SELECT file FROM pragma_database_list WHERE name = 'main'`).get() as { file: string } | undefined)?.file
  return file === undefined || file === '' ? null : archivePathOf(file)
}

const LATEST_REVIVES = `
  SELECT revived.card_id AS card, max(revived.ts) AS ts
  FROM json_each(?) AS archived CROSS JOIN events AS revived ON revived.card_id = archived.value
  WHERE +revived.type = '${CARD_ADMITTED}' AND revived.legacy = 0 AND json_extract(revived.payload, '$.source') = '${REVIVE_SOURCE}'
  GROUP BY revived.card_id
`

function revivedSinceArchived(db: DatabaseSync, archived: ReadonlyMap<number, ArchivedCard>): ReadonlySet<number> {
  const revives = db.prepare(LATEST_REVIVES).all(JSON.stringify([...archived.keys()])) as { card: number, ts: string }[]
  return new Set(revives.filter(({ card, ts }) => ts >= archived.get(Number(card))!.archivedAt).map(({ card }) => Number(card)))
}

export function archivedInState(db: DatabaseSync, state?: typeof ARCHIVED_STATES[number]): number[] {
  const file = archiveOfBus(db)
  const archived = file === null ? new Map<number, ArchivedCard>() : archivedCards(file)
  if (archived.size === 0)
    return []
  const revived = revivedSinceArchived(db, archived)
  return [...archived.values()].filter(card => (state === undefined || card.state === state) && !revived.has(card.card)).map(card => card.card)
}

interface CardDrop {
  card: number
  ts: string
}

interface ArchiveIndex {
  cards: ReadonlyMap<number, ArchivedCard>
  revived: ReadonlySet<number>
  dropsOfPrs: ReadonlyMap<number, CardDrop>
}

interface HeldArchive {
  rebuilding: boolean
  index: ArchiveIndex | null
}

const LATEST_DROPS = `SELECT card_id AS card, max(ts) AS ts FROM events WHERE type = '${CARD_DROPPED}' AND legacy = 0 AND card_id IN (SELECT value FROM json_each(?)) GROUP BY card_id`
const PULLS_OF_CARDS = 'SELECT DISTINCT pr, card_id AS card FROM events WHERE card_id IN (SELECT value FROM json_each(?)) AND pr IS NOT NULL'
const EMPTY_INDEX: ArchiveIndex = { cards: new Map(), revived: new Set(), dropsOfPrs: new Map() }
const heldArchives = new Slot<HeldArchive>(Symbol('held archive'))

function latestDropsIn(journals: readonly DatabaseSync[], cards: ReadonlyMap<number, ArchivedCard>): ReadonlyMap<number, CardDrop> {
  const drops = new Map<number, CardDrop>()
  const archived = JSON.stringify([...cards.keys()])
  for (const { card, ts } of journals.flatMap(journal => journal.prepare(LATEST_DROPS).all(archived) as unknown as CardDrop[])) {
    if (ts > (drops.get(card)?.ts ?? ''))
      drops.set(card, { card, ts })
  }
  return drops
}

function dropsByPr(archive: DatabaseSync, cards: ReadonlyMap<number, ArchivedCard>, drops: ReadonlyMap<number, CardDrop>): ReadonlyMap<number, CardDrop> {
  const named = archive.prepare(PULLS_OF_CARDS).all(JSON.stringify([...drops.keys()])) as { pr: number, card: number }[]
  const indexed = [...drops.keys()].flatMap((card) => {
    const pr = cards.get(card)?.pr ?? null
    return pr === null ? [] : [{ pr, card }]
  })
  return new Map([...named, ...indexed].map(({ pr, card }) => [pr, drops.get(card)!]))
}

function readIndexOf(db: DatabaseSync): ArchiveIndex {
  const file = archiveOfBus(db)
  if (file === null)
    return EMPTY_INDEX
  return readArchive(file, (archive) => {
    const cards = indexedCards(archive)
    if (cards.size === 0)
      return EMPTY_INDEX
    return { cards, revived: revivedSinceArchived(db, cards), dropsOfPrs: dropsByPr(archive, cards, latestDropsIn([archive, db], cards)) }
  }, EMPTY_INDEX)
}

function archiveIndexOf(db: DatabaseSync): ArchiveIndex {
  const held = heldArchives.get(db)
  if (held === undefined)
    return readIndexOf(db)
  held.index ??= readIndexOf(db)
  return held.index
}

function rebuilding(db: DatabaseSync): boolean {
  return heldArchives.get(db)?.rebuilding === true
}

export function readingTheArchiveOnce<T>(db: DatabaseSync, scope: 'pending' | 'rebuild', work: () => T): T {
  heldArchives.set(db, { rebuilding: scope === 'rebuild', index: null })
  try {
    return work()
  }
  finally {
    heldArchives.delete(db)
  }
}

export function withArchivedStates(db: DatabaseSync, cardIds: readonly number[], inTheTable: ReadonlyMap<number, string | null>): Map<number, string | null> {
  const states = new Map(inTheTable)
  const asked = rebuilding(db) ? cardIds : cardIds.filter(card => !inTheTable.has(card))
  if (asked.length === 0)
    return states
  const { cards, revived } = archiveIndexOf(db)
  for (const card of asked) {
    const archived = cards.get(card)
    if (archived !== undefined && !(inTheTable.has(card) && revived.has(card)))
      states.set(card, archived.state)
  }
  return states
}

export interface WaitBeforeTheEnd {
  card: number | null
  pr: number | null
  openedAt: string
}

export function endAfterTheWaitOpened(db: DatabaseSync, { card, pr, openedAt }: WaitBeforeTheEnd): string | null {
  if (!rebuilding(db))
    return null
  const { cards, dropsOfPrs } = archiveIndexOf(db)
  const archived = card === null ? undefined : cards.get(card)
  if (archived !== undefined && openedAt < archived.archivedAt)
    return `card #${archived.card} ${archived.state}`
  const drop = pr === null ? undefined : dropsOfPrs.get(pr)
  return drop !== undefined && openedAt <= drop.ts ? `card #${drop.card} dropped` : null
}

export function leaveArchivedCardsOutOfTheShadows(db: DatabaseSync): void {
  const { cards, revived } = archiveIndexOf(db)
  const ended = JSON.stringify([...cards.keys()].filter(card => !revived.has(card)))
  for (const table of CARD_TABLES)
    db.prepare(`DELETE FROM temp.${table} WHERE card_id IN (SELECT value FROM json_each(?))`).run(ended)
}

export interface ArchivedBoardCard {
  id: number
  state: string
  stage: 'merged' | 'dropped'
  lane: null
  line: null
  since: string
  body: boolean
  closed: boolean
  closedAt: string
  parent?: never
}

function boardCardOf(card: ArchivedCard): ArchivedBoardCard {
  return { id: card.card, state: card.state, stage: card.state === 'dropped' ? 'dropped' : 'merged', lane: null, line: null, since: card.archivedAt, body: false, closed: true, closedAt: card.archivedAt }
}

export function withArchivedCards<F extends { cards: readonly { id: number }[] }>(facts: F, db: DatabaseSync): Omit<F, 'cards'> & { cards: (F['cards'][number] | ArchivedBoardCard)[] } {
  const file = archiveOfBus(db)
  const shown = new Set(facts.cards.map(card => card.id))
  const archived = file === null ? [] : [...archivedCards(file).values()].filter(card => !shown.has(card.card)).map(boardCardOf)
  return { ...facts, cards: [...facts.cards, ...archived] }
}

export function archivedEventsOf(archiveFile: string, card: number): EventRow[] {
  return readArchive(archiveFile, archive => events(archive, { card, legacy: EITHER_JOURNAL }), [])
}

export interface ArchivedCardRecord {
  state: string
  events: EventRow[]
}

export function archivedCardOf(db: DatabaseSync, cardId: number): ArchivedCardRecord | null {
  const file = archiveOfBus(db)
  const card = file === null ? undefined : archivedCards(file).get(cardId)
  if (file === null || card === undefined)
    return null
  const own = archivedEventsOf(file, cardId)
  const prs = new Set([card.pr, ...own.map(event => event.pr)].filter(pr => pr !== null))
  const unnamed = readArchive(file, archive => [...prs].flatMap(pr => events(archive, { pr, legacy: EITHER_JOURNAL })).filter(event => event.card_id === null), [])
  return { state: card.state, events: [...own, ...unnamed].sort((a, b) => a.id - b.id) }
}

export function fromArchivedCardRows<T>(db: DatabaseSync, read: (archive: DatabaseSync) => T, none: T): T {
  const file = archiveOfBus(db)
  if (file === null)
    return none
  return readArchive(file, archive => CARD_TABLES.every(table => hasTable(archive, 'main', table)) ? read(archive) : none, none)
}

export interface ArchiveParts {
  db: DatabaseSync
  file: string
  standings: CardStandings
  now: () => number
  prefix: string
  paused?: () => boolean
  reclaim?: (db: DatabaseSync, backlogDrained: boolean) => void
  eventsPerStep?: number
}

export const ARCHIVE_EVENTS_PER_STEP = 10_000

export class BusArchive {
  private ranAt = Number.NEGATIVE_INFINITY

  constructor(private readonly parts: ArchiveParts) {}

  step(): string[] {
    const nowMs = this.parts.now()
    if (this.parts.paused?.() === true || nowMs - this.ranAt < ARCHIVE_EVERY_MS)
      return []
    this.ranAt = nowMs
    let moved: ArchiveChunk
    try {
      moved = archiveClosedCardsInChunk(this.parts.db, this.parts.file, this.parts.standings, nowMs, this.parts.eventsPerStep ?? ARCHIVE_EVENTS_PER_STEP)
    }
    catch (error) {
      return [`${this.parts.prefix}archiving closed cards into ${this.parts.file} failed: ${firstLine(error)}; the live bus keeps them and the next archive step retries`]
    }
    if (moved.waiting > 0)
      this.ranAt = Number.NEGATIVE_INFINITY
    return moved.cards === 0 ? [] : [this.movedLine(moved), ...this.reclaimed(moved.waiting === 0)]
  }

  private movedLine(moved: ArchiveChunk): string {
    const rest = moved.waiting > 0 ? `; ${moved.waiting} more closed cards move on the next ticks, about ${this.parts.eventsPerStep ?? ARCHIVE_EVENTS_PER_STEP} events of theirs each, and a card larger than that moves alone` : ''
    return `${this.parts.prefix}moved ${moved.events} events of ${moved.cards} closed cards into ${this.parts.file}; the live bus holds open cards and the cursors${rest}`
  }

  private reclaimed(backlogDrained: boolean): string[] {
    try {
      (this.parts.reclaim ?? reclaimSpace)(this.parts.db, backlogDrained)
      return []
    }
    catch (error) {
      return [`${this.parts.prefix}the closed cards are in ${this.parts.file}, and freeing their space in the live bus failed: ${firstLine(error)}; the next step that moves cards frees it`]
    }
  }
}

function firstLine(error: unknown): string {
  return error instanceof Error ? error.message.split('\n')[0]! : String(error)
}
