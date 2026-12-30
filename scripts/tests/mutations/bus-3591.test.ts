/* eslint-disable test/prefer-lowercase-title -- card #3591 asks each title to be the id of its mutation */
import type { CardStanding } from '../../core/archive.js'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, expect, it, vi } from 'vitest'
import { archivedCards, closedCardsToArchive, endAfterTheWaitOpened, fromArchivedCardRows, readingTheArchiveOnce, withArchivedStates } from '../../core/archive.js'
import { openBus } from '../../core/db.js'
import { CARD_DROPPED } from '../../core/events/events.js'
import { archivePathOf, BUS_FILE } from '../../core/layout/bus-path.js'

vi.mock('node:fs', { spy: true })

const CARD = 7
const OTHER_CARD = 8
const PR = 70
const ARCHIVED_AT = '2026-12-01T00:00:00.000Z'
const EARLY = '2026-12-02T00:00:00.000Z'
const BETWEEN = '2026-12-03T00:00:00.000Z'
const LATE = '2026-12-04T00:00:00.000Z'
const NOW_MS = Date.parse('2026-12-30T00:00:00.000Z')
const CARD_DROPPED_LINE = `card #${CARD} dropped`
const EVENTS_TABLE = 'CREATE TABLE events (id INTEGER PRIMARY KEY, ts TEXT, type TEXT NOT NULL, card_id INTEGER, pr INTEGER, payload TEXT NOT NULL, legacy INTEGER NOT NULL DEFAULT 0)'
const ARCHIVED_CARDS_TABLE = 'CREATE TABLE archived_cards (card_id INTEGER PRIMARY KEY, state TEXT NOT NULL, pr INTEGER, events INTEGER NOT NULL, archived_at TEXT NOT NULL)'

interface Drop {
  card: number
  ts: string | null
}

interface ArchivedRow {
  card: number
  pr: number | null
}

interface ArchivedHistory {
  cards: readonly ArchivedRow[]
  archived?: readonly Drop[]
  live?: readonly Drop[]
}

interface Bus {
  db: DatabaseSync
  archiveFile: string
}

interface HeldIndex {
  index?: { dropsOfPrs: ReadonlyMap<unknown, unknown> }
}

const roots: string[] = []
const opened: DatabaseSync[] = []

afterEach(() => {
  for (const db of opened.splice(0))
    db.close()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function databaseAt(file: string): DatabaseSync {
  const db = new DatabaseSync(file)
  opened.push(db)
  return db
}

function recordDrops(db: DatabaseSync, drops: readonly Drop[]): void {
  db.exec(EVENTS_TABLE)
  const row = db.prepare(`INSERT INTO events (ts, type, card_id, payload) VALUES (?, '${CARD_DROPPED}', ?, '{}')`)
  drops.forEach(({ card, ts }) => row.run(ts, card))
}

function liveBus(drops: readonly Drop[] = []): Bus {
  const root = mkdtempSync(path.join(tmpdir(), 'bus-3591-'))
  roots.push(root)
  const busPath = path.join(root, BUS_FILE)
  const db = databaseAt(busPath)
  recordDrops(db, drops)
  return { db, archiveFile: archivePathOf(busPath) }
}

function busWithArchive({ cards, archived = [], live = [] }: ArchivedHistory): Bus {
  const bus = liveBus(live)
  const archive = databaseAt(bus.archiveFile)
  recordDrops(archive, archived)
  archive.exec(ARCHIVED_CARDS_TABLE)
  const row = archive.prepare(`INSERT INTO archived_cards (card_id, state, pr, events, archived_at) VALUES (?, 'dropped', ?, 1, ?)`)
  cards.forEach(({ card, pr }) => row.run(card, pr, ARCHIVED_AT))
  return bus
}

function busWithArchiveOfNoTables(): Bus {
  const bus = liveBus()
  databaseAt(bus.archiveFile).exec('PRAGMA user_version = 1')
  return bus
}

function endOfPull(db: DatabaseSync, openedAt: string): string | null {
  return readingTheArchiveOnce(db, 'rebuild', () => endAfterTheWaitOpened(db, { card: null, pr: PR, openedAt }))
}

function archivedPullsOf(cards: readonly ArchivedRow[]): (number | null)[] {
  return [...archivedCards(busWithArchive({ cards }).archiveFile).values()].map(card => card.pr)
}

function pullsHeldInTheIndex(db: DatabaseSync): unknown[] {
  return readingTheArchiveOnce(db, 'rebuild', () => {
    withArchivedStates(db, [CARD], new Map())
    const held = Object.getOwnPropertySymbols(db)
      .map(key => Object.getOwnPropertyDescriptor(db, key)?.value as HeldIndex | undefined)
      .find(value => value?.index !== undefined)
    return [...held!.index!.dropsOfPrs.keys()]
  })
}

function aPullNamedOnlyByItsArchivedCardEndsTheWait(): void {
  const { db } = busWithArchive({ cards: [{ card: CARD, pr: PR }], archived: [{ card: CARD, ts: LATE }] })
  expect(endOfPull(db, BETWEEN)).toBe(CARD_DROPPED_LINE)
}

it('M78172624935d55b18c284e86ca543cdafa3ad81db53d3f7f48f14f37b1ee3bd1', () => {
  const db = openBus(':memory:')
  opened.push(db)
  const merged: CardStanding = { card: CARD, state: 'merged', prs: [], openPr: false, openWait: false }
  const chosen = (standing: CardStanding): number[] => closedCardsToArchive(db, () => [standing], NOW_MS).map(({ card }) => card)
  expect(chosen(merged)).toEqual([CARD])
  expect(chosen({ ...merged, openPr: true })).toEqual([])
  expect(chosen({ ...merged, openWait: true })).toEqual([])
})

it('M3ef73cf29d04fb4ac534fa45e820c76b156638a590336af3600f9bc4303ba8f3', () => {
  expect(archivedCards(busWithArchiveOfNoTables().archiveFile)).toEqual(new Map())
})

it('M2e1e025620a04472b2ad7141b54842bc8d000735c13183cefccf987f377be686', () => {
  expect(archivedPullsOf([{ card: CARD, pr: PR }, { card: OTHER_CARD, pr: null }])).toEqual([PR, null])
})

it('Mbfb9afcfc13182abc20db430a03080b5787017af6419d8f0d6116e45bd24f211', () => {
  expect(archivedPullsOf([{ card: CARD, pr: PR }])).toEqual([PR])
})

it('Mc4ec43c6b86c086c52d5d03874d16ba1925a448bd6ad84572d1ba2ba8d195cf7', () => {
  expect(archivedPullsOf([{ card: CARD, pr: null }])).toEqual([null])
})

it('M1171b335b2535d314f3d469c3f52b7a6fe477af25d6701c176508e6fdd255f20', () => {
  const { db } = busWithArchive({
    cards: [{ card: CARD, pr: PR }, { card: OTHER_CARD, pr: PR }],
    archived: [{ card: CARD, ts: LATE }, { card: OTHER_CARD, ts: null }],
  })
  expect(endOfPull(db, BETWEEN)).toBe(CARD_DROPPED_LINE)
})

it('M8557d48e2e247eb5f12087e752caef1ac6b3c1d53ed44bca46b4aef89a174ee1', () => {
  const { db } = busWithArchive({ cards: [{ card: CARD, pr: PR }], archived: [{ card: CARD, ts: LATE }], live: [{ card: CARD, ts: EARLY }] })
  expect(endOfPull(db, BETWEEN)).toBe(CARD_DROPPED_LINE)
})

it('M8042c54d976ccabc6386e631415f2b02f21490eb6980686e8036292f4b4563c1', aPullNamedOnlyByItsArchivedCardEndsTheWait)

it('M3ee05b8d5ee399096227611cfd1972d57c330a735fdfddae6f3dadc01c375bf8', aPullNamedOnlyByItsArchivedCardEndsTheWait)

it('M71c79b5e777521b2ce3aef48860cb12e43a0482788c6a682947aa6efd6763875', () => {
  const { db } = busWithArchive({
    cards: [{ card: CARD, pr: PR }, { card: OTHER_CARD, pr: null }],
    archived: [{ card: CARD, ts: LATE }, { card: OTHER_CARD, ts: LATE }],
  })
  expect(pullsHeldInTheIndex(db)).toEqual([PR])
})

it('Meb0441db9cd9ed7dc1e7ab4245ffdd47f584ce17e67e7a41a2aa73b25c544557', aPullNamedOnlyByItsArchivedCardEndsTheWait)

it('Mb5cb2a083f2637665b755d7f4e6e065fdcb9ab4513dd7e8a02d7640cfe41e718', () => {
  const inMemory = databaseAt(':memory:')
  vi.mocked(existsSync).mockClear()
  expect(withArchivedStates(inMemory, [CARD], new Map())).toEqual(new Map())
  expect(fromArchivedCardRows(inMemory, () => 'read', 'none')).toBe('none')
  expect(existsSync).not.toHaveBeenCalled()
})

it('M3ade841cc70f57d6a236b9bfe134b054a338e898575c1e94f4d9c7e7aa0de933', () => {
  expect(withArchivedStates(busWithArchiveOfNoTables().db, [CARD], new Map())).toEqual(new Map())
})

it('M19a6706f8ebc0223902534c6a035f08c9f32aef42bd44451b53a0cc99c43078f', () => {
  const { db } = busWithArchive({ cards: [{ card: CARD, pr: PR }] })
  expect(withArchivedStates(db, [CARD], new Map())).toEqual(new Map([[CARD, 'dropped']]))
})

it('M3555189fed6f678553b2127c59dd4c1063a0678852e7b21a8b6c0f7cc556cf50', () => {
  const { db } = busWithArchive({ cards: [{ card: CARD, pr: PR }], archived: [{ card: CARD, ts: LATE }] })
  expect(endOfPull(db, BETWEEN)).toBe(CARD_DROPPED_LINE)
  expect(endAfterTheWaitOpened(db, { card: null, pr: PR, openedAt: BETWEEN })).toBeNull()
})
