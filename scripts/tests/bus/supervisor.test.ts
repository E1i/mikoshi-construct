import type { BgResult, DetachedLaunch, ProcessList, RunningProcess } from '../../supervisor/bg.js'
import type { BusCode } from '../../supervisor/supervisor-process.js'
import { mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { Rejection } from '../../core/events/stored-event.js'
import { busDirOf } from '../../core/layout/bus-path.js'
import { FACTORY_WORKERS } from '../../core/layout/factory-paths.js'
import { sessionBeatsAt } from '../../core/repositories/session-beat-repository.js'
import { importClosure } from '../../core/session/import-closure.js'
import { SWITCH_FLAG } from '../../ports/bus-process-flags.js'
import { alive as answersSignal, BUS_FLAG, launchName, RUN_SCRIPT } from '../../supervisor/bg.js'
import { SILENT_MS } from '../../supervisor/liveness-sites.js'
import { holdRunLockOn, lockBreakerOf, RUN_LOCK } from '../../supervisor/run-process.js'
import { BusSupervisor, entryOf, gitCode, LOCAL_MAIN_REF } from '../../supervisor/supervisor-process.js'
import { SUPERVISOR_LAUNCH } from '../../supervisor/worker-keeper.js'
import { busLaunches, workerLaunches } from '../../supervisor/workers.js'
import { recordProcessHeartbeatOn } from './bound-supervisor.js'
import { busOnFakeStore, eventsStampOnFakeStore, fakeReviewLaunch, heartbeatBusOnFakeStore, runLockBusOnFakeStore } from './bus-fake.js'

const { openBus } = busOnFakeStore(DatabaseSync, Rejection)
const RUN_BUS = runLockBusOnFakeStore(DatabaseSync, Rejection, eventsStampOnFakeStore(Rejection, { read: () => null, write: () => {} }), { dirOf: busDirOf, answersSignal, sessionBeatsAt })
const reviewLaunch = (preflight: () => string[]): DetachedLaunch => fakeReviewLaunch(FACTORY_WORKERS.review, SWITCH_FLAG, preflight)

function holdRunLock(busPath: string, processes: ProcessList, self: number = process.pid, nowMs: number = Date.now()): BgResult {
  return holdRunLockOn(RUN_BUS, busPath, processes, self, nowMs)
}

const OLD_MAIN = 'a'.repeat(40)
const NEW_MAIN = 'b'.repeat(40)
const SHARED_FILE = 'scripts/core/db.ts'

describe('the supervisor follows the local main ref', () => {
  it('a moved local main ref restarts the bus with no GitHub call', async () => {
    let checkout = OLD_MAIN
    const review = reviewLaunch(() => [])
    let alive: RunningProcess[] = [{ pid: 600, args: `node pnpm.cjs --silent ${launchName(review)}` }]
    const started: string[] = []
    const stopped: number[] = []
    const mainAdvancedReads: number[] = []
    const code: BusCode = {
      head: () => checkout,
      holds: sha => sha === checkout,
      pull: () => {
        throw new Error('the checkout already holds the local main; no pull is needed')
      },
      changedSince: sha => sha === checkout ? [] : [SHARED_FILE],
      runs: () => new Set([SHARED_FILE]),
      localMain: () => checkout,
    }
    const supervisor = new BusSupervisor({
      known: [review],
      wanted: () => [review],
      start: (launch: DetachedLaunch): BgResult => {
        started.push(launchName(launch))
        alive = [...alive, { pid: 700, args: `node pnpm.cjs --silent ${launchName(launch)}` }]
        return { stdout: [], stderr: [], exitCode: 0 }
      },
      stop: async (instance) => {
        stopped.push(instance.pid)
        alive = alive.filter(candidate => candidate.pid !== instance.pid)
      },
      processes: () => alive,
      mainSince: (afterId) => {
        mainAdvancedReads.push(afterId)
        return []
      },
      code,
      journal: () => {},
      now: () => 0,
    }, 0)

    expect(await supervisor.step()).toEqual([])
    expect(supervisor.ownCodeBehind).toBeNull()

    checkout = NEW_MAIN
    const lines = await supervisor.step()

    expect(lines.join('\n')).toContain(`the local ${LOCAL_MAIN_REF} moved to ${NEW_MAIN} with no main.advanced on the bus`)
    expect(lines.join('\n')).toContain(`restarting every running bus process on ${NEW_MAIN}`)
    expect(stopped).toEqual([600])
    expect(started).toEqual([launchName(review)])
    expect(supervisor.ownCodeBehind).toBe(NEW_MAIN)
    expect(mainAdvancedReads).toEqual([0, 0])

    expect(await supervisor.step()).toEqual([])
    expect(started).toEqual([launchName(review)])
  })

  it('a local main ref that cannot be read leaves the supervisor on main.advanced alone', async () => {
    const review = reviewLaunch(() => [])
    const supervisor = new BusSupervisor({
      known: [review],
      wanted: () => [review],
      start: () => ({ stdout: [], stderr: [], exitCode: 0 }),
      stop: async () => {},
      processes: () => [],
      mainSince: () => [],
      code: { head: () => OLD_MAIN, holds: () => true, pull: () => {}, changedSince: () => [SHARED_FILE], runs: () => new Set([SHARED_FILE]), localMain: () => null },
      journal: () => {},
      now: () => 0,
    }, 0)

    expect(await supervisor.step()).toEqual([])
    expect(supervisor.ownCodeBehind).toBeNull()
  })
})

describe('one bus:run serves one bus', () => {
  const roots: string[] = []
  afterEach(() => {
    for (const root of roots.splice(0))
      rmSync(root, { recursive: true, force: true })
  })

  function busPathIn(prefix: string): string {
    const root = realpathSync(mkdtempSync(path.join(tmpdir(), prefix)))
    roots.push(root)
    return path.join(root, 'bus.db')
  }

  it('a second run.js on one bus exits non-zero with a message while the first holds its lock', () => {
    const busPath = busPathIn('bus-run-lock-')
    const lock = path.join(busDirOf(busPath), RUN_LOCK)
    const first = 4300
    const runJsOn = (bus: string) => ({ pid: first, args: `node /x/dist/scripts/supervisor/run.js ${BUS_FLAG} ${bus}`, bus })

    expect(holdRunLock(busPath, () => [], first).exitCode).toBe(0)
    expect(readFileSync(lock, 'utf8').trim()).toBe(String(first))

    const second = holdRunLock(busPath, () => [runJsOn(busPath)])
    expect(second.exitCode).toBe(1)
    expect(second.stderr.join('\n')).toContain(`pid ${first}`)
    expect(second.stderr.join('\n')).toContain(lock)

    const otherBus = busPathIn('bus-run-other-')
    expect(holdRunLock(otherBus, () => [runJsOn(busPath)]).exitCode).toBe(0)
    expect(holdRunLock(busPath, () => [runJsOn(otherBus)]).exitCode).toBe(0)
    expect(readFileSync(lock, 'utf8').trim()).toBe(String(process.pid))
  })

  it('a stale run lock another run.js replaced first stays with that run.js', () => {
    const busPath = busPathIn('bus-run-stale-')
    const lock = path.join(busDirOf(busPath), RUN_LOCK)
    const dead = 4301
    const faster = 4302
    expect(holdRunLock(busPath, () => [], dead).exitCode).toBe(0)
    let listings = 0
    const fasterReplacesTheStaleLock = () => {
      listings += 1
      if (listings > 1)
        return [{ pid: faster, args: `node /x/dist/scripts/supervisor/run.js ${BUS_FLAG} ${busPath}`, bus: busPath }]
      rmSync(lock)
      writeFileSync(lock, `${faster}\n`)
      return []
    }

    const slower = holdRunLock(busPath, fasterReplacesTheStaleLock, 4303)

    expect(slower.exitCode).toBe(1)
    expect(slower.stderr.join('\n')).toContain(`pid ${faster}`)
    expect(readFileSync(lock, 'utf8').trim()).toBe(String(faster))
    expect(readdirSync(busDirOf(busPath))).toEqual([RUN_LOCK])
  })

  it('a stale run lock another run.js is already removing is left to it', () => {
    const busPath = busPathIn('bus-run-breaker-')
    const lock = path.join(busDirOf(busPath), RUN_LOCK)
    const dead = 4304
    expect(holdRunLock(busPath, () => [], dead).exitCode).toBe(0)
    writeFileSync(lockBreakerOf(lock), '4305\n')

    const second = holdRunLock(busPath, () => [], 4306)

    expect(second.exitCode).toBe(1)
    expect(second.stderr.join('\n')).toContain(lockBreakerOf(lock))
    expect(readFileSync(lock, 'utf8').trim()).toBe(String(dead))
  })

  it('with the process table unreadable a run lock is held while bus:run beats', () => {
    const busPath = busPathIn('bus-run-no-ps-')
    const lock = path.join(busDirOf(busPath), RUN_LOCK)
    const unreadable = (): never => {
      throw new Error('spawnSync ps EPERM')
    }
    const nowMs = Date.parse('2026-11-08T12:00:00.000Z')
    const db = openBus(busPath)
    recordProcessHeartbeatOn(heartbeatBusOnFakeStore(DatabaseSync, Rejection), db, new Date(nowMs - SILENT_MS + 1000).toISOString(), RUN_SCRIPT)
    db.close()
    expect(holdRunLock(busPath, () => [], 4401).exitCode).toBe(0)

    const refused = holdRunLock(busPath, unreadable, process.pid, nowMs)
    expect(refused.exitCode).toBe(1)
    expect(refused.stderr.join('\n')).toContain('spawnSync ps EPERM')
    expect(readFileSync(lock, 'utf8').trim()).toBe('4401')
  })
})

describe('the code a bus process runs', () => {
  const repoRoot = path.join(import.meta.dirname, '..', '..', '..')
  const code = gitCode(repoRoot)
  const runsOf = (launch: DetachedLaunch): ReadonlySet<string> => code.runs(entryOf(launch)!)

  it('every launch the supervisor knows, and the supervisor itself, names an entry its checkout holds', () => {
    for (const launch of [...busLaunches(reviewLaunch(() => [])), SUPERVISOR_LAUNCH])
      expect(runsOf(launch).has(entryOf(launch)!)).toBe(true)
  })

  it('the shared bus code is in the code of every node, and one node\'s worker is not in another\'s', () => {
    const { answer, close } = workerLaunches(reviewLaunch(() => []))
    for (const launch of [...busLaunches(reviewLaunch(() => [])), SUPERVISOR_LAUNCH]) {
      for (const shared of ['scripts/core/db.ts', 'scripts/core/node.ts', 'scripts/core/lease.ts', 'scripts/core/queue.ts', 'scripts/core/reducer.ts'])
        expect(runsOf(launch)).toContain(shared)
    }
    for (const launch of Object.values(workerLaunches(reviewLaunch(() => []))))
      expect(runsOf(launch)).toContain('scripts/core/node.ts')
    expect(runsOf(close)).not.toContain(entryOf(answer))
    expect(runsOf(answer)).not.toContain(entryOf(close))
  })

  it('an import closure follows import, export-from and side-effect imports across lines and directories', () => {
    const files: Record<string, string> = {
      'a/entry.ts': `import type { T } from './types.js'\nimport {\n  b,\n} from './b.js'\nexport * from '../c/c.js'\nimport './side.js'\nimport fs from 'node:fs'\n`,
      'a/types.ts': '',
      'a/b.ts': `export const b = 'from here'\n`,
      'c/c.ts': `import data from './data.json'\n`,
      'c/data.json': '{}',
      'a/side.ts': '',
      'a/unreached.ts': '',
    }
    expect([...importClosure('a/entry.ts', file => files[file] ?? null)].sort()).toEqual(['a/b.ts', 'a/entry.ts', 'a/side.ts', 'a/types.ts', 'c/c.ts', 'c/data.json'])
  })
})
