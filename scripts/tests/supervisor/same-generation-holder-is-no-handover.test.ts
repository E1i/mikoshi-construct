import type { BgResult, DetachedLaunch } from '../../supervisor/bg.js'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import ts from 'typescript'
import { afterEach, describe, expect, it } from 'vitest'
import { BOARD_ALARM, WORKER_DOWN, WORKER_RETIRING } from '../../core/events.js'
import { FACTORY_WORKERS } from '../../core/factory-paths.js'
import { Rejection } from '../../core/stored-event.js'
import { SWITCH_FLAG } from '../../ports/bus-process-flags.js'
import { InMemoryProcessTable } from '../../ports/process-table.js'
import { workerKindsOf } from '../../supervisor/executor-lease.js'
import { recordRestarted } from '../../supervisor/generation-handover.js'
import { keeperHeldOn } from '../../supervisor/supervisor-process.js'
import { recordWorkerDown, WorkerKeeper } from '../../supervisor/worker-keeper.js'
import { workerLaunches } from '../../supervisor/workers.js'
import { busOnFakeStore, fakeReviewLaunch, leaseHoldersOnFakeStore, QUEUE_HELD, slicesOnFakeStore } from '../bus/bus-fake.js'

const { appendEvent, openBus, queueHeldByGeneration, recordWorkerIdentity, refusedForAHeldQueue } = busOnFakeStore(DatabaseSync, Rejection)
const slicesOf = slicesOnFakeStore(Rejection)
const LEASE_HOLDER_BUS = leaseHoldersOnFakeStore(DatabaseSync, Rejection)
const LAUNCHES = workerLaunches(fakeReviewLaunch(FACTORY_WORKERS.review, SWITCH_FLAG))

const HANDED = 'da40b0a'.padEnd(40, '0')
const OLDER = 'dd60417'.padEnd(40, '0')
const HOLDER = 'worker:update:66f08e58'
const HOLDER_PID = 46218
const STARTER_PID = 21975
const HOLDER_STARTED = '2026-11-29T15:00:00.000Z'
const TICK_MS = 60_000
const TICKS = 6
const roots: string[] = []
const dbs: DatabaseSync[] = []

afterEach(() => {
  for (const db of dbs.splice(0))
    db.close()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function bus(): DatabaseSync {
  const root = mkdtempSync(path.join(tmpdir(), 'same-generation-holder-'))
  roots.push(root)
  const db = openBus(path.join(root, 'bus.db'))
  dbs.push(db)
  return db
}

const living = new Map<number, string>()
const identityOf = (pid: number): { lstart: string } | null => living.has(pid) ? { lstart: living.get(pid)! } : null

function holderRunning(db: DatabaseSync, generation: string): void {
  living.clear()
  living.set(HOLDER_PID, HOLDER_STARTED)
  recordWorkerIdentity(db, HOLDER_STARTED, { worker: HOLDER, pid: HOLDER_PID, started: HOLDER_STARTED, instance: HOLDER, generation, pgid: HOLDER_PID, lstart: HOLDER_STARTED })
}

interface Supervised {
  starts: number
  db: DatabaseSync
}

function superviseTheUpdateQueue(db: DatabaseSync): Supervised {
  const update = LAUNCHES.update
  const clock = { now: Date.parse('2026-11-29T16:00:00.000Z') }
  const state: Supervised = { starts: 0, db }
  const start = (launch: DetachedLaunch): BgResult => {
    state.starts++
    const worker = `worker:update:starter-${state.starts}`
    const refused = workerKindsOf([launch]).map(kind => refusedForAHeldQueue(db, new Date(clock.now).toISOString(), kind, { worker, pid: STARTER_PID + state.starts, generation: HANDED }, identityOf)).find(each => each !== null)
    return refused === undefined ? { stdout: [], stderr: [], exitCode: 0 } : { stdout: [], stderr: [refused], exitCode: 1 }
  }
  const keeper = new WorkerKeeper({
    wanted: () => [update],
    start,
    processes: () => [],
    reduce: () => [],
    journal: () => {},
    down: down => recordWorkerDown({ appendEvent }, db, new Date(clock.now).toISOString(), down),
    held: launch => workerKindsOf([launch]).some(kind => queueHeldByGeneration(db, kind, HANDED, identityOf)),
    now: () => clock.now,
  })
  for (let tick = 0; tick < TICKS; tick++) {
    keeper.step()
    clock.now += TICK_MS * 20
  }
  return state
}

function queueHeldAlarms(db: DatabaseSync): number {
  return slicesOf(db).slice(BOARD_ALARM, ['reason']).filter(each => each.fields.reason === QUEUE_HELD).length
}

function workersDown(db: DatabaseSync): number {
  return slicesOf(db).slice(WORKER_DOWN, ['worker']).length
}

const SUPERVISOR = path.resolve(import.meta.dirname, '../../supervisor/supervisor.ts')

function nodesOf(node: ts.Node): ts.Node[] {
  return [node, ...node.getChildren().flatMap(nodesOf)]
}

function keeperHeldInSupervise(): { callee: string, args: string[] } | null {
  const source = ts.createSourceFile(SUPERVISOR, readFileSync(SUPERVISOR, 'utf8'), ts.ScriptTarget.Latest, true)
  const supervise = source.statements.find((each): each is ts.FunctionDeclaration => ts.isFunctionDeclaration(each) && each.name?.text === 'supervise')
  const keeper = nodesOf(supervise!).find((each): each is ts.NewExpression => ts.isNewExpression(each) && each.expression.getText(source) === 'WorkerKeeper')
  const parts = keeper?.arguments?.[0]
  const held = parts !== undefined && ts.isObjectLiteralExpression(parts) ? parts.properties.find(each => each.name?.getText(source) === 'held') : undefined
  if (held === undefined || !ts.isPropertyAssignment(held) || !ts.isCallExpression(held.initializer))
    return null
  return { callee: held.initializer.expression.getText(source), args: held.initializer.arguments.map(each => each.getText(source)) }
}

describe('a live holder of the generation the supervisor hands is no handover', () => {
  it('a live holder of the handed generation gets no second worker and no queue_held alarm', () => {
    const db = bus()
    holderRunning(db, HANDED)
    const supervised = superviseTheUpdateQueue(db)
    expect(supervised.starts).toBe(0)
    expect(workersDown(db)).toBe(0)
    expect(queueHeldAlarms(db)).toBe(0)
  })

  it('a start beside a holder of the same generation is refused without an alarm', () => {
    const db = bus()
    holderRunning(db, HANDED)
    const refused = refusedForAHeldQueue(db, HOLDER_STARTED, 'update', { worker: 'worker:update:b24c4a9d', pid: STARTER_PID, generation: HANDED }, identityOf)
    expect(refused).toContain('no handover comes')
    expect(queueHeldAlarms(db)).toBe(0)
  })

  it('a holder of an older generation keeps the refusal and the alarm once a restart onto other code is recorded after it started', () => {
    const db = bus()
    holderRunning(db, OLDER)
    recordRestarted(LEASE_HOLDER_BUS, db, HOLDER_STARTED, HANDED)
    expect(queueHeldByGeneration(db, 'update', HANDED, identityOf)).toBe(false)
    const supervised = superviseTheUpdateQueue(db)
    expect(supervised.starts).toBeGreaterThan(1)
    expect(queueHeldAlarms(db)).toBeGreaterThan(0)
    expect(workersDown(db)).toBeGreaterThan(0)
  })

  it('a live holder of the handed generation that is retiring holds nothing', () => {
    const db = bus()
    holderRunning(db, HANDED)
    appendEvent(db, { ts: HOLDER_STARTED, type: WORKER_RETIRING, actor: 'reducer', cardId: null, pr: null, head: null, dedupeKey: `${WORKER_RETIRING}:${HOLDER}`, payload: { worker: HOLDER }, legacy: false })
    expect(queueHeldByGeneration(db, 'update', HANDED, identityOf)).toBe(false)
  })

  it('the supervisor\'s keeper reads the held queue from the bus, the generation it hands and the process table', () => {
    const db = bus()
    holderRunning(db, HANDED)
    const update = LAUNCHES.update
    const listed = new InMemoryProcessTable({ rows: [{ pid: HOLDER_PID, ppid: 1, pgid: HOLDER_PID, started: HOLDER_STARTED, command: 'node update' }] })
    expect(keeperHeldOn({ queueHeldByGeneration }, db, { head: () => HANDED }, listed)(update)).toBe(true)
    expect(keeperHeldOn({ queueHeldByGeneration }, db, { head: () => HANDED }, new InMemoryProcessTable({ rows: [] }))(update)).toBe(false)
  })

  it('the supervisor hands its keeper the held reading of the bus, the generation it hands and the process table', () => {
    expect(keeperHeldInSupervise()).toEqual({ callee: 'keeperHeld', args: ['db', 'generation', 'table'] })
  })

  it('a holder of the handed generation that has exited holds nothing', () => {
    const db = bus()
    holderRunning(db, HANDED)
    living.clear()
    expect(queueHeldByGeneration(db, 'update', HANDED, identityOf)).toBe(false)
    expect(superviseTheUpdateQueue(db).starts).toBeGreaterThan(0)
  })
})
