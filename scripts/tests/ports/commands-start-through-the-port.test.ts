import type { ProgramCall, Programs } from '../../ports/child-process.js'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { rebuildCatalogAt } from '../../cli/check-catalog.js'
import { vitestRun } from '../../cli/check-matrix.js'
import { spawnInherited } from '../../cli/slot.js'
import { specifiersIn } from '../../contract/module-graph/imports.js'
import { sourceFiles } from '../../contract/module-graph/ownership.js'
import { BUS_DB_VARIABLE } from '../../core/layout/bus-path.js'
import { checkAcceptanceBuild } from '../../ladder/hash.js'
import { runInstall, runPnpmCommand } from '../../ladder/install.js'
import { pnpmCheck } from '../../ladder/regenerated.js'
import { spawnSupervisor, SUPERVISE_PATH } from '../../ladder/supervise.js'
import { InMemoryPrograms } from '../../ports/child-process.js'
import { HELD_VARIABLE, runCommand as runLocked } from '../../quality/lock.js'
import { runCommand as runInScratch } from '../../scratch/run.js'
import { REPO_ROOT, startsIn } from './program-starts.js'

let scratch = ''

vi.mock('node:child_process', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:child_process')>()
  const refused = (): never => {
    throw new Error('a process was started past the port in memory')
  }
  return { ...real, spawn: refused, spawnSync: refused, exec: refused, execSync: refused, execFile: refused, execFileSync: refused }
})

vi.mock('../../ports/worktree.js', async importOriginal => ({
  ...await importOriginal<typeof import('../../ports/worktree.js')>(),
  gitIn: (_cwd: string, args: string[]): string => args[0] === 'rev-parse' ? path.resolve(import.meta.dirname, '../../..') : '',
  withWorktree: (_repo: string, _base: string, run: (tree: string) => unknown): unknown => run(scratch),
}))

const FOLDERS = ['scripts/ladder', 'scripts/quality', 'scripts/scratch', 'scripts/cli']
const CHILD_PROCESS = /^(?:node:)?child_process$/
const TERMINAL = { input: 'terminal', output: 'terminal', errors: 'terminal' }
const ABSENT = { startError: { code: 'ENOENT', message: 'spawn tool ENOENT' } }
const FORWARDED = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const
const CHILD_PID = 4_242_424

beforeEach(() => {
  scratch = mkdtempSync(path.join(tmpdir(), 'commands-port-'))
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  rmSync(scratch, { recursive: true, force: true })
})

function onlyCall({ calls }: InMemoryPrograms): ProgramCall {
  expect(calls).toHaveLength(1)
  return calls[0]!
}

interface Held { programs: Programs, end: (signal: string) => void }

function heldProgram(): Held {
  let end: Held['end'] = () => {}
  const ended = new Promise<Awaited<ReturnType<Programs['start']>['ended']>>((resolve) => {
    end = signal => resolve({ exitCode: null, signal, startError: null, runError: null })
  })
  const programs: Programs = new InMemoryPrograms()
  programs.start = () => ({ pid: CHILD_PID, input: null, output: null, errors: null, exited: ended, ended })
  return { programs, end: signal => end(signal) }
}

describe('the ladder, the quality lock, the scratch runner and the commands start programs through the port', () => {
  it('no file of the ladder, the quality lock, the scratch runner or the commands imports node:child_process', () => {
    const files = sourceFiles(REPO_ROOT, FOLDERS)
    expect(files).toEqual(expect.arrayContaining(['scripts/ladder/supervise.ts', 'scripts/quality/lock.ts', 'scripts/scratch/run.ts', 'scripts/cli/slot.ts']))
    expect(files.filter(file => specifiersIn(file, readFileSync(path.join(REPO_ROOT, file), 'utf8')).some(({ text }) => CHILD_PROCESS.test(text)))).toEqual([])
  })

  it('a start of pnpm through the port without the repair is found', () => {
    const file = 'scripts/cli/check-matrix.ts'
    const text = readFileSync(path.join(REPO_ROOT, file), 'utf8')
    const repaired = startsIn(file, text)
    expect(repaired).toEqual([{ place: `${file}#vitestRun`, program: 'pnpm', repaired: true }])
    expect(startsIn(file, text.replace('await repairedRun(', 'await ranOnce('))).toEqual([{ ...repaired[0], repaired: false }])
  })
})

describe('the ladder', () => {
  it('the check of a regenerated file runs pnpm in the tree and gives its status and its errors', () => {
    const programs = new InMemoryPrograms(() => ({ exitCode: 3, errors: 'missing: x' }))
    expect(pnpmCheck('/tree', ['exec', 'node'], programs)).toEqual({ status: 3, stderr: 'missing: x' })
    expect(onlyCall(programs)).toEqual({ form: 'run', program: 'pnpm', args: ['exec', 'node'], options: { cwd: '/tree' } })
    expect(pnpmCheck('/tree', [], new InMemoryPrograms(() => ABSENT))).toEqual({ status: null, stderr: ABSENT.startError.message })
    expect(pnpmCheck('/tree', [], new InMemoryPrograms(() => ({ exitCode: null, errors: 'half', runError: { code: 'ENOBUFS', message: 'too much' } })))).toEqual({ status: null, stderr: 'too much' })
  })

  it('the build of an acceptance text runs the script of this repository and keeps its output', () => {
    const programs = new InMemoryPrograms(() => ({ exitCode: 1, output: 'built', errors: 'refused' }))
    expect(checkAcceptanceBuild('/brief.md', programs)).toEqual({ status: 1, stderr: 'refused', stdout: 'built' })
    expect(onlyCall(programs)).toEqual({ form: 'run', program: process.execPath, args: [path.join(REPO_ROOT, 'scripts/construct/check-acceptance.mjs'), 'build', '--brief', '/brief.md'], options: { cwd: REPO_ROOT } })
    expect(checkAcceptanceBuild('/brief.md', new InMemoryPrograms(() => ABSENT))).toMatchObject({ status: null, stderr: ABSENT.startError.message })
    expect(checkAcceptanceBuild('/brief.md', new InMemoryPrograms(() => ({ exitCode: null, runError: { code: 'ENOBUFS', message: 'too much' } })))).toMatchObject({ status: null, stderr: 'too much' })
  })

  it('a pnpm command of the ladder hands over its input under a wide output limit', () => {
    const programs = new InMemoryPrograms(() => ({ exitCode: 2, output: 'out', errors: 'err' }))
    expect(runPnpmCommand('/tree', ['lint'], 'text', programs)).toEqual({ code: 2, stdout: 'out', stderr: 'err' })
    expect(onlyCall(programs)).toEqual({ form: 'run', program: 'pnpm', args: ['lint'], options: { cwd: '/tree', input: 'text', outputLimit: 64 * 1024 * 1024 } })
    expect(runPnpmCommand('/tree', ['lint'], undefined, new InMemoryPrograms(() => ABSENT))).toEqual({ code: 1, stdout: '', stderr: ABSENT.startError.message })
    expect(runPnpmCommand('/tree', ['lint'], undefined, new InMemoryPrograms(() => ({ exitCode: null, runError: { code: 'ENOBUFS', message: 'too much' } })))).toEqual({ code: 1, stdout: '', stderr: 'too much' })
  })

  it('the install writes both streams to its log and a program that did not start rejects it', async () => {
    const programs = new InMemoryPrograms(() => ({ exitCode: 4 }))
    const log = path.join(scratch, 'install.log')
    expect(await runInstall('/tree', log, programs)).toBe(4)
    const { options, ...call } = onlyCall(programs)
    expect(call).toEqual({ form: 'start', program: 'pnpm', args: ['install', '--frozen-lockfile'] })
    expect(options).toEqual({ cwd: '/tree', output: expect.any(Number), errors: expect.any(Number) })
    expect(existsSync(log)).toBe(true)
    expect(await runInstall('/tree', log, new InMemoryPrograms(() => ({ signal: 'SIGKILL' })))).toBe(1)
    await expect(runInstall('/tree', log, new InMemoryPrograms(() => ABSENT))).rejects.toThrow(ABSENT.startError.message)
  })

  it('the supervisor starts detached with its streams in the log, and one that did not start rejects', async () => {
    const programs = new InMemoryPrograms(() => ({ exitCode: 5 }))
    const log = path.join(scratch, 'supervisor.log')
    expect(await spawnSupervisor('/payload.json', log, programs)).toBe(5)
    expect(onlyCall(programs)).toEqual({ form: 'start', program: process.execPath, args: [...process.execArgv, SUPERVISE_PATH, '/payload.json'], options: { detached: true, input: 'dropped', output: expect.any(Number), errors: expect.any(Number) } })
    expect(await spawnSupervisor('/payload.json', log, new InMemoryPrograms(() => ({ signal: 'SIGKILL' })))).toBe(1)
    await expect(spawnSupervisor('/payload.json', log, new InMemoryPrograms(() => ABSENT))).rejects.toThrow(ABSENT.startError.message)
  })

  it('the launch stays alive while its detached supervisor runs, and no longer', async () => {
    vi.useFakeTimers()
    const { programs, end } = heldProgram()
    const launched = spawnSupervisor('/payload.json', path.join(scratch, 'supervisor.log'), programs)
    expect(vi.getTimerCount()).toBe(1)
    end('SIGTERM')
    await launched
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('the wrappers hand their terminal to the command they are given', () => {
  it('the quality lock marks the command as run under the lock', async () => {
    const programs = new InMemoryPrograms(() => ({ exitCode: 6 }))
    expect(await runLocked(['tool', 'a', 'b'], programs)).toBe(6)
    expect(onlyCall(programs)).toEqual({ form: 'start', program: 'tool', args: ['a', 'b'], options: { ...TERMINAL, env: { ...process.env, [HELD_VARIABLE]: '1' } } })
    expect(await runLocked(['tool'], new InMemoryPrograms(() => ({ signal: 'SIGTERM' })))).toBe(143)
  })

  it('the slot runs the command in the environment of its caller', async () => {
    const programs = new InMemoryPrograms(() => ({ exitCode: 7 }))
    expect(await spawnInherited(['tool', 'a'], programs)).toBe(7)
    expect(onlyCall(programs)).toEqual({ form: 'start', program: 'tool', args: ['a'], options: TERMINAL })
    expect(await spawnInherited(['tool'], new InMemoryPrograms(() => ({ signal: 'SIGTERM' })))).toBe(143)
  })

  it('a command that did not start ends with 1 and is named', async () => {
    const written = vi.spyOn(process.stderr, 'write').mockReturnValue(true)
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const programs = new InMemoryPrograms(() => ABSENT)
    expect([await runLocked(['tool'], programs), await runInScratch(['tool'], {}, programs), await spawnInherited(['tool'], programs)]).toEqual([1, 1, 1])
    expect(written.mock.calls.map(([line]) => line)).toEqual(['[quality-lock] spawn tool ENOENT\n', '[run-root] spawn tool ENOENT\n'])
    expect(logged).toHaveBeenCalledWith(expect.stringMatching(/tool did not start: spawn tool ENOENT$/))
  })
})

describe('the scratch runner', () => {
  const before = new Map(FORWARDED.map(signal => [signal, process.listeners(signal)]))

  afterEach(() => {
    for (const signal of FORWARDED)
      process.listeners(signal).filter(listener => !before.get(signal)!.includes(listener)).forEach(listener => process.off(signal, listener))
  })

  function deliver(signal: typeof FORWARDED[number]): void {
    process.listeners(signal).filter(listener => !before.get(signal)!.includes(listener)).forEach(listener => listener(signal))
  }

  it('runs the command in the environment it is given', async () => {
    const programs = new InMemoryPrograms(() => ({ exitCode: 8 }))
    expect(await runInScratch(['tool', 'a'], { A: 'b' }, programs)).toBe(8)
    expect(onlyCall(programs)).toEqual({ form: 'start', program: 'tool', args: ['a'], options: { ...TERMINAL, env: { A: 'b' } } })
  })

  it('forwards a signal to the running command and none to one that has ended', async () => {
    const kill = vi.spyOn(process, 'kill').mockImplementationOnce(() => {
      throw new Error('kill ESRCH')
    }).mockReturnValue(true)
    const { programs, end } = heldProgram()
    const run = runInScratch(['tool'], {}, programs)
    FORWARDED.forEach(deliver)
    expect(kill.mock.calls).toEqual(FORWARDED.map(signal => [CHILD_PID, signal]))
    end('SIGTERM')
    expect(await run).toBe(143)
    deliver('SIGTERM')
    expect(kill).toHaveBeenCalledTimes(FORWARDED.length)
  })
})

describe('the matrix and the catalog', () => {
  it('a test of the matrix runs unseen, and its end is its verdict', async () => {
    const programs = new InMemoryPrograms()
    const { signal } = new AbortController()
    expect(await vitestRun('/tree', 'a.test.ts', signal, programs)).toBe('passed')
    expect(onlyCall(programs)).toEqual({ form: 'start', program: 'pnpm', args: ['--dir', '/tree', 'exec', 'vitest', 'run', 'a.test.ts'], options: { output: 'dropped', errors: 'dropped', stopOn: signal } })
    expect(await vitestRun('/tree', 'a.test.ts', signal, new InMemoryPrograms(() => ({ exitCode: 1 })))).toBe('failed')
    expect(await vitestRun('/tree', 'a.test.ts', signal, new InMemoryPrograms(() => ABSENT))).toBe('error')
    expect(await vitestRun('/tree', 'a.test.ts', signal, new InMemoryPrograms(() => ({ signal: 'SIGTERM' })))).toBe('interrupted')
  })

  it('a test stopped by the abort of the matrix is interrupted and is not started again', async () => {
    const programs = new InMemoryPrograms(() => ({ exitCode: 137 }))
    expect(await vitestRun('/tree', 'a.test.ts', AbortSignal.abort(), programs)).toBe('interrupted')
    expect(programs.calls).toHaveLength(1)
  })

  it('the catalog is rebuilt in the tree of the ref, into the bus it is given, for five minutes at most', () => {
    const programs = new InMemoryPrograms()
    expect(rebuildCatalogAt('main', '/bus.db', '/repo', programs)).toEqual({ kind: 'rebuilt' })
    expect(onlyCall(programs)).toMatchObject({ form: 'run', program: process.execPath, args: ['--import', 'tsx', 'scripts/cli/check-catalog.ts'], options: { cwd: scratch, env: { [BUS_DB_VARIABLE]: '/bus.db' }, timeoutMs: 300_000 } })
  })

  it('a rebuild of the catalog that fails says what the script printed', () => {
    expect(() => rebuildCatalogAt('main', '/bus.db', '/repo', new InMemoryPrograms(() => ({ exitCode: 1, errors: 'no graph' })))).toThrow(/^Command failed: .+check-catalog\.ts\nno graph$/)
  })
})
