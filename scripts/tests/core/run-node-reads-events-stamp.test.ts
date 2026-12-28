import type { Fold } from '../../core/events/stored-event.js'
import type { DetectionScope, Lease, NodeStep, QueuedTask } from '../bus/bus-fake.js'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { OWNER_WAIT_OPENED, PROCESS_HEARTBEAT } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { all as pullRequests } from '../../core/pr/pr-readings.js'
import { reducerRecordsOf } from '../../core/repositories/bus-run-repository.js'
import { CHECK_MS, TICK_MS } from '../../core/session/cadence.js'
import { SWITCH_FLAG } from '../../ports/bus-process-flags.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { ReducerPass } from '../../supervisor/reducer-loop.js'
import { composeReducerPass } from '../../supervisor/run.js'
import { busOnFakeStore, eventsStampOnFakeStore, NodeOnFakeStore, nodeSupplyOnFakeStore, openBusWaitOnFakeStore, reportBusOnFakeStore, runSwitchedNodeOnFakeStore } from '../bus/bus-fake.js'
import { BUS_CONTRACT, projectionsOnTheFake as busProjections, cardBusOnTheFake, cardTransitionsOnTheFake } from '../bus/merge-bench.js'

const { appendEvent, openBus, reduce } = busOnFakeStore(DatabaseSync, Rejection)
const { lastEventId } = BUS_CONTRACT
const openBusWait = openBusWaitOnFakeStore(Rejection)
const { reducedThrough } = reportBusOnFakeStore(DatabaseSync, Rejection, { pullRequests, projections: busProjections() })
const REDUCER_BUS = { appendEvent, lastEventId, reduce, reducedThrough }
const SUPPLY = nodeSupplyOnFakeStore(cardTransitionsOnTheFake())
const STAMP = eventsStampOnFakeStore(Rejection, { read: file => existsSync(file) ? readFileSync(file, 'utf8') : null, write: writeFileSync })

type Projections = ReturnType<typeof busProjections>

const START = Date.parse('2026-11-28T12:00:00.000Z')
const QUIET_SECONDS = 50
const QUIET_TURNS = QUIET_SECONDS * 1000 / CHECK_MS
const FIRST_TURNS = 2
const TURNS = FIRST_TURNS - 1 + QUIET_TURNS
const OTHER_WORKER = 'worker:merge:elsewhere'
const SHOWN = 'test.shown'
const STATEMENT_METHODS = new Set(['prepare', 'exec'])
const roots: string[] = []

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

class IdleNode extends NodeOnFakeStore {
  constructor(db: DatabaseSync, clock: () => Date) {
    super('review', { rejection: Rejection, silentMs: SILENT_MS, db, clock, session: 'idle', mode: 'live', env: {}, supply: SUPPLY })
  }

  protected candidates(_scope?: DetectionScope): QueuedTask[] {
    return []
  }

  protected handle(lease: Lease): NodeStep {
    return { kind: 'fenced', taskKey: lease.taskKey }
  }
}

function counted(db: DatabaseSync, count: () => void): DatabaseSync {
  return new Proxy(db, {
    get(target, property) {
      const value = Reflect.get(target, property, target) as unknown
      if (typeof value !== 'function')
        return value
      return (...args: unknown[]) => {
        if (typeof property === 'string' && STATEMENT_METHODS.has(property))
          count()
        return (value as (...given: unknown[]) => unknown).apply(target, args)
      }
    },
  })
}

function append(db: DatabaseSync, type: string, ms: number, turn: number): void {
  appendEvent(db, { ts: new Date(ms).toISOString(), type, actor: OTHER_WORKER, cardId: null, pr: null, head: null, dedupeKey: `${type}:${turn}`, payload: {}, legacy: false })
}

function openWait(db: DatabaseSync, ms: number): void {
  openBusWait(db, cardBusOnTheFake(db).closedWaitIds(), new Date(ms).toISOString(), OTHER_WORKER, { need: 'command', text: 'folded', command: 'true' })
}

type Arrivals = (db: DatabaseSync, turn: number, ms: number) => void

function heartbeatsWith(at: number, arrive: Arrivals): Arrivals {
  return (db, turn, ms) => {
    if (turn === at)
      arrive(db, turn, ms)
    append(db, PROCESS_HEARTBEAT, ms, turn)
  }
}

const HEARTBEATS: Arrivals = (db, turn, ms) => append(db, PROCESS_HEARTBEAT, ms, turn)

async function productionTurns(turns: number, arrivals: Arrivals = HEARTBEATS): Promise<number[]> {
  const root = mkdtempSync(path.join(tmpdir(), 'run-node-events-stamp-'))
  roots.push(root)
  const busPath = path.join(root, 'bus.db')
  const bus = openBus(busPath)
  let nowMs = START
  const clock = (): Date => new Date(nowMs)
  const reducer = composeReducerPass(bus, busPath, clock, root, root, {}, () => {})
  reducer.run()
  let statements = 0
  const statementsAt: number[] = []
  const controller = new AbortController()
  try {
    const exit = await runSwitchedNodeOnFakeStore(openBus, STAMP, { argv: [SWITCH_FLAG], kind: 'review', busPath, build: db => new IdleNode(counted(db, () => statements += 1), clock) }, {
      signal: controller.signal,
      pause: async (ms) => {
        statementsAt.push(statements)
        nowMs += ms
        arrivals(bus, statementsAt.length, nowMs)
        reducer.run()
        if (statementsAt.length > turns)
          controller.abort()
      },
    })
    expect(exit).toBe(0)
  }
  finally {
    bus.close()
  }
  expect((statementsAt.length - 1) * CHECK_MS).toBeLessThan(TICK_MS)
  return statementsAt
}

describe('a node started through runNode wakes on the bus-events stamp the reducer writes', () => {
  it(`with only heartbeats of other workers on the bus it runs no statement for ${QUIET_SECONDS} s after its first turns`, async () => {
    const statementsAt = await productionTurns(TURNS)
    expect(statementsAt[0]).toBeGreaterThan(0)
    expect(statementsAt.at(-1)! - statementsAt[FIRST_TURNS - 1]!).toBe(0)
  })

  it('an event that is not a service event wakes it for one full turn', async () => {
    const shownAt = FIRST_TURNS + 3
    const statementsAt = await productionTurns(TURNS, (db, turn, ms) => append(db, turn === shownAt ? SHOWN : PROCESS_HEARTBEAT, ms, turn))
    expectOneWakeAt(statementsAt, shownAt)
  })

  it('a shown event that shares a reducer pass with a heartbeat still wakes it for one full turn', async () => {
    const shownAt = FIRST_TURNS + 3
    const statementsAt = await productionTurns(TURNS, heartbeatsWith(shownAt, (db, turn, ms) => append(db, SHOWN, ms, turn)))
    expectOneWakeAt(statementsAt, shownAt)
  })

  it('an event the reducer applies wakes it once, and the reducer.reduced written after it does not wake it again', async () => {
    const openedAt = FIRST_TURNS + 3
    const statementsAt = await productionTurns(TURNS, heartbeatsWith(openedAt, (db, _turn, ms) => openWait(db, ms)))
    expectOneWakeAt(statementsAt, openedAt)
  })
})

function expectOneWakeAt(statementsAt: readonly number[], at: number): void {
  expect(statementsAt[at - 1]! - statementsAt[FIRST_TURNS - 1]!).toBe(0)
  expect(statementsAt[at]! - statementsAt[at - 1]!).toBeGreaterThan(0)
  expect(statementsAt.at(-1)! - statementsAt[at]!).toBe(0)
}

function appendingDuringTheFold(arrived: (db: DatabaseSync) => void): Projections {
  const projections = busProjections()
  const opened = Object.assign({}, ...projections.folds)[OWNER_WAIT_OPENED] as Fold
  const fold: Fold = (db, event) => {
    opened(db, event)
    arrived(db)
  }
  return { folds: [...projections.folds, { [OWNER_WAIT_OPENED]: fold }], incremental: projections.incremental }
}

describe('the events stamp names only events the reducer has reduced', () => {
  it('a shown event appended after the last reduce of a pass moves the stamp on the pass that reduces it, not before', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'run-node-events-stamp-'))
    roots.push(root)
    const bus = openBus(path.join(root, 'bus.db'))
    let shown: number | null = null
    const notified: Array<{ through: number, reduced: number }> = []
    const projections = appendingDuringTheFold((db) => {
      append(db, SHOWN, START, 0)
      shown = lastEventId(db)
    })
    let requested = false
    const requests = (): void => {
      if (requested)
        openWait(bus, START)
      requested = false
    }
    const pass = new ReducerPass(reducerRecordsOf(bus, REDUCER_BUS, projections), () => new Date(START), requests, 0, through => notified.push({ through, reduced: reducedThrough(bus) }))
    try {
      pass.run()
      requested = true
      pass.run()
      expect(shown).not.toBeNull()
      expect(notified.at(-1)!.through).toBeLessThan(shown!)
      pass.run()
      expect(notified.at(-1)!.through).toBeGreaterThanOrEqual(shown!)
      expect(notified.every(({ through, reduced }) => through <= reduced)).toBe(true)
    }
    finally {
      bus.close()
    }
  })
})
