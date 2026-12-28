import type { ProcessRow } from '../../ports/process-table.js'
import type { BgResult, DetachedLaunch, RunningProcess } from '../../supervisor/bg.js'
import type { QueueStarter } from '../bus/bus-fake.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BOARD_ALARM, MAIN_ADVANCED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { FACTORY_WORKERS } from '../../core/layout/factory-paths.js'
import { SWITCH_FLAG } from '../../ports/bus-process-flags.js'
import { InMemoryProcessTable } from '../../ports/process-table.js'
import { workerKindsOf } from '../../supervisor/executor-lease.js'
import { livesIn } from '../../supervisor/process-groups.js'
import { WorkerKeeper } from '../../supervisor/worker-keeper.js'
import { workerLaunches } from '../../supervisor/workers.js'
import { GenerationHandover, recordRestarted, recordWorkerDown } from '../bus/bound-supervisor.js'
import { busOnFakeStore, drainsOnFakeStore, fakeReviewLaunch, HANDOVER_DEADLINE_MS, leaseHoldersOnFakeStore, QUEUE_HELD, slicesOnFakeStore } from '../bus/bus-fake.js'

const { appendEvent, codeHandedSinceStart, openBus, queueHeldByGeneration, recordWorkerIdentity, refusedForAHeldQueue } = busOnFakeStore(DatabaseSync, Rejection)
const { openDrain } = drainsOnFakeStore(Rejection)
const slicesOf = slicesOnFakeStore(Rejection)
const LEASE_HOLDER_BUS = leaseHoldersOnFakeStore(DatabaseSync, Rejection)

const HOLDER_GENERATION = '32225ac7'.padEnd(40, '0')
const REACHED = 'fc68fb04'.padEnd(40, '0')
const HOLDER = 'worker:merge:32225ac7'
const HOLDER_PID = 10659
const REVIEW_PID = 9150
const STARTER_PID = 9161
const HOLDER_STARTED = '2026-11-30T06:00:00.000Z'
const ADVANCED_AT = Date.parse('2026-11-30T07:25:32.000Z')
const MINUTE = 60_000
const PAST_THE_DEADLINE = ADVANCED_AT + HANDOVER_DEADLINE_MS + 53 * MINUTE
const roots: string[] = []
const dbs: DatabaseSync[] = []

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
  for (const db of dbs.splice(0))
    db.close()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

const iso = (ms: number): string => new Date(ms).toISOString()

class Bus {
  readonly db: DatabaseSync
  private readonly rows = new Map<number, ProcessRow>()

  constructor() {
    const root = mkdtempSync(path.join(tmpdir(), 'no-code-change-'))
    roots.push(root)
    this.db = openBus(path.join(root, 'bus.db'))
    dbs.push(this.db)
    this.started(HOLDER, HOLDER_PID, HOLDER_GENERATION, HOLDER_STARTED)
    appendEvent(this.db, { ts: iso(ADVANCED_AT), type: MAIN_ADVANCED, actor: 'netwatch', cardId: null, pr: null, head: null, dedupeKey: `main:${REACHED}`, payload: { sha: REACHED, touches_mechanics: false }, legacy: false })
    this.started('worker:review:fc68fb04', REVIEW_PID, REACHED, iso(ADVANCED_AT + MINUTE))
  }

  started(worker: string, pid: number, generation: string, at: string): void {
    this.rows.set(pid, { pid, ppid: 1, pgid: pid, started: at, command: 'node' })
    recordWorkerIdentity(this.db, at, { worker, pid, started: at, instance: worker, generation, pgid: pid, lstart: at })
  }

  readonly identityOf = (pid: number): { lstart: string } | null => {
    const row = this.rows.get(pid)
    return row === undefined ? null : { lstart: row.started }
  }

  alarms(): number {
    return slicesOf(this.db).slice(BOARD_ALARM, ['reason']).filter(each => each.fields.reason === QUEUE_HELD).length
  }

  refused(atMs: number, attempt = 1): string | null {
    const starter: QueueStarter = { worker: `worker:merge:fc68fb04-${attempt}`, pid: STARTER_PID + attempt, generation: REACHED }
    return refusedForAHeldQueue(this.db, iso(atMs), 'merge', starter, this.identityOf)
  }

  keeperStarts(): number {
    const merge = workerLaunches(fakeReviewLaunch(FACTORY_WORKERS.review, SWITCH_FLAG)).merge
    const clock = { now: ADVANCED_AT }
    let starts = 0
    const start = (launch: DetachedLaunch): BgResult => {
      starts++
      const refused = workerKindsOf([launch]).map(() => this.refused(clock.now, starts)).find(each => each !== null)
      return refused === undefined ? { stdout: [], stderr: [], exitCode: 0 } : { stdout: [], stderr: [refused], exitCode: 1 }
    }
    const keeper = new WorkerKeeper({
      wanted: () => [merge],
      start,
      processes: () => [],
      reduce: () => [],
      journal: () => {},
      down: down => recordWorkerDown({ appendEvent }, this.db, iso(clock.now), down),
      held: launch => workerKindsOf([launch]).some(kind => queueHeldByGeneration(this.db, kind, REACHED, this.identityOf)),
      now: () => clock.now,
    })
    while (clock.now <= PAST_THE_DEADLINE) {
      keeper.step()
      clock.now += 10 * MINUTE
    }
    return starts
  }

  async handover(atMs: number): Promise<number[]> {
    const stopped: number[] = []
    const stop = async (running: RunningProcess): Promise<void> => {
      stopped.push(running.pid)
      this.rows.delete(running.pid)
    }
    const lives = (): ReturnType<ReturnType<typeof livesIn>> => livesIn(new InMemoryProcessTable({ rows: [...this.rows.values()] }))()
    await new GenerationHandover(LEASE_HOLDER_BUS, this.db, lives, () => atMs, stop, () => REACHED).step()
    return stopped
  }
}

describe('a generation main reached with no change to bus code is no handover', () => {
  it('the merge holder of the previous generation keeps the queue: no merge worker of the reached generation starts beside it', () => {
    const bus = new Bus()
    expect(queueHeldByGeneration(bus.db, 'merge', REACHED, bus.identityOf)).toBe(true)
    expect(bus.keeperStarts()).toBe(0)
    expect(bus.alarms()).toBe(0)
  })

  it('a start beside it is refused as beside a same-generation holder, with no queue_held past the 30 min', () => {
    const bus = new Bus()
    expect(bus.refused(PAST_THE_DEADLINE)).toContain('no handover comes')
    expect(bus.alarms()).toBe(0)
  })

  it('the generation handover leaves the holder running beside a process of the reached generation', async () => {
    const bus = new Bus()
    expect(await bus.handover(PAST_THE_DEADLINE)).toEqual([])
    expect(bus.identityOf(HOLDER_PID)).not.toBeNull()
  })
})

describe('a main advance that changes bus code still hands over', () => {
  const restartedOntoTheReachedCode = (bus: Bus): void => recordRestarted(LEASE_HOLDER_BUS, bus.db, iso(ADVANCED_AT), REACHED)
  const drainedTheMergeNode = (bus: Bus): void => openDrain(bus.db, iso(ADVANCED_AT), REACHED, iso(ADVANCED_AT + HANDOVER_DEADLINE_MS), 'merge', HOLDER_GENERATION)

  for (const [name, changed] of [['a restart onto the reached code', restartedOntoTheReachedCode], ['a drain of the merge node', drainedTheMergeNode]] as const) {
    it(`after ${name}, the holder no longer holds the queue for the reached generation and queue_held is raised past the 30 min`, () => {
      const bus = new Bus()
      changed(bus)
      expect(codeHandedSinceStart(bus.db, 'merge', { worker: HOLDER, generation: HOLDER_GENERATION })).toBe(true)
      expect(queueHeldByGeneration(bus.db, 'merge', REACHED, bus.identityOf)).toBe(false)
      expect(bus.refused(ADVANCED_AT + MINUTE)).not.toContain('no handover comes')
      expect(bus.refused(PAST_THE_DEADLINE, 2)).not.toBeNull()
      expect(bus.alarms()).toBe(1)
    })

    it(`after ${name}, the generation handover stops the holder`, async () => {
      const bus = new Bus()
      changed(bus)
      expect(await bus.handover(ADVANCED_AT + 2 * MINUTE)).toEqual([HOLDER_PID])
    })
  }

  it('a restart recorded before the holder started is no change to the holder\'s code', () => {
    const bus = new Bus()
    recordRestarted(LEASE_HOLDER_BUS, bus.db, iso(ADVANCED_AT), REACHED)
    bus.started('worker:merge:later', HOLDER_PID + 1, HOLDER_GENERATION, iso(ADVANCED_AT + 2 * MINUTE))
    expect(codeHandedSinceStart(bus.db, 'merge', { worker: 'worker:merge:later', generation: HOLDER_GENERATION })).toBe(false)
  })

  it('a restart onto the holder\'s own generation after it started is no change to the holder\'s code: it keeps the queue', () => {
    const bus = new Bus()
    recordRestarted(LEASE_HOLDER_BUS, bus.db, iso(ADVANCED_AT), HOLDER_GENERATION)
    expect(codeHandedSinceStart(bus.db, 'merge', { worker: HOLDER, generation: HOLDER_GENERATION })).toBe(false)
    expect(queueHeldByGeneration(bus.db, 'merge', REACHED, bus.identityOf)).toBe(true)
  })

  it('a drain of another node after the holder started is no change to the merge holder\'s code: it keeps the queue', () => {
    const bus = new Bus()
    openDrain(bus.db, iso(ADVANCED_AT), REACHED, iso(ADVANCED_AT + HANDOVER_DEADLINE_MS), 'review', HOLDER_GENERATION)
    expect(codeHandedSinceStart(bus.db, 'merge', { worker: HOLDER, generation: HOLDER_GENERATION })).toBe(false)
    expect(queueHeldByGeneration(bus.db, 'merge', REACHED, bus.identityOf)).toBe(true)
  })
})
