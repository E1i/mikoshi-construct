import type { DetectionMode, DetectionScope, Lease, NodeStep, QueuedTask } from './bus-fake.js'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NODE_DETECTED, NODE_EQUIVALENCE, PROCESS_HEARTBEAT, TASK_ENQUEUED, TASK_FAILED, TASK_LEASED, TASK_RELEASED, WORKER_STARTED } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { all as pullRequests } from '../../core/pr/pr-readings.js'
import { windowCountsOf } from '../../core/repositories/window-board-repository.js'
import { TICK_MS } from '../../core/session/cadence.js'
import { RateLimited } from '../../ports/meter.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { SLOTS, slotsOf, slotsVariable } from '../../supervisor/scheduler.js'
import { COMPLETION_OF, windowOf } from '../../window/window.js'
import { lastProcessBeatsOn } from './bound-supervisor.js'
import { busOnFakeStore, HEARTBEATS, keyOf, NODE_CURSORS, NodeOnFakeStore, nodeSupplyOnFakeStore, watchBusOnFakeStore } from './bus-fake.js'
import { Clock, sha } from './github-fake.js'
import { projectionsOnTheFake as busProjections, cardTransitionsOnTheFake } from './merge-bench.js'

const CARDS = cardTransitionsOnTheFake()
const SUPPLY = nodeSupplyOnFakeStore(CARDS, pullRequests)
const WINDOW_SESSION_BUS = watchBusOnFakeStore(DatabaseSync, Rejection, existsSync)
const { appendEvent, completeTask, openBus, projectionDump, queueTask, reduce } = busOnFakeStore(DatabaseSync, Rejection)

type NodeKind = keyof typeof SLOTS

const roots: string[] = []

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function newBus(): DatabaseSync {
  const root = mkdtempSync(path.join(tmpdir(), 'bus-node-'))
  roots.push(root)
  return openBus(path.join(root, 'bus.db'))
}

const PROBE_SEEN = 'probe.seen'

function task(pr: number): QueuedTask {
  return { queue: 'merge', cardId: pr + 100, pr, head: sha('a') }
}

class FakeNode extends NodeOnFakeStore {
  found: QueuedTask[] = []
  derived: QueuedTask[] | null = null

  constructor(db: DatabaseSync, readonly clock: Clock, mode: DetectionMode, pattern: readonly string[] = [PROBE_SEEN, 'ci.*'], env: NodeJS.ProcessEnv = {}) {
    super('merge', { rejection: Rejection, silentMs: SILENT_MS, db, clock: clock.now, session: 'fake', mode, env, supply: SUPPLY })
    this.subscribe(pattern, event => ({ pr: event.pr ?? undefined }))
  }

  protected candidates(scope?: DetectionScope): QueuedTask[] {
    return this.found.filter(each => scope?.pr === undefined || each.pr === scope.pr)
  }

  protected override derivedCandidates(): QueuedTask[] | null {
    return this.derived
  }

  protected handle(lease: Lease): NodeStep | Promise<NodeStep> {
    completeTask(this.db, CARDS, this.clock.now().toISOString(), lease, [])
    return { kind: 'done', taskKey: lease.taskKey }
  }
}

const NODE_KINDS = Object.keys(SLOTS) as NodeKind[]

function refusalOf(work: () => unknown): unknown {
  try {
    return work()
  }
  catch (error) {
    return error
  }
}

class KindNode extends NodeOnFakeStore {
  constructor(kind: NodeKind, db: DatabaseSync, clock: Clock, env: NodeJS.ProcessEnv) {
    super(kind, { rejection: Rejection, silentMs: SILENT_MS, db, clock: clock.now, session: 'kind', mode: 'shadow', env, supply: SUPPLY })
    this.subscribe([PROBE_SEEN])
  }

  protected candidates(): QueuedTask[] {
    return []
  }

  protected handle(lease: Lease): NodeStep {
    return { kind: 'done', taskKey: lease.taskKey }
  }
}

async function once(node: FakeNode | KindNode): Promise<void> {
  const controller = new AbortController()
  await node.run({ pause: async () => controller.abort(), signal: controller.signal })
}

function seen(db: DatabaseSync, clock: Clock, pr: number, type = PROBE_SEEN): number {
  appendEvent(db, { ts: clock.now().toISOString(), type, actor: 'netwatch', cardId: null, pr, head: null, dedupeKey: `${type}:${pr}:${clock.now().getTime()}`, payload: {}, legacy: false })
  clock.advance(1_000)
  return Number((db.prepare('SELECT max(id) AS id FROM events').get() as { id: number }).id)
}

function detections(db: DatabaseSync, via?: string): { key: string, via: string, event_id: number, outcome?: string }[] {
  return (db.prepare(`SELECT payload FROM events WHERE type = ? ORDER BY id`).all(NODE_DETECTED) as { payload: string }[])
    .map(row => JSON.parse(row.payload) as { key: string, via: string, event_id: number, outcome?: string })
    .filter(each => via === undefined || each.via === via)
}

function count(db: DatabaseSync, query: string, ...args: (string | number)[]): number {
  return Number((db.prepare(query).get(...args) as { n: number }).n)
}

function enqueued(db: DatabaseSync): number {
  return count(db, 'SELECT count(*) AS n FROM events WHERE type = ?', TASK_ENQUEUED)
}

function cursorOf(db: DatabaseSync): number | null {
  const row = db.prepare(`SELECT event_id FROM ${NODE_CURSORS} WHERE kind = 'merge'`).get() as { event_id: number } | undefined
  return row === undefined ? null : Number(row.event_id)
}

describe('a node', () => {
  it('a running bus node beats into the heartbeat table every tick, and its liveness reading comes from there', async () => {
    const db = newBus()
    const clock = new Clock()
    const node = new FakeNode(db, clock, 'shadow')
    const ticks: string[] = []
    const controller = new AbortController()
    await node.run({
      pause: async () => {
        ticks.push(clock.now().toISOString())
        clock.advance(TICK_MS)
        if (ticks.length === 3)
          controller.abort()
      },
      signal: controller.signal,
    })

    expect(db.prepare(`SELECT process, ts FROM ${HEARTBEATS} WHERE type = ?`).all(PROCESS_HEARTBEAT)).toEqual([{ process: 'bus:merge', ts: ticks.at(-1) }])
    expect(lastProcessBeatsOn(WINDOW_SESSION_BUS, db)).toEqual([{ process: 'bus:merge', ts: ticks.at(-1), completedPass: ticks.at(-2) }])
    expect(count(db, 'SELECT count(*) AS n FROM events WHERE type = ?', PROCESS_HEARTBEAT)).toBe(0)
  })

  it('every node heartbeat carries slots equal to slotsOf for its kind and env', async () => {
    for (const kind of NODE_KINDS) {
      for (const env of [{}, { [slotsVariable(kind)]: '5' }]) {
        const db = newBus()
        const clock = new Clock()
        await once(new KindNode(kind, db, clock, env))
        const beats = (db.prepare(`SELECT payload FROM ${HEARTBEATS} WHERE type = ?`).all(PROCESS_HEARTBEAT) as { payload: string }[]).map(beat => JSON.parse(beat.payload) as unknown)
        expect(beats).toEqual([{ process: `bus:${kind}`, queue: kind, slots: slotsOf(kind, env), completed_pass: clock.now().toISOString() }])
      }
    }
  })

  it('holds one subscription: a second subscribe throws, and a pattern is event types with at most a trailing *', () => {
    const node = new FakeNode(newBus(), new Clock(), 'shadow')
    const refusal = refusalOf(() => node.subscribe(['other']))
    expect(refusal).toBeInstanceOf(Error)
    expect((refusal as Error).constructor.name).toBe('SecondSubscription')
    for (const pattern of [['*'], ['ci.*.x'], ['']])
      expect(() => new FakeNode(newBus(), new Clock(), 'shadow', pattern)).toThrow(/trailing \*/)
  })

  it('starts its cursor at the last event on its first run, and an earlier event is not delivered', async () => {
    const db = newBus()
    const clock = new Clock()
    const node = new FakeNode(db, clock, 'shadow')
    const before = seen(db, clock, 970)
    node.found = [task(970)]
    await once(node)
    const started = Number((db.prepare('SELECT id FROM events WHERE type = ?').get(WORKER_STARTED) as { id: number }).id)

    expect(started).toBe(before + 1)
    expect(cursorOf(db)).toBe(started)
    expect(detections(db, 'event')).toEqual([])
    expect(detections(db, 'tick')).toEqual([{ key: keyOf(task(970)), via: 'tick', event_id: started }])
  })

  it('delivers an exact type and a trailing-* prefix, scoped by the event, and moves the cursor past the batch', async () => {
    const db = newBus()
    const clock = new Clock()
    const node = new FakeNode(db, clock, 'shadow')
    await once(node)
    node.found = [task(970), task(971)]
    const probe = seen(db, clock, 970)
    const ci = seen(db, clock, 971, 'ci.green')
    seen(db, clock, 970, 'other.type')
    await once(node)

    expect(detections(db, 'event')).toEqual([{ key: keyOf(task(970)), via: 'event', event_id: probe }, { key: keyOf(task(971)), via: 'event', event_id: ci }])
    expect(cursorOf(db)).toBe(Number((db.prepare(`SELECT max(id) AS id FROM events WHERE type != ?`).get(NODE_DETECTED) as { id: number }).id))
  })

  for (const mode of ['shadow', 'live'] as const) {
    it(`in ${mode} mode a failure after the record and before the cursor rolls back both, and the replay writes one record`, async () => {
      const db = newBus()
      const clock = new Clock()
      const node = new FakeNode(db, clock, mode)
      await once(node)
      const cursor = cursorOf(db)
      node.found = [task(970)]
      seen(db, clock, 970)
      db.exec(`CREATE TRIGGER fail_the_cursor BEFORE UPDATE ON ${NODE_CURSORS} BEGIN SELECT RAISE(ABORT, 'injected after the record and before the cursor'); END`)
      await expect(once(node)).rejects.toThrow('injected')

      expect(cursorOf(db)).toBe(cursor)
      expect(detections(db)).toEqual([])
      expect(enqueued(db)).toBe(0)

      db.exec('DROP TRIGGER fail_the_cursor')
      await once(node)
      expect(detections(db, 'event').map(each => each.outcome)).toEqual([mode === 'live' ? 'queued' : undefined])
      expect(enqueued(db)).toBe(mode === 'live' ? 1 : 0)
      expect(count(db, 'SELECT count(*) AS n FROM tasks')).toBe(mode === 'live' ? 1 : 0)
    })
  }

  it('i2: an event written while the node is stopped is caught up by the cursor, and a candidate no event names is found by the tick', async () => {
    const db = newBus()
    const clock = new Clock()
    const node = new FakeNode(db, clock, 'shadow')
    await once(node)
    const missed = seen(db, clock, 970)
    node.found = [task(970), task(972)]
    const restarted = new FakeNode(db, clock, 'shadow')
    restarted.found = node.found
    await once(restarted)

    expect(detections(db, 'event')).toEqual([{ key: keyOf(task(970)), via: 'event', event_id: missed }])
    expect(detections(db, 'tick').map(each => each.key)).toEqual([keyOf(task(970)), keyOf(task(972))])
  })

  it('i3: a cursor reset to 0 replays every event and writes no second detection and no second task', async () => {
    for (const mode of ['shadow', 'live'] as const) {
      const db = newBus()
      const clock = new Clock()
      const node = new FakeNode(db, clock, mode)
      await once(node)
      node.found = [task(970)]
      seen(db, clock, 970)
      await once(node)
      await once(node)
      const before = { detected: detections(db).length, enqueued: enqueued(db) }

      db.prepare(`UPDATE ${NODE_CURSORS} SET event_id = 0`).run()
      await once(node)
      await once(node)
      expect({ detected: detections(db).length, enqueued: enqueued(db) }, mode).toEqual(before)
    }
  })

  it('compares its candidates with the derived ones on one tick and records node.equivalence', async () => {
    const db = newBus()
    const clock = new Clock()
    const node = new FakeNode(db, clock, 'shadow')
    node.found = [task(970), task(971)]
    node.derived = [task(971), task(972)]
    await once(node)

    const payloads = (db.prepare('SELECT payload FROM events WHERE type = ?').all(NODE_EQUIVALENCE) as { payload: string }[]).map(row => JSON.parse(row.payload) as unknown)
    expect(payloads).toEqual([{ same: [keyOf(task(971))], only_node: [keyOf(task(970))], only_derive: [keyOf(task(972))], event_id: expect.any(Number) as unknown }])
  })

  it('the node.equivalence a real tick writes is what the shadow window counts, one-sided keys included', async () => {
    const db = newBus()
    const clock = new Clock()
    const done = task(980)
    const key = keyOf(done)
    queueTask(db, clock.now().toISOString(), done)
    appendEvent(db, { ts: clock.now().toISOString(), type: NODE_DETECTED, actor: 'worker:merge:s1', cardId: done.cardId, pr: done.pr ?? null, head: done.head ?? null, dedupeKey: `${NODE_DETECTED}:merge:${key}`, payload: { key, via: 'event', event_id: 1, outcome: 'queued' }, legacy: false })
    appendEvent(db, { ts: clock.now().toISOString(), type: COMPLETION_OF.merge, actor: 'worker:merge:s1', cardId: done.cardId, pr: done.pr ?? null, head: done.head ?? null, dedupeKey: `${COMPLETION_OF.merge}:${key}`, payload: {}, legacy: false })
    const node = new FakeNode(db, clock, 'shadow')
    node.found = [task(970)]
    node.derived = [task(972)]
    await once(node)

    const window = windowOf(windowCountsOf(db, WINDOW_SESSION_BUS), 'merge')
    expect(window.run.map(entry => entry.key)).toEqual([key])
    expect(window.ticks).toBe(1)
    expect(window.oneSided.map(({ only_node, only_derive }) => ({ only_node, only_derive }))).toEqual([{ only_node: [keyOf(task(970))], only_derive: [keyOf(task(972))] }])
  })

  it('node.detected and node.equivalence leave every projection as it was', async () => {
    const db = newBus()
    const clock = new Clock()
    appendEvent(db, { ts: clock.now().toISOString(), type: 'pr.observed', actor: 'netwatch', cardId: 1070, pr: 970, head: sha('a'), dedupeKey: 'pr.observed:970', payload: { pr: 970, head: sha('a'), state: 'open', base: 'main', ci: 'green', mergeable: 'clean', draft: false }, legacy: false })
    reduce(db, 'pending', busProjections())
    const before = projectionDump(db)
    const node = new FakeNode(db, clock, 'shadow')
    node.found = [task(970)]
    node.derived = []
    await once(node)
    expect(detections(db)).toHaveLength(1)
    expect(count(db, 'SELECT count(*) AS n FROM events WHERE type = ?', NODE_EQUIVALENCE)).toBe(1)

    reduce(db, 'pending', busProjections())
    expect(projectionDump(db)).toBe(before)
  })

  it('a deliver that hits database is locked is logged and retried, and the in-flight lease completes', async () => {
    const db = newBus()
    const clock = new Clock()
    appendEvent(db, { ts: clock.now().toISOString(), type: 'pr.observed', actor: 'netwatch', cardId: 1070, pr: 970, head: sha('a'), dedupeKey: 'pr.observed:970', payload: { pr: 970, head: sha('a'), state: 'open', base: 'main', ci: 'green', mergeable: 'clean', auto_merge: false, draft: false }, legacy: false })
    reduce(db, 'pending', busProjections())
    let release: () => void = () => {}
    const handled = new Promise<void>((resolve) => {
      release = resolve
    })
    let locked = false
    let probe = 0
    const delivered: number[] = []
    class LockedNode extends FakeNode {
      constructor() {
        super(db, clock, 'live')
        this.subscribe([PROBE_SEEN], (event) => {
          if (locked)
            throw new Error('database is locked')
          delivered.push(event.id)
          return { pr: event.pr ?? undefined }
        })
      }

      override subscribe(pattern: readonly string[], handler: Parameters<FakeNode['subscribe']>[1]): () => void {
        if (pattern.includes('ci.*'))
          return () => {}
        return super.subscribe(pattern, handler)
      }

      protected override async handle(lease: Lease): Promise<NodeStep> {
        await handled
        return super.handle(lease)
      }
    }
    const node = new LockedNode()
    node.found = [task(970)]
    const lines = vi.mocked(console.log)
    const controller = new AbortController()
    let pauses = 0
    const run = node.run({
      signal: controller.signal,
      pause: async () => {
        pauses += 1
        await new Promise(resolve => setImmediate(resolve))
        if (pauses === 1) {
          probe = seen(db, clock, 970)
          locked = true
        }
        else if (pauses === 2) {
          locked = false
          release()
        }
        else {
          controller.abort()
        }
      },
    })

    await expect(run).resolves.toBeUndefined()
    expect(lines.mock.calls.map(call => String(call[0])).filter(line => line.includes('database is locked'))).toEqual([
      '[bus:merge] the deliver hit database is locked; it is retried on the next turn, and the leases in flight keep running',
    ])
    expect(db.prepare(`SELECT state FROM tasks WHERE task_key = ?`).get(keyOf(task(970)))).toEqual({ state: 'completed' })
    expect(delivered).toEqual([probe])
    expect(cursorOf(db)).toBeGreaterThanOrEqual(probe)
  })

  it('a tick that hits database is locked is logged and runs again on the next turn, before TICK_MS has passed', async () => {
    const db = newBus()
    const clock = new Clock()
    let calls = 0
    class LockedTick extends FakeNode {
      protected override candidates(scope?: DetectionScope): QueuedTask[] {
        calls += 1
        if (calls === 1)
          throw new Error('database is locked')
        return super.candidates(scope)
      }
    }
    const node = new LockedTick(db, clock, 'shadow')
    node.found = [task(970)]
    const controller = new AbortController()
    let pauses = 0
    await node.run({
      signal: controller.signal,
      pause: async () => {
        pauses += 1
        if (pauses === 2)
          controller.abort()
      },
    })

    expect(vi.mocked(console.log).mock.calls.map(call => String(call[0])).filter(line => line.includes('database is locked'))).toEqual([
      '[bus:merge] the tick hit database is locked; it is retried on the next turn, and the leases in flight keep running',
    ])
    expect(detections(db, 'tick').map(each => each.key)).toEqual([keyOf(task(970))])
  })

  it('a take that hits database is locked is logged, and the leases taken before it still run to completion', async () => {
    const db = newBus()
    const clock = new Clock()
    let takes = 0
    class LockedTake extends FakeNode {
      protected override executes(): boolean {
        takes += 1
        if (takes === 2)
          throw new Error('database is locked')
        return true
      }
    }
    for (const pr of [970, 971])
      appendEvent(db, { ts: clock.now().toISOString(), type: 'pr.observed', actor: 'netwatch', cardId: pr + 100, pr, head: sha('a'), dedupeKey: `pr.observed:${pr}`, payload: { pr, head: sha('a'), state: 'open', base: 'main', ci: 'green', mergeable: 'clean', auto_merge: false, draft: false }, legacy: false })
    reduce(db, 'pending', busProjections())
    const node = new LockedTake(db, clock, 'live', [PROBE_SEEN], { [slotsVariable('merge')]: '2' })
    node.found = [task(970), task(971)]
    await once(node)

    expect(vi.mocked(console.log).mock.calls.map(call => String(call[0])).filter(line => line.includes('database is locked'))).toEqual([
      '[bus:merge] the take hit database is locked; it is retried on the next turn, and the leases in flight keep running',
    ])
    expect(count(db, `SELECT count(*) AS n FROM tasks WHERE state = 'completed'`)).toBe(1)
    expect(count(db, `SELECT count(*) AS n FROM tasks WHERE state = 'leased'`)).toBe(0)
  })

  it('an error other than database is locked escapes run', async () => {
    class Broken extends FakeNode {
      protected override candidates(): QueuedTask[] {
        throw new Error('disk I/O error')
      }
    }
    await expect(once(new Broken(newBus(), new Clock(), 'shadow'))).rejects.toThrow('disk I/O error')
    expect(vi.mocked(console.log).mock.calls.map(call => String(call[0])).filter(line => line.includes('database is locked'))).toEqual([])
  })

  it('a 403 with retry-after ends the task as wait and writes no task.failed', async () => {
    const db = newBus()
    const clock = new Clock()
    appendEvent(db, { ts: clock.now().toISOString(), type: 'pr.observed', actor: 'netwatch', cardId: 1070, pr: 970, head: sha('a'), dedupeKey: 'pr.observed:970', payload: { pr: 970, head: sha('a'), state: 'open', base: 'main', ci: 'green', mergeable: 'clean', auto_merge: false, draft: false }, legacy: false })
    reduce(db, 'pending', busProjections())
    class LimitedNode extends FakeNode {
      protected override handle(): NodeStep {
        throw new RateLimited(403, 120)
      }
    }
    const node = new LimitedNode(db, clock, 'live')
    node.found = [task(970)]
    await once(node)

    const key = keyOf(task(970))
    const released = (db.prepare('SELECT ts, payload FROM events WHERE type = ?').all(TASK_RELEASED) as { ts: string, payload: string }[]).map(row => ({ ts: row.ts, ...JSON.parse(row.payload) as Record<string, unknown> }))
    expect(released).toMatchObject([{ task_key: key, reason: 'GitHub answered 403; retry after 120 s', until: new Date(Date.parse(released[0]!.ts) + 120_000).toISOString() }])
    expect(count(db, 'SELECT count(*) AS n FROM events WHERE type = ?', TASK_FAILED)).toBe(0)
    expect(db.prepare('SELECT state, failures FROM tasks WHERE task_key = ?').get(key)).toEqual({ state: 'queued', failures: 0 })

    clock.advance(60_000)
    await once(node)
    expect(count(db, 'SELECT count(*) AS n FROM events WHERE type = ?', TASK_LEASED)).toBe(1)
  })

  it('a TaskMustWait from any port ends the task as wait for its retry-after', async () => {
    const db = newBus()
    const clock = new Clock()
    appendEvent(db, { ts: clock.now().toISOString(), type: 'pr.observed', actor: 'netwatch', cardId: 1071, pr: 971, head: sha('a'), dedupeKey: 'pr.observed:971', payload: { pr: 971, head: sha('a'), state: 'open', base: 'main', ci: 'green', mergeable: 'clean', auto_merge: false, draft: false }, legacy: false })
    reduce(db, 'pending', busProjections())
    class PortPause extends Error {
      readonly taskMustWait = true
      readonly retryAfterSeconds = 30
    }
    class WaitingNode extends FakeNode {
      protected override handle(): NodeStep {
        throw new PortPause('the port asks for a pause')
      }
    }
    const node = new WaitingNode(db, clock, 'live')
    node.found = [task(971)]
    await once(node)

    const key = keyOf(task(971))
    const released = (db.prepare('SELECT ts, payload FROM events WHERE type = ?').all(TASK_RELEASED) as { ts: string, payload: string }[]).map(row => ({ ts: row.ts, ...JSON.parse(row.payload) as Record<string, unknown> }))
    expect(released).toMatchObject([{ task_key: key, reason: 'the port asks for a pause', until: new Date(Date.parse(released[0]!.ts) + 30_000).toISOString() }])
    expect(count(db, 'SELECT count(*) AS n FROM events WHERE type = ?', TASK_FAILED)).toBe(0)
  })

  it('emit sets actor and ts only where the event leaves them out, and getState reads the cursor and the leases', async () => {
    const db = newBus()
    const clock = new Clock()
    const node = new FakeNode(db, clock, 'live')
    node.emit({ ts: null, type: 'probe.emitted', actor: null, cardId: null, pr: null, head: null, dedupeKey: 'probe.emitted:1', payload: {}, legacy: false })
    node.emit({ ts: '2026-01-01T00:00:00.000Z', type: 'probe.emitted', actor: 'policy', cardId: null, pr: null, head: null, dedupeKey: 'probe.emitted:2', payload: {}, legacy: false })
    expect(db.prepare(`SELECT actor, ts FROM events WHERE type = 'probe.emitted' ORDER BY id`).all()).toEqual([
      { actor: 'worker:merge:fake', ts: clock.now().toISOString() },
      { actor: 'policy', ts: '2026-01-01T00:00:00.000Z' },
    ])

    expect(node.getState()).toMatchObject({ kind: 'merge', actor: 'worker:merge:fake', mode: 'live', slots: 1, cursor: null, leased: [], lastStep: null, startedAt: null })
    await once(node)
    expect(node.getState()).toMatchObject({ cursor: cursorOf(db), lastStep: { kind: 'idle' }, startedAt: expect.any(String) as unknown })
  })
})
