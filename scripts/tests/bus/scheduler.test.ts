import type { OpenedSlots } from '../../cli/slot.js'
import type { Reviewer } from '../../nodes/review/reviewer.js'
import type { ReviewStatus, StatusPublisher } from '../../ports/github-status.js'
import type { IsolationReader } from '../../ports/isolation.js'
import type { Poll } from '../../ports/netwatch.js'
import type { HeavyRunParts } from '../../supervisor/scheduler.js'
import type { Lease } from './bus-fake.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { textSha } from '../../../src/card/text-sha.js'
import { readAttachRecord } from '../../../src/commands/attach/record.js'
import { runSlot, slotCall, spawnInherited } from '../../cli/slot.js'
import { Rejection } from '../../core/events/stored-event.js'
import * as prs from '../../core/pr/pr-readings.js'
import { heavyRunSlotsOf } from '../../core/repositories/bus-run-repository.js'
import { TICK_MS } from '../../core/session/cadence.js'
import { fullReview } from '../../nodes/review/review-depth.js'
import { ReviewExecutor } from '../../nodes/review/review-executor.js'
import { decisionsOnTheCard } from '../../nodes/review/review-worker.js'
import { pollLine } from '../../ports/netwatch.js'
import { requiredCheckOf } from '../../ports/snapshot.js'
import { derivedQueues } from '../../supervisor/derive-queues.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { tickOrLockedOn } from '../../supervisor/run-process.js'
import { SLOT_POLL_MS, SLOTS, SlotScheduler, slotsOf, slotsVariable } from '../../supervisor/scheduler.js'
import { busTickOver } from './bound-run.js'
import { busOnFakeStore, eventsStampOnFakeStore, LEASE_MS, leaseHoldersOnFakeStore, registerFakeQueueFunctions, reviewExecutorBusOnFakeStore, ReviewWorkerOnFakeStore, supervisorDbOnFakeStore } from './bus-fake.js'
import { Clock, FakeGitHub, sha } from './github-fake.js'
import { BUS_CONTRACT, projectionsOnTheFake as busProjections, cardTransitionsOnTheFake as cardTransitions, mergeBench } from './merge-bench.js'
import { queuePassOnTheFake } from './merge-detection.js'
import { benchNetWatch } from './net-watch-bench.js'
import { detectReview } from './review-detection.js'

const { completeTask, leasedCount, openBus, projectionDump, reduce } = busOnFakeStore(DatabaseSync, Rejection)
const LEASE_HOLDER_BUS = leaseHoldersOnFakeStore(DatabaseSync, Rejection)
const REVIEW = { rejection: Rejection, bus: reviewExecutorBusOnFakeStore(Rejection, BUS_CONTRACT), executor: ReviewExecutor, cards: cardTransitions(), pullRequests: prs.all, requiredCheck: () => requiredCheckOf(readAttachRecord), decisionsOnTheCard, textSha }
const TICK_BUS = {
  supervisor: supervisorDbOnFakeStore(DatabaseSync, Rejection, eventsStampOnFakeStore(Rejection, { read: () => null, write: () => {} })),
  compose: (db: DatabaseSync): DatabaseSync => {
    registerFakeQueueFunctions(Rejection, db, prs.mergedCards)
    return db
  },
  deriveQueues: (db: DatabaseSync, ts: string) => derivedQueues(queuePassOnTheFake(db), ts),
  pollLine: (poll: { kind: string }) => pollLine(poll as Poll),
}

const SLOT_FORM = { heavyRuns: ['quality', 'vitest'] as const, usage: 'pnpm bus:slot' }

const sandboxed: IsolationReader = () => ({ level: 'full', mechanism: 'claude-code-sandbox', gaps: [] })

const roots: string[] = []

afterEach(() => {
  vi.restoreAllMocks()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function scratch(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'bus-scheduler-'))
  roots.push(root)
  return path.join(root, 'bus.db')
}

function scheduler(db: DatabaseSync, clock: Clock, session: string, slots: number, extra: Partial<HeavyRunParts> = {}): SlotScheduler {
  return new SlotScheduler({ records: heavyRunSlotsOf(db, { ...LEASE_HOLDER_BUS, cardTransitions }), clock: clock.now, session, slots, pause: async () => {}, announce: () => {}, ...extra })
}

function openSlots(busPath: string): OpenedSlots {
  const db = LEASE_HOLDER_BUS.openBus(busPath)
  return { records: heavyRunSlotsOf(db, { ...LEASE_HOLDER_BUS, cardTransitions }), close: () => db.close() }
}

function types(db: DatabaseSync): string[] {
  return db.prepare(`SELECT type FROM events WHERE type LIKE 'task.%' ORDER BY id`).all().map(row => String(row.type))
}

function states(db: DatabaseSync): Record<string, string> {
  return Object.fromEntries(db.prepare('SELECT task_key, state FROM tasks ORDER BY task_key').all().map(row => [String(row.task_key), String(row.state)]))
}

function expectReplayIdentical(db: DatabaseSync): void {
  const live = projectionDump(db)
  reduce(db, 'pending', busProjections())
  expect(projectionDump(db)).toBe(live)
}

describe('heavy run scheduler', () => {
  it('a heavy run waits while every slot of its kind is leased', async () => {
    const db = openBus(scratch())
    const clock = new Clock()
    const first = scheduler(db, clock, 'first', 2).tryTake('vitest', 812)!
    expect(scheduler(db, clock, 'second', 2).tryTake('vitest', 812)).not.toBeNull()
    expect(scheduler(db, clock, 'blocked', 2).tryTake('vitest', 812)).toBeNull()
    expect(scheduler(db, clock, 'other-kind', 2).tryTake('quality', 812)).not.toBeNull()
    expect(leasedCount(db, 'vitest')).toBe(2)

    const pauses: number[] = []
    const lines: string[] = []
    const waiting = scheduler(db, clock, 'third', 2, {
      pause: async (ms) => {
        pauses.push(ms)
        if (pauses.length === 2)
          completeTask(db, cardTransitions(), clock.now().toISOString(), first, [])
      },
      announce: line => lines.push(line),
    })
    const ran: number[] = []
    const code = await waiting.run({ kind: 'vitest', cardId: 812, command: async () => {
      ran.push(leasedCount(db, 'vitest'))
      return 0
    } })

    expect(code).toBe(0)
    expect(pauses).toEqual([SLOT_POLL_MS, SLOT_POLL_MS])
    expect(lines).toEqual(['[bus:slot] every vitest slot (2) is leased; waiting for one'])
    expect(ran).toEqual([2])
    expect(states(db)['vitest:812:third']).toBe('completed')
    expect(leasedCount(db, 'vitest')).toBe(1)
    expectReplayIdentical(db)
    db.close()
  })

  it('bus:slot passes the command exit code through and releases the slot', async () => {
    const busPath = scratch()
    const clock = new Clock()
    const run = { form: SLOT_FORM, openSlots, busPath, env: {}, clock: clock.now, pause: async () => {}, spawn: spawnInherited }

    expect(await runSlot(['quality', '--card', '812', '--', process.execPath, '-e', 'process.exit(7)'], { ...run, session: 'red' })).toBe(7)
    expect(await runSlot(['quality', '--card', '812', '--', process.execPath, '-e', 'process.exit(0)'], { ...run, session: 'green' })).toBe(0)

    const db = openBus(busPath)
    expect(states(db)).toEqual({ 'quality:812:green': 'completed', 'quality:812:red': 'completed' })
    expect(types(db)).toEqual(['task.enqueued', 'task.leased', 'task.completed', 'task.enqueued', 'task.leased', 'task.completed'])
    expect(leasedCount(db, 'quality')).toBe(0)
    expectReplayIdentical(db)
    db.close()
  })

  it('a slot whose holder died is released when its lease expires', () => {
    const db = openBus(scratch())
    const clock = new Clock()
    expect(scheduler(db, clock, 'died', 1).tryTake('quality', 812)).not.toBeNull()
    expect(scheduler(db, clock, 'next', 1).tryTake('quality', 813)).toBeNull()

    clock.advance(LEASE_MS + 1)
    const lease = scheduler(db, clock, 'next', 1).tryTake('quality', 813)

    expect(lease?.taskKey).toBe('quality:813:next')
    expect(types(db)).toEqual(['task.enqueued', 'task.leased', 'task.expired', 'task.enqueued', 'task.leased'])
    const expired = db.prepare(`SELECT payload FROM events WHERE type = 'task.expired'`).get() as { payload: string }
    expect(JSON.parse(expired.payload)).toMatchObject({ task_key: 'quality:812:died', reason: 'lease_expired' })
    expect(leasedCount(db, 'quality')).toBe(1)
    expectReplayIdentical(db)
    db.close()
  })

  it('three PRs with green CI are reviewed at once, each under its own lease, with no double verdict', async () => {
    const bench = mergeBench()
    const { db, gitHub, clock } = bench
    const statuses: ReviewStatus[] = []
    const publish: StatusPublisher = (status) => {
      statuses.push(status)
      const pull = [...gitHub.pulls.values()].find(candidate => candidate.head === status.commit)
      if (pull !== undefined)
        pull.review = status.state
    }
    gitHub.open({ number: 961, head: sha('b') })
    gitHub.open({ number: 962, head: sha('c') })
    gitHub.open({ number: 963, head: sha('d') })
    bench.tick()
    detectReview({ db, gitHub, clock })

    const inFlight: Lease[] = []
    let allIn: () => void = () => {}
    const together = new Promise<void>((resolve) => {
      allIn = resolve
    })
    const reviewer: Reviewer = async (lease) => {
      inFlight.push(lease)
      if (inFlight.length === SLOTS.review)
        allIn()
      await together
      return { verdict: 'pass', findings: [], session: `reviewer-${lease.pr}` }
    }
    expectReplayIdentical(db)
    const workers = Array.from({ length: slotsOf('review', {}) }, (_, slot) => new ReviewWorkerOnFakeStore(REVIEW, { silentMs: SILENT_MS, db, gitHub: gitHub.client, publish, reviewer, plan: () => fullReview('a fixed plan'), clock: clock.now, session: `parallel-${slot + 1}`, isolation: sandboxed }))

    const steps = await Promise.all(workers.map(async worker => worker.step()))

    expect(steps.map(step => step.kind)).toEqual(['recorded', 'recorded', 'recorded'])
    expect(new Set(inFlight.map(lease => lease.taskKey)).size).toBe(3)
    expect(inFlight.map(lease => lease.actor)).toEqual(['worker:review:parallel-1', 'worker:review:parallel-2', 'worker:review:parallel-3'])
    const recorded = db.prepare(`SELECT pr, head FROM events WHERE type = 'review.recorded' ORDER BY pr`).all().map(row => [Number(row.pr), String(row.head)])
    expect(recorded).toEqual([[961, sha('b')], [962, sha('c')], [963, sha('d')]])
    expect(statuses.map(status => status.commit)).toHaveLength(3)

    bench.tick()
    expect((await Promise.all(workers.map(async worker => worker.step()))).map(step => step.kind)).toEqual(['idle', 'idle', 'idle'])
    expect(db.prepare(`SELECT count(*) AS n FROM events WHERE type = 'review.recorded'`).get()).toEqual({ n: 3 })
    expectReplayIdentical(db)
    bench.close()
  })

  it('a bus:run tick that hits database is locked prints one line and the next tick runs; any other error still ends bus:run', () => {
    const file = scratch()
    const db = openBus(file)
    const clock = new Clock()
    const tickOrLocked = (tick: Parameters<typeof tickOrLockedOn>[1]): string[] => tickOrLockedOn(TICK_BUS, tick)
    const busTick = busTickOver(TICK_BUS, db, busProjections(), benchNetWatch(db, new FakeGitHub().client, clock.now), clock.now)
    const holder = new DatabaseSync(file)
    db.exec('PRAGMA busy_timeout = 0')
    holder.exec('BEGIN IMMEDIATE')

    expect(tickOrLocked(busTick)[0]).toBe('[bus:run] the tick hit database is locked; it is retried in 5 s, and bus:run stays up')
    holder.exec('COMMIT')
    holder.close()
    clock.advance(TICK_MS)
    expect(tickOrLocked(busTick).at(-1)).toMatch(/^\[bus:run\] reduced: applied \d+, rejected 0$/)
    db.close()
    clock.advance(TICK_MS)
    expect(() => tickOrLocked(busTick)).toThrow(/not open/)
  })

  it('the number of slots of a kind is a named constant the environment may override', () => {
    expect(slotsOf('review', {})).toBe(3)
    expect(slotsOf('quality', {})).toBe(SLOTS.quality)
    expect(slotsOf('review', { [slotsVariable('review')]: '5' })).toBe(5)
    for (const given of ['0', '-1', '1.5', 'three', ' 2'])
      expect(() => slotsOf('vitest', { [slotsVariable('vitest')]: given })).toThrow(/not a positive integer/)
  })

  it('the launch node takes three slots', () => {
    expect(slotsOf('launch', {})).toBe(3)
    expect(slotsOf('launch', { CONSTRUCT_BUS_SLOTS_LAUNCH: '1' })).toBe(1)
  })

  it('the witness node takes two slots', () => {
    expect(slotsOf('witness', {})).toBe(2)
  })

  it('bus:slot refuses a call that names no kind, no card or no command', () => {
    expect(slotCall(['quality', '--card', '812', '--', 'pnpm', 'run', 'quality'], SLOT_FORM)).toEqual({ kind: 'run', run: 'quality', cardId: 812, command: ['pnpm', 'run', 'quality'] })
    expect(slotCall(['vitest', '--card', '#812', 'pnpm', 'exec', 'vitest'], SLOT_FORM)).toEqual({ kind: 'run', run: 'vitest', cardId: 812, command: ['pnpm', 'exec', 'vitest'] })
    for (const argv of [['review', '--card', '812', '--', 'true'], ['quality', '--', 'true'], ['quality', '--card', 'x', '--', 'true'], ['quality', '--card', '812', '--']])
      expect(slotCall(argv, SLOT_FORM)).toMatchObject({ kind: 'refused' })
  })
})
