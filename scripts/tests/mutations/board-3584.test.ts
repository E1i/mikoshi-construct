/* eslint-disable test/prefer-lowercase-title -- card #3584 asks each title to be the id of its mutation */
import type { BoardBus, BoardEvents, BusCard, BusService, EventRow } from '../../../src/commands/board/bus.js'
import type { BusDb } from '../../../src/commands/board/index.js'
import { expect, it, onTestFinished, vi } from 'vitest'
import { laneAfterFacts, startHoldFacts } from '../../../src/commands/board/bus-lanes.js'
import { lastWindowBeat, sessionServices, windowTiles } from '../../../src/commands/board/bus-sessions.js'
import { CARD_START_HELD, LANE_ASSIGNED, SESSION_HEARTBEAT, WINDOW_HEARTBEAT, WINDOW_SUBAGENT_EVENT } from '../../core/events/events.js'

const NOW = new Date('2026-12-30T12:00:00.000Z')
const SECOND_MS = 1000
const TWELVE_HOURS_MS = 43_200_000
const TEN_MINUTES_MS = 600_000
const CARD = 7
const EARLIER_CARD = 5
const LANE = '2'
const REASON = 'waits for card 5'
const ROLE = 'scan'
const DB = {} as BusDb
const PLANNED: BusCard = { id: CARD, state: 'queued', stage: 'planned', lane: LANE, line: null, since: null, body: true, closed: false, closedAt: null }
const HOLD_SHOWN = { startHolds: [{ card: CARD, reason: REASON }] }

function ago(milliseconds: number): string {
  return new Date(NOW.getTime() - milliseconds).toISOString()
}

function eventOf(type: string, payload: Record<string, unknown>, over: Partial<EventRow> = {}): EventRow {
  return { id: 1, ts: ago(SECOND_MS), type, card_id: CARD, pr: null, dedupe_key: null, legacy: 0, payload: JSON.stringify(payload), ...over }
}

function eventsOf(...rows: EventRow[]): BoardEvents {
  return { of: type => rows.filter(row => row.type === type) }
}

function startHoldsOfTheHeldCard(): ReturnType<typeof startHoldFacts> {
  return startHoldFacts(eventsOf(eventOf(CARD_START_HELD, { reason: REASON })), [PLANNED])
}

function turnsOf(card: BusCard): ReturnType<typeof laneAfterFacts> {
  return laneAfterFacts(eventsOf(eventOf(LANE_ASSIGNED, { lane: LANE, after: [EARLIER_CARD] })), [card])
}

function windowBeatOf(payload: Record<string, unknown>, ts = ago(SECOND_MS)): ReturnType<typeof lastWindowBeat> {
  const bus = { latest: () => eventOf(WINDOW_HEARTBEAT, payload, { ts }) } as unknown as BoardBus
  return lastWindowBeat(bus, DB, NOW)
}

function sessionsWithABeat(milliseconds: number): BusService[] {
  const beat = eventOf(SESSION_HEARTBEAT, { session: 's-7', step: 'review' }, { ts: ago(milliseconds) })
  return sessionServices(eventsOf(beat), [], NOW, () => null)
}

function tilesOfAgents(...rows: EventRow[]): BusService[] {
  const bus = { windowRoles: () => [], latest: () => null } as unknown as BoardBus
  return windowTiles(bus, DB, eventsOf(...rows), NOW)
}

function expectEntriesThatAreNoObjectToBeLeftOut(): void {
  const beat = windowBeatOf({ subagents: [null, ROLE, { name: ROLE }], crawlers: [null, 'c1', { id: 'c1', state: 'running' }] })
  expect(beat.subagents.map(each => each.name)).toEqual([ROLE])
  expect(beat.window.crawlers.map(each => each.id)).toEqual(['c1'])
}

it('Mf7c5f245dcb7d6d8be291b7e90344bde22b7637628698b0ba62ac3e2f1db54d2', () => {
  expect(startHoldsOfTheHeldCard()).toEqual(HOLD_SHOWN)
})

it('Mf83943f7f6d9b90bdce590efd6397977f9ed8a4e3bdb14500c926065aa2e2a68', () => {
  expect(startHoldsOfTheHeldCard()).toEqual(HOLD_SHOWN)
})

it('M2f71be039a87ea1c9ff9d98886bd4b5ebc7c0433a3c4a9bd914cb2e3a66db636', () => {
  expect(startHoldFacts(eventsOf(), [PLANNED])).toEqual({})
})

it('Mdae111a2fdce85874d2223fada7c3f3144a293c6320c76d86b4e65f2d8097ec2', () => {
  expect(startHoldsOfTheHeldCard()).toEqual(HOLD_SHOWN)
})

it('Mfc5e24ab9f5bb403cc840c1e2cc850c9bd958932ce40b1ed143db0af9c3112e8', () => {
  expect(startHoldsOfTheHeldCard()).toEqual(HOLD_SHOWN)
})

it('M309e8e2fda129de6ce44d70ccba8f8ac75106f0af5c6cef3a770d14c15df581a', () => {
  expect(turnsOf({ ...PLANNED, lane: null })).toEqual({})
})

it('M51f142a9f9258fbabeb3f7a37c4fac8261708bee7608844017deabf37a203c08', () => {
  expect(turnsOf({ ...PLANNED, lane: null })).toEqual({})
})

it('Mb7990ffb52ed1a3c3e4962eab22e5cb1d17e8f167542c20e0d728eff2449537b', () => {
  expect(windowBeatOf({ session: 'w-1' }, ago(TWELVE_HOURS_MS)).session).toBe('w-1')
  expect(windowBeatOf({ session: 'w-1' }, ago(TWELVE_HOURS_MS + SECOND_MS)).session).toBeNull()
})

it('Ma47d54148d9985a7d2ec7d92a00d8a68e167f7bd099b96677ff769b62b9c9ec6', () => {
  expect(sessionsWithABeat(TEN_MINUTES_MS)).toHaveLength(1)
  expect(sessionsWithABeat(TEN_MINUTES_MS + SECOND_MS)).toEqual([])
})

it('M9e5ea36cd3c7cb590473fc1326f597d27d4ba3af439fa5b8d70bf60c950bc670', () => {
  expect(sessionsWithABeat(TEN_MINUTES_MS)).toHaveLength(1)
  expect(sessionsWithABeat(TEN_MINUTES_MS + 1)).toEqual([])
})

it('M52a52ded5f2d97bd0b4c372827c3dcebdfe97244726cff26b7c0b6b03c9d0376', () => {
  const agentWithNoTime = eventOf(WINDOW_SUBAGENT_EVENT, { role: ROLE, phase: 'started' }, { ts: null })
  const parse = vi.spyOn(Date, 'parse')
  onTestFinished(() => parse.mockRestore())
  expect(tilesOfAgents(agentWithNoTime)).toEqual([])
  expect(parse).not.toHaveBeenCalled()
})

it('Mfbd173beb4f88017d528e4cface4caa495b8a66e91718b21bc0eca965a7984a7', () => {
  const agentOn = (task: string): EventRow => eventOf(WINDOW_SUBAGENT_EVENT, { role: ROLE, phase: 'started', task })
  expect(tilesOfAgents(agentOn('#1'), agentOn('#2'))[0]?.subagents).toHaveLength(2)
})

it('Me40aebd363bc57f602a5e18ae05fd427aa4d4ba829b68138b6e49024d6ac06bf', () => {
  expect(windowBeatOf({ subagents: [{ name: ROLE, context: 1, spent: 0 }] }).subagents).toEqual([{ name: ROLE, context: 1, spent: null, at: null }])
})

it('Mcc696a27532c09f808c524e1f83e001647d9870e62285c472c2b9e3ac516dcc5', () => {
  expectEntriesThatAreNoObjectToBeLeftOut()
})

it('Mfcd5474bc54a0c992df331ef5015b0327cb55ab321f2ce0c3b106da23555ade9', () => {
  expectEntriesThatAreNoObjectToBeLeftOut()
})
