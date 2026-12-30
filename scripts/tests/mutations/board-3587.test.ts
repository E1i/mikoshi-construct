/* eslint-disable test/prefer-lowercase-title -- card #3587 asks each title to be the id of its mutation */
import type { BoardEvents, BusService, EventRow } from '../../../src/commands/board/bus.js'
import { expect, it, vi } from 'vitest'
import { sessionServices } from '../../../src/commands/board/bus-sessions.js'
import { CARD_PULSE, CARD_STARTED, SESSION_HEARTBEAT } from '../../core/events/events.js'

const NOW = new Date('2026-12-30T12:00:00.000Z')
const MINUTE_MS = 60_000
const CARD = 7
const SESSION = 's-7'
const OTHER_SESSION = 's-8'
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

function beatOf(session: string, step: string, over: Partial<EventRow> = {}): EventRow {
  return eventOf(SESSION_HEARTBEAT, { session, step }, over)
}

function servicesOf(...rows: EventRow[]): BusService[] {
  return sessionServices(eventsOf(...rows), [], NOW, () => null)
}

function rolesOf(...rows: EventRow[]): string[] {
  return servicesOf(...rows).map(service => service.role)
}

function sessionsOf(...rows: EventRow[]): (string | undefined)[] {
  return servicesOf(...rows).map(service => service.session)
}

function expectTheFirstBeatToDateTheSession(): void {
  const [service] = servicesOf(
    beatOf(SESSION, 'session', { id: 1, ts: minutesBack(8) }),
    beatOf(SESSION, 'session', { id: 2, ts: minutesBack(1) }),
  )
  expect(service?.step).toContain('started 8 min ago')
}

function expectTheTreeOfTheCardToBeRead(): void {
  const read: string[] = []
  const started = eventOf(CARD_STARTED, { session: SESSION, worktree: TREE })
  sessionServices(eventsOf(started, beatOf(SESSION, 'session', { id: 2 })), [], NOW, (tree) => {
    read.push(tree)
    return null
  })
  expect(read).toEqual([TREE])
}

function expectABeatWithNoCardToLookNothingUpByCard(): void {
  const events = eventsOf(beatOf(SESSION, 'session', { card_id: null }))
  const get = vi.spyOn(Map.prototype, 'get')
  const services = sessionServices(events, [], NOW, () => null)
  const keys = get.mock.calls.map(([key]) => key as unknown)
  get.mockRestore()
  expect(services.map(service => service.task)).toEqual(['#?'])
  expect(keys).toContain(SESSION)
  expect(keys).not.toContain(null)
}

it('Mb91d25e33f20f5ca2ed8d45e2fd765442897268b6f93c1e6e7a2c1c50533f14c', () => {
  expectTheFirstBeatToDateTheSession()
})

it('Me28218c9d233175183646485d1bc7b31bc8e98b7d7d7df6ea6891eb90adaa232', () => {
  expectTheFirstBeatToDateTheSession()
})

it('M8062556636603e3842ec0c079d6935f12573da170807995b07b4dc37c85b8b34', () => {
  expectTheFirstBeatToDateTheSession()
})

it('M515372660802d07259732ea4d5a81936b8ff9514cb48f5b5034f508821cb066c', () => {
  expect(rolesOf(eventOf(CARD_PULSE, { session: SESSION }))).toEqual(['launch'])
})

it('Me8b4c482ca641f0f2762f22ec68530be4800491dfb17d98296ab52bf29afa6e3', () => {
  expect(rolesOf(eventOf(SESSION_HEARTBEAT, { session: SESSION }))).toEqual(['session'])
})

it('Mf238f4d9fbba38b4587a5941ff29671d5f402bc43805d62d83bef95b7e57a353', () => {
  expect(rolesOf(beatOf(SESSION, 'review'), eventOf(CARD_PULSE, { session: SESSION }, { id: 2 }))).toEqual(['review'])
})

it('M6c12dc2abbd52b64682708a1527573973a135cae64ae17ee4bddb4852f96af1e', () => {
  expectABeatWithNoCardToLookNothingUpByCard()
})

it('M5e33d03c35a0902f4f4876069b7ba426548208503583dd68ddf5546b7410835c', () => {
  expect(sessionsOf(beatOf(SESSION, 'review one'), beatOf(OTHER_SESSION, 'review two', { id: 2 }))).toEqual([OTHER_SESSION])
})

it('M0452be2b73f083fd2ecf127193cccf3040acfb5187d5d4aee499e9b93f93eb90', () => {
  expect(sessionsOf(beatOf(SESSION, 'review', { id: 0 }))).toEqual([SESSION])
  expect(sessionsOf(beatOf(SESSION, 'review', { id: -1 }))).toEqual([])
})

it('M8422c8f6a25b8642df035eeb9e602ad7b0326bbeaac45ac9929c462f738a27e6', () => {
  const beatenTwice = [beatOf(SESSION, 'review', { id: 1 }), beatOf(SESSION, 'review', { id: 3 })]
  expect(sessionsOf(...beatenTwice, beatOf(OTHER_SESSION, 'review', { id: 2 }))).toEqual([SESSION])
})

it('M9026079f2664c67fc8a766cfb34e8a1fdc74349fed6a756d7a4745c8e53ba669', () => {
  expect(sessionsOf(beatOf(SESSION, 'review'), beatOf(OTHER_SESSION, 'review'))).toEqual([SESSION])
})

it('M296a7f1fd9a55ce90b0f1c4e16155a235d0058bbd807b6a36d8500d026de62c0', () => {
  expectABeatWithNoCardToLookNothingUpByCard()
})

it('M69edfde055715b64d8ead089570799e4e3ca1aecb243fdfbbf7c1ab902ff6db6', () => {
  expectTheTreeOfTheCardToBeRead()
})

it('M7475db09d77290385ad3ac41e91471326e2608536c03e6207d21bb8698722200', () => {
  expectTheTreeOfTheCardToBeRead()
})

it('M995a811cc33168a862e92cff6d44f9dff5c20c16f3439ba7aeb7d7cb4ee17812', () => {
  expectTheFirstBeatToDateTheSession()
})
