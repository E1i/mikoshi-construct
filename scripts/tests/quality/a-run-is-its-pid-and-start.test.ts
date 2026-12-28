import type { BudgetDeps, ProcessStarts } from '../../quality/lock.js'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SAME_START_MS } from '../../core/ports/process-listing.js'
import { MACHINE_DIR_VARIABLE, MACHINE_LIMIT_FILE } from '../../core/quality/machine-sessions.js'
import { grantedWorkers, joinSession, LOCK_DIR_VARIABLE, runGrant, sessionWorkers, startsIn } from '../../quality/lock.js'

const CORES = 16
const OWN = 100
const RUN = 101
const START_MS = Date.parse('2026-12-26T10:00:00.000Z')
const HOUR_MS = 60 * 60_000

const dirs: string[] = []

afterEach(() => {
  vi.unstubAllEnvs()
  for (const dir of dirs.splice(0))
    rmSync(dir, { recursive: true, force: true })
})

function at(ms: number): string {
  return new Date(ms).toISOString()
}

function queue(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'pid-and-start-'))
  dirs.push(dir)
  mkdirSync(path.join(dir, 'sessions'))
  return dir
}

function stored(dir: string, pid: number, over: { started?: string, writtenMs?: number } = {}): string {
  const file = path.join(dir, 'sessions', `run-${pid}.json`)
  const { started, writtenMs } = over
  writeFileSync(file, JSON.stringify({ tree: `/tree/${pid}`, pid, workers: 5, ...(started === undefined ? {} : { started }) }))
  if (writtenMs !== undefined)
    utimesSync(file, writtenMs / 1000, writtenMs / 1000)
  return file
}

function running(...starts: [number, string | null][]): ProcessStarts {
  return new Map(starts)
}

function budget(dir: string, over: Partial<BudgetDeps> = {}): BudgetDeps {
  return { dir, tree: '/tree/own', pid: OWN, cores: CORES, sessionLimit: 1, started: at(START_MS), isAlive: () => true, ...over }
}

describe('a quality run is its process number and its start time', () => {
  it('a session file whose number now belongs to another process does not count and is removed', () => {
    const dir = queue()
    const reused = stored(dir, RUN, { started: at(START_MS - HOUR_MS) })
    const live = stored(dir, 102, { started: at(START_MS) })
    const starts = running([RUN, at(START_MS)], [102, at(START_MS + SAME_START_MS - 1)])
    expect(grantedWorkers([dir], starts)).toBe(5)
    expect(runGrant(budget(dir, { startsNow: () => starts }))).toBe(Math.floor((CORES - 1) / 2))
    expect([existsSync(reused), existsSync(live)]).toEqual([false, true])
  })

  it('a run with workers fixed by the machine removes the dead session files and keeps its grant', () => {
    const dir = queue()
    const gone = stored(dir, RUN)
    const reused = stored(dir, 102, { started: at(START_MS - HOUR_MS) })
    const fixed = budget(dir, { workers: 4, isAlive: pid => pid !== RUN, startsNow: () => running([102, at(START_MS)]) })
    expect(joinSession(fixed)).toBe(4)
    expect([existsSync(gone), existsSync(reused)]).toEqual([false, false])
    expect(readdirSync(path.join(dir, 'sessions'))).toHaveLength(1)
  })

  it('a session file without a start time is dead only when it is older than the process with its number', () => {
    const dir = queue()
    const older = stored(dir, RUN, { writtenMs: START_MS - HOUR_MS })
    const inFlight = stored(dir, 102, { writtenMs: START_MS + HOUR_MS })
    const starts = running([RUN, at(START_MS)], [102, at(START_MS)])
    expect(grantedWorkers([dir], starts)).toBe(5)
    runGrant(budget(dir, { startsNow: () => starts }))
    expect([existsSync(older), existsSync(inFlight)]).toEqual([false, true])
  })

  it('without a start time to compare the number alone decides, and a failed reading changes no grant', () => {
    const readings: (() => ProcessStarts | null)[] = [
      () => startsIn({ readable: false, reason: 'ps refused' }),
      () => running(),
      () => running([RUN, null]),
      () => {
        throw new Error('ps refused')
      },
    ]
    for (const startsNow of readings) {
      const dir = queue()
      const file = stored(dir, RUN, { started: at(START_MS - HOUR_MS) })
      expect(joinSession(budget(dir, { workers: 4, startsNow }))).toBe(4)
      expect(existsSync(file)).toBe(true)
    }
  })

  it('the process table is read once for all files, and only when the number of another run is alive', () => {
    const dir = queue()
    const startsNow = vi.fn(() => running([102, at(START_MS)], [103, at(START_MS)]))
    stored(dir, RUN)
    joinSession(budget(dir, { isAlive: pid => pid === OWN, startsNow }))
    expect(startsNow).not.toHaveBeenCalled()
    stored(dir, 102, { started: at(START_MS) })
    stored(dir, 103, { started: at(START_MS) })
    runGrant(budget(dir, { startsNow }))
    expect(startsNow).toHaveBeenCalledTimes(1)
  })

  it('a run of this machine records the start of its own process', () => {
    const dir = queue()
    vi.stubEnv(LOCK_DIR_VARIABLE, dir)
    vi.stubEnv(MACHINE_DIR_VARIABLE, dir)
    writeFileSync(path.join(dir, MACHINE_LIMIT_FILE), JSON.stringify({ workers: 2 }))
    expect(sessionWorkers('/tree/own')).toBe(2)
    const [name] = readdirSync(path.join(dir, 'sessions'))
    const record = JSON.parse(readFileSync(path.join(dir, 'sessions', name!), 'utf8')) as { pid: number, started: string }
    expect(record.pid).toBe(process.pid)
    expect(Math.abs(Date.parse(record.started) - (Date.now() - process.uptime() * 1000))).toBeLessThan(SAME_START_MS)
  })
})
