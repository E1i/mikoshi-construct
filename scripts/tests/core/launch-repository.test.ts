import type { LaunchFold } from '../../core/repositories/launch-repository.js'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { CARD_ADMITTED, CARD_CONTINUED, CARD_STARTED, CARD_STOPPED, CARD_WAITING, LANE_ASSIGNED, PR_OPENED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { NO_DECLARATIONS } from '../../core/order/overlap.js'
import { LaunchMemory } from '../../core/repositories/launch-repository.js'
import { busOnFakeStore } from '../bus/bus-fake.js'
import { launchBusWithArchive } from '../bus/launch-detection.js'
import { LAUNCH_BUS } from '../bus/merge-bench.js'

const { appendEvent, openBus } = busOnFakeStore(DatabaseSync, Rejection)
const TS = '2026-12-24T10:00:00.000Z'
const [CARD, OTHER, LATER] = [7, 8, 9]
const opened: DatabaseSync[] = []

function bus(): DatabaseSync {
  const db = openBus(':memory:')
  opened.push(db)
  return db
}

function planBus(): DatabaseSync {
  const db = new DatabaseSync(':memory:')
  opened.push(db)
  db.exec(`
    CREATE TABLE plans (plan_id TEXT, title TEXT, goal TEXT, gate TEXT, state TEXT);
    CREATE TABLE card_releases (card_id INTEGER, release TEXT);
    INSERT INTO plans VALUES ('now', 'now', 'ship', NULL, 'open'), ('then', 'then', 'ship', NULL, 'closed');
    INSERT INTO card_releases VALUES (${OTHER}, 'now'), (${CARD}, 'now'), (${LATER}, 'then');
  `)
  return db
}

function append(db: DatabaseSync, type: string, cardId: number, key: string, payload: Record<string, unknown> = {}): void {
  appendEvent(db, { ts: TS, type, actor: 'policy', cardId, pr: null, head: null, dedupeKey: key, payload, legacy: false })
}

afterEach(() => {
  for (const db of opened.splice(0))
    db.close()
})

describe('the launch repository', () => {
  it('the launch repository names the scope of the open release only', () => {
    const launches = LAUNCH_BUS.launches(planBus())
    expect(launches.cardsOfOpenReleases()).toEqual([CARD, OTHER])
    expect([CARD, LATER, 10].map(launches.planStateOf)).toEqual(['open', 'closed', null])
    expect([CARD, LATER, 10].map(launches.releaseOf)).toEqual(['now', 'then', null])
  })

  it('gives the cards an assigned lane comes after as numbers, and nothing for a card with no lane', () => {
    const db = bus()
    append(db, LANE_ASSIGNED, CARD, 'assigned-7', { lane: 'lane-2', reason: 'chain', after: [OTHER, 'x'], lanes: 5, admission: 1 })
    append(db, LANE_ASSIGNED, OTHER, 'assigned-8', { lane: 'lane-1', reason: 'free', lanes: 5, admission: 1 })
    const launches = LAUNCH_BUS.launches(db)
    expect(launches.assignedLane(CARD)).toMatchObject({ reason: 'chain', after: [OTHER] })
    expect(launches.assignedLane(OTHER)).toMatchObject({ reason: 'free', after: [] })
    expect(launches.assignedLane(LATER)).toBeUndefined()
  })

  it('takes an after that is no list as no card before it', () => {
    const db = bus()
    append(db, LANE_ASSIGNED, CARD, 'assigned-7', { lane: 'lane-2', reason: 'chain', after: { first: OTHER }, lanes: 5, admission: 1 })
    expect(LAUNCH_BUS.launches(db).assignedLane(CARD)).toMatchObject({ reason: 'chain', after: [] })
  })

  it('judges a dependency by the archive its port is bound to', () => {
    const db = bus()
    const archived = launchBusWithArchive((_db, state) => state === 'merged' ? [OTHER] : []).launches(db)
    expect(archived.archivedInState('merged')).toEqual([OTHER])
    expect(archived.archivedInState('dropped')).toEqual([])
    expect(archived.unsatisfiedDependencies()([OTHER, LATER])).toEqual([LATER])
    expect(LAUNCH_BUS.launches(db).unsatisfiedDependencies()([OTHER, LATER])).toEqual([OTHER, LATER])
  })

  it('counts a stop and a pull request of the card only after the moment it is asked about', () => {
    const db = bus()
    append(db, CARD_STARTED, CARD, 'started-7')
    const launches = LAUNCH_BUS.launches(db)
    const start = launches.latest({ card: CARD, types: [CARD_STARTED] })!.id
    append(db, CARD_STOPPED, OTHER, 'stopped-8')
    append(db, PR_OPENED, OTHER, 'opened-8')
    expect([launches.stoppedSince(CARD, start), launches.pullRequestSince(CARD, start)]).toEqual([false, false])
    append(db, CARD_STOPPED, CARD, 'stopped-7')
    append(db, PR_OPENED, CARD, 'opened-7')
    const last = launches.latest({ card: CARD, types: [PR_OPENED] })!.id
    expect([launches.stoppedSince(CARD, start), launches.pullRequestSince(CARD, start)]).toEqual([true, true])
    expect([launches.stoppedSince(CARD, last), launches.pullRequestSince(CARD, last)]).toEqual([false, false])
  })

  it('counts the continuations since the last start, without those that waited under the prefix', () => {
    const db = bus()
    append(db, CARD_CONTINUED, CARD, `${CARD_CONTINUED}:before`)
    append(db, CARD_STARTED, CARD, 'started-7')
    append(db, CARD_CONTINUED, CARD, `${CARD_CONTINUED}:counted`)
    append(db, CARD_CONTINUED, CARD, `${CARD_CONTINUED}:waited`)
    append(db, CARD_WAITING, CARD, 'limit:waited')
    const launches = LAUNCH_BUS.launches(db)
    expect(launches.continuationsOf(CARD, 'limit:')).toBe(1)
    expect(launches.continuationsOf(CARD, 'other:')).toBe(2)
  })

  it('keeps a fold between two repositories on one connection, so an event is folded once', () => {
    const db = bus()
    const folded: number[] = []
    const cards: LaunchFold<number[]> = {
      start: () => [],
      advance: (launches, state, after, through) => {
        const fresh = launches.events({ types: [CARD_ADMITTED], since: after, before: through + 1 }).map(row => row.card_id!)
        folded.push(...fresh)
        state.push(...fresh)
      },
    }
    append(db, CARD_ADMITTED, CARD, 'admitted-7')
    expect(LAUNCH_BUS.launches(db).fold(cards).state()).toEqual([CARD])
    append(db, CARD_ADMITTED, OTHER, 'admitted-8')
    expect(LAUNCH_BUS.launches(db).fold(cards).state()).toEqual([CARD, OTHER])
    expect(folded).toEqual([CARD, OTHER])
  })

  it('the memory of a port reads the overlap declarations on first use and once, and another memory reads its own', () => {
    let reads = 0
    const memoryReading = (): LaunchMemory => new LaunchMemory(() => {
      reads += 1
      return { ...NO_DECLARATIONS, derived: [`read-${reads}`] }
    })
    const [first, second] = [memoryReading(), memoryReading()]
    expect(reads).toBe(0)
    expect([first, first, second, first].map(memory => memory.overlapDeclarations().derived)).toEqual([['read-1'], ['read-1'], ['read-2'], ['read-1']])
    expect(reads).toBe(2)
  })

  it('two repositories of one port hand out the same overlap declarations', () => {
    expect(LAUNCH_BUS.launches(bus()).overlapDeclarations()).toBe(LAUNCH_BUS.launches(bus()).overlapDeclarations())
  })
})
