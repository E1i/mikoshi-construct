import type { DatabaseSync } from 'node:sqlite'
import type { EventType } from '../../../core/events/events.js'
import type { LaunchReads } from '../../../nodes/launch/launch-executor.js'
import type { WindowRequestBus } from '../../../window/window-requests.js'
import type { StoreDatabase } from './queue.js'
import { CARD_ADMITTED, REVIVED } from './names.js'
import { dataOf } from './store.js'

export const FAKE_ARCHIVED_CARDS = 'archived_cards'
export const FAKE_ARCHIVE_GRACE_MS = 24 * 60 * 60_000
const FAKE_ARCHIVED_STATES: readonly (string | null)[] = ['merged', 'closed', 'dropped']
const FAKE_LIVE_TASK_STATES = ['queued', 'leased']
const FAKE_CARD_TABLES = ['cards', 'card_bodies', 'card_releases', 'tasks', 'prs'] as const
const FAKE_KEPT_LIVE_TYPES: readonly string[] = ['owner.wait.opened', 'owner.wait.closed', 'decision.recorded', 'mutation.survived', 'mutation.unchecked', 'mutation.killed', 'mutation.gone'] satisfies readonly EventType[]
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

  archivedInState(exists: (file: string) => boolean, archivePathOf: (busPath: string) => string): LaunchReads['archivedInState'] {
    return (db, state) => {
      const { file } = db.prepare(`SELECT file FROM pragma_database_list WHERE name = 'main'`).get() as { file: string }
      const archiveFile = archivePathOf(file)
      if (file === '' || !exists(archiveFile))
        return []
      const archived = this.within(archiveFile, archive => archive.prepare(`SELECT card_id, state, archived_at FROM ${FAKE_ARCHIVED_CARDS} ORDER BY card_id`).all() as { card_id: number, state: string, archived_at: string }[])
      return archived.filter(card => (state === undefined || card.state === state) && !this.revivedSince(db, card.card_id, card.archived_at)).map(card => card.card_id)
    }
  }

  archivedCardOf(exists: (file: string) => boolean, archivePathOf: (busPath: string) => string): WindowRequestBus['archivedCardOf'] {
    return (db, cardId) => {
      const { file } = db.prepare(`SELECT file FROM pragma_database_list WHERE name = 'main'`).get() as { file: string }
      const archiveFile = archivePathOf(file)
      if (file === '' || !exists(archiveFile))
        return null
      return this.within(archiveFile, (archive) => {
        const card = archive.prepare(`SELECT state, pr FROM ${FAKE_ARCHIVED_CARDS} WHERE card_id = ?`).get(cardId) as { state: string, pr: number | null } | undefined
        if (card === undefined)
          return null
        const rows = archive.prepare('SELECT * FROM events ORDER BY id').all() as unknown as ArchivedEventRow[]
        const prs = new Set([card.pr, ...rows.filter(row => row.card_id === cardId).map(row => row.pr)].filter(pr => pr !== null))
        const own = rows.filter(row => row.card_id === cardId || (row.card_id === null && row.pr !== null && prs.has(row.pr)))
        return { state: card.state, events: own.map(row => ({ ...row, ts: row.ts ?? '', legacy: row.legacy === 1, data: dataOf(row.payload) })) }
      })
    }
  }

  private revivedSince(db: DatabaseSync, card: number, archivedAt: string): boolean {
    const admissions = db.prepare(`SELECT ts, payload FROM events WHERE type = ? AND legacy = 0 AND card_id = ?`).all(CARD_ADMITTED, card) as { ts: string, payload: string }[]
    return admissions.some(row => row.ts >= archivedAt && dataOf(row.payload)?.source === REVIVED)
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
