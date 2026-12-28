import type { DatabaseSync } from 'node:sqlite'
import type { NetWatch } from '../../ports/netwatch.js'
import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BuildCursor, FULL_BUILD_MS } from '../../cli/board-page/sections.js'
import { cursorReadsOf } from '../../cli/board-root.js'
import { appendEvent, BOARD_TIMER_PERIOD_MS, openBus, openWordedWait as openBusWait } from '../../core/db.js'
import { BUS_PULSE, PROCESS_HEARTBEAT, SESSION_HEARTBEAT } from '../../core/events/events.js'
import { readEventsStamp } from '../../core/every.js'
import { CHECK_MS, TICK_MS } from '../../core/session/cadence.js'
import { cardReadsOfTheBus } from '../../supervisor/composition.js'
import { REDUCER_PERIOD_MS } from '../../supervisor/reducer-loop.js'
import { BusTick, composeReducerPass, QUIET_REDUCED_MS } from '../../supervisor/run.js'
import { Clock } from '../bus/github-fake.js'

const IDLE_PASS_STATEMENTS = 1
const IDLE_SECONDS = 50
const STATEMENT_METHODS = new Set(['prepare', 'exec'])
const dirs: string[] = []
const opened: DatabaseSync[] = []

afterEach(() => {
  vi.restoreAllMocks()
  for (const db of opened.splice(0))
    db.close()
  for (const dir of dirs.splice(0))
    rmSync(dir, { recursive: true, force: true })
})

interface CountedBus {
  db: DatabaseSync
  real: DatabaseSync
  busPath: string
  home: string
  statements: () => number
}

function countedBus(): CountedBus {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'idle-run-sleeps-'))
  dirs.push(dir)
  const busPath = path.join(dir, 'bus', 'bus.db')
  const real = openBus(busPath)
  opened.push(real)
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
  return { db, real, busPath, home: path.join(dir, 'home'), statements: () => statements }
}

function serviceEvent(db: DatabaseSync, type: string, ms: number): void {
  appendEvent(db, { ts: new Date(ms).toISOString(), type, actor: 'worker:test:idle', cardId: null, pr: null, head: null, dedupeKey: `${type}:${ms}`, payload: {}, legacy: false })
}

describe('with no new event every steady loop of bus:run sleeps', () => {
  it(`the reducer thread runs ${IDLE_PASS_STATEMENTS} statement a pass, the head read, for ${IDLE_SECONDS} s with no new event`, () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const bus = countedBus()
    const clock = new Clock()
    const pass = composeReducerPass(bus.db, bus.busPath, clock.now, bus.home, process.cwd(), {}, () => {})
    pass.run()
    const changes = (): number => Number((bus.real.prepare('SELECT total_changes() AS n').get() as { n: number }).n)
    const [statementsBefore, changesBefore] = [bus.statements(), changes()]
    const passes = IDLE_SECONDS * 1000 / REDUCER_PERIOD_MS
    for (let each = 0; each < passes; each += 1) {
      clock.advance(REDUCER_PERIOD_MS)
      expect(pass.run()).toEqual({ applied: 0, rejected: 0 })
    }
    expect(IDLE_SECONDS * 1000).toBeLessThan(QUIET_REDUCED_MS)
    expect(bus.statements() - statementsBefore).toBeLessThanOrEqual(passes * IDLE_PASS_STATEMENTS)
    expect(changes()).toBe(changesBefore)
  })

  it('a new event wakes the reducer at once and moves the events stamp the nodes wake on', () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const bus = countedBus()
    const clock = new Clock()
    const pass = composeReducerPass(bus.db, bus.busPath, clock.now, bus.home, process.cwd(), {}, () => {})
    const mark = readEventsStamp(bus.busPath)
    pass.run()
    const first = mark()
    expect(first).not.toBeNull()
    clock.advance(REDUCER_PERIOD_MS)
    pass.run()
    expect(mark()).toBe(first)
    openBusWait(bus.real, cardReadsOfTheBus(bus.real).closedWaitIds(), clock.now().toISOString(), 'worker:test:idle', { need: 'command', text: 'folded', command: 'true' })
    clock.advance(REDUCER_PERIOD_MS)
    expect(pass.run().applied).toBeGreaterThan(0)
    expect(Number(mark())).toBeGreaterThan(Number(first))
  })

  it('the bus tick between two NetWatch ticks runs no step', () => {
    const bus = countedBus()
    const clock = new Clock()
    const idleWatch = { poll: () => null } as unknown as NetWatch
    const tick = new BusTick(bus.db, null, idleWatch, clock.now)
    const before = bus.statements()
    for (let each = 0; each < TICK_MS / CHECK_MS - 1; each += 1)
      expect(tick.run()).toBeNull()
    expect(bus.statements()).toBe(before)
  })

  it('the board thread with no viewer builds nothing on a minute of service events', () => {
    const bus = countedBus()
    const start = Date.parse('2026-11-28T12:00:00.000Z')
    const cursor = new BuildCursor(cursorReadsOf(bus.db), () => false)
    cursor.built(cursor.plan(start), start)
    for (let ms = BOARD_TIMER_PERIOD_MS; ms <= 2 * FULL_BUILD_MS; ms += BOARD_TIMER_PERIOD_MS) {
      for (const type of [SESSION_HEARTBEAT, PROCESS_HEARTBEAT, BUS_PULSE])
        serviceEvent(bus.real, type, start + ms - 1)
      const plan = cursor.plan(start + ms)
      expect(plan.kind, `at ${ms} ms`).toBe('none')
      cursor.built(plan, start + ms)
    }
  })
})
