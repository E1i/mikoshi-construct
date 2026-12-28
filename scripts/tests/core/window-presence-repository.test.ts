import type { DatabaseSync as Connection } from 'node:sqlite'
import type { BusEventDraft } from '../../core/ports/bus-contract.js'
import type { WindowPresenceBus, WindowPresenceFile } from '../../core/repositories/window-presence-repository.js'
import { existsSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { PROCESS_ENDED, PROCESS_HEARTBEAT, WINDOW_HEARTBEAT } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { windowPresenceAt, windowPresenceReadAt, windowPresenceRepositoryOf, windowRolesAt } from '../../core/repositories/window-presence-repository.js'
import { rolesProjection } from '../../core/session/roles.js'
import { LEASE_MS, netWatchBusOnFakeStore, roleBusOnFakeStore, watchBusOnFakeStore } from '../bus/bus-fake.js'

const { inTransaction, heartbeats } = netWatchBusOnFakeStore(DatabaseSync, Rejection)
const BUS: WindowPresenceBus & WindowPresenceFile = { ...watchBusOnFakeStore(DatabaseSync, Rejection, existsSync), inTransaction, recordBeat: heartbeats.recordBeat }
const ROLE_BUS = roleBusOnFakeStore(Rejection, rolesProjection(LEASE_MS))
const ROOT = '/repo'
const [FIRST, LATER, LAST] = ['10:00', '10:05', '10:10'].map(time => `2026-12-25T${time}:00.000Z`) as [string, string, string]

const connections: Connection[] = []

afterEach(() => {
  for (const db of connections.splice(0))
    db.close()
})

function opened(): Connection {
  const db = BUS.openBus(':memory:')
  connections.push(db)
  return db
}

function windowBeat(session: string | null, ts: string, root: string = ROOT): BusEventDraft {
  return { ts, type: WINDOW_HEARTBEAT, actor: `${BUS.windowActor}${session}`, cardId: null, pr: null, head: null, dedupeKey: `${WINDOW_HEARTBEAT}:${session}:${root}:${ts}`, payload: { session, root }, legacy: false }
}

describe('the window presence repository', () => {
  it('the window presence repository answers the live windows without handing out the connection', () => {
    const db = opened()
    const presence = windowPresenceRepositoryOf(db, BUS)
    expect(presence.windowBeats(ROOT)).toEqual([])
    for (const beat of [windowBeat('one', FIRST), windowBeat('one', LAST), windowBeat('two', LATER), windowBeat('elsewhere', LAST, `${ROOT}/nested`), windowBeat(null, LAST)])
      expect(presence.append(beat)).toBe(true)
    expect(presence.append(windowBeat('two', LATER))).toBe(false)

    expect(presence.windowBeats(ROOT)).toEqual([{ session: 'one', ts: LAST }, { session: 'two', ts: LATER }])
    expect(presence.activitySince(LATER)).toEqual({ events: 4, cards: 0 })
    expect(Object.values(presence)).not.toContain(db)
  })

  it('the live loops leave out a loop that ended since its last beat and every process that is no loop', () => {
    const presence = windowPresenceRepositoryOf(opened(), BUS)
    const beat = (process: string, ts: string): boolean => presence.recordBeat({ process, type: PROCESS_HEARTBEAT, ts, payload: { process } })
    beat('miko:7', FIRST)
    beat('miko:8', LATER)
    beat('bus:merge', LATER)
    expect(presence.loopBeats()).toEqual([{ name: 'miko:8', ts: LATER }, { name: 'miko:7', ts: FIRST }])

    presence.inTransaction(() => presence.append({ ts: LAST, type: PROCESS_ENDED, actor: 'worker:miko:8', cardId: null, pr: null, head: null, dedupeKey: 'ended', payload: { process: 'miko:8' }, legacy: false }))
    expect(presence.loopBeats()).toEqual([{ name: 'miko:7', ts: FIRST }])
  })

  it('the open cards are those of the one asked for that have a state and have not ended', () => {
    const db = opened()
    db.exec('PRAGMA foreign_keys = OFF')
    const card = db.prepare('INSERT INTO cards (card_id, state, pr, event_id) VALUES (?, ?, NULL, 1)')
    const body = db.prepare('INSERT INTO card_bodies (card_id, admission_event_id, text, text_sha, who) VALUES (?, 1, \'\', \'\', ?)')
    for (const [id, state, who] of [[1, 'running', 'window'], [2, 'merged', 'window'], [3, 'closed', 'window'], [4, 'dropped', 'window'], [5, null, 'window'], [6, 'running', 'worker'], [7, 'in_review', 'window']] as const) {
      card.run(id, state)
      body.run(id, who)
    }
    const presence = windowPresenceRepositoryOf(db, BUS)
    expect([presence.openCardsOf('window'), presence.openCardsOf('worker')]).toEqual([[1, 7], [6]])
  })

  it('a repository opened by its path closes the connection it opened', () => {
    const held: Connection[] = []
    const openBus = (busPath: string): Connection => {
      const db = BUS.openBus(busPath)
      held.push(db)
      return db
    }
    windowPresenceAt({ ...BUS, openBus })(':memory:').close()
    const roles = windowRolesAt({ ...ROLE_BUS, open: openBus })(':memory:')
    expect(roles.rowOf('miko')).toBeUndefined()
    roles.close()

    expect(held.map(db => db.isOpen)).toEqual([false, false])
  })

  it('a bus file that is not there answers what the reader gave for it', () => {
    expect(windowPresenceReadAt(BUS)('/no-such-directory/bus.db')('absent', () => 'read')).toBe('absent')
  })
})
