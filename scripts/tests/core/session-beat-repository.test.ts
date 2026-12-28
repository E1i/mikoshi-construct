import type { DatabaseSync as Connection } from 'node:sqlite'
import type { BusEventDraft } from '../../core/ports/bus-contract.js'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { PROCESS_HEARTBEAT, PROCESS_JUDGED, SESSION_HEARTBEAT, WINDOW_HEARTBEAT, WORKER_STARTED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { CARD_PROCESS, sessionBeatRepositoryOf, sessionBeatsAt, WINDOW_PROCESS } from '../../core/repositories/session-beat-repository.js'
import { workerRepositoryOf, workersAt } from '../../core/repositories/worker-repository.js'
import { heartbeatBusOnFakeStore, leaseHoldersOnFakeStore } from '../bus/bus-fake.js'

const BEATS = heartbeatBusOnFakeStore(DatabaseSync, Rejection)
const WORKERS = leaseHoldersOnFakeStore(DatabaseSync, Rejection)
const CARD = 7
const SESSION = 'session-1'
const FIRST = '2026-12-25T10:00:00.000Z'
const LATER = '2026-12-25T10:05:00.000Z'

const connections: Connection[] = []

afterEach(() => {
  for (const db of connections.splice(0))
    db.close()
})

function opened(): Connection {
  const db = BEATS.openBus(':memory:')
  connections.push(db)
  return db
}

function sessionBeat(ts: string, card: number = CARD): BusEventDraft {
  return { ts, type: SESSION_HEARTBEAT, actor: `worker:session:${SESSION}`, cardId: card, pr: null, head: null, dedupeKey: `${SESSION_HEARTBEAT}:${card}:${SESSION}:${ts}`, payload: { step: 'launch', session: SESSION }, legacy: false }
}

describe('the session beat repository', () => {
  it('the session beat repository answers the last beat of a card without handing out the connection', () => {
    const db = opened()
    const beats = sessionBeatRepositoryOf(db, BEATS)
    expect(beats.lastHeartbeat(CARD)).toBeNull()
    beats.recordSessionBeat(sessionBeat(FIRST))
    beats.recordSessionBeat(sessionBeat(LATER))
    beats.recordSessionBeat(sessionBeat(FIRST, CARD + 1))

    expect(beats.lastHeartbeat(CARD)).toMatchObject({ ts: LATER })
    expect(beats.lastHeartbeat(CARD + 1)).toMatchObject({ ts: FIRST })
    expect(Object.values(beats)).not.toContain(db)
    expect(Object.values(beats).every(member => typeof member === 'function')).toBe(true)
  })

  it('the last beats name each process, card and window once, by its latest beat', () => {
    const beats = sessionBeatRepositoryOf(opened(), BEATS)
    beats.recordBeat({ process: 'bus:run', type: PROCESS_HEARTBEAT, ts: FIRST, payload: { process: 'bus:run' } })
    beats.recordBeat({ process: 'bus:run', type: PROCESS_HEARTBEAT, ts: LATER, payload: { process: 'bus:run' } })
    beats.recordSessionBeat(sessionBeat(FIRST))
    beats.recordSessionBeat(sessionBeat(LATER))
    beats.append({ ...sessionBeat(FIRST), type: WINDOW_HEARTBEAT, cardId: null, dedupeKey: 'window:1' })

    expect(beats.lastProcessBeats()).toEqual([
      { process: 'bus:run', ts: LATER },
      { process: `${CARD_PROCESS}${CARD}`, ts: LATER },
      { process: `${WINDOW_PROCESS}${SESSION}`, ts: FIRST },
    ])
  })

  it('a beat repeated under its key is recorded once', () => {
    const beats = sessionBeatRepositoryOf(opened(), BEATS)
    beats.recordSessionBeat(sessionBeat(FIRST))
    beats.recordSessionBeat(sessionBeat(FIRST))

    expect(beats.events({ types: [SESSION_HEARTBEAT] }).map(row => row.ts)).toEqual([FIRST])
    expect(beats.events({ types: [PROCESS_JUDGED] })).toEqual([])
  })

  it('a repository opened by its path closes the connection it opened', () => {
    const held: Connection[] = []
    const openBus = (busPath: string): Connection => {
      const db = BEATS.openBus(busPath)
      held.push(db)
      return db
    }
    sessionBeatsAt({ ...BEATS, openBus })(':memory:').close()
    workersAt({ ...WORKERS, openBus })(':memory:').close()

    expect(held.map(db => db.isOpen)).toEqual([false, false])
  })
})

describe('the worker repository', () => {
  it('the recorded start of a worker is its latest one and an unreadable start is left out', () => {
    const db = opened()
    const workers = workerRepositoryOf(db, WORKERS)
    const identity = { worker: 'worker:update:one', pid: 600, started: FIRST, instance: 'one', generation: 'g', pgid: 600, lstart: FIRST }
    workers.recordIdentity(FIRST, identity)
    const started = (dedupeKey: string, payload: Record<string, unknown>): BusEventDraft => ({ ts: LATER, type: WORKER_STARTED, actor: identity.worker, cardId: null, pr: null, head: null, dedupeKey, payload, legacy: false })
    workers.append(started('again', { ...identity, pid: 601, started: LATER, lstart: LATER }))
    workers.append(started('no-pid', { ...identity, worker: 'worker:update:two', pid: 'none' }))

    expect(workers.recordedWorkers()).toEqual([{ ...identity, pid: 601, started: LATER, lstart: LATER }])
    expect(workers.childrenNotEnded()).toEqual([])
    expect(workers.leasedBy(identity.worker)).toEqual([])
    expect(Object.values(workers)).not.toContain(db)
    expect(Object.values(workers).every(member => typeof member === 'function')).toBe(true)
  })
})
