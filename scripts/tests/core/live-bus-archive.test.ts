import type { DatabaseSync, StatementSync } from 'node:sqlite'
import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { textSha } from '../../../src/card/text-sha.js'
import { BuildCursor } from '../../cli/board-page/sections.js'
import { archiveClosedCards, archivedCards, archivedEventsOf, BusArchive } from '../../core/archive.js'
import { archivePathOf } from '../../core/bus-path.js'
import { appendEvent, openBus } from '../../core/db.js'
import { events, lastEventId } from '../../core/events-query.js'
import { CARD_ADMITTED, CARD_CLOSED, CARD_STARTED } from '../../core/events.js'
import { reduce } from '../../core/reducer.js'
import { CARD_LIVES, cardLives, droppedCards, launchableCard } from '../../nodes/launch/launch-candidates.js'
import { prClosed, prObserved } from '../../ports/netwatch.js'
import { busProjections } from '../../supervisor/composition.js'
import { cardStandings } from '../../supervisor/run.js'
import { sha } from '../bus/github-fake.js'

const ENDED_AT = '2026-11-04T10:00:00.000Z'
const NOW_MS = Date.parse('2026-11-30T10:00:00.000Z')
const OPEN_CARDS = [9001, 9002, 9003]
const OBSERVATIONS_PER_CLOSED_CARD = 40
const SMALL_HISTORY = 10
const LARGE_HISTORY = 60

const roots: string[] = []
const opened: DatabaseSync[] = []

afterEach(() => {
  for (const db of opened.splice(0))
    db.close()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function hexSha(seed: number): string {
  return seed.toString(16).padStart(40, '0')
}

function lineOf(card: number): string {
  return `#${card} archive [implement/bus/S/cheap/auto] · depends — · blocks —`
}

function admit(db: DatabaseSync, card: number, ts: string = ENDED_AT): void {
  const text = `card: ${lineOf(card)}\nbranch: feat/${card}\ntouches: scripts/${card}/**\nwho: shift\n\ndo ${card}\n`
  appendEvent(db, { ts, type: CARD_ADMITTED, actor: 'worker:intake:by-hand', cardId: card, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${card}`, payload: { card: lineOf(card), lane: 'lane-1', depends: [], text, textSha: textSha(text) }, legacy: false })
}

function closedCardWithHistory(db: DatabaseSync, card: number): void {
  const pr = card + 100_000
  admit(db, card)
  appendEvent(db, { ts: ENDED_AT, type: CARD_STARTED, actor: 'worker:launch:s1', cardId: card, pr: null, head: null, dedupeKey: `${CARD_STARTED}:${card}`, payload: { session: 's1', worktree: `/trees/${card}`, branch: `feat/${card}` }, legacy: false })
  for (let observed = 0; observed < OBSERVATIONS_PER_CLOSED_CARD; observed += 1)
    appendEvent(db, prObserved(ENDED_AT, { pr, cardId: card, base: 'main', head: hexSha(card * 1000 + observed), branch: `feat/${card}`, mergeable: 'clean', ciFields: { ci: 'green' }, verdictOnHead: null, autoMerge: false, draft: false, bodySha: sha('d') }, null))
  appendEvent(db, prClosed(ENDED_AT, { pr, cardId: card, merged: true, commit: hexSha(card * 1000 + 999), mergedBy: 'bus', mergedAt: ENDED_AT }))
  appendEvent(db, { ts: ENDED_AT, type: CARD_CLOSED, actor: 'worker:close:s1', cardId: card, pr: null, head: null, dedupeKey: `${CARD_CLOSED}:${card}`, payload: { verification: 'run' }, legacy: false })
}

interface Bench {
  db: DatabaseSync
  busPath: string
}

function bench(closedCards: number): Bench {
  const root = mkdtempSync(path.join(tmpdir(), 'live-bus-archive-'))
  roots.push(root)
  const busPath = path.join(root, 'bus.db')
  const db = openBus(busPath)
  opened.push(db)
  for (let card = 1; card <= closedCards; card += 1)
    closedCardWithHistory(db, card)
  for (const card of OPEN_CARDS)
    admit(db, card)
  reduce(db, 'pending', busProjections())
  return { db, busPath }
}

function bytesOf(live: Bench): number {
  live.db.exec('PRAGMA wal_checkpoint(TRUNCATE);')
  return statSync(live.busPath).size
}

function archived(live: Bench, nowMs: number = NOW_MS): ReturnType<typeof archiveClosedCards> {
  return archiveClosedCards(live.db, archivePathOf(live.busPath), cardStandings, nowMs)
}

function cardsInTheLiveBus(db: DatabaseSync): number[] {
  return [...new Set(events(db, { withCard: true }).map(row => row.card_id!))].sort((a, b) => a - b)
}

function watched(db: DatabaseSync, seen: number[]): DatabaseSync {
  const recorded = (rows: unknown[]): unknown[] => {
    seen.push(...rows.map(row => (row as { id?: unknown } | undefined)?.id).filter(id => typeof id === 'number'))
    return rows
  }
  const statementOf = (statement: StatementSync): StatementSync => new Proxy(statement, {
    get(target, key) {
      const value = Reflect.get(target, key, target) as unknown
      if (key === 'all')
        return (...args: never[]) => recorded(target.all(...args) as unknown[])
      if (key === 'get')
        return (...args: never[]) => recorded([target.get(...args)])[0]
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
  return new Proxy(db, {
    get(target, key) {
      if (key === 'prepare')
        return (sql: string) => statementOf(target.prepare(sql))
      const value = Reflect.get(target, key, target) as unknown
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
}

describe('the live bus holds work in flight', () => {
  it('after archiving the live bus holds only open cards and scales with them not with history', () => {
    const small = bench(SMALL_HISTORY)
    const large = bench(LARGE_HISTORY)
    const before = { small: bytesOf(small), large: bytesOf(large) }

    const moved = archived(large)
    archived(small)

    expect(moved.cards).toBe(LARGE_HISTORY)
    expect(cardsInTheLiveBus(large.db)).toEqual(OPEN_CARDS)
    expect(cardsInTheLiveBus(small.db)).toEqual(OPEN_CARDS)
    expect(events(large.db).length).toBe(events(small.db).length)
    expect(before.large).toBeGreaterThan(2 * before.small)
    expect(bytesOf(large)).toBeLessThan(1.2 * bytesOf(small))
    expect(bytesOf(large)).toBeLessThan(before.large / 2)
    expect(archivedCards(archivePathOf(large.busPath)).get(1)).toMatchObject({ card: 1, events: OBSERVATIONS_PER_CLOSED_CARD + 4 })
    expect(archivedEventsOf(archivePathOf(large.busPath), 1).map(row => row.type)).toContain(CARD_CLOSED)
    expect(archived(large)).toEqual({ cards: 0, events: 0 })
  })

  it('a card that ended inside the grace stays in the live bus', () => {
    const live = bench(2)

    expect(archived(live, Date.parse(ENDED_AT))).toEqual({ cards: 0, events: 0 })
    expect(cardsInTheLiveBus(live.db)).toEqual([1, 2, ...OPEN_CARDS])
  })

  it('the reducer folds a new event after the archive moved the closed cards', () => {
    const live = bench(3)
    archived(live)
    appendEvent(live.db, { ts: ENDED_AT, type: CARD_STARTED, actor: 'worker:launch:s2', cardId: OPEN_CARDS[0]!, pr: null, head: null, dedupeKey: `${CARD_STARTED}:${OPEN_CARDS[0]}`, payload: { session: 's2', worktree: `/trees/${OPEN_CARDS[0]}`, branch: `feat/${OPEN_CARDS[0]}` }, legacy: false })

    expect(reduce(live.db, 'pending', busProjections()).rejected).toBe(0)
    expect(() => reduce(live.db, 'rebuild', busProjections())).not.toThrow()
  })

  it('the supervisor step archives once per period and names what it moved', () => {
    const live = bench(2)
    let nowMs = NOW_MS
    const archive = new BusArchive({ db: live.db, file: archivePathOf(live.busPath), standings: cardStandings, now: () => nowMs, prefix: '[test] ' })

    expect(archive.step()).toEqual([`[test] moved ${2 * (OBSERVATIONS_PER_CLOSED_CARD + 4)} events of 2 closed cards into ${archivePathOf(live.busPath)}; the live bus holds open cards and the cursors`])
    nowMs += 1000
    expect(archive.step()).toEqual([])
  })

  it('a dropped card in the archive still reads as dropped for its dependants', () => {
    const live = bench(0)
    admit(live.db, 7001)
    appendEvent(live.db, { ts: ENDED_AT, type: 'card.dropped', actor: 'owner', cardId: 7001, pr: null, head: null, dedupeKey: 'card.dropped:7001', payload: { reason: 'replaced' }, legacy: false })
    reduce(live.db, 'pending', busProjections())
    archived(live)

    expect(cardsInTheLiveBus(live.db)).toEqual(OPEN_CARDS)
    expect(droppedCards(live.db).has(7001)).toBe(true)
  })

  it('a new event updates the board and launch candidates without reading events before the cursor', () => {
    const live = bench(5)
    const seen: number[] = []
    const reader = watched(live.db, seen)
    const board = new BuildCursor(reader)
    const first = board.plan(NOW_MS)
    board.built(first, NOW_MS)
    expect([...cardLives(reader).keys()]).toEqual(expect.arrayContaining(OPEN_CARDS))
    const cursor = lastEventId(live.db)
    expect(CARD_LIVES.cursorOf(reader)).toBe(cursor)
    expect(launchableCard(live.db, 9100)).toBeNull()

    seen.length = 0
    admit(live.db, 9100, new Date(NOW_MS).toISOString())
    const plan = board.plan(NOW_MS + 1000)
    const lives = cardLives(reader)

    expect(plan).toMatchObject({ kind: 'cards', cursor: cursor + 1 })
    expect([...plan.touched]).toEqual([9100])
    expect(lives.get(9100)).toMatchObject({ cardId: 9100, started: false, closed: false })
    expect(CARD_LIVES.cursorOf(reader)).toBe(cursor + 1)
    expect(seen.length).toBeGreaterThan(0)
    expect(seen.every(id => id > cursor)).toBe(true)
    expect(launchableCard(live.db, 9100)).not.toBeNull()
  })
})
