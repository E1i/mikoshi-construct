import type { LedgerEvent, LedgerQuery } from '../../window/card-overhead.js'
import { describe, expect, it } from 'vitest'
import { ANSWER_STEP, CARD_ADMITTED, CARD_DROPPED, CARD_SESSION_ENDED, CARD_STARTED, MERGE_DONE, OWNER_WAIT_CLOSED, OWNER_WAIT_OPENED, PR_CLOSED, PR_OBSERVED, PR_OPENED, SESSION_HEARTBEAT, WINDOW_HEARTBEAT } from '../../core/events/events.js'
import { CARD_ENDS, cardOverheadRowOf, DayLedger, InFlightOverheads, ownerDayOf, ownerDayStartOf, shapeDays, UNREAD } from '../../window/card-overhead.js'

const MINUTE_MS = 60_000
const NOW = Date.parse('2026-12-02T03:00:00.000Z')

class MemoryBus {
  readonly rows: LedgerEvent[] = []
  readonly queries: LedgerQuery[] = []

  add(ts: string, type: string, card: number | null, data: Record<string, unknown> = {}, pr: number | null = null): void {
    this.rows.push({ id: this.rows.length + 1, ts, type, card_id: card, pr, data })
  }

  readonly read = (query: LedgerQuery): LedgerEvent[] => {
    this.queries.push(query)
    const found = this.rows.filter(row => query.types.includes(row.type)
      && (query.card === undefined || row.card_id === query.card)
      && (query.pr === undefined || row.pr === query.pr)
      && (query.since === undefined || row.id > query.since)
      && (query.before === undefined || row.id < query.before)
      && (query.from === undefined || row.ts >= query.from)
      && (query.mentions === undefined || JSON.stringify(row.data).includes(query.mentions))
      && (query.withCard !== true || row.card_id !== null))
    const ordered = query.newestFirst === true ? [...found].reverse() : found
    return query.limit === undefined ? ordered : ordered.slice(0, query.limit)
  }

  heartbeatQueries(): LedgerQuery[] {
    return this.queries.filter(query => query.types.includes(SESSION_HEARTBEAT) && query.card === undefined && query.limit === undefined)
  }
}

function at(minutesBeforeNow: number): string {
  return new Date(NOW - minutesBeforeNow * MINUTE_MS).toISOString()
}

function closedCard(bus: MemoryBus, card: number, startedAgo: number, endedAgo: number, size = 'S'): void {
  bus.add(at(startedAgo + 1), CARD_ADMITTED, card, { text: `#${card} c [implement/construct/${size}/cheap/auto]` })
  bus.add(at(startedAgo), CARD_STARTED, card)
  bus.add(at(endedAgo + 1), CARD_SESSION_ENDED, card)
  bus.add(at(endedAgo), MERGE_DONE, card)
}

function beat(bus: MemoryBus, ago: number, card: number, step: string, session: string, spent: unknown, model: unknown = 'opus'): void {
  bus.add(at(ago), SESSION_HEARTBEAT, card, { step, session, spent, model })
}

describe('the ledger the board reads', () => {
  it('is recomputed only when a new card end appears, and served from the cache otherwise', () => {
    const bus = new MemoryBus()
    closedCard(bus, 1, 60, 10)
    const ledger = new DayLedger(bus.read)
    const first = ledger.readingAt(NOW)
    expect(first.ledger.cards.map(card => card.card)).toEqual([1])
    bus.add(at(5), CARD_STARTED, 2)
    beat(bus, 4, 2, 'launch', 's2', 3)
    bus.queries.length = 0
    expect(ledger.readingAt(NOW + MINUTE_MS)).toBe(first)
    expect(bus.queries).toEqual([{ types: CARD_ENDS, newestFirst: true, limit: 1 }])
    bus.add(at(2), MERGE_DONE, 2)
    const second = ledger.readingAt(NOW + 2 * MINUTE_MS)
    expect(second).not.toBe(first)
    expect(second.ledger.through).toBe(bus.rows.at(-1)!.id)
    expect(second.ledger.cards.map(card => card.card)).toEqual([1, 2])
  })

  it('reads only the heartbeats past its watermark, and each session keeps its maximum spent', () => {
    const bus = new MemoryBus()
    closedCard(bus, 1, 60, 30)
    beat(bus, 50, 1, 'launch', 's1', 4)
    beat(bus, 40, 1, 'launch', 's1', 9)
    beat(bus, 35, 1, 'launch', 's1', 7)
    const ledger = new DayLedger(bus.read)
    ledger.readingAt(NOW)
    const seen = bus.rows.filter(row => row.type === SESSION_HEARTBEAT).at(-1)!.id
    beat(bus, 20, 3, 'answer', 's3', 2)
    closedCard(bus, 3, 25, 5)
    bus.queries.length = 0
    const reading = ledger.readingAt(NOW)
    expect(bus.heartbeatQueries().map(query => query.since)).toEqual([seen])
    expect(reading.ledger.cards.find(card => card.card === 1)!.sessions).toEqual([{ session: 's1', role: 'launch', model: 'opus', spent: 9 }])
    expect(reading.ledger.cards.find(card => card.card === 3)!.sessions).toEqual([{ session: 's3', role: 'answer', model: 'opus', spent: 2 }])
  })

  it('takes today as the owner\'s UTC+7 day, not the UTC date', () => {
    expect(ownerDayOf(Date.parse('2026-12-01T17:00:00.000Z'))).toBe('2026-12-02')
    expect(ownerDayOf(Date.parse('2026-12-01T16:59:59.000Z'))).toBe('2026-12-01')
    expect(ownerDayStartOf(NOW)).toBe('2026-12-01T17:00:00.000Z')
    const bus = new MemoryBus()
    closedCard(bus, 4, 700, 601)
    closedCard(bus, 5, 580, 540)
    const reading = new DayLedger(bus.read).readingAt(NOW)
    expect(reading.ledger.day).toBe('2026-12-02')
    expect(reading.ledger.cards.map(card => card.card)).toEqual([5])
    expect(reading.days.map(day => day.day)).toEqual(['2026-12-02'])
    expect(shapeDays([{ ...reading.ledger.cards[0]!, endedAt: '2026-12-01T18:00:00.000Z' }]).map(day => day.day)).toEqual(['2026-12-02'])
  })

  it('splits eddies by launch, answer, review and window, and carries plan against fact per card', () => {
    const bus = new MemoryBus()
    closedCard(bus, 6, 40, 10, 'XS')
    beat(bus, 35, 6, 'launch', 'l6', 5)
    beat(bus, 25, 6, 'review 1', 'r6', 2)
    beat(bus, 15, 6, 'answer', 'a6', 1.5)
    beat(bus, 14, 6, 'answer', 'a6b', 0.5)
    bus.add(at(30), WINDOW_HEARTBEAT, null, { session: 'w', spent: 8, model: 'opus' })
    bus.add(at(20), WINDOW_HEARTBEAT, null, { session: 'w', spent: 11, model: 'opus' })
    const { ledger } = new DayLedger(bus.read).readingAt(NOW)
    expect(ledger.eddies).toEqual([
      { role: 'launch', sessions: 1, unread: 0, spent: 5 },
      { role: 'answer', sessions: 2, unread: 0, spent: 2 },
      { role: 'review', sessions: 1, unread: 0, spent: 2 },
      { role: 'window', sessions: 1, unread: 0, spent: 11 },
    ])
    const card = ledger.cards[0]!
    expect([card.planMs, card.factMs, card.totalMs]).toEqual([15 * MINUTE_MS, 30 * MINUTE_MS, 30 * MINUTE_MS])
    expect(card.sessions.map(session => `${session.role} ${session.session}`)).toEqual(['launch l6', 'answer a6', 'answer a6b', 'review r6'])
  })

  it('reads an in-flight card once, then only the events past its watermark, routed to the card they belong to', () => {
    const bus = new MemoryBus()
    bus.add(at(60), CARD_STARTED, 8)
    bus.add(at(59), CARD_STARTED, 9)
    bus.add(at(58), OWNER_WAIT_OPENED, 8, { id: 'Q1' })
    bus.add(at(57), PR_OPENED, 8, {}, 80)
    bus.add(at(56), PR_OBSERVED, null, { ci: 'pending' }, 80)
    const cards = new InFlightOverheads(bus.read)
    const fresh = (nowMs: number, card: number): unknown => cardOverheadRowOf(bus.read, card, nowMs)
    const first = cards.rowsAt([8, 9], NOW)
    expect(first).toEqual([fresh(NOW, 8), fresh(NOW, 9)])
    bus.add(at(50), OWNER_WAIT_CLOSED, null, { id: 'Q1' })
    bus.add(at(49), OWNER_WAIT_CLOSED, null, { id: 'Q9' })
    bus.add(at(48), PR_OBSERVED, null, { ci: 'success' }, 80)
    bus.add(at(47), PR_OBSERVED, null, { ci: 'pending' }, 90)
    bus.add(at(46), ANSWER_STEP, 8, { step: 'answer', seconds: 60 })
    bus.add(at(45), ANSWER_STEP, 9, { step: 'answer', seconds: 30 })
    bus.add(at(44), OWNER_WAIT_OPENED, 9, { id: 7 })
    bus.add(at(43), OWNER_WAIT_CLOSED, null, { id: 7 })
    bus.add(at(42), PR_OPENED, 9, { pr: 90 })
    bus.queries.length = 0
    const second = cards.rowsAt([8, 9], NOW)
    const secondQueries = [...bus.queries]
    expect(second).toEqual([fresh(NOW, 8), fresh(NOW, 9)])
    expect(second.map(row => [row.waitMs, row.ciMs, row.answerMs])).toEqual([[8 * MINUTE_MS, 8 * MINUTE_MS, 60_000], [MINUTE_MS, 47 * MINUTE_MS, 30_000]])
    expect(secondQueries.filter(query => query.card !== undefined)).toEqual([])
    expect(secondQueries[0]!.since).toBe(5)
    const secondThrough = bus.rows.at(-1)!.id
    bus.add(at(40), CARD_STARTED, 10)
    bus.add(at(39), ANSWER_STEP, 8, { step: 'answer', seconds: 60 })
    bus.queries.length = 0
    const third = cards.rowsAt([9, 10], NOW + MINUTE_MS)
    expect(bus.queries[0]!.since).toBe(secondThrough)
    expect(bus.queries.filter(query => query.card !== undefined).map(query => query.card)).toEqual([10])
    expect(third).toEqual([fresh(NOW + MINUTE_MS, 9), fresh(NOW + MINUTE_MS, 10)])
    bus.add(at(38), ANSWER_STEP, 8, { step: 'answer', seconds: 60 })
    expect(cards.rowsAt([8], NOW)).toEqual([fresh(NOW, 8)])
  })

  it('starts an empty bus at watermark 0', () => {
    const bus = new MemoryBus()
    const cards = new InFlightOverheads(bus.read)
    expect(cards.rowsAt([], NOW)).toEqual([])
    bus.add(at(10), CARD_STARTED, 1)
    bus.queries.length = 0
    expect(cards.rowsAt([1], NOW)).toEqual([cardOverheadRowOf(bus.read, 1, NOW)])
    expect(bus.queries[0]!.since).toBe(0)
  })

  it('drops a cached reading when the owner\'s day rolls over with no new card end', () => {
    const bus = new MemoryBus()
    closedCard(bus, 21, 700, 660)
    bus.add(at(640), WINDOW_HEARTBEAT, null, { session: 'w', spent: 8, model: 'opus' })
    const ledger = new DayLedger(bus.read)
    const yesterday = ledger.readingAt(NOW - 620 * MINUTE_MS)
    expect(yesterday.ledger.day).toBe('2026-12-01')
    expect(yesterday.ledger.cards.map(card => card.card)).toEqual([21])
    expect(yesterday.ledger.eddies).toEqual([{ role: 'window', sessions: 1, unread: 0, spent: 8 }])
    const today = ledger.readingAt(NOW)
    expect(today.ledger.day).toBe('2026-12-02')
    expect(today.ledger.cards).toEqual([])
    expect(today.ledger.eddies).toEqual([])
    expect(today.days).toEqual([])
  })

  it('keeps a beat that is the base itself, read before any heartbeat today', () => {
    const bus = new MemoryBus()
    closedCard(bus, 22, 700, 100)
    beat(bus, 650, 22, 'launch', 's22', 6)
    const { ledger } = new DayLedger(bus.read).readingAt(NOW)
    expect(ledger.cards[0]!.sessions).toEqual([{ session: 's22', role: 'launch', model: 'opus', spent: 6 }])
    expect(ledger.eddies).toEqual([{ role: 'launch', sessions: 1, unread: 0, spent: 6 }])
  })

  it('merges a session split across the settled read and the live fold', () => {
    const bus = new MemoryBus()
    closedCard(bus, 23, 700, 100)
    beat(bus, 650, 23, 'launch', 's23', 9)
    beat(bus, 200, 23, 'launch', 's23', 'unread', 'unread')
    const { ledger } = new DayLedger(bus.read).readingAt(NOW)
    expect(ledger.cards[0]!.sessions).toEqual([{ session: 's23', role: 'launch', model: 'opus', spent: 9 }])
  })

  it('names a card beat with no session field after its card', () => {
    const bus = new MemoryBus()
    closedCard(bus, 24, 40, 10)
    bus.add(at(20), SESSION_HEARTBEAT, 24, { step: 'launch', spent: 3, model: 'opus' })
    const { ledger } = new DayLedger(bus.read).readingAt(NOW)
    expect(ledger.cards[0]!.sessions).toEqual([{ session: '#24', role: 'launch', model: 'opus', spent: 3 }])
  })

  it('leaves out a card whose end today follows a run that ended before today', () => {
    const bus = new MemoryBus()
    closedCard(bus, 25, 700, 650)
    bus.add(at(30), CARD_DROPPED, 25)
    const reading = new DayLedger(bus.read).readingAt(NOW)
    expect(reading.ledger.cards).toEqual([])
    expect(reading.days).toEqual([])
  })

  it('a card whose pull request the owner merged counts in the day ledger', () => {
    const bus = new MemoryBus()
    bus.add(at(61), CARD_ADMITTED, 31, { text: '#31 c [implement/construct/S/cheap/auto]' })
    bus.add(at(60), CARD_STARTED, 31)
    bus.add(at(40), CARD_SESSION_ENDED, 31)
    bus.add(at(20), PR_CLOSED, 31, { pr: 310, merged: true }, 310)
    bus.add(at(50), CARD_STARTED, 32)
    bus.add(at(15), PR_CLOSED, 32, { pr: 320, merged: false }, 320)
    const reading = new DayLedger(bus.read).readingAt(NOW)
    expect(reading.ledger.cards.map(card => [card.card, card.endedAt, card.totalMs])).toEqual([[31, at(20), 40 * MINUTE_MS]])
    expect(reading.days.map(day => day.cards)).toEqual([1])
  })

  it('reads no card whose only end today is an unmerged pull request', () => {
    const bus = new MemoryBus()
    closedCard(bus, 34, 60, 30)
    bus.add(at(50), CARD_STARTED, 35)
    bus.add(at(15), PR_CLOSED, 35, { pr: 350, merged: false }, 350)
    new DayLedger(bus.read).readingAt(NOW)
    expect(new Set(bus.queries.flatMap(query => query.card ?? []))).toEqual(new Set([34]))
  })

  it('ends a card only at a closed pull request that merged, not at another event that carries merged', () => {
    const bus = new MemoryBus()
    bus.add(at(60), CARD_STARTED, 36)
    bus.add(at(50), PR_OPENED, 36, { merged: true }, 360)
    bus.add(at(40), PR_OBSERVED, null, { ci: 'success', merged: true }, 360)
    bus.add(at(30), ANSWER_STEP, 36, { step: 'answer', seconds: 60, merged: true })
    const row = cardOverheadRowOf(bus.read, 36, NOW)
    expect([row?.endedAt, row?.totalMs, row?.answerMs]).toEqual([null, 60 * MINUTE_MS, 60_000])
  })

  it('ends a card\'s run at its merged pull request, so a restart after it opens a new run', () => {
    const bus = new MemoryBus()
    bus.add(at(700), CARD_STARTED, 33)
    bus.add(at(650), PR_CLOSED, 33, { merged: 1 }, 330)
    bus.add(at(30), CARD_STARTED, 33)
    bus.add(at(10), MERGE_DONE, 33)
    const row = cardOverheadRowOf(bus.read, 33, NOW)
    expect([row?.totalMs, row?.endedAt]).toEqual([20 * MINUTE_MS, at(10)])
  })

  it('reads a session with no model or spend as UNREAD, never 0, and leaves what is not on the bus out', () => {
    const bus = new MemoryBus()
    closedCard(bus, 7, 40, 10)
    beat(bus, 30, 7, 'launch', 'l7', 'unread', 'unread')
    beat(bus, 20, 7, 'review', 'r7', 0, null)
    const { ledger } = new DayLedger(bus.read).readingAt(NOW)
    expect(ledger.cards[0]!.sessions).toEqual([
      { session: 'l7', role: 'launch', model: UNREAD, spent: UNREAD },
      { session: 'r7', role: 'review', model: UNREAD, spent: UNREAD },
    ])
    expect(ledger.eddies).toEqual([
      { role: 'launch', sessions: 1, unread: 1, spent: UNREAD },
      { role: 'review', sessions: 1, unread: 1, spent: UNREAD },
    ])
  })
})
