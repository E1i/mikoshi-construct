import type { DatabaseSync } from 'node:sqlite'
import type { Lease } from '../../core/lease.js'
import type { NodeStep, Scope } from '../../core/node.js'
import type { QueuedTask } from '../../core/queue.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CHECK_MS, TICK_MS } from '../../core/cadence.js'
import { appendEvent, openBus } from '../../core/db.js'
import { PROCESS_HEARTBEAT } from '../../core/events.js'
import { Node, runNode, SWITCH_FLAG } from '../../core/node.js'
import { nodeSupply } from '../../supervisor/composition.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { composeReducerPass } from '../../supervisor/run.js'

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

async function productionTurns(turns: number, shownAt: number | null = null): Promise<number[]> {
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
    const exit = await runNode([SWITCH_FLAG], 'review', busPath, db => new IdleNode(counted(db, () => statements += 1), clock), {
      signal: controller.signal,
      codeSha: () => null,
      supply: nodeSupply(),
      pause: async (ms) => {
        statementsAt.push(statements)
        nowMs += ms
        append(bus, statementsAt.length === shownAt ? SHOWN : PROCESS_HEARTBEAT, nowMs, statementsAt.length)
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
    const statementsAt = await productionTurns(TURNS, shownAt)
    expect(statementsAt[shownAt - 1]! - statementsAt[FIRST_TURNS - 1]!).toBe(0)
    expect(statementsAt[shownAt]! - statementsAt[shownAt - 1]!).toBeGreaterThan(0)
    expect(statementsAt.at(-1)! - statementsAt[shownAt]!).toBe(0)
  })
})
