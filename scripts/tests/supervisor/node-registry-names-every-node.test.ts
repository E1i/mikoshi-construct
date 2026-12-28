import type { ProcessTable } from '../../ports/process-table.js'
import type { DetachedLaunch, Starter } from '../../supervisor/bg.js'
import type { ProcessSignals, RecordedNode } from '../../supervisor/bus-heal.js'
import type { BusSupervisor } from '../../supervisor/supervisor-process.js'
import type { WorkerKeeper } from '../../supervisor/worker-keeper.js'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Rejection } from '../../core/events/stored-event.js'
import { BUS_DB_VARIABLE, BUS_FILE, busDirOf, defaultBusPath } from '../../core/layout/bus-path.js'
import { FACTORY_WORKERS } from '../../core/layout/factory-paths.js'
import { SWITCH_FLAG } from '../../ports/bus-process-flags.js'
import { InMemoryPrograms } from '../../ports/child-process.js'
import { BUS_RUN_LAUNCH } from '../../supervisor/bg.js'
import { NODES_RECORD, RecordedNodes, registeredStart } from '../../supervisor/bus-heal.js'
import { startReviewWorkerByHandOn } from '../../supervisor/review-bg-process.js'
import { SUPERVISOR_LAUNCH } from '../../supervisor/worker-keeper.js'
import { switchWorker } from '../../supervisor/workers.js'
import { reviewBgBusOf, startBusOn, superviseUntilReplacedOn } from '../bus/bound-supervisor.js'
import { busOnFakeStore, fakeReviewLaunch, leaseHoldersOnFakeStore, REVIEW_INSTANCE_FILE, supervisorProcessBusOnFakeStore } from '../bus/bus-fake.js'

const { openBus } = busOnFakeStore(DatabaseSync, Rejection)
const PROCESS_BUS = supervisorProcessBusOnFakeStore(DatabaseSync, Rejection, fakeReviewLaunch(FACTORY_WORKERS.review, SWITCH_FLAG), defaultBusPath)
const FIRST_PID = 4_000_001
const NO_PROCESSES: ProcessTable = {
  snapshot: () => ({ readable: true, rows: [] }),
  clientCwds: () => ({ kind: 'listed', cwds: [] }),
  cpuSample: () => '',
}

let root = ''
let busDir = ''
let busPath = ''

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'node-registry-'))
  busPath = path.join(root, BUS_FILE)
  busDir = busDirOf(busPath)
  mkdirSync(busDir, { recursive: true })
  openBus(busPath).close()
  vi.stubEnv(BUS_DB_VARIABLE, busPath)
})

afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(root, { recursive: true, force: true })
})

function startsFrom(firstPid: number, before: readonly string[] = []): { start: Starter, pids: Map<string, number> } {
  const pids = new Map<string, number>()
  return {
    pids,
    start: (launch) => {
      const pid = firstPid + pids.size
      pids.set(launch.script, pid)
      return { stdout: [...before, String(pid), `started ${launch.script}`], stderr: [], exitCode: 0 }
    },
  }
}

function registry(): RecordedNode[] {
  return JSON.parse(readFileSync(path.join(busDir, NODES_RECORD), 'utf8')) as RecordedNode[]
}

function entry(script: string, pid: number): RecordedNode {
  return { script, pid, bus: path.resolve(busPath) }
}

function register(launch: DetachedLaunch, start: Starter): void {
  registeredStart(busPath, start)(launch, busDir, process.env, () => [])
}

describe('the node registry names every node, whoever starts it', () => {
  it('a node started by startBus is in the node registry with its pid', async () => {
    switchWorker(busDir, 'launch', true)
    const { start, pids } = startsFrom(FIRST_PID)

    const result = await startBusOn(PROCESS_BUS, busDir, () => [], undefined, start, NO_PROCESSES, process.env)

    expect(result.exitCode, [...result.stdout, ...result.stderr].join('\n')).toBe(0)
    expect([...pids.keys()]).toEqual(expect.arrayContaining(['bus:run', 'bus:launch', 'bus:bg']))
    expect(registry()).toEqual([...pids].map(([script, pid]) => entry(script, pid)))
  })

  it('the supervisor that replaces itself is in the node registry with the new pid', async () => {
    register(SUPERVISOR_LAUNCH, startsFrom(FIRST_PID).start)
    const replacement = FIRST_PID + 100

    await superviseUntilReplacedOn(PROCESS_BUS, {
      supervisor: { step: async () => [], ownCodeBehind: 'sha' } as unknown as BusSupervisor,
      keeper: { step: () => [] } as unknown as WorkerKeeper,
      relaunch: { busDir, env: process.env, start: startsFrom(replacement).start },
      print: () => {},
      pause: async () => {
        throw new Error('the supervisor was not replaced')
      },
    })

    expect(registry()).toEqual([entry(SUPERVISOR_LAUNCH.script, replacement)])
  })

  it('a review worker started by hand is in the node registry with its pid, and a refused second start leaves it there', () => {
    const launch = fakeReviewLaunch(FACTORY_WORKERS.review, SWITCH_FLAG)
    const reviewBus = reviewBgBusOf({ reviewProcess: launch.script }, leaseHoldersOnFakeStore(DatabaseSync, Rejection), REVIEW_INSTANCE_FILE, launch.markers, () => [])
    const options = { argv: ['nohup', 'node'], table: NO_PROCESSES, programs: new InMemoryPrograms(), now: Date.now }

    const first = startReviewWorkerByHandOn(reviewBus, launch, busDir, process.env, () => [], options)
    const second = startReviewWorkerByHandOn(reviewBus, launch, busDir, process.env, () => [{ pid: FIRST_PID, args: `node ${launch.markers[0]}`, bus: busPath }], options)

    expect([first.exitCode, second.exitCode]).toEqual([0, 1])
    expect(registry()).toEqual([entry(launch.script, Number(first.stdout[0]))])
  })

  it('a node whose start printed build lines first is recorded with its pid', () => {
    register(BUS_RUN_LAUNCH, startsFrom(FIRST_PID, ['[bus:bg] built the checkout in 12 s']).start)

    expect(registry()).toEqual([entry(BUS_RUN_LAUNCH.script, FIRST_PID)])
  })

  it('a start that failed leaves the registry as it was, and no partial file stays beside it', () => {
    register(BUS_RUN_LAUNCH, startsFrom(FIRST_PID).start)
    register(BUS_RUN_LAUNCH, () => ({ stdout: [String(FIRST_PID + 1)], stderr: [], exitCode: 1 }))

    expect(registry()).toEqual([entry(BUS_RUN_LAUNCH.script, FIRST_PID)])
    expect(readdirSync(busDir).filter(file => file.startsWith(NODES_RECORD))).toEqual([NODES_RECORD])
  })

  it('a heal neither signals the supervisor that runs it nor drops it from the registry', async () => {
    register(SUPERVISOR_LAUNCH, startsFrom(FIRST_PID).start)
    const signalled: number[] = []
    const signals: ProcessSignals = {
      signal: pid => void signalled.push(pid),
      runsNodeOfThisBus: () => false,
      runningOnThisBus: () => [],
      pause: async () => {},
      now: () => new Date(),
    }

    await new RecordedNodes(busPath, signals, SUPERVISOR_LAUNCH.script).stop()

    expect(signalled).toEqual([])
    expect(registry()).toEqual([entry(SUPERVISOR_LAUNCH.script, FIRST_PID)])
  })
})
