import type { DatabaseSync } from 'node:sqlite'
import { existsSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { textSha } from '../../../src/card/text-sha.js'
import { ARCHIVE_EVENTS_PER_STEP, ARCHIVE_EVERY_MS, BusArchive, reclaimSpace } from '../../core/archive.js'
import { appendEvent, BUSY_TIMEOUT_MS, openBus } from '../../core/db.js'
import { events } from '../../core/events-query.js'
import { CARD_ADMITTED, CARD_CLOSED, CARD_STARTED, PR_OBSERVED } from '../../core/events/events.js'
import { archivePathOf } from '../../core/layout/bus-path.js'
import { prClosed } from '../../core/observations.js'
import { reduce } from '../../core/reducer.js'
import { openDatabase } from '../../core/sqlite.js'
import { prObserved } from '../../ports/netwatch.js'
import { busProjections } from '../../supervisor/composition.js'
import { cardStandings } from '../../supervisor/run.js'
import { sha } from '../bus/github-fake.js'

const ENDED_AT = '2026-11-04T10:00:00.000Z'
const NOW_MS = Date.parse('2026-11-30T10:00:00.000Z')
const OPEN_CARD = 9001
const NOTES_PER_CARD = 20
const EVENTS_PER_CARD = NOTES_PER_CARD + 4
const CLOSED_CARDS = 5
const BUDGET = 2 * EVENTS_PER_CARD

const roots: string[] = []
const opened: DatabaseSync[] = []

afterEach(() => {
  for (const db of opened.splice(0))
    db.close()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function admit(db: DatabaseSync, card: number): void {
  const line = `#${card} bounded [implement/bus/S/cheap/auto] · depends — · blocks —`
  const text = `card: ${line}\nbranch: feat/${card}\ntouches: scripts/${card}/**\nwho: shift\n\ndo ${card}\n`
  appendEvent(db, { ts: ENDED_AT, type: CARD_ADMITTED, actor: 'worker:intake:by-hand', cardId: card, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${card}`, payload: { card: line, lane: 'lane-1', depends: [], text, textSha: textSha(text) }, legacy: false })
}

function closedCard(db: DatabaseSync, card: number, notes: number = NOTES_PER_CARD): void {
  admit(db, card)
  appendEvent(db, { ts: ENDED_AT, type: CARD_STARTED, actor: 'worker:launch:s1', cardId: card, pr: null, head: null, dedupeKey: `${CARD_STARTED}:${card}`, payload: { session: 's1', worktree: `/trees/${card}`, branch: `feat/${card}` }, legacy: false })
  const pr = card + 100_000
  for (let note = 0; note < notes; note += 1)
    appendEvent(db, prObserved(ENDED_AT, { pr, cardId: card, base: 'main', head: (card * 100_000 + note).toString(16).padStart(40, '0'), branch: `feat/${card}`, mergeable: 'clean', ciFields: { ci: 'green' }, verdictOnHead: null, autoMerge: false, draft: false, bodySha: sha('d') }, null))
  appendEvent(db, prClosed(ENDED_AT, { pr, cardId: card, merged: true, commit: (card * 100_000 + 99_999).toString(16).padStart(40, '0'), mergedBy: 'bus', mergedAt: ENDED_AT }))
  appendEvent(db, { ts: ENDED_AT, type: CARD_CLOSED, actor: 'worker:close:s1', cardId: card, pr: null, head: null, dedupeKey: `${CARD_CLOSED}:${card}`, payload: { verification: 'run' }, legacy: false })
}

function closedCardInBulk(db: DatabaseSync, card: number, observations: number): void {
  closedCard(db, card, 1)
  const first = events(db, { card, types: [PR_OBSERVED] })[0]!.id
  db.prepare(`INSERT INTO events (ts, type, actor, card_id, pr, head, dedupe_key, payload, legacy)
    SELECT ts, type, actor, card_id, pr, head, dedupe_key || ':' || copy.n, payload, legacy
    FROM events, (WITH RECURSIVE copies(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM copies WHERE n < ?) SELECT n FROM copies) AS copy
    WHERE id = ?`).run(observations - 1, first)
}

function bench(cards: (db: DatabaseSync) => void): { db: DatabaseSync, busPath: string } {
  const root = mkdtempSync(path.join(tmpdir(), 'archive-bounded-'))
  roots.push(root)
  const busPath = path.join(root, 'bus.db')
  writeFileSync(busPath, '')
  const db = openBus(busPath)
  opened.push(db)
  cards(db)
  admit(db, OPEN_CARD)
  reduce(db, 'pending', busProjections())
  return { db, busPath }
}

function closedCardsLive(db: DatabaseSync): number[] {
  return [...new Set(events(db, { withCard: true }).map(row => row.card_id!))].filter(card => card !== OPEN_CARD).sort((a, b) => a - b)
}

function walBytes(busPath: string): number {
  return existsSync(`${busPath}-wal`) ? statSync(`${busPath}-wal`).size : 0
}

function busyTimeoutOf(db: DatabaseSync): number {
  return Number(Object.values(db.prepare('PRAGMA busy_timeout').get() as Record<string, number>)[0])
}

function movedEvents(line: string | undefined): number {
  return Number(/moved (\d+) events/.exec(line ?? '')?.[1] ?? 0)
}

describe('an archive step is bounded and leaves the write-ahead log truncated', () => {
  it('a backlog of closed cards moves in chunks of at most the event budget, one chunk per tick, without waiting a period between chunks', () => {
    const live = bench((db) => {
      for (let card = 1; card <= CLOSED_CARDS; card += 1)
        closedCard(db, card)
    })
    let nowMs = NOW_MS
    const archive = new BusArchive({ db: live.db, file: archivePathOf(live.busPath), standings: cardStandings, now: () => nowMs, prefix: '[test] ', eventsPerStep: BUDGET })

    const first = archive.step()
    expect(movedEvents(first[0])).toBe(2 * EVENTS_PER_CARD)
    expect(first[0]).toContain('3 more closed cards move on the next ticks, about 48 events of theirs each, and a card larger than that moves alone')
    expect(closedCardsLive(live.db)).toEqual([3, 4, 5])

    nowMs += 1000
    expect(movedEvents(archive.step()[0])).toBe(2 * EVENTS_PER_CARD)
    expect(closedCardsLive(live.db)).toEqual([5])

    nowMs += 1000
    const last = archive.step()
    expect(movedEvents(last[0])).toBe(EVENTS_PER_CARD)
    expect(last[0]).not.toContain('more closed cards')
    expect(closedCardsLive(live.db)).toEqual([])

    nowMs += 1000
    expect(archive.step()).toEqual([])
    closedCard(live.db, 6)
    reduce(live.db, 'pending', busProjections())
    nowMs += 1000
    expect(archive.step()).toEqual([])
    nowMs += ARCHIVE_EVERY_MS
    expect(movedEvents(archive.step()[0])).toBe(EVENTS_PER_CARD)
  })

  it('a single card larger than the budget still moves, alone', () => {
    const live = bench((db) => {
      closedCard(db, 1, 3 * BUDGET)
      closedCard(db, 2)
    })
    const archive = new BusArchive({ db: live.db, file: archivePathOf(live.busPath), standings: cardStandings, now: () => NOW_MS, prefix: '[test] ', eventsPerStep: BUDGET })

    expect(movedEvents(archive.step()[0])).toBe(3 * BUDGET + 4)
    expect(closedCardsLive(live.db)).toEqual([2])
  })

  it('the step the supervisor composes is bounded by default', () => {
    expect(ARCHIVE_EVENTS_PER_STEP).toBeGreaterThan(0)
    expect(Number.isFinite(ARCHIVE_EVENTS_PER_STEP)).toBe(true)
    const live = bench((db) => {
      for (let card = 1; card <= 2; card += 1)
        closedCardInBulk(db, card, ARCHIVE_EVENTS_PER_STEP / 2)
    })
    const archive = new BusArchive({ db: live.db, file: archivePathOf(live.busPath), standings: cardStandings, now: () => NOW_MS, prefix: '[test] ' })

    expect(movedEvents(archive.step()[0])).toBeLessThanOrEqual(ARCHIVE_EVENTS_PER_STEP + 4)
    expect(closedCardsLive(live.db)).toEqual([2])
  })

  it('after an archive step the write-ahead log is truncated, not left at its high-water size', () => {
    const live = bench((db) => {
      for (let card = 1; card <= CLOSED_CARDS; card += 1)
        closedCard(db, card)
    })
    expect(walBytes(live.busPath)).toBeGreaterThan(0)
    const archive = new BusArchive({ db: live.db, file: archivePathOf(live.busPath), standings: cardStandings, now: () => NOW_MS, prefix: '[test] ' })

    expect(archive.step()).toHaveLength(1)
    expect(walBytes(live.busPath)).toBe(0)

    admit(live.db, 9500)
    expect(walBytes(live.busPath)).toBeGreaterThan(0)
    reclaimSpace(live.db)
    expect(walBytes(live.busPath)).toBe(0)
  })

  it('only the step that drains the backlog truncates the write-ahead log; the chunks before it checkpoint passively', () => {
    const live = bench((db) => {
      for (let card = 1; card <= CLOSED_CARDS; card += 1)
        closedCard(db, card)
    })
    const drained: boolean[] = []
    let nowMs = NOW_MS
    const archive = new BusArchive({ db: live.db, file: archivePathOf(live.busPath), standings: cardStandings, now: () => nowMs, prefix: '[test] ', eventsPerStep: BUDGET, reclaim: (_db, backlogDrained) => drained.push(backlogDrained) })

    for (let tick = 0; tick < 4; tick += 1, nowMs += 1000)
      archive.step()
    expect(drained).toEqual([false, false, true])
  })

  it('a reader holding a snapshot neither stalls the step that truncates nor leaves a writer on another connection locked out', () => {
    const live = bench((db) => {
      for (let card = 1; card <= CLOSED_CARDS; card += 1)
        closedCard(db, card)
    })
    const reader = openDatabase(live.busPath, { readOnly: true })
    const writer = openDatabase(live.busPath, { timeout: 0 })
    opened.push(reader, writer)
    reader.exec('BEGIN')
    reader.prepare('SELECT count(*) AS n FROM events').get()
    const archive = new BusArchive({ db: live.db, file: archivePathOf(live.busPath), standings: cardStandings, now: () => NOW_MS, prefix: '[test] ' })

    const started = performance.now()
    expect(archive.step()).toHaveLength(1)
    expect(performance.now() - started).toBeLessThan(5_000)
    expect(() => admit(writer, 9600)).not.toThrow()
    reader.exec('COMMIT')
    expect(events(live.db, { card: 9600 })).toHaveLength(1)
  })

  it('the connection keeps the busy timeout openBus set after a draining step and after reclaimSpace truncates', () => {
    const live = bench((db) => {
      for (let card = 1; card <= CLOSED_CARDS; card += 1)
        closedCard(db, card)
    })
    expect(busyTimeoutOf(live.db)).toBe(BUSY_TIMEOUT_MS)
    const archive = new BusArchive({ db: live.db, file: archivePathOf(live.busPath), standings: cardStandings, now: () => NOW_MS, prefix: '[test] ' })

    expect(archive.step()).toHaveLength(1)
    expect(busyTimeoutOf(live.db)).toBe(BUSY_TIMEOUT_MS)

    reclaimSpace(live.db, true)
    expect(busyTimeoutOf(live.db)).toBe(BUSY_TIMEOUT_MS)
  })

  it('reclaimSpace checkpoints passively while a backlog is left and truncates once it is drained', () => {
    const live = bench(db => closedCard(db, 1))
    const executed: string[] = []
    const recording = new Proxy(live.db, { get: (target, key) => key === 'exec' ? (sql: string) => executed.push(sql) && target.exec(sql) : (Reflect.get(target, key, target) as { bind: (to: unknown) => unknown }).bind(target) })

    reclaimSpace(recording, false)
    expect(executed.filter(sql => sql.includes('wal_checkpoint'))).toEqual(['PRAGMA wal_checkpoint(PASSIVE);'])
    executed.length = 0
    reclaimSpace(recording, true)
    expect(executed.filter(sql => sql.includes('wal_checkpoint'))).toEqual(['PRAGMA wal_checkpoint(TRUNCATE);'])
  })
})
