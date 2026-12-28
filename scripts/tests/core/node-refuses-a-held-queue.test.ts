import type { BusProcessIdentity } from '../../core/ports/bus-contract.js'
import type { all as pullRequests } from '../../core/pr/pr-readings.js'
import type { DetectionScope, Lease, NodeStep, QueuedTask } from '../bus/bus-fake.js'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BOARD_ALARM, GENERATION_ENDED, TASK_LEASED, WORKER_RETIRING, WORKER_STARTED } from '../../core/events/events.js'
import { QUEUE_ACTOR, Rejection } from '../../core/events/stored-event.js'
import { GENERATION_VARIABLE } from '../../ports/bus-process-flags.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { recordRestarted } from '../bus/bound-supervisor.js'
import { busOnFakeStore, FakeNodeRefused, FakeQueueHeld, NodeOnFakeStore, nodeSupplyOnFakeStore, QUEUE_HELD, slicesOnFakeStore } from '../bus/bus-fake.js'
import { cardTransitionsOnTheFake } from '../bus/merge-bench.js'

const { appendEvent, leaseNext, openBus, queueTask, slotsHeldInHandover } = busOnFakeStore(DatabaseSync, Rejection)
const slicesOf = slicesOnFakeStore(Rejection)
const REAL_NODE = readFileSync(path.resolve(import.meta.dirname, '../../core/node.ts'), 'utf8')

type PullHead = Pick<ReturnType<typeof pullRequests>[number], 'pr' | 'state' | 'head'>

const HOLDER_STARTED = '2026-11-29T15:00:00.000Z'
const NOW = Date.parse('2026-11-29T17:38:00.000Z')
const HOLDER_PID = 23656
const STARTER_PID = 24001
const OLD_GENERATION = 'a'.repeat(40)
const NEW_GENERATION = 'b'.repeat(40)
const HOLDER = 'worker:merge:holder'
const REUSED_START = '2026-11-29T17:30:00.000Z'
const HEAD = 'c'.repeat(40)
const MERGE_TASK = { queue: 'merge' as const, cardId: 2412, pr: 1412, head: HEAD }
const OPEN_PULL: PullHead = { pr: MERGE_TASK.pr, state: 'open', head: HEAD }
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
  const root = mkdtempSync(path.join(tmpdir(), 'node-refuses-held-queue-'))
  roots.push(root)
  const db = openBus(path.join(root, 'bus.db'))
  dbs.push(db)
  return db
}

type Living = ReadonlySet<number>

class MergeNode extends NodeOnFakeStore {
  constructor(db: DatabaseSync, session: string, pid: number, living: Living, generation: string, lstart = HOLDER_STARTED, pulls: readonly PullHead[] = []) {
    const identityOf = (asked: number): BusProcessIdentity | null => living.has(asked) ? { pid: asked, pgid: asked, lstart } : null
    super('merge', { rejection: Rejection, silentMs: SILENT_MS, db, clock: () => new Date(NOW), session, mode: 'live', env: { [GENERATION_VARIABLE]: generation }, self: { pid, started: new Date(NOW).toISOString() }, supply: { ...nodeSupplyOnFakeStore(cardTransitionsOnTheFake(), () => pulls), identityOf } })
  }

  protected candidates(_scope?: DetectionScope): QueuedTask[] {
    return []
  }

  protected handle(lease: Lease): NodeStep {
    return { kind: 'fenced', taskKey: lease.taskKey }
  }
}

async function start(node: MergeNode): Promise<void> {
  const controller = new AbortController()
  await node.run({ signal: controller.signal, pause: async () => controller.abort() })
}

function holderRunning(db: DatabaseSync, generation = OLD_GENERATION, worker = HOLDER): void {
  appendEvent(db, { ts: HOLDER_STARTED, type: WORKER_STARTED, actor: worker, cardId: null, pr: null, head: null, dedupeKey: `${WORKER_STARTED}:${worker}`, payload: { worker, pid: HOLDER_PID, started: HOLDER_STARTED, instance: 'holder', generation, pgid: HOLDER_PID, lstart: HOLDER_STARTED }, legacy: false })
}

function classesOf(error: unknown): string[] {
  const classes: string[] = []
  for (let prototype: unknown = Object.getPrototypeOf(error); prototype !== Object.prototype; prototype = Object.getPrototypeOf(prototype))
    classes.push((prototype as object).constructor.name)
  return classes
}

function holderRetiring(db: DatabaseSync): void {
  appendEvent(db, { ts: HOLDER_STARTED, type: WORKER_RETIRING, actor: QUEUE_ACTOR, cardId: null, pr: null, head: null, dedupeKey: `${WORKER_RETIRING}:${HOLDER}`, payload: { worker: HOLDER, node: 'merge', pids: [HOLDER_PID], sha: NEW_GENERATION, from: OLD_GENERATION }, legacy: false })
}

function leasedBy(db: DatabaseSync): string[] {
  return slicesOf(db).slice(TASK_LEASED, ['task_key']).map(each => String(each.actor))
}

function startedWorkers(db: DatabaseSync): string[] {
  return slicesOf(db).slice(WORKER_STARTED, ['worker']).map(each => String(each.fields.worker))
}

describe('a node refuses to start while another live process holds its queue', () => {
  it('a second start of the merge node is refused, recorded as a board alarm, and takes nothing', async () => {
    const db = bus()
    holderRunning(db)
    recordRestarted({ appendEvent }, db, REUSED_START, NEW_GENERATION)
    const starter = new MergeNode(db, 'second', STARTER_PID, new Set([HOLDER_PID]), NEW_GENERATION)

    const refused = await start(starter).catch((error: unknown) => error)
    expect(classesOf(refused)).toEqual([FakeQueueHeld.name, FakeNodeRefused.name, 'Error'])
    expect(REAL_NODE).toContain('export class NodeRefused extends Error {}')
    expect(REAL_NODE).toContain('export class QueueHeld extends NodeRefused {}')
    expect(REAL_NODE).toContain('const held = this.parts.repository.refusedForAHeldQueue(this.ts(), this.kind, this.identity(), this.supply.identityOf)\n    if (held !== null)\n      throw new QueueHeld(held)')
    expect(startedWorkers(db)).toEqual([HOLDER])
    expect(slicesOf(db).slice(BOARD_ALARM, ['reason', 'worker', 'cause', 'ref']).map(each => each.fields)).toEqual([{ reason: QUEUE_HELD, worker: HOLDER, cause: NEW_GENERATION, ref: 'worker:merge:second' }])
  })

  it('a second start of the same generation is refused as well', async () => {
    const db = bus()
    holderRunning(db, NEW_GENERATION)
    await expect(start(new MergeNode(db, 'twin', STARTER_PID, new Set([HOLDER_PID]), NEW_GENERATION))).rejects.toThrow(/holds the merge queue/)
  })

  it('starts once the holder is gone, retiring, or the same process', async () => {
    const gone = bus()
    holderRunning(gone)
    await start(new MergeNode(gone, 'after-exit', STARTER_PID, new Set(), NEW_GENERATION))
    expect(startedWorkers(gone)).toEqual([HOLDER, 'worker:merge:after-exit'])

    const retiring = bus()
    holderRunning(retiring)
    appendEvent(retiring, { ts: HOLDER_STARTED, type: WORKER_RETIRING, actor: QUEUE_ACTOR, cardId: null, pr: null, head: null, dedupeKey: `${WORKER_RETIRING}:${HOLDER}`, payload: { worker: HOLDER, node: 'merge', pids: [HOLDER_PID], sha: NEW_GENERATION, from: OLD_GENERATION }, legacy: false })
    await start(new MergeNode(retiring, 'after-retire', STARTER_PID, new Set([HOLDER_PID]), NEW_GENERATION))
    expect(startedWorkers(retiring)).toEqual([HOLDER, 'worker:merge:after-retire'])

    const same = bus()
    holderRunning(same)
    await start(new MergeNode(same, 'slot-2', HOLDER_PID, new Set([HOLDER_PID]), OLD_GENERATION))
    expect(startedWorkers(same)).toEqual([HOLDER, 'worker:merge:slot-2'])
  })

  it('a holder of another node does not hold the merge queue', async () => {
    const db = bus()
    holderRunning(db, OLD_GENERATION, 'worker:update:holder')
    await start(new MergeNode(db, 'alone', STARTER_PID, new Set([HOLDER_PID]), NEW_GENERATION))
    expect(startedWorkers(db)).toEqual(['worker:update:holder', 'worker:merge:alone'])
  })

  it('a holder whose generation has ended holds nothing, though its pid answers', async () => {
    const db = bus()
    holderRunning(db)
    appendEvent(db, { ts: HOLDER_STARTED, type: GENERATION_ENDED, actor: QUEUE_ACTOR, cardId: null, pr: null, head: null, dedupeKey: `${GENERATION_ENDED}:${OLD_GENERATION}`, payload: { generation: OLD_GENERATION }, legacy: false })
    await start(new MergeNode(db, 'after-ended', STARTER_PID, new Set([HOLDER_PID]), NEW_GENERATION))
    expect(startedWorkers(db)).toEqual([HOLDER, 'worker:merge:after-ended'])
  })

  it('a pid reused by another process with a later start does not hold the queue', async () => {
    const db = bus()
    holderRunning(db)
    await start(new MergeNode(db, 'after-reuse', STARTER_PID, new Set([HOLDER_PID]), NEW_GENERATION, REUSED_START))
    expect(startedWorkers(db)).toEqual([HOLDER, 'worker:merge:after-reuse'])
  })

  it('a started node takes no merge task while the retiring holder of the previous generation is alive, and takes it once that process has exited', async () => {
    const held = bus()
    holderRunning(held)
    holderRetiring(held)
    expect(queueTask(held, HOLDER_STARTED, MERGE_TASK)).toBe(true)
    await start(new MergeNode(held, 'during-handover', STARTER_PID, new Set([HOLDER_PID]), NEW_GENERATION, HOLDER_STARTED, [OPEN_PULL]))
    expect(startedWorkers(held)).toEqual([HOLDER, 'worker:merge:during-handover'])
    expect(leasedBy(held), 'the queue is closed while the retiring process runs').toEqual([])

    const exited = bus()
    holderRunning(exited)
    holderRetiring(exited)
    expect(queueTask(exited, HOLDER_STARTED, MERGE_TASK)).toBe(true)
    await start(new MergeNode(exited, 'after-handover', STARTER_PID, new Set(), NEW_GENERATION, HOLDER_STARTED, [OPEN_PULL]))
    expect(leasedBy(exited)).toEqual(['worker:merge:after-handover'])
  })

  it('a retiring holder that still holds a lease closes every slot of the inline queue, though its process no longer answers to its identity', () => {
    const slots = 3
    const starter = { worker: 'worker:merge:starter', pid: STARTER_PID, generation: NEW_GENERATION }
    const db = bus()
    holderRunning(db)
    expect(queueTask(db, HOLDER_STARTED, MERGE_TASK)).toBe(true)
    expect(leaseNext(db, [OPEN_PULL], HOLDER_STARTED, 'merge', HOLDER)).not.toBeNull()
    holderRetiring(db)

    expect(slotsHeldInHandover(db, 'merge', slots, starter, () => null)).toBe(slots)
    expect(slotsHeldInHandover(db, 'merge', slots, starter, undefined)).toBe(slots)
    expect(slotsHeldInHandover(db, 'merge', slots, starter, asked => asked === HOLDER_PID ? { lstart: REUSED_START } : null)).toBe(slots)

    const idle = bus()
    holderRunning(idle)
    holderRetiring(idle)
    expect(slotsHeldInHandover(idle, 'merge', slots, starter, () => null)).toBe(0)
    expect(slotsHeldInHandover(idle, 'merge', slots, starter, asked => asked === HOLDER_PID ? { lstart: HOLDER_STARTED } : null)).toBe(slots)
  })
})
