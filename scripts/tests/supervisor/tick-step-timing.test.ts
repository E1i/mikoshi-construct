import type { DatabaseSync } from 'node:sqlite'
import type { BusEvent } from '../../core/db.js'
import type { Poll } from '../../ports/netwatch.js'
import { copyFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { textSha } from '../../../src/card/text-sha.js'
import { appendEvent } from '../../core/db.js'
import { LAST_STATUS_SET_ON_HEAD } from '../../core/events-query.js'
import { CARD_ADMITTED, PR_OBSERVED, PR_STATUS_SET } from '../../core/events/events.js'
import { queueTask } from '../../core/queue.js'
import { reduce } from '../../core/reducer.js'
import { REQUIRED_CHECK } from '../../ports/gh.js'
import { NetWatch } from '../../ports/netwatch.js'
import { RUN_SCRIPT } from '../../supervisor/bg.js'
import { busPrFolds, busProjections, deriveQueuesOfTheBus, NETWATCH_BUS, openComposedBus, SESSION_BUS } from '../../supervisor/composition.js'
import { BusTick, INLINE_REDUCER_STEP, TICK_STEPS, tickLines, tickOrLocked } from '../../supervisor/run.js'
import { watchedOn } from '../bus/bound-netwatch.js'
import { Clock, FakeGitHub } from '../bus/github-fake.js'
import { decisionsInForceAt, withDecisionsHeldAt } from '../bus/rules-on.js'

const decisionReads = vi.hoisted(() => ({ count: 0 }))

vi.mock('../../policy/decisions/index.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../policy/decisions/index.js')>()
  return {
    ...real,
    inForceDecisions: (...args: Parameters<typeof real.inForceDecisions>) => {
      decisionReads.count++
      return real.inForceDecisions(...args)
    },
  }
})

const SNAPSHOT = process.env.TICK_SNAPSHOT ?? ''
const DERIVE_BUDGET_MS = 2_000
const TICK_ROUNDS = 3
const STEP_MS = 7
const TS = '2026-11-17T00:00:00.000Z'
const NEXT_TS = '2026-11-17T00:10:00.000Z'
const FIRST_HEAD = 'a'.repeat(40)
const NEXT_HEAD = 'b'.repeat(40)
const OTHER_HEAD = 'c'.repeat(40)
const MOVED = { card: 7, pr: 40 }
const STANDING = { card: 8, pr: 41 }
const CARD_WITH_NO_PR = 9

type CardWithItsPr = typeof MOVED

class NetWatchThatTicks extends NetWatch {
  override poll(): Poll {
    return { kind: 'ticked', reason: 'interval', calls: 0, remaining: null, written: 0, unsettled: [] }
  }
}

const buses: DatabaseSync[] = []
const dirs: string[] = []

afterEach(() => {
  for (const bus of buses.splice(0))
    bus.close()
  for (const dir of dirs.splice(0))
    rmSync(dir, { recursive: true, force: true })
})

function bus(file = ':memory:'): DatabaseSync {
  const db = openComposedBus(file)
  buses.push(db)
  return db
}

function stepClock(): () => number {
  let now = 0
  return () => {
    now += STEP_MS
    return now
  }
}

function snapshotCopy(): DatabaseSync {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'tick-step-timing-'))
  dirs.push(dir)
  const copy = path.join(dir, 'bus.db')
  copyFileSync(SNAPSHOT, copy)
  return bus(copy)
}

function queuesOf(db: DatabaseSync, after: number): unknown {
  return {
    tasks: db.prepare('SELECT task_key, queue, state FROM tasks ORDER BY task_key').all().map(row => ({ ...row })),
    events: db.prepare('SELECT type, dedupe_key, payload FROM events WHERE id > ? ORDER BY id').all(after).map(row => ({ ...row })),
  }
}

function append(db: DatabaseSync, event: Pick<BusEvent, 'type' | 'actor' | 'dedupeKey' | 'payload'> & Partial<BusEvent>): void {
  appendEvent(db, { ts: TS, cardId: null, pr: null, head: null, legacy: false, ...event })
}

function admitted(db: DatabaseSync, card: number): void {
  const text = `card: #${card} card-${card} [implement/runner/S/cheap/auto] · depends — · blocks —\nbranch: feat/card-${card}\ntouches: src/${card}.ts\ncontinue: stop\nwho: shift\n\nDo the thing.\n`
  append(db, { type: CARD_ADMITTED, actor: 'worker:intake:test', cardId: card, dedupeKey: `${CARD_ADMITTED}:${card}`, payload: { text, textSha: textSha(text) } })
}

function greenOn(db: DatabaseSync, { card, pr }: CardWithItsPr, head: string): void {
  append(db, { type: PR_OBSERVED, actor: 'netwatch', cardId: card, pr, head, dedupeKey: `pr:${pr}:${head}`, payload: { base: 'main', head, mergeable: 'clean', ci: 'green', auto_merge: false, draft: false } })
}

function statusSetOn(db: DatabaseSync, { pr }: CardWithItsPr, head: string, step: string): void {
  append(db, { type: PR_STATUS_SET, actor: 'worker:status:bus', pr, head, dedupeKey: `${PR_STATUS_SET}:${pr}:${head}:${step}`, payload: { event_id: 1, step, state: 'pending', status: 201 } })
}

function queuesOfTwoTicks(db: DatabaseSync): { derived: unknown[], queues: unknown } {
  for (const card of [MOVED.card, STANDING.card, CARD_WITH_NO_PR])
    admitted(db, card)
  greenOn(db, MOVED, FIRST_HEAD)
  greenOn(db, STANDING, OTHER_HEAD)
  for (const step of ['opened', 'review'])
    statusSetOn(db, MOVED, FIRST_HEAD, step)
  statusSetOn(db, STANDING, OTHER_HEAD, 'opened')
  queueTask(db, TS, { queue: 'review', cardId: MOVED.card, pr: MOVED.pr, head: FIRST_HEAD })
  queueTask(db, TS, { queue: 'review', cardId: STANDING.card, pr: STANDING.pr, head: OTHER_HEAD })
  reduce(db, 'pending', busProjections())
  const first = deriveQueuesOfTheBus(db, TS)
  greenOn(db, MOVED, NEXT_HEAD)
  statusSetOn(db, MOVED, NEXT_HEAD, 'opened')
  reduce(db, 'pending', busProjections())
  return { derived: [first, deriveQueuesOfTheBus(db, NEXT_TS)], queues: queuesOf(db, 0) }
}

function cpuMsOf(usage: NodeJS.CpuUsage): number {
  return (usage.user + usage.system) / 1_000
}

function medianTickCpuMs(db: DatabaseSync, ts: string): number {
  const rounds = Array.from({ length: TICK_ROUNDS }, () => {
    const started = process.cpuUsage()
    deriveQueuesOfTheBus(db, ts)
    return cpuMsOf(process.cpuUsage(started))
  })
  return rounds.sort((a, b) => a - b)[Math.floor(TICK_ROUNDS / 2)]!
}

function lastId(db: DatabaseSync): number {
  return Number((db.prepare('SELECT coalesce(max(id), 0) AS id FROM events').get() as { id: number }).id)
}

describe('the bus tick names the duration of every step', () => {
  it('a bus tick writes one line with the duration of every step', () => {
    const db = bus()
    const clock = new Clock()
    const tick = new BusTick(db, null, new NetWatchThatTicks(NETWATCH_BUS, ...watchedOn({ ...NETWATCH_BUS, heartbeats: SESSION_BUS }, db), new FakeGitHub().client, clock.now, RUN_SCRIPT, () => REQUIRED_CHECK), clock.now, () => {}, () => {}, () => {}, () => [], stepClock()).run()
    expect(tick?.steps.map(each => each.step)).toEqual([...TICK_STEPS])
    expect(tick?.steps.every(each => each.ms === STEP_MS)).toBe(true)
    const timing = tickLines(tick!).filter(line => TICK_STEPS.every(step => line.includes(`${step} 0.01 s`)))
    expect(timing).toHaveLength(1)
  })

  it('a tick whose step hits a locked database still names the duration of that step', () => {
    const db = bus()
    const clock = new Clock()
    const locked = (): void => {
      throw new Error('database is locked')
    }
    const busTick = new BusTick(db, null, new NetWatchThatTicks(NETWATCH_BUS, ...watchedOn({ ...NETWATCH_BUS, heartbeats: SESSION_BUS }, db), new FakeGitHub().client, clock.now, RUN_SCRIPT, () => REQUIRED_CHECK), clock.now, () => {}, () => {}, locked, () => [], stepClock())
    const lines = tickOrLocked(busTick)
    expect(busTick.lastSteps.map(each => each.step)).toEqual(TICK_STEPS.slice(0, TICK_STEPS.indexOf('StalledSessions') + 1))
    expect(lines.at(-1)).toContain('StalledSessions 0.01 s')
  })

  it('the tick leaves the reducer and the window requests to their own thread', () => {
    expect(TICK_STEPS).not.toContain('reduce')
    expect(TICK_STEPS).not.toContain('WindowRequests')
    expect(TICK_STEPS).not.toContain('second reduce')
  })

  it('a tick that reduces inline names the reducer pass before deriveQueues', () => {
    const db = bus()
    const clock = new Clock()
    const tick = new BusTick(db, { folds: [busPrFolds()], incremental: [] }, new NetWatchThatTicks(NETWATCH_BUS, ...watchedOn({ ...NETWATCH_BUS, heartbeats: SESSION_BUS }, db), new FakeGitHub().client, clock.now, RUN_SCRIPT, () => REQUIRED_CHECK), clock.now, () => {}, () => {}, () => {}, () => [], stepClock()).run()
    expect(tick?.steps.map(each => each.step)).toEqual([TICK_STEPS[0], INLINE_REDUCER_STEP, ...TICK_STEPS.slice(1)])
    expect(tick?.reduced).toEqual({ applied: 0, rejected: 0 })
  })
})

describe('the slow steps of the tick', () => {
  it('pr status lookup by pr and head uses an index and not a scan of every pr.status.set event', () => {
    const plan = bus().prepare(`EXPLAIN QUERY PLAN ${LAST_STATUS_SET_ON_HEAD}`).all(52, 'b'.repeat(40)).map(row => String(row.detail)).join('\n')
    expect(plan).toContain('events_by_pr_head (pr=? AND head=? AND type=?)')
    expect(plan).not.toContain('events_by_type')
  })

  it('deriveQueues gives the same queues with the index of pr and head and without it', () => {
    const indexed = bus()
    const unindexed = bus()
    unindexed.exec('DROP INDEX events_by_pr_head')
    const seen = queuesOfTwoTicks(indexed)
    expect(queuesOfTwoTicks(unindexed)).toEqual(seen)
    expect(indexed.prepare('SELECT queue, card_id, head, state FROM tasks ORDER BY queue, card_id').all().map(row => ({ ...row }))).toEqual([
      { queue: 'launch', card_id: CARD_WITH_NO_PR, head: null, state: 'queued' },
      { queue: 'review', card_id: MOVED.card, head: FIRST_HEAD, state: 'superseded' },
      { queue: 'review', card_id: STANDING.card, head: OTHER_HEAD, state: 'queued' },
    ])
  })

  it('deriveQueues reads the decisions in force once per tick', () => {
    const db = bus()
    decisionReads.count = 0
    deriveQueuesOfTheBus(db, TS)
    expect(decisionReads.count).toBe(1)
  })

  it('a nested hold of the decisions gives the outer hold back when it ends', () => {
    const db = bus()
    const outer = new Date(TS)
    const inner = new Date(Date.parse(TS) + 1_000)
    decisionReads.count = 0
    withDecisionsHeldAt(db, outer, () => {
      withDecisionsHeldAt(db, inner, () => decisionsInForceAt(db, inner))
      decisionsInForceAt(db, outer)
    })
    expect(decisionReads.count).toBe(2)
    decisionsInForceAt(db, outer)
    expect(decisionReads.count).toBe(3)
  })
})

describe.skipIf(!existsSync(SNAPSHOT))('deriveQueues on a copy of the bus snapshot', () => {
  it('deriveQueues on a copy of the bus snapshot finishes under 2 s with the same queues as before', () => {
    const indexed = snapshotCopy()
    const before = snapshotCopy()
    before.exec('DROP INDEX events_by_pr_head')
    const after = lastId(indexed)
    const ts = new Date().toISOString()
    const derived = deriveQueuesOfTheBus(indexed, ts)
    expect(derived).toEqual(deriveQueuesOfTheBus(before, ts))
    expect(queuesOf(indexed, after)).toEqual(queuesOf(before, after))
    expect(medianTickCpuMs(indexed, ts)).toBeLessThan(DERIVE_BUDGET_MS)
  }, 900_000)
})
