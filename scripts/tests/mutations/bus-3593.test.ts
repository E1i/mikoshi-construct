/* eslint-disable test/prefer-lowercase-title -- card #3593 asks each title to be the id of its mutation */
import type { ArchivedCard, WaitBeforeTheEnd } from '../../core/archive.js'
import type { BusEvent } from '../../core/db.js'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, expect, it, vi } from 'vitest'
import { CARD_TABLES, endAfterTheWaitOpened, fromArchivedCardRows, readingTheArchiveOnce, withArchivedStates } from '../../core/archive.js'
import { BUS_CONTRACT } from '../../core/bus-adapter.js'
import { BusRead } from '../../core/bus-read/index.js'
import { appendEvent, openBus } from '../../core/db.js'
import { CARD_ADMITTED, CARD_DROPPED, CARD_STARTED, REVIVE_SOURCE } from '../../core/events/events.js'
import { archivePathOf, BUS_FILE } from '../../core/layout/bus-path.js'

const CARD = 7
const OTHER_CARD = 8
const PR = 70
const BEFORE_THE_END = '2026-12-01T00:00:00.000Z'
const ARCHIVED_AT = '2026-12-02T00:00:00.000Z'
const DROPPED_AT = '2026-12-03T00:00:00.000Z'
const REVIVED_AT = '2026-12-04T00:00:00.000Z'
const STATE_IN_THE_TABLE = 'admitted'
const EVENTS_TABLE = 'CREATE TABLE events (id INTEGER PRIMARY KEY, ts TEXT, type TEXT NOT NULL, card_id INTEGER, pr INTEGER, payload TEXT NOT NULL, legacy INTEGER NOT NULL DEFAULT 0)'
const ARCHIVED_CARDS_TABLE = 'CREATE TABLE archived_cards (card_id INTEGER PRIMARY KEY, state TEXT NOT NULL, pr INTEGER, events INTEGER NOT NULL, archived_at TEXT NOT NULL)'

interface Bus {
  db: DatabaseSync
  archiveFile: string
}

interface HeldIndex {
  index?: { cards: Map<number, ArchivedCard>, dropsOfPrs: Map<number, unknown> }
}

const roots: string[] = []
const opened: DatabaseSync[] = []

afterEach(() => {
  for (const db of opened.splice(0))
    db.close()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function closedAfterTheTest(db: DatabaseSync): DatabaseSync {
  opened.push(db)
  return db
}

function liveBus(): Bus {
  const root = mkdtempSync(path.join(tmpdir(), 'bus-3593-'))
  roots.push(root)
  const busPath = path.join(root, BUS_FILE)
  const db = closedAfterTheTest(new DatabaseSync(busPath))
  db.exec(EVENTS_TABLE)
  return { db, archiveFile: archivePathOf(busPath) }
}

function busWithADroppedCardInTheArchive(): DatabaseSync {
  const { db, archiveFile } = liveBus()
  const archive = closedAfterTheTest(new DatabaseSync(archiveFile))
  archive.exec(`${EVENTS_TABLE}; ${ARCHIVED_CARDS_TABLE}`)
  archive.prepare(`INSERT INTO archived_cards (card_id, state, pr, events, archived_at) VALUES (?, 'dropped', ?, 1, ?)`).run(CARD, PR, ARCHIVED_AT)
  archive.prepare(`INSERT INTO events (ts, type, card_id, payload) VALUES (?, '${CARD_DROPPED}', ?, '{}')`).run(DROPPED_AT, CARD)
  return db
}

function busWithAnArchiveOfTables(tables: readonly string[]): DatabaseSync {
  const { db, archiveFile } = liveBus()
  const archive = closedAfterTheTest(new DatabaseSync(archiveFile))
  archive.exec('PRAGMA user_version = 1')
  tables.forEach(table => archive.exec(`CREATE TABLE ${table} (card_id INTEGER)`))
  return db
}

function stateOfTheCardInTheTable(db: DatabaseSync): string | null | undefined {
  return withArchivedStates(db, [CARD], new Map([[CARD, STATE_IN_THE_TABLE]])).get(CARD)
}

function endOnRebuild(db: DatabaseSync, wait: WaitBeforeTheEnd): string | null {
  return readingTheArchiveOnce(db, 'rebuild', () => endAfterTheWaitOpened(db, wait))
}

function archivedRowsReadFrom(tables: readonly string[]): string {
  return fromArchivedCardRows(busWithAnArchiveOfTables(tables), () => 'read', 'none')
}

function heldIndexOf(db: DatabaseSync): NonNullable<HeldIndex['index']> {
  return Object.getOwnPropertySymbols(db)
    .map(key => Object.getOwnPropertyDescriptor(db, key)?.value as HeldIndex | undefined)
    .find(value => value?.index !== undefined)!
    .index!
}

function lookupsForAWaitOfNothing(table: 'cards' | 'dropsOfPrs'): unknown[][] {
  const db = busWithADroppedCardInTheArchive()
  return readingTheArchiveOnce(db, 'rebuild', () => {
    withArchivedStates(db, [CARD], new Map())
    const lookup = vi.spyOn(heldIndexOf(db)[table], 'get')
    expect(endAfterTheWaitOpened(db, { card: null, pr: null, openedAt: BEFORE_THE_END })).toBeNull()
    return lookup.mock.calls
  })
}

function started(card: number, payload: BusEvent['payload']): BusEvent {
  return { ts: ARCHIVED_AT, type: CARD_STARTED, actor: 'worker:launch:s1', cardId: card, pr: null, head: null, dedupeKey: `${CARD_STARTED}:${card}`, payload, legacy: false }
}

function theTableAnswersOutsideARebuild(): void {
  expect(stateOfTheCardInTheTable(busWithADroppedCardInTheArchive())).toBe(STATE_IN_THE_TABLE)
}

function theArchiveAnswersOnARebuildUntilTheCardIsRevived(): void {
  const db = busWithADroppedCardInTheArchive()
  const onRebuild = (): string | null | undefined => readingTheArchiveOnce(db, 'rebuild', () => stateOfTheCardInTheTable(db))
  expect(onRebuild()).toBe('dropped')
  db.prepare(`INSERT INTO events (ts, type, card_id, payload) VALUES (?, '${CARD_ADMITTED}', ?, ?)`).run(REVIVED_AT, CARD, JSON.stringify({ source: REVIVE_SOURCE }))
  expect(onRebuild()).toBe(STATE_IN_THE_TABLE)
}

it('M7cdbe2fd58a20b92b8e8e8b832d54c018861a5fcfb1a0eb7bdf7afa901889e97', theTableAnswersOutsideARebuild)

it('Mdfd32c9edaa8d4f76d45a80cdcca20ad13ad5f1e7a53ff8ca2f7c9699cdb7a54', theTableAnswersOutsideARebuild)

it('Mfe16e546c1149f013893e72c7f8b06ea2d31e12d649004bef6246ca0f8e4b399', theArchiveAnswersOnARebuildUntilTheCardIsRevived)

it('Mdb5274bf357bc7f50931391aea40d4df002dd1a06dfa8713baf7e485362efe1e', () => {
  const { db, archiveFile } = liveBus()
  writeFileSync(archiveFile, 'an archive no reader can open'.repeat(100))
  expect(() => withArchivedStates(db, [CARD], new Map())).toThrow('file is not a database')
  expect(stateOfTheCardInTheTable(db)).toBe(STATE_IN_THE_TABLE)
})

it('Md9bc83c5f63e75727d93f13f0a8f2c4f197eb4669deb7c634c5c0fb2a751cf8d', theArchiveAnswersOnARebuildUntilTheCardIsRevived)

it('Mb43e4ce23bc9ae9b5832f9407a26b457b9e21b951a217b84ec85cf2bfff5efa7', () => {
  const db = busWithADroppedCardInTheArchive()
  const wait: WaitBeforeTheEnd = { card: CARD, pr: PR, openedAt: BEFORE_THE_END }
  expect(endOnRebuild(db, wait)).toBe(`card #${CARD} dropped`)
  expect(endAfterTheWaitOpened(db, wait)).toBeNull()
})

it('M7c7bba60111cfd3d81e5369bab0a149e74bcff219644d00b71ad0619ba8dbe12', () => {
  expect(lookupsForAWaitOfNothing('cards')).toEqual([])
})

it('Md320f1d6098fb1e8a53272a861cac15b7cab7b1eeb7000710da74557194d0619', () => {
  const db = busWithADroppedCardInTheArchive()
  expect(endOnRebuild(db, { card: CARD, pr: null, openedAt: ARCHIVED_AT })).toBeNull()
})

it('M8f167803597f3560db08f5c79dd4d7eb0f93199924bd22afa76ab0e33057d3cf', () => {
  expect(lookupsForAWaitOfNothing('dropsOfPrs')).toEqual([])
})

it('M71f40cc437ab82da6c060c8bca50562a2fdd19bb5fadc945bee0655a9825afd4', () => {
  const db = busWithADroppedCardInTheArchive()
  expect(endOnRebuild(db, { card: null, pr: PR, openedAt: DROPPED_AT })).toBe(`card #${CARD} dropped`)
  expect(endOnRebuild(db, { card: null, pr: PR, openedAt: REVIVED_AT })).toBeNull()
})

it('M90639659a8669cec532022977215ba91ffbd776e4199aef1794ebe164eea9ed5', () => {
  expect(archivedRowsReadFrom(CARD_TABLES)).toBe('read')
  expect(archivedRowsReadFrom([])).toBe('none')
})

it('Mcab2d3d57a4d422fac4a901c1a38b72fc07c878a5c778f048f1472444589f083', () => {
  expect(archivedRowsReadFrom(CARD_TABLES)).toBe('read')
  expect(archivedRowsReadFrom(CARD_TABLES.slice(1))).toBe('none')
})

it('M4533a0f9055fb91f224cb2f144a86cf75f4c76ee3712ebea9d5fd2b99e7faae8', () => {
  const { archiveFile } = liveBus()
  closedAfterTheTest(new DatabaseSync(archiveFile)).exec(EVENTS_TABLE)
  const reader = closedAfterTheTest(BUS_CONTRACT.openReadOnly(archiveFile))
  expect(reader.prepare('SELECT count(*) AS n FROM events').get()).toEqual({ n: 0 })
  expect(() => reader.exec('DELETE FROM events')).toThrow('attempt to write a readonly database')
})

it('M899538a606b02c3d478e75587d97dd4faaa22e923b430cf5b649b09ec8f58c80', async () => {
  const renamed = 'the renamed queue actor'
  vi.resetModules()
  vi.doMock('../../core/events/stored-event.js', async original => ({ ...await original<object>(), QUEUE_ACTOR: renamed }))
  try {
    const adapter = await import('../../core/bus-adapter.js')
    expect(adapter.BUS_CONTRACT.queueActor).toBe(renamed)
  }
  finally {
    vi.doUnmock('../../core/events/stored-event.js')
    vi.resetModules()
  }
})

it('M31aa10fd88f8ae2506e0ddae74ee7142c4aac896bbdfd4a77237a45672d40777', () => {
  const db = closedAfterTheTest(openBus(':memory:'))
  appendEvent(db, started(CARD, { session: 's1' }))
  appendEvent(db, started(OTHER_CARD, { branch: 'feat/8' }))
  const lastStarts = new BusRead(db).where({ present: ['session'] }).slice(CARD_STARTED, ['session'], 'last-per-card')
  expect(lastStarts.map(({ card }) => card)).toEqual([CARD])
})
