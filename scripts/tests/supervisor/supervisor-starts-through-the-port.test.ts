import type { ProgramEnd, Programs, StartedProgram } from '../../ports/child-process.js'
import type { SnapshotSource } from '../../supervisor/bus-snapshot.js'
import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { specifiersIn } from '../../contract/module-graph/imports.js'
import { sourceFiles } from '../../contract/module-graph/ownership.js'
import { BUS_DB_VARIABLE } from '../../core/bus-path.js'
import { BUSY_TIMEOUT_MS } from '../../ports/bus-shapes.js'
import { InMemoryPrograms } from '../../ports/child-process.js'
import { BUILD_TIMEOUT_MS, BUS_RUN_LAUNCH, pnpmBuild, SHADOW_LOG, startDetached } from '../../supervisor/bg.js'
import { backupInto, BusSnapshot, publishSnapshot, shellCopying, unreadableReason } from '../../supervisor/bus-snapshot.js'
import { HEARTBEAT_ROOT, startHeartbeatRoot } from '../../supervisor/heartbeat.js'
import { machineProbe } from '../../supervisor/host-vitals.js'
import { systemDiff, systemLaunchctl } from '../../supervisor/launchd/install-process.js'
import { STAMP_ENV } from '../../supervisor/stamp.js'
import { serverChildOf } from '../../supervisor/start-process.js'

vi.mock('node:child_process', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:child_process')>()
  const refused = (): never => {
    throw new Error('a process was started past the port in memory')
  }
  return { ...real, spawn: refused, spawnSync: refused, exec: refused, execSync: refused, execFile: refused, execFileSync: refused }
})

const ROOT = path.resolve(import.meta.dirname, '../../..')
const CHILD_PROCESS = /^(?:node:)?child_process$/
const PID = 4242
const SHELL_LIMIT_MS = 5 * 60_000
const SNAPSHOT_READS = { eventsCountUnindexed: 'SELECT 1;' }
const MISSING = { startError: { code: 'ENOENT', message: 'spawn ENOENT' } }
const REFUSED = { startError: { code: 'EACCES', message: 'spawn EACCES' } }
const TOO_LONG = { exitCode: null, signal: 'SIGTERM', runError: { code: 'ETIMEDOUT', message: 'spawnSync ETIMEDOUT' } }

const roots: string[] = []

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function scratch(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'supervisor-port-'))
  roots.push(root)
  return root
}

function heldProgram(): { program: StartedProgram, end: (end: Partial<ProgramEnd>) => Promise<void> } {
  let settle: (end: ProgramEnd) => void = () => {}
  const ended = new Promise<ProgramEnd>((resolve) => {
    settle = resolve
  })
  return {
    program: { pid: PID, input: null, output: null, errors: null, exited: ended, ended },
    end: async (end) => {
      settle({ exitCode: null, signal: null, startError: null, runError: null, ...end })
      await new Promise(resolve => setImmediate(resolve))
    },
  }
}

function snapshotSource(programs: Programs): SnapshotSource {
  const copying = shellCopying(SNAPSHOT_READS, 'sqlite3', programs)
  return { copyInto: target => copying.copy('/bus.db', target), unreadableReason: copying.unreadableReason, putInPlace: renameSync }
}

function killsSeen(): Array<[number, string | number | undefined]> {
  const seen: Array<[number, string | number | undefined]> = []
  vi.spyOn(process, 'kill').mockImplementation((pid, name) => {
    if (pid < 0)
      throw Object.assign(new Error('kill ESRCH'), { code: 'ESRCH' })
    seen.push([pid, name])
    return true
  })
  return seen
}

describe('scripts/supervisor starts its programs through the port', () => {
  it('no file of scripts/supervisor imports node:child_process', () => {
    const files = sourceFiles(ROOT, ['scripts/supervisor'])
    expect(files).toContain('scripts/supervisor/launchd/install-process.ts')
    expect(files.filter(file => specifiersIn(file, readFileSync(path.join(ROOT, file), 'utf8')).some(({ text }) => CHILD_PROCESS.test(text)))).toEqual([])
  })

  it('a background process is started detached through the port it is given', () => {
    const busDir = scratch()
    const programs = new InMemoryPrograms()
    const env = { [BUS_DB_VARIABLE]: path.join(busDir, 'bus.db'), KEPT: 'yes' }
    const result = startDetached(BUS_RUN_LAUNCH, busDir, env, () => [], { argv: ['nohup', 'node', 'run.js'], programs })
    expect(programs.calls).toEqual([{
      form: 'start',
      program: 'nohup',
      args: ['node', 'run.js'],
      options: { detached: true, output: expect.any(Number) as unknown, errors: expect.any(Number) as unknown, env: expect.objectContaining({ ...env, [STAMP_ENV]: '1' }) as unknown },
    }])
    const [call] = programs.calls
    expect(call?.form === 'start' && call.options.output === call.options.errors).toBe(true)
    expect(existsSync(path.join(busDir, SHADOW_LOG))).toBe(true)
    expect(result).toMatchObject({ exitCode: 0, stderr: [] })
    expect(result.stdout[0]).toBe('1')
  })

  it('a background process the port could not start is reported and not recorded', () => {
    const busDir = scratch()
    const record = vi.fn(() => true)
    const result = startDetached(BUS_RUN_LAUNCH, busDir, {}, () => [], { argv: ['nohup', 'node'], programs: new InMemoryPrograms(() => MISSING), record })
    expect(result).toEqual({ stdout: [], stderr: [expect.stringContaining('nohup did not start')], exitCode: 1 })
    expect(record).not.toHaveBeenCalled()
  })

  it('the build of the checkout runs to its end under its time limit, and its output names why it broke', () => {
    const programs = new InMemoryPrograms(() => ({ output: 'built\n', errors: 'warned\n' }))
    expect(pnpmBuild('/checkout', programs)).toEqual({ ok: true, output: 'built\nwarned\n' })
    expect(programs.calls).toEqual([{ form: 'run', program: 'pnpm', args: ['--silent', 'build'], options: { cwd: '/checkout', timeoutMs: BUILD_TIMEOUT_MS } }])
    expect(pnpmBuild('/checkout', new InMemoryPrograms(() => ({ exitCode: 3 })))).toEqual({ ok: false, output: '' })
    expect(pnpmBuild('/checkout', new InMemoryPrograms(() => MISSING))).toEqual({ ok: false, output: 'spawn ENOENT' })
    expect(pnpmBuild('/checkout', new InMemoryPrograms(() => TOO_LONG))).toEqual({ ok: false, output: 'spawnSync ETIMEDOUT' })
  })

  it('the heartbeat starts its root in the terminal with its own node arguments and returns its exit code', () => {
    const programs = new InMemoryPrograms(() => ({ exitCode: 3 }))
    const env = { KEPT: 'yes' }
    expect(startHeartbeatRoot(['--import', 'tsx'], ['--card', '7'], env, programs)).toBe(3)
    expect(programs.calls).toEqual([{ form: 'runInTerminal', program: process.execPath, args: ['--import', 'tsx', path.join(ROOT, 'scripts/supervisor', HEARTBEAT_ROOT), '--card', '7'], options: { env } }])
    expect(startHeartbeatRoot([], [], env, new InMemoryPrograms(() => ({ signal: 'SIGKILL' })))).toBe(1)
  })

  it('the process limit of the machine is read from sysctl for two seconds at most', () => {
    const programs = new InMemoryPrograms(() => ({ output: '8000\n' }))
    expect(machineProbe(programs).maxProcPerUid()).toBe(8000)
    expect(programs.calls).toEqual([{ form: 'run', program: 'sysctl', args: ['-n', 'kern.maxprocperuid'], options: { timeoutMs: 2_000, errors: 'dropped' } }])
    expect(machineProbe(new InMemoryPrograms(() => ({ exitCode: 1, output: '8000\n' }))).maxProcPerUid()).toBeNull()
    expect(machineProbe(new InMemoryPrograms(() => ({ output: 'unknown oid\n' }))).maxProcPerUid()).toBeNull()
    expect(machineProbe(new InMemoryPrograms(() => MISSING)).maxProcPerUid()).toBeNull()
  })

  it('launchctl and diff answer with their exit code and with what broke them', () => {
    const programs = new InMemoryPrograms(() => ({ exitCode: 5, output: 'changed', errors: 'said' }))
    expect(systemLaunchctl(['print', 'gui/501/agent'], programs)).toEqual({ status: 5, stderr: 'said' })
    const installed = path.join(scratch(), 'agent.plist')
    expect(systemDiff(installed, 'new', programs)).toEqual({ status: 5, stdout: 'changed', stderr: 'said' })
    writeFileSync(installed, 'old')
    systemDiff(installed, 'new', programs)
    const labels = ['-u', '--label', `${installed} (installed)`, '--label', `${installed} (rendered)`]
    const rendered = expect.stringMatching(/\.plist$/) as unknown
    expect(programs.calls).toEqual([
      { form: 'run', program: 'launchctl', args: ['print', 'gui/501/agent'], options: {} },
      { form: 'run', program: 'diff', args: [...labels, expect.stringMatching(/nothing-installed$/), rendered], options: {} },
      { form: 'run', program: 'diff', args: [...labels, installed, rendered], options: {} },
    ])
    expect(systemLaunchctl([], new InMemoryPrograms(() => MISSING))).toEqual({ status: 1, stderr: 'spawn ENOENT' })
    expect(systemDiff(installed, 'new', new InMemoryPrograms(() => TOO_LONG))).toEqual({ status: 2, stdout: '', stderr: 'spawnSync ETIMEDOUT' })
  })

  it('the snapshot of the bus asks the sqlite shell for a copy and then reads the copy', async () => {
    const file = path.join(scratch(), 'snapshots', 'bus.db')
    const programs = new InMemoryPrograms(({ args }) => {
      const backup = /^\.backup '(.+)'$/.exec(args.at(-1) ?? '')?.[1]
      if (backup === undefined)
        return { output: 'ok\n12\n' }
      writeFileSync(backup, 'copied')
      return {}
    })
    await publishSnapshot(snapshotSource(programs), file)
    expect(readFileSync(file, 'utf8')).toBe('copied')
    const shell = ['-bail', '-cmd', `.timeout ${BUSY_TIMEOUT_MS}`]
    expect(programs.calls).toEqual([
      { form: 'start', program: 'sqlite3', args: [...shell, '/bus.db', `.backup '${file}.publishing'`], options: {} },
      { form: 'start', program: 'sqlite3', args: [...shell, `${file}.publishing`, 'PRAGMA integrity_check; SELECT 1;'], options: {} },
    ])
  })

  it('the snapshot step hands the port it is given to the sqlite shell', async () => {
    const file = path.join(scratch(), 'bus.db')
    const programs = new InMemoryPrograms(() => MISSING)
    const snapshot = new BusSnapshot({ records: { lastMerge: () => 0 }, bus: snapshotSource(programs), file, now: () => 0 })
    expect(snapshot.step()).toEqual([])
    await snapshot.settled()
    expect(programs.calls.map(call => call.program)).toEqual(['sqlite3'])
    expect(snapshot.step()).toEqual([expect.stringContaining('sqlite3 is not on PATH')])
  })

  it('a sqlite shell that never got a pid is not signalled at its time limit', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const kills = killsSeen()
    const { program, end } = heldProgram()
    const programs: Programs = Object.assign(new InMemoryPrograms(), { start: () => ({ ...program, pid: null }) })
    const failed = expect(backupInto('/bus.db', path.join(scratch(), 'bus.db'), 'sqlite3', programs)).rejects.toThrow('spawn EACCES')
    vi.advanceTimersByTime(SHELL_LIMIT_MS)
    expect(kills).toEqual([])
    await end(REFUSED)
    await failed
  })

  it('a sqlite shell that fails or cannot start says why', async () => {
    const reason = async (programs: Programs): Promise<string | null> => unreadableReason(SNAPSHOT_READS, '/copy.db', 'sqlite3', programs)
    expect(await reason(new InMemoryPrograms(() => ({ exitCode: 1, errors: 'disk I/O error' })))).toMatch(/^Command failed: sqlite3 -bail -cmd [\s\S]*\ndisk I\/O error$/)
    expect(await reason(new InMemoryPrograms(() => MISSING))).toContain('sqlite3 is not on PATH')
    expect(await reason(new InMemoryPrograms(() => REFUSED))).toBe('spawn EACCES')
  })

  it('a sqlite shell past its time limit is killed and fails the backup', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const kills = killsSeen()
    const { program, end } = heldProgram()
    const programs: Programs = Object.assign(new InMemoryPrograms(), { start: () => program })
    const failed = expect(backupInto('/bus.db', path.join(scratch(), 'bus.db'), 'sqlite3', programs)).rejects.toThrow('Command failed: sqlite3')
    vi.advanceTimersByTime(SHELL_LIMIT_MS - 1)
    expect(kills).toEqual([])
    vi.advanceTimersByTime(1)
    expect(kills).toEqual([[PID, 'SIGKILL']])
    await end({ signal: 'SIGKILL' })
    await failed
    expect(vi.getTimerCount()).toBe(0)
  })

  it('the board server is stopped only while it runs, and its end is told once as an exit or as an error', async () => {
    const kills = killsSeen()
    const { program, end } = heldProgram()
    const server = serverChildOf(program)
    const told: Array<[string, number | null]> = []
    server.once('exit', code => told.push(['exit', code]))
    server.once('error', code => told.push(['error', code]))
    server.kill()
    expect(kills).toEqual([[PID, 'SIGTERM']])
    await end({ exitCode: 3 })
    server.kill()
    expect(kills).toHaveLength(1)
    expect(told).toEqual([['exit', 3]])

    const missing = serverChildOf(new InMemoryPrograms(() => MISSING).start('construct', []))
    missing.once('exit', code => told.push(['exit', code]))
    missing.once('error', code => told.push(['error', code]))
    await new Promise(resolve => setImmediate(resolve))
    missing.kill()
    expect(kills).toHaveLength(1)
    expect(told).toEqual([['exit', 3], ['error', null]])
  })
})
