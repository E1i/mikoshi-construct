import type { ProcessTable } from '../../../ports/process-table.js'
import type { BgResult, DetachedLaunch } from '../../../supervisor/bg.js'
import type { BusSupervisor } from '../../../supervisor/supervisor-process.js'
import type { WorkerKeeper } from '../../../supervisor/worker-keeper.js'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { WORKER_STARTED } from '../../../core/events/events.js'
import { Rejection } from '../../../core/events/stored-event.js'
import { BUS_DB_VARIABLE, defaultBusPath } from '../../../core/layout/bus-path.js'
import { FACTORY_WORKERS } from '../../../core/layout/factory-paths.js'
import { GENERATION_VARIABLE, SWITCH_FLAG, UNHANDED } from '../../../ports/bus-process-flags.js'
import { handedIdentity, spawnedActor } from '../../../supervisor/bg.js'
import { installedGeneration, packageGeneration } from '../../../supervisor/package-generation.js'
import { generationEnv } from '../../../supervisor/recorded-worker.js'
import { gitCode } from '../../../supervisor/supervisor-process.js'
import { SUPERVISOR_LAUNCH } from '../../../supervisor/worker-keeper.js'
import { recordSpawned, startBusOn, superviseUntilReplacedOn } from '../bound-supervisor.js'
import { busOnFakeStore, fakeReviewLaunch, supervisorProcessBusOnFakeStore } from '../bus-fake.js'
import { eventsOf } from '../merge-bench.js'

const { openBus, recordWorkerIdentity } = busOnFakeStore(DatabaseSync, Rejection)
const SUPERVISOR_PROCESS_BUS = supervisorProcessBusOnFakeStore(DatabaseSync, Rejection, fakeReviewLaunch(FACTORY_WORKERS.review, SWITCH_FLAG), defaultBusPath)
const SPAWN_RECORDS = { openBus, recordWorkerIdentity }

const GENERATION = 'b'.repeat(40)
const PACKAGE_VERSION = '0.47.0-test.1'
const STARTED_PID = 4242
const STARTED_AT = 'Sat Nov 14 10:00:00 2026'
const roots: string[] = []
const dbs: DatabaseSync[] = []

const startedTable: ProcessTable = {
  snapshot: () => ({ readable: true, rows: [{ pid: STARTED_PID, ppid: 1, pgid: STARTED_PID, started: STARTED_AT, command: 'node bus' }] }),
  clientCwds: () => ({ kind: 'listed', cwds: [] }),
  cpuSample: () => '',
}

afterEach(() => {
  vi.unstubAllEnvs()
  for (const db of dbs.splice(0))
    db.close()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function unhandedBus(): { busDir: string, db: DatabaseSync } {
  const busDir = mkdtempSync(path.join(tmpdir(), 'k1a-handed-'))
  roots.push(busDir)
  const busPath = path.join(busDir, 'bus.db')
  const db = openBus(busPath)
  dbs.push(db)
  vi.stubEnv(BUS_DB_VARIABLE, busPath)
  vi.stubEnv(GENERATION_VARIABLE, UNHANDED)
  return { busDir, db }
}

function recordedStart(launch: DetachedLaunch, _busDir: string, env: NodeJS.ProcessEnv): BgResult {
  const recorded = recordSpawned(SPAWN_RECORDS, env, launch.script, handedIdentity(env), STARTED_PID, startedTable, Date.now)
  return recorded ? { stdout: [String(STARTED_PID)], stderr: [], exitCode: 0 } : { stdout: [], stderr: [`${launch.script} not recorded`], exitCode: 1 }
}

function supervisorRecords(db: DatabaseSync): Record<string, unknown>[] {
  return eventsOf(db, WORKER_STARTED).filter(record => String(record.worker).startsWith(spawnedActor(SUPERVISOR_LAUNCH.script, '')))
}

async function relaunchTakesItsStart(): Promise<boolean> {
  let taken = false
  try {
    await superviseUntilReplacedOn(SUPERVISOR_PROCESS_BUS, {
      supervisor: { step: async () => [], ownCodeBehind: GENERATION } as unknown as BusSupervisor,
      keeper: { step: () => [] } as unknown as WorkerKeeper,
      relaunch: { busDir: '', env: process.env, start: () => {
        taken = true
        return { stdout: [], stderr: [], exitCode: 1 }
      } },
      print: () => {},
      pause: async () => {
        throw new Error('one tick')
      },
    })
  }
  catch {}
  return taken
}

describe('k1a: the supervisor hands the generation to what it starts itself', () => {
  it('the supervisor restart of itself starts with a real generation', async () => {
    const { busDir, db } = unhandedBus()
    const printed: string[] = []
    await superviseUntilReplacedOn(SUPERVISOR_PROCESS_BUS, {
      supervisor: { step: async () => [], ownCodeBehind: GENERATION } as unknown as BusSupervisor,
      keeper: { step: () => [] } as unknown as WorkerKeeper,
      relaunch: { busDir, env: process.env, start: recordedStart },
      print: line => printed.push(line),
      pause: async () => {
        throw new Error(printed.join('\n'))
      },
    })
    expect(supervisorRecords(db)).toEqual([expect.objectContaining({ pid: STARTED_PID, generation: GENERATION })])
  })

  it('bus:bg starts with a real generation', async () => {
    expect(await relaunchTakesItsStart(), 'a build whose startBus takes no start would spawn real bus processes here').toBe(true)
    const { busDir, db } = unhandedBus()
    const result = await startBusOn(SUPERVISOR_PROCESS_BUS, busDir, () => [], undefined, recordedStart, startedTable, process.env)
    expect(result.exitCode, [...result.stdout, ...result.stderr].join('\n')).toBe(0)
    expect(supervisorRecords(db)).toEqual([expect.objectContaining({ pid: STARTED_PID, generation: gitCode(process.cwd()).head() })])
    expect(eventsOf(db, WORKER_STARTED).map(record => record.generation)).not.toContain(UNHANDED)
  })
})

describe('the generation of a factory installed as a package is the package version', () => {
  function installedRoot(manifest: Record<string, unknown>): string {
    const root = mkdtempSync(path.join(tmpdir(), 'k1a-package-'))
    roots.push(root)
    writeFileSync(path.join(root, 'package.json'), JSON.stringify(manifest))
    return root
  }

  it('bus:bg hands the package version to every process it starts, not the HEAD of the repository it runs in', async () => {
    const { busDir, db } = unhandedBus()
    const result = await startBusOn(SUPERVISOR_PROCESS_BUS, busDir, () => [], packageGeneration(installedRoot({ version: PACKAGE_VERSION })), recordedStart, startedTable, process.env)
    expect(result.exitCode, [...result.stdout, ...result.stderr].join('\n')).toBe(0)
    expect(new Set(eventsOf(db, WORKER_STARTED).map(record => record.generation))).toEqual(new Set([PACKAGE_VERSION]))
  })

  it('the supervisor restart of itself hands the package version, not the sha it restarts for', async () => {
    const { busDir, db } = unhandedBus()
    await superviseUntilReplacedOn(SUPERVISOR_PROCESS_BUS, {
      supervisor: { step: async () => [], ownCodeBehind: GENERATION } as unknown as BusSupervisor,
      keeper: { step: () => [] } as unknown as WorkerKeeper,
      relaunch: { busDir, env: process.env, start: recordedStart, generation: installedGeneration(installedRoot({ version: PACKAGE_VERSION })) },
      print: () => {},
      pause: async () => {
        throw new Error('one tick')
      },
    })
    expect(supervisorRecords(db)).toEqual([expect.objectContaining({ pid: STARTED_PID, generation: PACKAGE_VERSION })])
  })

  it('a package.json without a version hands unhanded, and the checkout has no package generation', () => {
    expect(generationEnv(packageGeneration(installedRoot({})), {})[GENERATION_VARIABLE]).toBe(UNHANDED)
    expect(installedGeneration(null)).toBeNull()
  })
})
