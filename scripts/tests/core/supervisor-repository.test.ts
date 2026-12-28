import type { DatabaseSync as Connection } from 'node:sqlite'
import type { BusReduceScope } from '../../core/ports/bus-contract.js'
import type { BusFilePort, SupervisorPort } from '../../core/repositories/supervisor-repository.js'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { BUS_HEAL_HELD, BUS_HEALED, MAIN_ADVANCED, MERGE_DONE, RESTARTED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { busFileOf, supervisorAt, supervisorRepositoryOf, withOpened } from '../../core/repositories/supervisor-repository.js'
import { healWaitAsk } from '../../supervisor/bus-heal.js'
import { busOnFakeStore, eventsStampOnFakeStore, fakeReviewLaunch, supervisorDbOnFakeStore, supervisorProcessBusOnFakeStore } from '../bus/bus-fake.js'

const { openBus } = busOnFakeStore(DatabaseSync, Rejection)
const FILE_BUS = supervisorDbOnFakeStore(DatabaseSync, Rejection, eventsStampOnFakeStore(Rejection, { read: () => null, write: () => {} }))
const [FIRST, LATER, LAST] = ['10:00', '10:05', '10:10'].map(time => `2026-12-25T${time}:00.000Z`) as [string, string, string]
const [OLD_MAIN, NEW_MAIN] = ['a'.repeat(40), 'b'.repeat(40)] as [string, string]
const OWNER_WAIT_OPENED = 'owner.wait.opened'
const COPYING = { copy: async () => {}, unreadableReason: async () => null }

const connections: Connection[] = []
const roots: string[] = []

afterEach(() => {
  for (const db of connections.splice(0)) {
    if (db.isOpen)
      db.close()
  }
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function opened(): Connection {
  const db = openBus(':memory:')
  connections.push(db)
  return db
}

function busPort(): BusFilePort & SupervisorPort & { reduced: BusReduceScope[] } {
  const reduced: BusReduceScope[] = []
  return {
    ...FILE_BUS,
    ...supervisorProcessBusOnFakeStore(DatabaseSync, Rejection, fakeReviewLaunch('', ''), () => '').supervisor,
    reduced,
    reduceProjections: (_, scope) => {
      reduced.push(scope)
      return { applied: 1, rejected: 0 }
    },
    shadowProblems: () => ['the shadow differs'],
  }
}

function recordsOf(db: Connection, type: string): unknown[] {
  return db.prepare('SELECT ts, actor, dedupe_key, payload FROM events WHERE type = ? ORDER BY id').all(type).map(row => ({ ts: row.ts, actor: row.actor, key: row.dedupe_key, data: JSON.parse(String(row.payload)) as unknown }))
}

describe('the supervisor repository', () => {
  it('the supervisor repository records a start without handing out the connection', () => {
    const db = opened()
    const supervisor = supervisorRepositoryOf(db, busPort())
    supervisor.recordStart(FIRST, NEW_MAIN)
    supervisor.recordStart(LATER, NEW_MAIN)

    expect(recordsOf(db, RESTARTED)).toEqual([{ ts: FIRST, actor: 'policy', key: `${RESTARTED}:${NEW_MAIN}`, data: { sha: NEW_MAIN } }])
    expect(Object.values(supervisor)).not.toContain(db)
  })

  it('a repair is recorded and then the projections take it', () => {
    const db = opened()
    const port = busPort()
    const repair = { backup: '/backups/one', max_id: 7, count: 7, broken: ['an index'], steps: ['VACUUM'] }
    supervisorRepositoryOf(db, port).recordRepair(LAST, repair)

    expect(recordsOf(db, BUS_HEALED)).toEqual([{ ts: LAST, actor: 'policy', key: `${BUS_HEALED}:${LAST}`, data: repair }])
    expect(port.reduced).toEqual(['pending'])
  })

  it('a held repair is recorded with its cause and asks the owner once', () => {
    const db = opened()
    const port = busPort()
    supervisorRepositoryOf(db, port).recordHeldRepair(LAST, { failure: 'VACUUM failed', backup: null }, healWaitAsk('question: how is it repaired', '/bus/bus-heal.stop'))

    expect(recordsOf(db, BUS_HEAL_HELD)).toEqual([{ ts: LAST, actor: 'policy', key: `${BUS_HEAL_HELD}:${LAST}`, data: { failure: 'VACUUM failed', backup: null } }])
    expect(recordsOf(db, OWNER_WAIT_OPENED)).toEqual([expect.objectContaining({ actor: 'policy', data: expect.objectContaining({ command: 'rm /bus/bus-heal.stop', lift: port.ownerAnswerLift }) as unknown })])
    expect(port.reduced).toEqual([])
  })

  it('the advances of main are read from the one asked for, and an advance with no sha is left out', () => {
    const supervisor = supervisorRepositoryOf(opened(), busPort())
    expect([supervisor.lastMainAdvance(), supervisor.lastMerge()]).toEqual([0, 0])
    const append = (type: string, key: string, payload: unknown): boolean => supervisor.append({ ts: FIRST, type, actor: 'policy', cardId: null, pr: null, head: null, dedupeKey: key, payload, legacy: false })
    append(MAIN_ADVANCED, 'old', { sha: OLD_MAIN })
    const old = supervisor.lastMainAdvance()
    append(MAIN_ADVANCED, 'new', { sha: NEW_MAIN })
    const last = supervisor.lastMainAdvance()
    append(MERGE_DONE, 'merged', {})

    expect(supervisor.mainAdvancedSince(0).map(each => each.sha)).toEqual([OLD_MAIN, NEW_MAIN])
    expect(supervisor.mainAdvancedSince(old)).toEqual([{ id: last, sha: NEW_MAIN }])
    expect(supervisor.lastMerge()).toBeGreaterThan(last)
    append(MAIN_ADVANCED, 'unnamed', {})
    expect(supervisor.mainAdvancedSince(last)).toEqual([])
  })

  it('a repository opened by its path is closed when the reading ends, thrown or not', () => {
    const openSupervisor = supervisorAt({ ...busPort(), openBus: opened })
    expect(withOpened(openSupervisor, 'bus.db', supervisor => supervisor.shadowProblems())).toEqual(['the shadow differs'])
    expect(() => withOpened(openSupervisor, 'bus.db', () => {
      throw new Error('unread')
    })).toThrow('unread')
    expect(connections.map(db => db.isOpen)).toEqual([false, false])
  })

  it('the file of the bus is opened, checked and copied by its path and hands out no connection', async () => {
    const copies: string[] = []
    const readOnly: string[] = []
    const port: BusFilePort & SupervisorPort = {
      ...busPort(),
      openExisting: opened,
      openReadOnly: (copy) => {
        readOnly.push(copy)
        return opened()
      },
      eventRowsUnindexed: (_, through) => [{ through }],
      duplicateKeyUnindexed: () => 'twice',
      lastEventIdUnindexed: () => 9,
      watermarkRows: () => [],
    }
    const file = busFileOf('/bus.db', port, { copy: async (source, target) => void copies.push(`${source} ${target}`), unreadableReason: async copy => `${copy} is broken` })

    const live = file.open()
    live.reindexEvents()
    live.vacuum()
    expect([live.integrity(), live.duplicateKey(), live.lastEventId(), live.reducedThrough(), live.watermarks()]).toEqual([['ok'], 'twice', 9, 0, []])
    expect([[...live.eventRows(4)], [...live.eventRows()]]).toEqual([[{ through: 4 }], [{ through: Number.MAX_SAFE_INTEGER }]])
    expect(connections.some(db => Object.values(live).includes(db as never))).toBe(false)
    live.close()
    live.close()
    file.check('/copy.db').close()
    expect(connections.map(db => db.isOpen)).toEqual([false, false])
    expect(readOnly).toEqual(['/copy.db'])

    await file.copyInto('/copy.db')
    expect(copies).toEqual(['/bus.db /copy.db'])
    expect(await file.unreadableReason('/copy.db')).toBe('/copy.db is broken')
  })

  it('a checked copy put in place takes the name of its target', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'construct-supervisor-repository-'))
    roots.push(root)
    const [copy, target] = [path.join(root, 'copy.db'), path.join(root, 'target.db')]
    writeFileSync(copy, 'checked')
    writeFileSync(target, 'older')
    busFileOf('/bus.db', busPort(), COPYING).putInPlace(copy, target)

    expect(readFileSync(target, 'utf8')).toBe('checked')
    expect(existsSync(copy)).toBe(false)
  })
})
