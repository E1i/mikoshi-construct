import type { DatabaseSync } from 'node:sqlite'
import type { Lease } from '../../core/lease.js'
import type { NodeStep, Scope } from '../../core/node.js'
import type { QueuedTask } from '../../core/queue.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CHECK_MS, TICK_MS } from '../../core/cadence.js'
import { openBus } from '../../core/db.js'
import { eventsStampOf, readEventsStamp, writeEventsStamp } from '../../core/every.js'
import { Node } from '../../core/node.js'
import { nodeSupply } from '../../supervisor/composition.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'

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

class IdleNode extends Node<NodeStep> {
  constructor(db: DatabaseSync, clock: () => Date) {
    super('review', { silentMs: SILENT_MS, db, clock, session: 'idle', mode: 'live', env: {}, supply: nodeSupply() })
  }

  protected candidates(_scope?: Scope): QueuedTask[] {
    return []
  }

  protected handle(lease: Lease): NodeStep {
    return { kind: 'fenced', taskKey: lease.taskKey }
  }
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

  it('the events stamp beside the bus is the mark the node reads', () => {
    const bus = countedBus()
    const mark = readEventsStamp(bus.busPath)
    expect(mark()).toBeNull()
    writeEventsStamp(bus.busPath, 17)
    expect(mark()).toBe('17')
    expect(path.dirname(eventsStampOf(bus.busPath))).toBe(path.dirname(bus.busPath))
  })
})
