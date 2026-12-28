import type { DetectionScope, Lease, NodeStep, QueuedTask } from '../bus/bus-fake.js'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Rejection } from '../../core/events/stored-event.js'
import { eventsWakerOf } from '../../core/repositories/bus-run-repository.js'
import { CHECK_MS, TICK_MS } from '../../core/session/cadence.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { eventsNotifier } from '../../supervisor/reducer-loop.js'
import { busOnFakeStore, eventsStampOnFakeStore, NodeOnFakeStore, nodeSupplyOnFakeStore, runNodeOnFakeStore } from '../bus/bus-fake.js'
import { cardTransitionsOnTheFake } from '../bus/merge-bench.js'

const { openBus } = busOnFakeStore(DatabaseSync, Rejection)
const SUPPLY = nodeSupplyOnFakeStore(cardTransitionsOnTheFake())
const STAMP = eventsStampOnFakeStore(Rejection, { read: file => existsSync(file) ? readFileSync(file, 'utf8') : null, write: writeFileSync })

const START = Date.parse('2026-11-28T12:00:00.000Z')
const QUIET_SECONDS = 50
const QUIET_TURNS = QUIET_SECONDS * 1000 / CHECK_MS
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

interface CountedBus {
  db: DatabaseSync
  busPath: string
  statements: () => number
}

function countedBus(): CountedBus {
  const root = mkdtempSync(path.join(tmpdir(), 'idle-node-reads-nothing-'))
  roots.push(root)
  const busPath = path.join(root, 'bus.db')
  const real = openBus(busPath)
  let statements = 0
  const db = new Proxy(real, {
    get(target, property) {
      const value = Reflect.get(target, property, target) as unknown
      if (typeof value !== 'function')
        return value
      return (...args: unknown[]) => {
        if (typeof property === 'string' && STATEMENT_METHODS.has(property))
          statements += 1
        return (value as (...given: unknown[]) => unknown).apply(target, args)
      }
    },
  })
  return { db, busPath, statements: () => statements }
}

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

type EventsMark = NonNullable<Parameters<IdleNode['run']>[0]['eventsMark']>

class MarkHoldingNode extends IdleNode {
  mark: EventsMark | undefined

  override async run(ctx: Parameters<IdleNode['run']>[0]): Promise<void> {
    this.mark = ctx.eventsMark
  }
}

async function markHandedToTheNodeOf(busPath: string): Promise<EventsMark> {
  const nodes: MarkHoldingNode[] = []
  const started = await runNodeOnFakeStore(openBus, STAMP, busPath, (db) => {
    nodes.push(new MarkHoldingNode(db, () => new Date(START)))
    return nodes[0]!
  }, { pause: async () => {} })
  expect(started).toBe(0)
  expect(nodes[0]?.mark).toBeTypeOf('function')
  return nodes[0]!.mark!
}

function filesNaming(dir: string, through: number): string[] {
  return readdirSync(dir).filter(file => !file.startsWith('bus.db') && readFileSync(path.join(dir, file), 'utf8').trim() === String(through))
}

interface Turns {
  statementsAt: number[]
  elapsedMs: number
}

async function idleTurns(bus: CountedBus, turns: number, markAt: (turn: number) => string | null): Promise<Turns> {
  let nowMs = START
  const statementsAt: number[] = []
  const controller = new AbortController()
  const node = new IdleNode(bus.db, () => new Date(nowMs))
  await node.run({
    signal: controller.signal,
    eventsMark: () => markAt(statementsAt.length),
    pause: async (ms) => {
      statementsAt.push(bus.statements())
      nowMs += ms
      if (statementsAt.length > turns)
        controller.abort()
    },
  })
  return { statementsAt, elapsedMs: nowMs - START }
}

describe('an idle node wakes on new events, not by reading the bus', () => {
  it(`with no new event it runs no statement on the bus for ${QUIET_SECONDS} s after its first pass`, async () => {
    const bus = countedBus()
    const { statementsAt, elapsedMs } = await idleTurns(bus, QUIET_TURNS, () => '41')
    expect(elapsedMs).toBeLessThan(TICK_MS)
    expect(statementsAt[0]).toBeGreaterThan(0)
    expect(statementsAt.at(-1)! - statementsAt[0]!).toBe(0)
  })

  it('a new event mark makes the next turn a full pass', async () => {
    const bus = countedBus()
    const { statementsAt } = await idleTurns(bus, QUIET_TURNS, turn => turn < 3 ? '41' : '42')
    expect(statementsAt[2]! - statementsAt[0]!).toBe(0)
    expect(statementsAt[3]! - statementsAt[2]!).toBeGreaterThan(0)
    expect(statementsAt.at(-1)! - statementsAt[3]!).toBe(0)
  })

  it('with no mark to read, every turn reads the bus as before', async () => {
    const bus = countedBus()
    const { statementsAt } = await idleTurns(bus, 3, () => null)
    expect(statementsAt[1]! - statementsAt[0]!).toBeGreaterThan(0)
    expect(statementsAt[2]! - statementsAt[1]!).toBeGreaterThan(0)
  })

  it('the minute tick still runs a full pass on an unchanged mark', async () => {
    const bus = countedBus()
    const turns = TICK_MS / CHECK_MS + 1
    const { statementsAt } = await idleTurns(bus, turns, () => '41')
    expect(statementsAt[turns - 2]! - statementsAt[0]!).toBe(0)
    expect(statementsAt[turns - 1]! - statementsAt[turns - 2]!).toBeGreaterThan(0)
  })

  it('the events stamp beside the bus is the mark the node reads', async () => {
    const bus = countedBus()
    const mark = await markHandedToTheNodeOf(bus.busPath)
    expect(mark()).toBeNull()
    const refused: string[] = []
    eventsNotifier(eventsWakerOf(bus.db, STAMP), bus.busPath, line => refused.push(line))(17)
    expect(refused).toEqual([])
    expect(mark()).toBe('17')
    expect(filesNaming(path.dirname(bus.busPath), 17)).toHaveLength(1)
  })
})
