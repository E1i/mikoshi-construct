import type { ProcessRow } from '../../ports/process-table.js'
import type { RunningProcess } from '../../supervisor/bg.js'
import type { Lease, Queue, QueueStarter } from '../bus/bus-fake.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BOARD_ALARM, GENERATION_ENDED, WORKER_RETIRING } from '../../core/events.js'
import { QUEUE_ACTOR, Rejection } from '../../core/stored-event.js'
import { InMemoryProcessTable } from '../../ports/process-table.js'
import { DRAIN_WHY, GenerationHandover, recordRestarted, supersededProcesses } from '../../supervisor/generation-handover.js'
import { livesIn } from '../../supervisor/process-groups.js'
import { recordedWorkers } from '../../supervisor/recorded-worker.js'
import { signalLog } from '../../supervisor/signal-sent.js'
import { WORKERS } from '../../supervisor/workers.js'
import { busOnFakeStore, keyOf, leaseHoldersOnFakeStore, QUEUE_HELD, slicesOnFakeStore } from '../bus/bus-fake.js'
import { cardTransitionsOnTheFake } from '../bus/merge-bench.js'

const { appendEvent, completeTask, leaseQueued, openBus, queueTask, recordWorkerIdentity, refusedForAHeldQueue, slotsHeldInHandover } = busOnFakeStore(DatabaseSync, Rejection)
const LEASE_HOLDER_BUS = leaseHoldersOnFakeStore(DatabaseSync, Rejection)
const slicesOf = slicesOnFakeStore(Rejection)

const OLD_GENERATION = 'a'.repeat(40)
const NEW_GENERATION = 'b'.repeat(40)
const OTHER_GENERATION = 'd'.repeat(40)
const HEAD = 'c'.repeat(40)
const OLD_STARTED = '2026-11-29T15:00:00.000Z'
const NEW_STARTED = '2026-11-29T17:37:29.000Z'
const NOW = Date.parse('2026-11-29T17:38:00.000Z')
const SLOTS = 1
const RETIRED_LINE = 'finishes what it holds'
const CONFIRMED_LINE = 'its exit is confirmed'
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

function bus(): DatabaseSync {
  const root = mkdtempSync(path.join(tmpdir(), 'restart-one-per-node-'))
  roots.push(root)
  const db = openBus(path.join(root, 'bus.db'))
  dbs.push(db)
  return db
}

const iso = (ms: number): string => new Date(ms).toISOString()
const nodeIndex = (node: string): number => (WORKERS as readonly string[]).indexOf(node)
const oldPid = (node: string): number => 600 + nodeIndex(node)
const newPid = (node: string): number => 700 + nodeIndex(node)
const oldActor = (node: string): string => `worker:${node}:old`
const newActor = (node: string): string => `worker:${node}:new`
const newStarter = (node: string): QueueStarter => ({ worker: newActor(node), pid: newPid(node), generation: NEW_GENERATION })

class LiveTable {
  private rows = new Map<number, ProcessRow>()

  add(pid: number, started: string): void {
    this.rows.set(pid, { pid, ppid: 1, pgid: pid, started, command: 'node' })
  }

  exit(pid: number): void {
    this.rows.delete(pid)
  }

  lives(): ReturnType<ReturnType<typeof livesIn>> {
    return livesIn(new InMemoryProcessTable({ rows: [...this.rows.values()] }))()
  }

  readonly identityOf = (pid: number): { lstart: string } | null => {
    const row = this.rows.get(pid)
    return row === undefined ? null : { lstart: row.started }
  }
}

function started(db: DatabaseSync, live: LiveTable, worker: string, pid: number, generation: string, at: string): void {
  live.add(pid, at)
  recordWorkerIdentity(db, at, { worker, pid, started: at, instance: worker, generation, pgid: pid, lstart: at })
}

function leased(db: DatabaseSync, node: Queue, card: number, actor: string): Lease {
  const task = { queue: node, cardId: card, pr: card - 1000, head: HEAD }
  expect(queueTask(db, OLD_STARTED, task), `the ${node} task is queued`).toBe(true)
  const lease = leaseQueued(db, OLD_STARTED, keyOf(task), actor)
  expect(lease, `${actor} holds the ${node} lease`).not.toBeNull()
  return lease!
}

interface Handover {
  step: GenerationHandover
  stopped: number[]
  exits: { now: boolean }
}

function handover(db: DatabaseSync, live: LiveTable, exits: boolean, handed: string | null = NEW_GENERATION): Handover {
  const stopped: number[] = []
  const state = { now: exits }
  const stop = async (running: RunningProcess): Promise<void> => {
    stopped.push(running.pid)
    signalLog(LEASE_HOLDER_BUS, db, DRAIN_WHY, () => new Date(NOW))(running.pid, 'SIGTERM')
    if (state.now)
      live.exit(running.pid)
  }
  return { step: new GenerationHandover(LEASE_HOLDER_BUS, db, () => live.lives(), () => NOW, stop, () => handed), stopped, exits: state }
}

function liveProcessesPerNode(db: DatabaseSync, live: LiveTable): Record<string, number[]> {
  const lives = live.lives()!
  const perNode: Record<string, number[]> = {}
  for (const worker of recordedWorkers(LEASE_HOLDER_BUS, db).filter(each => lives(each))) {
    const node = worker.worker.split(':')[1]!
    perNode[node] = [...new Set([...perNode[node] ?? [], worker.pid])]
  }
  return perNode
}

function retired(db: DatabaseSync): string[] {
  return slicesOf(db).slice(WORKER_RETIRING, ['worker']).map(each => String(each.fields.worker))
}

function restartedBus(): { db: DatabaseSync, live: LiveTable, merge: Lease, answer: Lease } {
  const db = bus()
  const live = new LiveTable()
  WORKERS.forEach(node => started(db, live, oldActor(node), oldPid(node), OLD_GENERATION, OLD_STARTED))
  const merge = leased(db, 'merge', 2412, oldActor('merge'))
  const answer = leased(db, 'answer', 2413, oldActor('answer'))
  WORKERS.forEach(node => started(db, live, newActor(node), newPid(node), NEW_GENERATION, NEW_STARTED))
  return { db, live, merge, answer }
}

function queueHeldAlarm(db: DatabaseSync, holder: string, cause: string): void {
  appendEvent(db, { ts: iso(NOW), type: BOARD_ALARM, actor: `${holder}-starter`, cardId: null, pr: null, head: null, dedupeKey: `${BOARD_ALARM}:${QUEUE_HELD}:${holder}-starter`, payload: { reason: QUEUE_HELD, worker: holder, cause, ref: `${holder}-starter`, detail: 'held' }, legacy: false })
}

function retiringNow(db: DatabaseSync, worker: string): void {
  appendEvent(db, { ts: OLD_STARTED, type: WORKER_RETIRING, actor: QUEUE_ACTOR, cardId: null, pr: null, head: null, dedupeKey: `${WORKER_RETIRING}:${worker}`, payload: { worker, node: worker.split(':')[1], pids: [], sha: NEW_GENERATION, from: OLD_GENERATION }, legacy: false })
}

function generationEnds(db: DatabaseSync, generation: string): void {
  appendEvent(db, { ts: OLD_STARTED, type: GENERATION_ENDED, actor: QUEUE_ACTOR, cardId: null, pr: null, head: null, dedupeKey: `${GENERATION_ENDED}:${generation}`, payload: { generation }, legacy: false })
}

const QUEUES: readonly Queue[] = ['update', 'merge', 'close', 'launch', 'review', 'answer', 'witness']

describe('a restart leaves exactly one process per node', () => {
  it('stops every idle process of the previous generation and confirms each exit, and retires each holder of a lease', async () => {
    const { db, live } = restartedBus()
    expect(Object.values(liveProcessesPerNode(db, live)).every(pids => pids.length === 2)).toBe(true)

    const { step, stopped } = handover(db, live, true)
    const lines = await step.step()

    const idle = WORKERS.filter(node => node !== 'merge' && node !== 'answer').map(oldPid)
    expect(stopped).toEqual(idle)
    expect(lines.filter(line => line.includes(CONFIRMED_LINE))).toHaveLength(idle.length)
    expect(retired(db).sort()).toEqual([oldActor('answer'), oldActor('merge')])
  })

  it('the new generation takes no inline queue until the exit of the previous process is confirmed', async () => {
    const { db, live, merge, answer } = restartedBus()
    const { step, stopped, exits } = handover(db, live, false)
    await step.step()
    const closed = (): number => slotsHeldInHandover(db, 'merge', SLOTS, newStarter('merge'), live.identityOf)

    expect(closed()).toBe(SLOTS)
    expect(slotsHeldInHandover(db, 'merge', 3, newStarter('merge'), live.identityOf)).toBe(3)
    expect(stopped).not.toContain(oldPid('merge'))

    completeTask(db, cardTransitionsOnTheFake(), iso(NOW), merge, [])
    completeTask(db, cardTransitionsOnTheFake(), iso(NOW), answer, [])
    expect(closed(), 'the old merge process holds no lease but still runs').toBe(SLOTS)

    const unconfirmed = await step.step()
    expect(stopped).toContain(oldPid('merge'))
    expect(unconfirmed.some(line => line.includes(`pid ${oldPid('merge')}`) && line.includes('not confirmed yet'))).toBe(true)
    expect(closed(), 'signalled is not exited').toBe(SLOTS)

    exits.now = true
    const confirmed = await step.step()
    expect(confirmed.some(line => line.includes(`pid ${oldPid('merge')}`) && line.includes(CONFIRMED_LINE))).toBe(true)
    expect(closed()).toBe(0)
    expect(liveProcessesPerNode(db, live)).toEqual(Object.fromEntries(WORKERS.map(node => [node, [newPid(node)]])))
  })

  it('a holder already retiring is not retired and reported again on the next tick', async () => {
    const { db, live } = restartedBus()
    const { step } = handover(db, live, true)
    expect((await step.step()).filter(line => line.includes(RETIRED_LINE))).toHaveLength(2)
    expect((await step.step()).filter(line => line.includes(RETIRED_LINE))).toEqual([])
    expect(retired(db)).toHaveLength(2)
  })

  it('a process that does not exit is reported unconfirmed and stopped again on the next tick', async () => {
    const { db, live } = restartedBus()
    const { step, stopped } = handover(db, live, false)
    const first = await step.step()
    expect(first.some(line => line.includes('its exit is not confirmed yet'))).toBe(true)
    const again = stopped.length
    await step.step()
    expect(stopped.length).toBe(2 * again)
  })

  it('never selects the process it runs in', () => {
    const { db, live } = restartedBus()
    const own = oldPid('update')
    const superseded = supersededProcesses(LEASE_HOLDER_BUS, db, live.lives(), NEW_GENERATION, own).map(each => each.pid)
    expect(superseded).not.toContain(own)
    expect(superseded).toContain(oldPid('launch'))
  })

  it('a node refused for a held queue: the handover stops the holder of a previous generation, and the next start is not refused', async () => {
    const db = bus()
    const live = new LiveTable()
    started(db, live, oldActor('update'), oldPid('update'), OLD_GENERATION, OLD_STARTED)
    recordRestarted(LEASE_HOLDER_BUS, db, NEW_STARTED, NEW_GENERATION)
    expect(refusedForAHeldQueue(db, iso(NOW), 'update', newStarter('update'), live.identityOf)).toContain(oldActor('update'))

    const { step, stopped } = handover(db, live, true)
    const lines = await step.step()

    expect(stopped).toEqual([oldPid('update')])
    expect(lines.some(line => line.includes(CONFIRMED_LINE))).toBe(true)
    expect(refusedForAHeldQueue(db, iso(NOW), 'update', { ...newStarter('update'), worker: `${newActor('update')}-2` }, live.identityOf)).toBeNull()
  })

  it('a refused start of the handed generation leaves a holder of that same generation alone', async () => {
    const db = bus()
    const live = new LiveTable()
    started(db, live, oldActor('update'), oldPid('update'), NEW_GENERATION, OLD_STARTED)
    queueHeldAlarm(db, oldActor('update'), NEW_GENERATION)

    const { step, stopped } = handover(db, live, true)
    await step.step()

    expect(stopped).toEqual([])
  })

  it('a queue_held alarm raised by a start of a generation the supervisor does not hand marks no holder', async () => {
    const db = bus()
    const live = new LiveTable()
    started(db, live, oldActor('update'), oldPid('update'), OLD_GENERATION, OLD_STARTED)
    queueHeldAlarm(db, oldActor('update'), OTHER_GENERATION)

    const { step, stopped } = handover(db, live, true)
    await step.step()
    expect(stopped).toEqual([])
  })

  it('the inline gate reads the identity only of a retiring process whose generation has not ended, once per process', () => {
    const db = bus()
    const live = new LiveTable()
    const asked: number[] = []
    const counted = (pid: number): { lstart: string } | null => {
      asked.push(pid)
      return live.identityOf(pid)
    }
    Array.from({ length: 12 }, (_, slot) => started(db, live, `${oldActor('merge')}-${slot}`, 800 + slot, OLD_GENERATION, OLD_STARTED))
    started(db, live, `${oldActor('merge')}-ended`, 900, OTHER_GENERATION, OLD_STARTED)
    retiringNow(db, `${oldActor('merge')}-ended`)
    generationEnds(db, OTHER_GENERATION)
    expect(slotsHeldInHandover(db, 'merge', SLOTS, newStarter('merge'), counted)).toBe(0)
    expect(asked, 'no retiring process of a live generation, no identity read').toEqual([])

    const shared = 950
    for (const slot of [1, 2, 3]) {
      recordWorkerIdentity(db, OLD_STARTED, { worker: `${oldActor('merge')}-shared-${slot}`, pid: shared, started: OLD_STARTED, instance: 'shared', generation: OLD_GENERATION, pgid: shared, lstart: OLD_STARTED })
      retiringNow(db, `${oldActor('merge')}-shared-${slot}`)
    }
    expect(slotsHeldInHandover(db, 'merge', SLOTS, newStarter('merge'), counted)).toBe(0)
    expect(asked, 'three retiring records of one exited process are one identity read').toEqual([shared])
  })

  it('a retiring process that is alive and holds no lease leaves every round queue open, and closes the inline queue', () => {
    const db = bus()
    const live = new LiveTable()
    for (const node of QUEUES) {
      started(db, live, oldActor(node), oldPid(node), OLD_GENERATION, OLD_STARTED)
      retiringNow(db, oldActor(node))
    }
    const open = Object.fromEntries(QUEUES.map(node => [node, slotsHeldInHandover(db, node, 2, newStarter(node), live.identityOf)]))
    expect(open).toEqual(Object.fromEntries(QUEUES.map(node => [node, ['update', 'merge', 'close'].includes(node) ? 2 : 0])))
  })

  it('a live process of the previous generation that is not retiring leaves the inline queue open', () => {
    const db = bus()
    const live = new LiveTable()
    started(db, live, oldActor('merge'), oldPid('merge'), OLD_GENERATION, OLD_STARTED)
    expect(live.identityOf(oldPid('merge'))).not.toBeNull()
    expect(slotsHeldInHandover(db, 'merge', SLOTS, newStarter('merge'), live.identityOf)).toBe(0)
    retiringNow(db, oldActor('merge'))
    expect(slotsHeldInHandover(db, 'merge', SLOTS, newStarter('merge'), live.identityOf)).toBe(SLOTS)
  })
})
