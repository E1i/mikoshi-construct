import type { ProcessRow } from '../../ports/process-table.js'
import type { BgResult, DetachedLaunch, ProcessList } from '../../supervisor/bg.js'
import type { KeptDaemon, KeptProcess } from '../../supervisor/start-process.js'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os, { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { KEPT_BOARD_VARIABLE } from '../../../src/commands/board/opener.js'
import { factoryGraph } from '../../../tsup.config.js'
import { START_BIN } from '../../core/command-registry/owner-commands.js'
import { Rejection } from '../../core/events/stored-event.js'
import { builtEntry } from '../../core/layout/built-entry.js'
import { agentLabel, BUS_DB_VARIABLE, defaultBusPath, LAUNCH_AGENTS } from '../../core/layout/bus-path.js'
import { FACTORY_WORKERS } from '../../core/layout/factory-paths.js'
import { MACHINE_DIR_VARIABLE, machineProcesses, machineProcessesWriter } from '../../core/quality/machine-sessions.js'
import { GENERATION_VARIABLE, SWITCH_FLAG, UNHANDED } from '../../ports/bus-process-flags.js'
import { OsProcessTable, StoredProcessTable, storedRowsOf } from '../../ports/process-table.js'
import { AGENT_ENV, startDetached } from '../../supervisor/bg.js'
import { HOLD_FLAG, KEEP_ALIVE_PROGRAM, keepAlivePlist, RAISED_WITHIN_S, renderAgent, START_PREFIX, STARTED_MARK, startedMarkOf } from '../../supervisor/launchd/install-process.js'
import { liveThenStored } from '../../supervisor/recorded-worker.js'
import { BOARD_SERVER_PROGRAM, BOARD_SERVER_RAISED_MS, BOARD_SERVER_RECHECK_MS, BoardServerKeeper, boardServerProgram, BOOT_READ_SLACK_MS, bootTime, leftToKeepAlive, markOfThisBoot, MIKO_FLAG, raiseByKeepAlive, restartRefusal, SANDBOX_SIGNAL, spawnBoardServer, startAndHold, startCommandOf, startThroughMiko } from '../../supervisor/start-process.js'
import { SUPERVISOR_LAUNCH } from '../../supervisor/worker-keeper.js'
import { busLaunches } from '../../supervisor/workers.js'
import { FACTORY_START_WORD, FACTORY_STARTER_FLAG, mikoRoute } from '../../window/miko.js'
import { startBusOn } from '../bus/bound-supervisor.js'
import { busOnFakeStore, fakeReviewLaunch, supervisorProcessBusOnFakeStore } from '../bus/bus-fake.js'

const { openBus } = busOnFakeStore(DatabaseSync, Rejection)
const REVIEW_LAUNCH = fakeReviewLaunch(FACTORY_WORKERS.review, SWITCH_FLAG)
const SUPERVISOR_PROCESS_BUS = supervisorProcessBusOnFakeStore(DatabaseSync, Rejection, REVIEW_LAUNCH, defaultBusPath)

const SCRIPTS = path.resolve(import.meta.dirname, '..', '..')
const TESTS = path.join(SCRIPTS, 'tests')
const SECURITY_INVARIANTS = path.join(SCRIPTS, '..', 'architecture', 'security-invariants.md')
const START_SOURCES = ['start-root.ts', 'start.ts'].map(name => path.join(SCRIPTS, 'supervisor', name))
const START_HANDS_THE_SNAPSHOT_TABLE = /startBusOn\(SUPERVISOR_PROCESS_BUS, busDir, undefined, undefined, undefined, liveThenStoredMachineTable\(\), process\.env\)/
const KEEP_ALIVE_SOURCE = path.join(SCRIPTS, 'ports', 'process', 'macos.ts')
const OWNER_TEMPLATE = path.join(SCRIPTS, 'supervisor', 'launchd', 'dev.mikoshi.bus.plist')
const MIKO_SOURCE = path.join(SCRIPTS, 'window', 'miko.ts')
const BUS_DIR = '/factory/home/.construct/bus'
const LAUNCHD_KEY = /<key>(?:KeepAlive|RunAtLoad)<\/key>/

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

const RENDERERS: Record<string, () => string> = {
  [KEEP_ALIVE_SOURCE]: () => keepAlivePlist({ label: 'dev.mikoshi.factory.shop-0', repository: '/work/shop', home: '/factory/home', path: '/usr/bin:/bin', busDb: '/factory/home/.construct/bus.db', log: '/factory/home/.construct/bus/launchd.log', account: null, startedMark: startedMarkOf(BUS_DIR) }),
  [OWNER_TEMPLATE]: () => renderAgent(readFileSync(OWNER_TEMPLATE, 'utf8'), { factoryDir: '/work/factory', tokenSource: 'echo token', startedMark: startedMarkOf(BUS_DIR) }),
}

function sourcesUnder(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory())
      return full === TESTS || entry.name === 'node_modules' ? [] : sourcesUnder(full)
    return [full]
  })
}

function keepAliveCondition(plist: string): string | null {
  return /<key>KeepAlive<\/key>\s*<dict>\s*<key>PathState<\/key>\s*<dict>\s*<key>([^<]+)<\/key>\s*<true\/>\s*<\/dict>\s*<\/dict>/.exec(plist)?.[1] ?? null
}

describe('the factory starts only through Miko', () => {
  it('no launchd agent the factory renders starts the bus by itself', () => {
    const rendering = sourcesUnder(SCRIPTS).filter(file => LAUNCHD_KEY.test(readFileSync(file, 'utf8')))
    expect(rendering.sort()).toEqual(Object.keys(RENDERERS).sort())
    for (const [renderer, render] of Object.entries(RENDERERS)) {
      const plist = render()
      expect(plist, renderer).not.toMatch(/<key>RunAtLoad<\/key>\s*<true\/>/)
      expect(plist, renderer).not.toMatch(/<key>KeepAlive<\/key>\s*<true\/>/)
      expect(keepAliveCondition(plist), renderer).toBe(startedMarkOf(BUS_DIR))
      expect(path.basename(keepAliveCondition(plist)!), renderer).toBe(STARTED_MARK)
    }
  })

  it('miko starts the factory bus', async () => {
    const route = mikoRoute([FACTORY_START_WORD], MIKO_SOURCE)
    expect(START_SOURCES).toContain(route.script)
    expect(existsSync(route.script)).toBe(true)
    expect(route.args).toEqual([FACTORY_STARTER_FLAG])
    expect(FACTORY_STARTER_FLAG).toBe(MIKO_FLAG)
    expect(startCommandOf(route.args)).toEqual({ kind: 'start', hold: false })
    expect(startCommandOf([])).toBeNull()

    const busDir = path.join(mkdtempSync(path.join(tmpdir(), 'miko-start-')), 'bus')
    roots.push(path.dirname(busDir))
    expect(restartRefusal(busDir, () => bootTime(Date.now))?.exitCode).toBe(0)
    expect(restartRefusal(busDir, () => bootTime(Date.now))?.stdout.join('\n')).toContain('miko start')

    const started: boolean[] = []
    const result = await startThroughMiko(busDir, new Date('2026-11-20T00:00:00.000Z'), async () => {
      started.push(existsSync(startedMarkOf(busDir)))
      return { stdout: ['bus up'], stderr: [], exitCode: 0 }
    })
    expect(started).toEqual([true])
    expect(result.exitCode).toBe(0)
    expect(result.stdout).toContain('bus up')
    expect(readFileSync(startedMarkOf(busDir), 'utf8')).toBe('2026-11-20T00:00:00.000Z\n')
    expect(restartRefusal(busDir, () => new Date('2026-11-19T00:00:00.000Z'))).toBeNull()
  })
})

const BOOTED = new Date('2026-11-22T08:00:00.000Z')
const IN_THIS_BOOT = new Date('2026-11-22T09:00:00.000Z')
const BEFORE_THIS_BOOT = new Date('2026-11-21T09:00:00.000Z')

function freshBusDir(): string {
  const busDir = path.join(mkdtempSync(path.join(tmpdir(), 'keep-alive-')), 'bus')
  roots.push(path.dirname(busDir))
  mkdirSync(busDir, { recursive: true })
  return busDir
}

async function keepAliveRun(busDir: string, booted: () => Date | null): Promise<{ starts: number, printed: string[] }> {
  let starts = 0
  const printed: string[] = []
  await raiseByKeepAlive(busDir, async () => {
    starts += 1
    return { stdout: ['bus up'], stderr: [], exitCode: 0 }
  }, { busDb: path.join(busDir, 'bus.db'), processes: () => [], wait: async () => {}, say: () => {} }, booted, result => printed.push(...result.stdout, ...result.stderr))
  return { starts, printed }
}

describe('the start mark is bound to the boot of the machine', () => {
  it('a killed bus whose start mark is from this boot is raised by the keep-alive', async () => {
    const busDir = freshBusDir()
    await startThroughMiko(busDir, IN_THIS_BOOT, async () => ({ stdout: [], stderr: [], exitCode: 0 }))

    const run = await keepAliveRun(busDir, () => BOOTED)

    expect(run.starts).toBe(1)
    expect(run.printed).toContain('bus up')
    expect(existsSync(startedMarkOf(busDir))).toBe(true)
  })

  it('a start mark from a previous boot raises nothing', async () => {
    const busDir = freshBusDir()
    await startThroughMiko(busDir, BEFORE_THIS_BOOT, async () => ({ stdout: [], stderr: [], exitCode: 0 }))

    const run = await keepAliveRun(busDir, () => BOOTED)

    expect(run.starts).toBe(0)
    expect(run.printed.join('\n')).toContain('before this boot')
    expect(run.printed.join('\n')).toContain('miko start')
    expect(existsSync(startedMarkOf(busDir))).toBe(false)
    expect((await keepAliveRun(busDir, () => BOOTED)).starts).toBe(0)

    await startThroughMiko(busDir, new Date(BOOTED.getTime() + 60_000), async () => ({ stdout: [], stderr: [], exitCode: 0 }))
    expect((await keepAliveRun(busDir, () => BOOTED)).starts).toBe(1)
  })

  it('a mark with no readable time is not proven of this boot and raises nothing', async () => {
    const busDir = freshBusDir()
    writeFileSync(startedMarkOf(busDir), '')

    expect((await keepAliveRun(busDir, () => BOOTED)).starts).toBe(0)
    expect(existsSync(startedMarkOf(busDir))).toBe(false)
  })

  it('a factory that an install of a new package version killed within the session is raised by the keep-alive on the new version', async () => {
    const busDir = freshBusDir()
    writeFileSync(startedMarkOf(busDir), `${IN_THIS_BOOT.toISOString()}\n`)

    const run = await keepAliveRun(busDir, () => BOOTED)

    expect(run.starts).toBe(1)
    expect(KEEP_ALIVE_PROGRAM).toEqual(['/usr/bin/env', START_BIN, HOLD_FLAG])
    const plist = keepAlivePlist({ label: 'dev.mikoshi.factory.shop-0', repository: '/work/shop', home: '/factory/home', path: '/usr/local/bin:/usr/bin', busDb: path.join(busDir, 'bus.db'), log: path.join(busDir, 'launchd.log'), account: null, startedMark: startedMarkOf(busDir) })
    const program = /<key>ProgramArguments<\/key>\s*<array>([\s\S]*?)<\/array>/.exec(plist)?.[1] ?? ''
    expect([...program.matchAll(/<string>([^<]*)<\/string>/g)].map(found => found[1])).toEqual(KEEP_ALIVE_PROGRAM)
  })

  it('a keep-alive that cannot read the boot time still raises a marked factory', async () => {
    const busDir = freshBusDir()
    writeFileSync(startedMarkOf(busDir), `${BEFORE_THIS_BOOT.toISOString()}\n`)

    expect((await keepAliveRun(busDir, () => null)).starts).toBe(1)
  })

  it('the boot time of the start mark is the same for an uptime read in seconds and its equivalent boot timestamp', () => {
    const uptimeInSeconds = 3_600.25
    const now = new Date(BOOTED.getTime() + 3_600_250)

    const booted = bootTime(() => now.getTime(), () => uptimeInSeconds)

    expect(booted).toEqual(BOOTED)
    expect(markOfThisBoot(`${BOOTED.toISOString()}\n`, booted!)).toBe(true)
    expect(markOfThisBoot(`${BEFORE_THIS_BOOT.toISOString()}\n`, booted!)).toBe(false)
  })

  it('the boot time is derived from the uptime of the machine, which node reports in seconds', () => {
    const machineUptime = vi.spyOn(os, 'uptime').mockReturnValue(3_600)
    try {
      expect(bootTime(() => BOOTED.getTime() + 3_600_000)).toEqual(BOOTED)
    }
    finally {
      machineUptime.mockRestore()
    }
  })

  it('the boot time is unknown where the system refuses the uptime', () => {
    expect(bootTime(() => BOOTED.getTime(), () => {
      throw new Error('EPERM')
    })).toBeNull()
  })

  it('the boot time is read before now, or is unknown where the system refuses it', () => {
    const booted = bootTime(Date.now)
    if (booted !== null)
      expect(booted.getTime()).toBeLessThanOrEqual(Date.now())
    expect(markOfThisBoot(`${new Date(BOOTED.getTime() - BOOT_READ_SLACK_MS / 2).toISOString()}\n`, BOOTED)).toBe(true)
    expect(markOfThisBoot(`${new Date(BOOTED.getTime() - BOOT_READ_SLACK_MS * 2).toISOString()}\n`, BOOTED)).toBe(false)
  })
})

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
        return { pid: SPAWNED_PID, on: () => undefined, once: () => undefined, unref: () => undefined }
      }
      return (actual.spawn as (...args: unknown[]) => unknown)(command, args, ...rest)
    },
  }
})

const snapshotRoots: string[] = []

afterEach(() => {
  vi.unstubAllEnvs()
  calls.ps = 0
  calls.spawned.splice(0)
  for (const root of snapshotRoots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function tempRoot(prefix: string): string {
  const root = mkdtempSync(path.join(tmpdir(), prefix))
  snapshotRoots.push(root)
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
  vi.stubEnv(MACHINE_DIR_VARIABLE, machine)
  vi.stubEnv(GENERATION_VARIABLE, UNHANDED)
  for (const variable of AGENT_ENV)
    vi.stubEnv(variable, undefined)
  return { busDir, busDb, machine }
}

function fakeStart(launch: DetachedLaunch, busDir: string, env: NodeJS.ProcessEnv, processes: ProcessList): BgResult {
  return startDetached(launch, busDir, env, processes, { now: Date.now, argv: [FAKE_WORKER, launch.script] })
}

function busRows(busDb: string): ProcessRow[] {
  return [SUPERVISOR_LAUNCH, ...busLaunches(REVIEW_LAUNCH)].map((launch, index) => ({ pid: 70_000 + index, ppid: 1, pgid: 70_000 + index, started: STARTED_AT, command: `${launch.markers[0]} --bus ${busDb}` }))
}

async function startFromSnapshot(busDir: string): Promise<BgResult> {
  return startBusOn(SUPERVISOR_PROCESS_BUS, busDir, undefined, undefined, fakeStart, liveThenStored(new OsProcessTable(), new StoredProcessTable(machineProcesses())), process.env)
}

describe('miko start reads the process table through the snapshot, not through ps', () => {
  it('the start root hands startBusOn the table these tests start with', () => {
    expect(readFileSync(path.join(SCRIPTS, 'supervisor', 'start-root.ts'), 'utf8')).toMatch(START_HANDS_THE_SNAPSHOT_TABLE)
  })

  it('miko start completes when ps fails with EPERM and a fresh processes.json lists the running workers', async () => {
    const { busDir, busDb, machine } = factory()
    machineProcessesWriter(() => machine)(new Date(), storedRowsOf(busRows(busDb)))

    const result = await startThroughMiko(busDir, new Date(), async () => startFromSnapshot(busDir))
    const said = [...result.stdout, ...result.stderr].join('\n')

    expect(result.exitCode, said).toBe(0)
    expect(said).toContain(`is already running as pid ${busRows(busDb)[0]!.pid}`)
    expect(said).not.toContain('no running instance could be read')
    expect(calls.spawned).toEqual([])
    expect(calls.ps).toBeGreaterThan(0)
    expect(existsSync(startedMarkOf(busDir))).toBe(true)
  })

  it('miko start with ps refused and no fresh snapshot starts under the start lock and says no running instance could be read', async () => {
    const { busDir } = factory()
    writeFileSync(path.join(busDir, SUPERVISOR_LAUNCH.startLock), `${process.ppid}\n`)

    const held = await startFromSnapshot(busDir)
    const heldSaid = [...held.stdout, ...held.stderr].join('\n')
    expect(heldSaid).toContain('no running instance could be read')
    expect(heldSaid).toContain(`is being started by another start, pid ${process.ppid}`)
    expect(calls.spawned).toEqual([])

    rmSync(path.join(busDir, SUPERVISOR_LAUNCH.startLock))
    const started = await startFromSnapshot(busDir)
    const said = [...started.stdout, ...started.stderr].join('\n')
    expect(started.exitCode, said).toBe(0)
    expect(said).toContain('no running instance could be read (no process snapshot')
    expect(calls.spawned).toEqual([[FAKE_WORKER, SUPERVISOR_LAUNCH.script]])
    expect(existsSync(path.join(busDir, SUPERVISOR_LAUNCH.startLock))).toBe(false)
  })

  it('a snapshot past its two ticks is read as none running, like no snapshot', async () => {
    const { busDir, busDb, machine } = factory()
    machineProcessesWriter(() => machine)(new Date(Date.now() - 10 * 60_000), storedRowsOf(busRows(busDb)))

    const result = await startFromSnapshot(busDir)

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

class FakeServer implements KeptProcess {
  killed = false
  private ended: ((code: number | null) => void) | null = null

  once(_event: 'exit', listener: (code: number | null) => void): void {
    this.ended = listener
  }

  kill(): void {
    this.killed = true
  }

  exit(code: number | null): void {
    this.ended?.(code)
  }
}

function keptBoard(): { keeper: BoardServerKeeper, spawned: FakeServer[], waits: number[], said: string[], settle: () => Promise<void> } {
  const spawned: FakeServer[] = []
  const waits: number[] = []
  const said: string[] = []
  const keeper = new BoardServerKeeper(() => {
    const server = new FakeServer()
    spawned.push(server)
    return server
  }, async (ms) => {
    waits.push(ms)
  }, line => said.push(line))
  return { keeper, spawned, waits, said, settle: () => new Promise(resolve => setImmediate(resolve)) }
}

describe('the keep-alive keeps the live board server up as a daemon', () => {
  it('the keep-alive starts the built board-server-root of the installed package, and security-invariants names that command', () => {
    const built = 'file:///opt/lib/mikoshi-construct/dist/scripts/supervisor/start-process.js'
    expect(boardServerProgram(builtEntry(new URL('../cli/board-server-root.ts', built), built))).toEqual([process.execPath, '/opt/lib/mikoshi-construct/dist/scripts/cli/board-server-root.js'])
    expect(BOARD_SERVER_PROGRAM).toEqual([process.execPath, '--import', 'tsx', path.join(SCRIPTS, 'cli', 'board-server-root.ts')])
    expect(existsSync(BOARD_SERVER_PROGRAM.at(-1)!)).toBe(true)
    expect(factoryGraph()).toContain('scripts/cli/board-server-root.ts')
    const row = readFileSync(SECURITY_INVARIANTS, 'utf8').split('\n').find(line => line.includes('`BoardServerKeeper`'))
    expect(row).toContain('`node dist/scripts/cli/board-server-root.js`')
    expect(row).not.toContain('/usr/bin/env construct board')
    expect(BOARD_SERVER_RAISED_MS).toBe(RAISED_WITHIN_S * 1000)
  })

  it('starts the server, and starts it again after the keep-alive interval each time it exits', async () => {
    const board = keptBoard()
    board.keeper.start()
    expect(board.spawned).toHaveLength(1)
    board.spawned[0]!.exit(1)
    await board.settle()
    expect(board.waits).toEqual([BOARD_SERVER_RAISED_MS])
    expect(board.spawned).toHaveLength(2)
    expect(board.said).toEqual([`${START_PREFIX}the live board server exited (code 1); it is started again in ${RAISED_WITHIN_S} s`])
    board.spawned[1]!.exit(null)
    await board.settle()
    expect(board.spawned).toHaveLength(3)
    expect(board.said[1]).toContain('exited (by a signal)')
  })

  it('stops the server with the hold and raises nothing after it, and an exit reported twice raises one server', async () => {
    const board = keptBoard()
    board.keeper.start()
    board.spawned[0]!.exit(1)
    board.spawned[0]!.exit(1)
    await board.settle()
    expect(board.spawned).toHaveLength(2)
    board.keeper.stop()
    expect(board.spawned[1]!.killed).toBe(true)
    board.spawned[1]!.exit(1)
    await board.settle()
    expect(board.spawned).toHaveLength(2)
    expect(board.waits).toHaveLength(1)
  })

  it('a server that exits 0 because a live board already answers is started again after the longer recheck, so it takes over once that board stops', async () => {
    const board = keptBoard()
    board.keeper.start()
    board.spawned[0]!.exit(0)
    await board.settle()
    expect(board.waits).toEqual([BOARD_SERVER_RECHECK_MS])
    expect(BOARD_SERVER_RECHECK_MS).toBeGreaterThan(BOARD_SERVER_RAISED_MS)
    expect(board.spawned).toHaveLength(2)
    expect(board.said).toEqual([`${START_PREFIX}the live board server exited with code 0: a live board already answers at /alive; it is started again in ${BOARD_SERVER_RECHECK_MS / 1000} s, and exits 0 again while that board answers`])
    board.keeper.stop()
    board.spawned[1]!.exit(0)
    await board.settle()
    expect(board.spawned).toHaveLength(2)
  })

  it('spawns the server marked as kept, so it opens no browser, with its output sent nowhere, and reports a spawn error as an exit by a signal', () => {
    const calls: Array<{ program: string, args: string[], stdio: string, kept: string | undefined, home: string | undefined }> = []
    const listeners = new Map<string, (code: number | null) => void>()
    const kept = spawnBoardServer('/repo', { HOME: '/home/owner' }, KEPT_BOARD_VARIABLE, (program, args, options) => {
      calls.push({ program, args, stdio: options.stdio, kept: options.env[KEPT_BOARD_VARIABLE], home: options.env.HOME })
      return { once: (event, listener) => listeners.set(event, listener), kill: () => {} }
    })
    expect(calls).toEqual([{ program: BOARD_SERVER_PROGRAM[0], args: BOARD_SERVER_PROGRAM.slice(1), stdio: 'ignore', kept: '1', home: '/home/owner' }])
    const exits: Array<number | null> = []
    kept.once('exit', code => exits.push(code))
    listeners.get('error')!(7)
    listeners.get('exit')!(3)
    expect(exits).toEqual([null, 3])
  })

  it('holds the daemon only while the started factory is held, and starts none when the start failed', async () => {
    const busDir = freshBusDir()
    const events: string[] = []
    const daemon: KeptDaemon = { start: () => events.push('start'), stop: () => events.push('stop') }
    const hold = { busDb: path.join(busDir, 'bus.db'), processes: () => [], wait: async () => {}, say: () => {} }
    await startAndHold(async () => ({ stdout: [], stderr: [], exitCode: 0 }), hold, () => {}, daemon)
    expect(events).toEqual(['start', 'stop'])
    await startAndHold(async () => ({ stdout: [], stderr: ['refused'], exitCode: 1 }), hold, () => {}, daemon)
    expect(events).toEqual(['start', 'stop'])
  })
})
