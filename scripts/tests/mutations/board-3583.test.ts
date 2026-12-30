/* eslint-disable test/prefer-lowercase-title -- card #3583 asks each title to be the id of its mutation */
import type { BoardBus, BoardEvents, BusCard, EventRow } from '../../../src/commands/board/bus.js'
import type { BusDb } from '../../../src/commands/board/index.js'
import { expect, it } from 'vitest'
import { cardsOf, laneHeadFacts, startHoldFacts } from '../../../src/commands/board/bus-lanes.js'
import { CARD_START_HELD, CARD_VERIFIED, LANE_HELD } from '../../core/events/events.js'

const AT = '2026-12-30T10:00:00.000Z'
const CARD = 7
const LANE = '2'
const REASON = 'waits for card 5'
const TERMINAL_LANE = 'archive'
const DB = {} as BusDb
const PLANNED: BusCard = { id: CARD, state: 'queued', stage: 'planned', lane: LANE, line: null, since: null, body: true, closed: false, closedAt: null }
const MERGED: BusCard = { ...PLANNED, state: 'merged', stage: 'merged', lane: null }
const HOLD_SHOWN = { startHolds: [{ card: CARD, reason: REASON }] }

function eventOf(type: string, payload: Record<string, unknown>, legacy = 0): EventRow {
  return { id: 1, ts: AT, type, card_id: CARD, pr: null, dedupe_key: null, legacy, payload: JSON.stringify(payload) }
}

function eventsOf(...rows: EventRow[]): BoardEvents {
  return { of: type => rows.filter(row => row.type === type) }
}

function queuedCardOnTheBoard({ lane = null, events = eventsOf() }: { lane?: string | null, events?: BoardEvents } = {}): BusCard {
  const bus = {
    cardsWithTheirLines: () => [{ id: CARD, state: 'queued', pr: null, line: null, body: true, event_id: 1 }],
    events: () => [],
    lastObjectFieldPerCard: () => new Map(),
    tasksInStates: () => [],
    currentLane: () => lane,
  } as unknown as BoardBus
  return cardsOf(bus, DB, events, new Set([CARD]))[0]!
}

function startHoldsAfter(payload: Record<string, unknown>, { card = PLANNED, legacy = 0 }: { card?: BusCard, legacy?: number } = {}): ReturnType<typeof startHoldFacts> {
  return startHoldFacts(eventsOf(eventOf(CARD_START_HELD, payload, legacy)), [card])
}

function laneHeadsAfter(payload: Record<string, unknown>, legacy = 0): ReturnType<typeof laneHeadFacts> {
  return laneHeadFacts(eventsOf(eventOf(LANE_HELD, payload, legacy)), [PLANNED])
}

it('Me38475e3296a0925e21c77601e5e74c1f9a52a9e2886f5cca202492f60fef3b2', () => {
  expect(queuedCardOnTheBoard({ events: eventsOf(eventOf(CARD_VERIFIED, {}, 1)) })).toMatchObject({ stage: 'planned', closed: false, closedAt: null })
})

it('M487be15366e349f150b528a34eceb14311b9b2715cc52ccc5cfe9cb6739ea8a9', () => {
  expect(Object.keys(queuedCardOnTheBoard())).not.toContain('parent')
})

it('M5047498439104630644913a47fd8a711e042125590664e8da6002236182a7b70', () => {
  expect(queuedCardOnTheBoard({ lane: TERMINAL_LANE }).stage).toBe('dropped')
})

it('M9b9c34438fc21245707c5965ca08fbeac18cee4aaef46973a5078f36eb9ef035', () => {
  expect(queuedCardOnTheBoard({ lane: TERMINAL_LANE }).stage).toBe('dropped')
})

it('M050f05ec6082c4c5b6839e60462317feb40c53e9a2aee070f1cdf1d51764a6c3', () => {
  expect(laneHeadsAfter({ lane: LANE, reason: REASON }, 1)).toEqual({})
})

it('M24b1d20a55bc952be988e8272372cb0f85ae5c1915134ffa2f86041c2fa44918', () => {
  expect(laneHeadsAfter({ reason: REASON })).toEqual({})
})

it('M2b18e934e3ef8a023d3e0079a611a91aa65fffe66737a5b9a4ecbe106318f744', () => {
  expect(startHoldsAfter({ reason: REASON }, { legacy: 1 })).toEqual({})
})

it('Mc81bf671ed6bd1c9f5f6b7b96e2ae6eacee9337fc77ef2d9eb5f0dbd7d992f63', () => {
  expect(startHoldsAfter({ reason: REASON })).toEqual(HOLD_SHOWN)
})

it('M1d7738c0199cf5b2c4dc1316bc692a4660d6faf794d323c35e546e2e5c2a67e9', () => {
  expect(startHoldsAfter({})).toEqual({})
})

it('M2fe7b163c90fb67fdbc7a68ed60c49b40afd3b541c861698a86e6773ead4c515', () => {
  expect(laneHeadsAfter({ lane: LANE })).toEqual({})
})

it('M33b990794125536bd80cf30aa613e25931808d075ba23402d37ab1ca0d4ec224', () => {
  expect(startHoldsAfter({})).toEqual({})
})

it('M479bdaa7639305fe014c1d10175738f99ef63ee01a12e370856243daa3c0616b', () => {
  expect(startHoldsAfter({ reason: REASON })).toEqual(HOLD_SHOWN)
})

it('M4d92c88c2241226aab5985cabdf069badeb68e060b14d0a34d623592b9b62613', () => {
  expect(startHoldsAfter({ reason: REASON }, { card: MERGED })).toEqual({})
})

it('Me74930f324ab5dc8c8d530e81a3159a0a1182bae344a71611b698b48ef4def30', () => {
  expect(startHoldsAfter({ reason: REASON })).toEqual(HOLD_SHOWN)
})

it('Mea1db34c2afbeba3481e3bb1fe5a4ae5c1752d1f5c5ea85ded7b72b54843b7d4', () => {
  expect(laneHeadsAfter({ lane: LANE })).toEqual({})
})
