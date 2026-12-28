import type { BoardFiles } from '../../cli/board-page.js'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { boardProjection, readOnlyBoardProjection } from '../../cli/board-page.js'
import { BOARD_STAMP_FILE, BOARD_VIEWER_FILE, dialogFileOf, FULL_BUILD_MS, sectionFileOf, viewedOnDisk, VIEWER_SEEN_MS } from '../../cli/board-page/sections.js'
import { CARD_ADMITTED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { BOARD_PAGE_BUS, boardMemory, boardOnTheFake } from '../bus/board-on-fake.js'
import { busOnFakeStore } from '../bus/bus-fake.js'

const { periodMs: BOARD_TIMER_PERIOD_MS } = BOARD_PAGE_BUS
const { appendEvent, openBus } = busOnFakeStore(DatabaseSync, Rejection)

const NOW_MS = Date.parse('2026-11-28T12:00:00.000Z')
const UNVIEWED_SECONDS = 50
const QUIET_MINUTES = 3
const CARDS = [5100, 5101]
const SHOWN_EVENT = 'test.shown'
const EDITED_PROSE = 'prose edited while nobody looks'
const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

class MemoryFiles implements BoardFiles {
  readonly texts = new Map<string, string>()
  readonly renamed: string[] = []

  write = (file: string, text: string): void => {
    this.texts.set(file, text)
  }

  rename = (from: string, to: string): void => {
    this.texts.set(to, this.texts.get(from)!)
    this.texts.delete(from)
    this.renamed.push(to)
  }

  remove = (file: string): void => {
    this.texts.delete(file)
  }

  list = (dir: string): string[] => [...this.texts.keys()].filter(file => path.dirname(file) === dir).map(file => path.basename(file))

  projectedSince(from: number): string[] {
    return this.renamed.slice(from).filter(file => path.basename(file) !== BOARD_STAMP_FILE)
  }
}

function admit(db: DatabaseSync, card: number): void {
  const line = `#${card} task-${card} [implement/construct/S/cheap/auto] · depends — · blocks —`
  const text = `card: ${line}\nbranch: feat/${card}\ntouches: scripts/${card}/**\nwho: shift\n\ndo ${card}\n`
  appendEvent(db, { ts: new Date(NOW_MS).toISOString(), type: CARD_ADMITTED, actor: 'policy', cardId: card, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${card}`, payload: {}, legacy: false })
  const eventId = (db.prepare('SELECT id FROM events WHERE dedupe_key = ?').get(`${CARD_ADMITTED}:${card}`) as { id: number }).id
  db.prepare('INSERT INTO card_bodies (card_id, admission_event_id, text, text_sha, lane, who, priority, depends) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(card, eventId, text, 'a'.repeat(40), 'lane-1', 'shift', null, '[]')
  db.prepare('INSERT INTO cards (card_id, state, pr, event_id) VALUES (?, NULL, NULL, ?)').run(card, eventId)
}

function shown(db: DatabaseSync, card: number, ms: number): void {
  appendEvent(db, { ts: new Date(ms).toISOString(), type: SHOWN_EVENT, actor: 'policy', cardId: card, pr: null, head: null, dedupeKey: `${SHOWN_EVENT}:${card}:${ms}`, payload: {}, legacy: false })
}

function seededBus(): { busPath: string, db: DatabaseSync } {
  const root = mkdtempSync(path.join(tmpdir(), 'board-for-a-viewer-'))
  roots.push(root)
  const busPath = path.join(root, 'bus.db')
  const db = openBus(busPath)
  CARDS.forEach(card => admit(db, card))
  return { busPath, db }
}

describe('the board is projected only while someone views it', () => {
  it(`with no viewer no file is written for ${UNVIEWED_SECONDS} s of shown changes, then one background build carries them`, () => {
    const { busPath, db } = seededBus()
    const files = new MemoryFiles()
    const projection = boardProjection(boardOnTheFake(db), boardMemory(), busPath, BOARD_TIMER_PERIOD_MS, files, path.join(path.dirname(busPath), 'handoff.md'), undefined, undefined, () => false)
    projection.project(new Date(NOW_MS))
    expect(files.renamed).toContain(projection.dataFile)
    const afterStart = files.renamed.length
    for (let ms = BOARD_TIMER_PERIOD_MS; ms <= UNVIEWED_SECONDS * 1000; ms += BOARD_TIMER_PERIOD_MS) {
      shown(db, CARDS[0]!, NOW_MS + ms - 1)
      projection.project(new Date(NOW_MS + ms))
    }
    expect(files.projectedSince(afterStart)).toEqual([])
    projection.project(new Date(NOW_MS + FULL_BUILD_MS))
    expect(files.renamed.slice(afterStart)).toContain(sectionFileOf(path.dirname(busPath), 'kv'))
    db.close()
  })

  it(`with no viewer and no new event nothing is written for ${QUIET_MINUTES} minutes`, () => {
    const { busPath, db } = seededBus()
    const files = new MemoryFiles()
    const projection = boardProjection(boardOnTheFake(db), boardMemory(), busPath, BOARD_TIMER_PERIOD_MS, files, path.join(path.dirname(busPath), 'handoff.md'), undefined, undefined, () => false)
    projection.project(new Date(NOW_MS))
    const afterStart = files.renamed.length
    for (let ms = BOARD_TIMER_PERIOD_MS; ms <= QUIET_MINUTES * FULL_BUILD_MS; ms += BOARD_TIMER_PERIOD_MS)
      projection.project(new Date(NOW_MS + ms))
    expect(files.projectedSince(afterStart)).toEqual([])
    db.close()
  })

  it('a viewer arriving gets the pending change on the next tick', () => {
    const { busPath, db } = seededBus()
    const files = new MemoryFiles()
    let viewed = false
    const projection = boardProjection(boardOnTheFake(db), boardMemory(), busPath, BOARD_TIMER_PERIOD_MS, files, path.join(path.dirname(busPath), 'handoff.md'), undefined, undefined, () => viewed)
    projection.project(new Date(NOW_MS))
    shown(db, CARDS[1]!, NOW_MS + 1)
    projection.project(new Date(NOW_MS + BOARD_TIMER_PERIOD_MS))
    const unviewed = files.renamed.length
    viewed = true
    projection.project(new Date(NOW_MS + 2 * BOARD_TIMER_PERIOD_MS))
    expect(files.renamed.slice(unviewed)).toContain(sectionFileOf(path.dirname(busPath), 'kv'))
    db.close()
  })

  it('the board thread\'s projection asks the disk for a viewer, so with none a shown change rebuilds no card', () => {
    const { busPath, db } = seededBus()
    const startedMs = Date.now()
    const board = readOnlyBoardProjection(BOARD_PAGE_BUS, boardMemory(), busPath, BOARD_TIMER_PERIOD_MS)
    const dialog = dialogFileOf(path.dirname(busPath), `card-${CARDS[0]}`)
    try {
      board.projection.project(new Date(startedMs))
      db.prepare('UPDATE card_bodies SET text = text || ? WHERE card_id = ?').run(`\n${EDITED_PROSE}\n`, CARDS[0])
      shown(db, CARDS[0]!, startedMs + 1)
      board.projection.project(new Date(startedMs + BOARD_TIMER_PERIOD_MS))
      expect(readFileSync(dialog, 'utf8')).not.toContain(EDITED_PROSE)
    }
    finally {
      board.close()
      db.close()
    }
  })

  it('a viewer is a fresh viewer marker or a stamp read after it was written', () => {
    const dir = '/bus'
    const stampFile = path.join(dir, 'board-stamp.js')
    const stats = new Map<string, { atimeMs: number, mtimeMs: number }>()
    const viewing = viewedOnDisk(dir, stampFile, file => stats.get(file))
    expect(viewing(NOW_MS)).toBe(false)
    stats.set(stampFile, { atimeMs: NOW_MS - 1000, mtimeMs: NOW_MS - 1000 })
    expect(viewing(NOW_MS)).toBe(false)
    stats.set(stampFile, { atimeMs: NOW_MS - 500, mtimeMs: NOW_MS - 1000 })
    expect(viewing(NOW_MS)).toBe(true)
    expect(viewing(NOW_MS - 500 + VIEWER_SEEN_MS)).toBe(false)
    stats.set(path.join(dir, BOARD_VIEWER_FILE), { atimeMs: NOW_MS, mtimeMs: NOW_MS })
    expect(viewing(NOW_MS + VIEWER_SEEN_MS - 1)).toBe(true)
  })
})
