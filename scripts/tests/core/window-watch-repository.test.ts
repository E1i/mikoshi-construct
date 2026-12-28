import type { DatabaseSync as Connection } from 'node:sqlite'
import { existsSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { cardHoldOn, holdLayersOn } from '../../core/card/card-hold.js'
import { CARD_HELD, CARD_RELEASED, CARD_STARTED, SESSION_HEARTBEAT, WINDOW_HEARTBEAT } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { windowTurnAt, windowWatchRepositoryOf } from '../../core/repositories/window-watch-repository.js'
import { watchBusOnFakeStore } from '../bus/bus-fake.js'

const BUS = watchBusOnFakeStore(DatabaseSync, Rejection, existsSync)
const CARD = 7
const OTHER_CARD = 8
const FIRST = '2026-12-25T10:00:00.000Z'
const LATER = '2026-12-25T10:05:00.000Z'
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

function record(db: Connection, type: string, cardId: number | null, payload: Record<string, unknown> = {}, ts = FIRST): void {
  BUS.appendEvent(db, { ts, type, actor: 'owner', cardId, pr: null, head: null, dedupeKey: `${type}:${cardId}:${ts}`, payload, legacy: false })
}

function lastEventOf(db: Connection): number {
  return BUS.lastEventId(db)
}

describe('the window watch repository', () => {
  it('the window watch repository answers the holds of a card without handing out the connection', () => {
    const db = opened()
    const watch = windowWatchRepositoryOf(db, BUS)
    expect(cardHoldOn(watch, CARD)).toBeNull()
    record(db, CARD_HELD, CARD, { reason: 'the owner holds it' })
    record(db, CARD_HELD, OTHER_CARD, { reason: 'no route', takeover: true })

    expect(cardHoldOn(watch, CARD)).toBe(`card #${CARD} is held for the owner: the owner holds it`)
    expect(holdLayersOn(watch, CARD).takeover).toBeNull()
    expect(holdLayersOn(watch, OTHER_CARD).takeover).toMatchObject({ reason: 'no route' })
    record(db, CARD_RELEASED, CARD, {}, LATER)
    expect(cardHoldOn(watch, CARD)).toBeNull()
    expect(Object.values(watch)).not.toContain(db)
    expect(Object.values(watch).every(member => typeof member === 'function')).toBe(true)
  })

  it('the last activity is the newest event of each card in the asked states and of no other card', () => {
    const db = opened()
    const watch = windowWatchRepositoryOf(db, BUS)
    expect(watch.lastActivityOfCardsIn(['running'])).toEqual([])
    for (const [card, state] of [[CARD, 'running'], [OTHER_CARD, 'merged']] as const) {
      record(db, CARD_STARTED, card)
      db.prepare('INSERT OR REPLACE INTO cards (card_id, state, pr, event_id) VALUES (?, ?, ?, ?)').run(card, state, null, lastEventOf(db))
      record(db, SESSION_HEARTBEAT, card, { step: 'launch', session: 's1' }, LATER)
    }

    expect(watch.lastActivityOfCardsIn(['running']).map(row => [row.card_id, row.type, row.ts])).toEqual([[CARD, SESSION_HEARTBEAT, LATER]])
    expect(watch.startOf(CARD)).toMatchObject({ actor: 'owner' })
    expect(watch.startOf(404)).toBeNull()
  })

  it('the states of the pull requests of a card are its own', () => {
    const db = opened()
    record(db, CARD_STARTED, CARD)
    const insert = db.prepare('INSERT INTO prs (pr, card_id, head, state, ci, event_id) VALUES (?, ?, ?, ?, ?, ?)')
    for (const [pr, card, state] of [[40, CARD, 'closed'], [41, CARD, 'open'], [42, OTHER_CARD, 'merged']] as const)
      insert.run(pr, card, `h${pr}`, state, 'green', lastEventOf(db))

    const watch = windowWatchRepositoryOf(db, BUS)
    expect(watch.pullRequestStatesOf(CARD)).toEqual(['closed', 'open'])
    expect(watch.openPullRequests()).toMatchObject([{ pr: 41, cardId: CARD, started: { actor: 'owner' } }])
  })

  it('the reads of a turn opened by a path answer the last beat of a session and close the connection they opened', () => {
    const held: Connection[] = []
    const openBus = (busPath: string): Connection => {
      const db = BUS.openBus(busPath)
      held.push(db)
      record(db, WINDOW_HEARTBEAT, null, { session: 's1' })
      return db
    }
    const turn = windowTurnAt({ ...BUS, openBus })(':memory:')
    expect([turn.lastBeat('s1'), turn.lastBeat('s2'), turn.ownCardWithoutPr()]).toEqual([FIRST, null, null])
    turn.close()

    expect(held.map(db => db.isOpen)).toEqual([false])
  })
})
