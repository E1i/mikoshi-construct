/* eslint-disable test/prefer-lowercase-title -- card #3586 asks each title to be the id of its mutation */
import type { BoardEvents, BusService, EventRow } from '../../../src/commands/board/bus.js'
import { expect, it } from 'vitest'
import { sessionServices } from '../../../src/commands/board/bus-sessions.js'
import { CARD_PULSE, CARD_STARTED, SESSION_HEARTBEAT } from '../../core/events/events.js'

const NOW = new Date('2026-12-30T12:00:00.000Z')
const MINUTE_MS = 60_000
const CARD = 7
const SESSION = 's-7'
const TREE = '/trees/7'

function minutesBack(minutes: number): string {
  return new Date(NOW.getTime() - minutes * MINUTE_MS).toISOString()
}

function eventOf(type: string, payload: Record<string, unknown>, over: Partial<EventRow> = {}): EventRow {
  return { id: 1, ts: minutesBack(1), type, card_id: CARD, pr: null, dedupe_key: null, legacy: 0, payload: JSON.stringify(payload), ...over }
}

function eventsOf(...rows: EventRow[]): BoardEvents {
  return { of: type => rows.filter(row => row.type === type) }
}

function startOf(payload: Record<string, unknown>, over: Partial<EventRow> = {}): EventRow {
  return eventOf(CARD_STARTED, payload, over)
}

function beatOf(id: number, minutes: number): EventRow {
  return eventOf(SESSION_HEARTBEAT, { session: SESSION, step: 'session' }, { id, ts: minutesBack(minutes) })
}

function pulseOf(payload: Record<string, unknown>, over: Partial<EventRow> = {}): EventRow {
  return eventOf(CARD_PULSE, payload, over)
}

function servicesOf(...rows: EventRow[]): BusService[] {
  return sessionServices(eventsOf(...rows), [], NOW, () => null)
}

function treesRead(...started: EventRow[]): string[] {
  const read: string[] = []
  sessionServices(eventsOf(...started, beatOf(9, 1)), [], NOW, (tree) => {
    read.push(tree)
    return null
  })
  return read
}

function stepOfTwoBeats(): string | undefined {
  return servicesOf(beatOf(1, 8), beatOf(2, 1))[0]?.step
}

function stepOfAPulseBeforeABeat(): string | undefined {
  return servicesOf(beatOf(3, 1), pulseOf({ session: SESSION }, { id: 2, ts: minutesBack(5) }))[0]?.step
}

it('M7aa2461b8cd200b61f9245fc295b81fe640f0000e1a5a0b64ee6665fe1298c27', () => {
  expect(treesRead(startOf({ session: SESSION, worktree: TREE }))).toEqual([TREE])
})

it('M819a0a599c85e1382266489d204aafb686fdc09196d08b7cfbd3552211c475bb', () => {
  expect(treesRead(startOf({ session: SESSION, worktree: TREE }))).toEqual([TREE])
})

it('M90332878c5fbb2e6cc34e5b6382418e1bc8d28bd29a6ab17a48a32e7cfbda8b8', () => {
  expect(treesRead(startOf({ session: SESSION, worktree: TREE }, { legacy: 1 }))).toEqual([])
})

it('Md9625f19784ded0267d8f230ea02884be04ba82126e2909ab84a509589c42d2f', () => {
  expect(treesRead(startOf({ session: SESSION, worktree: TREE }), startOf({ session: SESSION }, { id: 2 }))).toEqual([TREE])
})

it('M5ab9fc6fec7103c423cba4b35fba88b6d1356f06389e4589685580a599330070', () => {
  expect(treesRead(startOf({ session: SESSION, worktree: TREE }))).toEqual([TREE])
})

it('M6c4872b0b0dd86fc924cf08b729e40e538de54683f1575cdc20acabdc0262530', () => {
  expect(servicesOf(startOf({})).map(service => service.session)).toEqual([`#${CARD}`])
})

it('M58bd4ff011ec5c7a6d1092fe7c0905ec32b966b5846b9e73fa0adb24bb667a34', () => {
  const staleBeat = beatOf(2, 11)
  expect(servicesOf(startOf({ session: SESSION }), staleBeat)).toHaveLength(1)
  expect(servicesOf(startOf({ session: SESSION }, { ts: null }), staleBeat)).toEqual([])
})

it('Mfeeaa270d438c4838f84de26708339c3c31dccbd710db9ef91395e29bbb35f1a', () => {
  expect(servicesOf(startOf({ session: SESSION, step: 'review' })).map(service => service.role)).toEqual(['review'])
})

it('M3a09e7862e45c284cbff179221e0a24035cf39a7ba8833963d733f8bb0d6cc61', () => {
  expect(servicesOf(pulseOf({}))).toHaveLength(1)
  expect(servicesOf(pulseOf({}, { legacy: 1 }))).toEqual([])
})

it('Mff0477d6fa3e5b937857b41a2fca251a6e3d54e0e948e350f8321411bbfda139', () => {
  expect(servicesOf(pulseOf({}))).toHaveLength(1)
  expect(servicesOf(pulseOf({}, { card_id: null }))).toEqual([])
})

it('M756841bd3fa15a78ba49f09008c07f4a6bac75ae49dce55e7aa56c4e4b7b944c', () => {
  expect(stepOfAPulseBeforeABeat()).toContain('pulse 1 min ago')
})

it('M934cd7d346d31ec4239254c11d307ed99ff550630cd6f604978d2841b037c63b', () => {
  expect(stepOfAPulseBeforeABeat()).toContain('pulse 1 min ago')
})

it('M05d74a2c0c66a29dbb6627c24a02c08b645fdfadfdc4f062ca87d02ee11d352a', () => {
  expect(stepOfTwoBeats()).toContain('started 8 min ago')
})

it('M089e35325f516b9ca818f4f35b6d1d6359117d630d97fd6a045a5e7f262a3dc8', () => {
  expect(stepOfTwoBeats()).toContain('started 8 min ago')
})

it('Mb7c008e3daa2ebc8b9f090058470e816f91cecb2e6d37cf2e7abfd450a087f8c', () => {
  expect(stepOfTwoBeats()).toContain('started 8 min ago')
})
