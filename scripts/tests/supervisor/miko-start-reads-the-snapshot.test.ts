import type { ProcessRow } from '../../ports/process-table.js'
import type { BgResult, DetachedLaunch, ProcessList } from '../../supervisor/bg.js'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { agentLabel, BUS_DB_VARIABLE, LAUNCH_AGENTS } from '../../core/bus-path.js'
import { openBus } from '../../core/db.js'
import { machineProcesses, machineProcessesWriter } from '../../core/machine-sessions.js'
import { GENERATION_VARIABLE, UNHANDED } from '../../core/node.js'
import { StoredProcessTable, storedRowsOf } from '../../ports/process-table.js'
import { startDetached } from '../../supervisor/bg.js'
import { reviewLaunch } from '../../supervisor/composition.js'
import { leftToKeepAlive, SANDBOX_SIGNAL, startedMarkOf, startThroughMiko } from '../../supervisor/start.js'
import { startBus, SUPERVISOR_LAUNCH } from '../../supervisor/supervisor.js'
import { busLaunches } from '../../supervisor/workers.js'

const FAKE_WORKER = 'construct-test-worker'
const SPAWNED_PID = 999_001
const STARTED_AT = 'Tue Dec  1 10:00:00 2026'

const calls = vi.hoisted(() => ({ ps: 0, spawned: [] as string[][] }))

vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>()
  const refusedPs = (command: unknown): boolean => typeof command === 'string' && /(?:^|\/)ps$/.test(command)
  const eperm = (): Error => Object.assign(new Error('spawnSync ps EPERM'), { code: 'EPERM', errno: -1, syscall: 'spawnSync ps' })
  return {
    ...actual,
    execFileSync: (command: string, ...rest: unknown[]) => {
      if (refusedPs(command)) {
        calls.ps += 1
        throw eperm()
      }
      return (actual.execFileSync as (...args: unknown[]) => unknown)(command, ...rest)
    },
    spawnSync: (command: string, ...rest: unknown[]) => {
      if (refusedPs(command)) {
        calls.ps += 1
        return { pid: 0, status: null, signal: null, output: [], stdout: '', stderr: '', error: eperm() }
      }
      return (actual.spawnSync as (...args: unknown[]) => unknown)(command, ...rest)
    },
    spawn: (command: string, args: string[], ...rest: unknown[]) => {
      if (command === FAKE_WORKER) {
        calls.spawned.push([command, ...args])
        return { pid: SPAWNED_PID, on: () => undefined, unref: () => undefined }
      }
      return (actual.spawn as (...args: unknown[]) => unknown)(command, args, ...rest)
    },
  }
})

const roots: string[] = []

afterEach(() => {
  vi.unstubAllEnvs()
  calls.ps = 0
  calls.spawned.splice(0)
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function tempRoot(prefix: string): string {
  const root = mkdtempSync(path.join(tmpdir(), prefix))
  roots.push(root)
  return root
}

function factory(): { busDir: string, busDb: string, machine: string } {
  const root = tempRoot('miko-snapshot-')
  const busDir = path.join(root, 'bus')
  const machine = path.join(root, 'machine')
  mkdirSync(busDir, { recursive: true })
  mkdirSync(machine, { recursive: true })
  const busDb = path.join(root, 'bus.db')
  openBus(busDb).close()
  vi.stubEnv(BUS_DB_VARIABLE, busDb)
  vi.stubEnv(GENERATION_VARIABLE, UNHANDED)
  return { busDir, busDb, machine }
}

function fakeStart(launch: DetachedLaunch, busDir: string, env: NodeJS.ProcessEnv, processes: ProcessList): BgResult {
  return startDetached(launch, busDir, env, processes, { argv: [FAKE_WORKER, launch.script] })
}

function busRows(busDb: string): ProcessRow[] {
  return [SUPERVISOR_LAUNCH, ...busLaunches(reviewLaunch(() => []))].map((launch, index) => ({ pid: 70_000 + index, ppid: 1, pgid: 70_000 + index, started: STARTED_AT, command: `${launch.markers[0]} --bus ${busDb}` }))
}

function storedIn(machine: string): StoredProcessTable {
  return new StoredProcessTable(machineProcesses(() => machine))
}

async function startFromSnapshot(busDir: string, machine: string): Promise<BgResult> {
  return startBus(busDir, undefined, undefined, fakeStart, storedIn(machine))
}

describe('miko start reads the process table through the snapshot, not through ps', () => {
  it('miko start completes when ps fails with EPERM and a fresh processes.json lists the running workers', async () => {
    const { busDir, busDb, machine } = factory()
    machineProcessesWriter(() => machine)(new Date(), storedRowsOf(busRows(busDb)))

    const result = await startThroughMiko(busDir, new Date(), async () => startFromSnapshot(busDir, machine))
    const said = [...result.stdout, ...result.stderr].join('\n')

    expect(result.exitCode, said).toBe(0)
    expect(said).toContain(`is already running as pid ${busRows(busDb)[0]!.pid}`)
    expect(said).not.toContain('no running instance could be read')
    expect(calls.spawned).toEqual([])
    expect(calls.ps).toBe(0)
    expect(existsSync(startedMarkOf(busDir))).toBe(true)
  })

  it('miko start with ps refused and no fresh snapshot starts under the start lock and says no running instance could be read', async () => {
    const { busDir, machine } = factory()
    writeFileSync(path.join(busDir, SUPERVISOR_LAUNCH.startLock), `${process.ppid}\n`)

    const held = await startFromSnapshot(busDir, machine)
    const heldSaid = [...held.stdout, ...held.stderr].join('\n')
    expect(heldSaid).toContain('no running instance could be read')
    expect(heldSaid).toContain(`is being started by another start, pid ${process.ppid}`)
    expect(calls.spawned).toEqual([])

    rmSync(path.join(busDir, SUPERVISOR_LAUNCH.startLock))
    const started = await startFromSnapshot(busDir, machine)
    const said = [...started.stdout, ...started.stderr].join('\n')
    expect(started.exitCode, said).toBe(0)
    expect(said).toContain('no running instance could be read (no process snapshot')
    expect(calls.spawned).toEqual([[FAKE_WORKER, SUPERVISOR_LAUNCH.script]])
    expect(existsSync(path.join(busDir, SUPERVISOR_LAUNCH.startLock))).toBe(false)
  })

  it('a snapshot past its two ticks is read as none running, like no snapshot', async () => {
    const { busDir, busDb, machine } = factory()
    machineProcessesWriter(() => machine)(new Date(Date.now() - 10 * 60_000), storedRowsOf(busRows(busDb)))

    const result = await startFromSnapshot(busDir, machine)

    expect([...result.stdout, ...result.stderr].join('\n')).toContain('past the 120s of two ticks')
    expect(calls.spawned).toEqual([[FAKE_WORKER, SUPERVISOR_LAUNCH.script]])
  })
})

describe('miko start inside a sandbox leaves the start to the keep-alive', () => {
  it('outside the sandbox it leaves nothing to the keep-alive and the start runs here', () => {
    const home = tempRoot('miko-home-')
    const repository = tempRoot('miko-repo-')
    expect(leftToKeepAlive(repository, home, {})).toBeNull()
    expect(leftToKeepAlive(repository, home, { [SANDBOX_SIGNAL]: '' })).toBeNull()
  })

  it('writes the start mark, starts nothing and names the keep-alive that starts the factory outside the sandbox', async () => {
    const home = tempRoot('miko-home-')
    const repository = tempRoot('miko-repo-')
    const busDir = path.join(tempRoot('miko-bus-'), 'bus')
    const inSandbox = { [SANDBOX_SIGNAL]: '1' }
    const refused = async (): Promise<BgResult> => {
      throw new Error('nothing starts inside the sandbox')
    }

    const missing = await startThroughMiko(busDir, new Date(), async () => leftToKeepAlive(repository, home, inSandbox) ?? refused())
    expect(missing.exitCode).toBe(1)
    expect(missing.stderr.join('\n')).toContain('no keep-alive is installed')
    expect(existsSync(startedMarkOf(busDir))).toBe(true)

    const plist = path.join(home, LAUNCH_AGENTS, `${agentLabel(repository)}.plist`)
    mkdirSync(path.dirname(plist), { recursive: true })
    writeFileSync(plist, '<plist/>')
    const left = await startThroughMiko(busDir, new Date(), async () => leftToKeepAlive(repository, home, inSandbox) ?? refused())
    expect(left.exitCode).toBe(0)
    expect(left.stdout.join('\n')).toContain(`the start is left to the keep-alive ${plist}`)
    expect(calls.spawned).toEqual([])
  })
})
