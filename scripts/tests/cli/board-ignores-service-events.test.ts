import type { BoardFiles } from '../../cli/board-page.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { boardProjection } from '../../cli/board-page.js'
import { BOARD_STAMP_FILE, BuildCursor, FULL_BUILD_MS, SERVICE_SCAN_LIMIT } from '../../cli/board-page/sections.js'
import { BUS_PULSE, CARD_ADMITTED, CARD_PULSE, NETWATCH_SKIPPED, PROCESS_HEARTBEAT, REDUCED, SESSION_HEARTBEAT, TASK_RENEWED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { BOARD_PAGE_BUS, boardMemory, boardOnTheFake } from '../bus/board-on-fake.js'
import { busOnFakeStore, decisionRequestsOnFakeStore } from '../bus/bus-fake.js'

const { cursorReads: cursorReadsOf, periodMs: BOARD_TIMER_PERIOD_MS } = BOARD_PAGE_BUS
const { inTransaction } = decisionRequestsOnFakeStore(Rejection)
const { appendEvent, openBus } = busOnFakeStore(DatabaseSync, Rejection)

const NOW_MS = Date.parse('2026-11-28T12:00:00.000Z')
const CARD = 5200
const PR = 88
const SERVICE_TRAFFIC: ReadonlyArray<{ type: string, cardId: number | null, pr: number | null }> = [
  { type: SESSION_HEARTBEAT, cardId: CARD, pr: null },
  { type: CARD_PULSE, cardId: CARD, pr: PR },
  { type: PROCESS_HEARTBEAT, cardId: null, pr: null },
  { type: BUS_PULSE, cardId: null, pr: null },
  { type: NETWATCH_SKIPPED, cardId: null, pr: PR },
  { type: REDUCED, cardId: null, pr: null },
  { type: TASK_RENEWED, cardId: CARD, pr: PR },
]
const BURST = 40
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
}

function seededBus(): { busPath: string, db: DatabaseSync } {
  const root = mkdtempSync(path.join(tmpdir(), 'board-service-events-'))
  roots.push(root)
  const busPath = path.join(root, 'bus.db')
  const db = openBus(busPath)
  const text = `card: #${CARD} task-${CARD} [implement/construct/S/cheap/auto] · depends — · blocks —\nbranch: feat/${CARD}\ntouches: scripts/${CARD}/**\nwho: shift\n\ndo ${CARD}\n`
  appendEvent(db, { ts: new Date(NOW_MS).toISOString(), type: CARD_ADMITTED, actor: 'policy', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${CARD}`, payload: {}, legacy: false })
  const eventId = (db.prepare('SELECT id FROM events WHERE dedupe_key = ?').get(`${CARD_ADMITTED}:${CARD}`) as { id: number }).id
  db.prepare('INSERT INTO card_bodies (card_id, admission_event_id, text, text_sha, lane, who, priority, depends) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(CARD, eventId, text, 'a'.repeat(40), 'lane-1', 'shift', null, '[]')
  db.prepare('INSERT INTO cards (card_id, state, pr, event_id) VALUES (?, NULL, NULL, ?)').run(CARD, eventId)
  return { busPath, db }
}

function serviceTick(db: DatabaseSync, ms: number, count = 1): void {
  for (let each = 0; each < count; each += 1) {
    for (const event of SERVICE_TRAFFIC)
      appendEvent(db, { ts: new Date(ms).toISOString(), type: event.type, actor: 'worker:review:test', cardId: event.cardId, pr: event.pr, head: null, dedupeKey: `${event.type}:${ms}:${each}`, payload: {}, legacy: false })
  }
}

describe('service events never reproject the board', () => {
  it('a minute of heartbeats, NetWatch ticks and reducer bookkeeping with no viewer writes no board file', () => {
    const { busPath, db } = seededBus()
    const files = new MemoryFiles()
    const projection = boardProjection(boardOnTheFake(db), boardMemory(), busPath, BOARD_TIMER_PERIOD_MS, files, path.join(path.dirname(busPath), 'handoff.md'), undefined, undefined, () => false)
    projection.project(new Date(NOW_MS))
    const afterStart = files.renamed.length
    for (let ms = BOARD_TIMER_PERIOD_MS; ms <= 2 * FULL_BUILD_MS; ms += BOARD_TIMER_PERIOD_MS) {
      serviceTick(db, NOW_MS + ms - 1)
      projection.project(new Date(NOW_MS + ms))
    }
    expect(files.renamed.slice(afterStart).filter(file => path.basename(file) !== BOARD_STAMP_FILE)).toEqual([])
    db.close()
  })

  it('while viewed, service events between full builds rewrite neither board-data.js nor a section, only the stamp', () => {
    const { busPath, db } = seededBus()
    const files = new MemoryFiles()
    const projection = boardProjection(boardOnTheFake(db), boardMemory(), busPath, BOARD_TIMER_PERIOD_MS, files, path.join(path.dirname(busPath), 'handoff.md'))
    const stampFile = path.join(path.dirname(busPath), BOARD_STAMP_FILE)
    projection.project(new Date(NOW_MS))
    const afterStart = files.renamed.length
    for (let ms = BOARD_TIMER_PERIOD_MS; ms < FULL_BUILD_MS; ms += BOARD_TIMER_PERIOD_MS) {
      serviceTick(db, NOW_MS + ms - 1, ms === BOARD_TIMER_PERIOD_MS ? BURST : 1)
      projection.project(new Date(NOW_MS + ms))
    }
    expect(new Set(files.renamed.slice(afterStart))).toEqual(new Set([stampFile]))
    db.close()
  })

  it('a scan that runs past the service-scan limit builds the whole board, since a shown event may lie beyond it', () => {
    const { db } = seededBus()
    const cursor = new BuildCursor(cursorReadsOf(db))
    cursor.built(cursor.plan(NOW_MS), NOW_MS)
    inTransaction(db, () => {
      for (let each = 0; each <= SERVICE_SCAN_LIMIT; each += 1)
        appendEvent(db, { ts: new Date(NOW_MS + 1).toISOString(), type: PROCESS_HEARTBEAT, actor: 'worker:review:test', cardId: null, pr: null, head: null, dedupeKey: `${PROCESS_HEARTBEAT}:scan:${each}`, payload: {}, legacy: false })
    })
    expect(cursor.plan(NOW_MS + BOARD_TIMER_PERIOD_MS).kind).toBe('full')
    db.close()
  })

  it('every service type the traffic sends is a service event', () => {
    const { db } = seededBus()
    const { serviceEvents } = cursorReadsOf(db)
    for (const event of SERVICE_TRAFFIC)
      expect(serviceEvents.has(event.type), event.type).toBe(true)
    db.close()
  })
})
