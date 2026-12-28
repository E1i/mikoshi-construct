import type { AnswerRun } from '../../nodes/answer/duties/client.js'
import type { DetachedSpawn } from '../../nodes/launch/launch-starter.js'
import type { TimedShell, WitnessOutcome } from '../../nodes/witness/witness-executor.js'
import type { ProgramAnswer, ProgramEnd, Programs, StartedProgram, StartOptions } from '../../ports/child-process.js'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { PassThrough } from 'node:stream'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { specifiersIn } from '../../contract/module-graph/imports.js'
import { sourceFiles } from '../../contract/module-graph/ownership.js'
import { Rejection } from '../../core/events/stored-event.js'
import { MACHINE_DIR_VARIABLE, MACHINE_SMOKE_FILE } from '../../core/quality/machine-sessions.js'
import { treePullRequestsOf } from '../../core/repositories/tree-pull-request-repository.js'
import { spawnClient } from '../../nodes/answer/duties/client.js'
import { spawnDetached } from '../../nodes/launch/launch-starter.js'
import { claudeResume } from '../../nodes/launch/tree-pr-process.js'
import { versionSmokeOnTheMachine } from '../../nodes/merge/version-smoke.js'
import { realTimedShell, WitnessExecutor } from '../../nodes/witness/witness-executor.js'
import { UNCHECKED } from '../../policy/witness-denial.js'
import { InMemoryPrograms } from '../../ports/child-process.js'
import { InMemoryGh } from '../../ports/gh.js'
import { witnessEnv } from '../../ports/session.js'
import { busOnFakeStore, treePrBusOnFakeStore } from '../bus/bus-fake.js'
import { claudeClient } from '../client/claude-client.js'

vi.mock('node:child_process', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:child_process')>()
  const refused = (): never => {
    throw new Error('a process was started past the port in memory')
  }
  return { ...real, spawn: refused, spawnSync: refused, exec: refused, execSync: refused, execFile: refused, execFileSync: refused }
})

const SERVE = { command: 'node server.mjs', url: 'http://127.0.0.1:9/' }

const serving = vi.hoisted(() => ({ readyTimeoutMs: 5_000 }))

vi.mock('../../ports/serve-record.js', () => ({ serveRecordAt: () => ({ ...SERVE, ...serving }) }))

vi.mock('node:timers/promises', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:timers/promises')>()
  const graceMs = 2_000
  const pause = async (ms: number): Promise<void> => new Promise((resolve) => {
    if (ms < graceMs)
      setImmediate(resolve)
  })
  return { ...real, setTimeout: pause }
})

const ROOT = path.resolve(import.meta.dirname, '../../..')
const CHILD_PROCESS = /^(?:node:)?child_process$/
const PID = 4242
const CARD = 3128
const CLIENT = 'the-client'
const LIMIT_MS = 40
const MAIN = 'a'.repeat(40)
const A_DESCRIPTOR = expect.any(Number) as unknown
const ENDED_WELL: ProgramEnd = { exitCode: 0, signal: null, startError: null, runError: null }
const MISSING: ProgramAnswer = { startError: { code: 'ENOENT', message: 'spawn ENOENT' } }

const REFUSED_AT_ONCE: ProgramAnswer = { refusedAtOnce: { code: 'E2BIG', message: 'spawn E2BIG' } }

const roots: string[] = []

async function settled(): Promise<void> {
  await new Promise(resolve => setImmediate(resolve))
}

function heldClock(): { at: number } {
  const clock = { at: 0 }
  vi.spyOn(performance, 'now').mockImplementation(() => clock.at)
  return clock
}

afterEach(() => {
  vi.restoreAllMocks()
  serving.readyTimeoutMs = 5_000
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function scratch(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'nodes-port-'))
  roots.push(root)
  return root
}

interface HeldProgram {
  programs: Programs
  options: () => StartOptions | undefined
  input: PassThrough
  output: PassThrough
  exit: (end: Partial<ProgramEnd>) => void
  close: (end: Partial<ProgramEnd>) => void
}

function heldEnd(): { promise: Promise<ProgramEnd>, resolve: (end: ProgramEnd) => void } {
  let settle: (end: ProgramEnd) => void = () => {}
  const promise = new Promise<ProgramEnd>((resolve) => {
    settle = resolve
  })
  return { promise, resolve: end => settle(end) }
}

function heldProgram(): HeldProgram {
  const [exited, ended] = [heldEnd(), heldEnd()]
  const [input, output, errors] = [new PassThrough(), new PassThrough(), new PassThrough()]
  const program: StartedProgram = { pid: PID, input, output, errors, exited: exited.promise, ended: ended.promise }
  let seen: StartOptions | undefined
  const programs: Programs = Object.assign(new InMemoryPrograms(), {
    start: (_program: string, _args: readonly string[], options?: StartOptions) => {
      seen = options
      return program
    },
  })
  return {
    programs,
    options: () => seen,
    input,
    output,
    exit: end => exited.resolve({ ...ENDED_WELL, ...end }),
    close: (end) => {
      exited.resolve({ ...ENDED_WELL, ...end })
      ended.resolve({ ...ENDED_WELL, ...end })
    },
  }
}

describe('scripts/nodes starts its programs through the port', () => {
  it('no file of scripts/nodes imports node:child_process', () => {
    const files = sourceFiles(ROOT, ['scripts/nodes'])
    expect(files).toContain('scripts/nodes/witness/witness-executor.ts')
    expect(files.filter(file => specifiersIn(file, readFileSync(path.join(ROOT, file), 'utf8')).some(({ text }) => CHILD_PROCESS.test(text)))).toEqual([])
  })
})

describe('the witness node', () => {
  const BROWSER_WITNESS = `node scripts/construct/browser-lab.mjs page ${SERVE.url}`

  interface WitnessOnMain {
    command: string
    programs: Programs
    shell?: TimedShell
    complete?: () => void
  }

  async function witnessedOnMain({ command, programs, shell = vi.fn<TimedShell>(), complete = () => {} }: WitnessOnMain): Promise<WitnessOutcome> {
    const executor = new WitnessExecutor({
      cards: {
        subjectOf: cardId => ({ cardId, cardBody: 'd'.repeat(12), creates: [], acceptance: [{ criterion: 'W1: the page is there', command }], invariants: [] }),
        eventsOf: () => [],
        latestEvent: () => null,
        pullRequestsOf: () => [],
        closedWaitIds: () => [],
      },
      tasks: {
        assertHeld: () => {},
        complete,
        fail: () => 'queued',
        appendEvent: () => true,
        openOwnerWait: () => 'Q1',
        recordChildStarted: () => true,
        recordChildEnded: () => true,
        isStaleLease: () => false,
        baseOfKey: () => undefined,
        instanceOf: () => ({ instance: 'i-1', generation: 'g-1' }),
        budgetMs: 60_000,
      },
      env: {},
      clock: () => new Date('2026-12-25T10:00:00.000Z'),
      trees: { baseOf: async () => MAIN, withTree: async (_base, run) => run('/tree') },
      shell,
      log: () => {},
      programs,
    })
    return executor.run({ taskKey: `witness:${CARD}:-:${MAIN}`, queue: 'witness', cardId: CARD, pr: null, head: MAIN, leaseGen: 1, actor: 'worker:witness:w' })
  }

  it('a witness runs through the port it is given and a killed run is told from a red one', async () => {
    const red = new InMemoryPrograms(() => ({ exitCode: 1 }))
    const started: number[] = []
    expect(await realTimedShell('pnpm test', '/tree', 60_000, pid => started.push(pid), red)).toMatchObject({ status: 1, signal: null, timedOut: false })
    expect(started).toEqual([1])
    expect(red.calls).toEqual([{
      form: 'start',
      program: process.execPath,
      args: ['-e', expect.stringContaining('SIGKILL'), '60000', 'pnpm test'],
      options: { cwd: '/tree', env: witnessEnv(), detached: true, output: 'piped', errors: 'piped' },
    }])
    expect(await realTimedShell('pnpm test', '/tree', 60_000, undefined, new InMemoryPrograms(() => ({ signal: 'SIGKILL' })))).toMatchObject({ status: null, signal: 'SIGKILL', timedOut: false })
  })

  it('a runner killed before the limit is not a timeout when its streams close after the limit', async () => {
    const held = heldProgram()
    const clock = heldClock()
    const run = realTimedShell('pnpm test', '/tree', LIMIT_MS, undefined, held.programs)
    held.exit({ exitCode: null, signal: 'SIGKILL' })
    await settled()
    clock.at = 2 * LIMIT_MS
    held.close({ exitCode: null, signal: 'SIGKILL' })
    expect(await run).toMatchObject({ status: null, signal: 'SIGKILL', timedOut: false })
  })

  it('a runner killed at the limit is a timeout', async () => {
    const held = heldProgram()
    const clock = heldClock()
    const run = realTimedShell('pnpm test', '/tree', LIMIT_MS, undefined, held.programs)
    clock.at = LIMIT_MS
    held.close({ exitCode: null, signal: 'SIGKILL' })
    expect(await run).toMatchObject({ status: null, timedOut: true })
  })

  it('a runner that could not start has no status and names no pid', async () => {
    const started = vi.fn()
    expect(await realTimedShell('pnpm test', '/tree', 60_000, started, new InMemoryPrograms(() => MISSING))).toEqual({ status: null, output: '', signal: null, timedOut: false })
    expect(started).not.toHaveBeenCalled()
  })

  it('the server of a browser witness is started through the port, and its early exit leaves the witness unchecked', async () => {
    const programs = new InMemoryPrograms(() => MISSING)
    const shell = vi.fn<TimedShell>()
    const outcome = await witnessedOnMain({ command: BROWSER_WITNESS, programs, shell })
    expect(outcome).toMatchObject({ verdict: UNCHECKED, detail: expect.stringContaining('the serve command "node server.mjs" exited before') as unknown })
    expect(programs.calls).toEqual([{ form: 'start', program: 'bash', args: ['-c', SERVE.command], options: { cwd: '/tree', env: witnessEnv(), detached: true, errors: 'piped' } }])
    expect(shell).not.toHaveBeenCalled()
  })

  it('a runner the system refuses at once is a thrown error and records no verdict', async () => {
    const programs = new InMemoryPrograms(() => REFUSED_AT_ONCE)
    const shell: TimedShell = async (command, cwd, timeoutMs, started) => realTimedShell(command, cwd, timeoutMs, started, programs)
    const complete = vi.fn()
    await expect(shell('pnpm test', '/tree', 60_000)).rejects.toThrow('spawn E2BIG')
    await expect(witnessedOnMain({ command: 'pnpm test', programs, shell, complete })).rejects.toThrow('spawn E2BIG')
    expect(complete).not.toHaveBeenCalled()
  })

  it('a server the system refuses at once is a thrown error and records no verdict', async () => {
    const complete = vi.fn()
    await expect(witnessedOnMain({ command: BROWSER_WITNESS, programs: new InMemoryPrograms(() => REFUSED_AT_ONCE), complete })).rejects.toThrow('spawn E2BIG')
    expect(complete).not.toHaveBeenCalled()
  })

  it('a server that exited is told as exited while a child of it still holds its errors', async () => {
    vi.spyOn(process, 'kill').mockReturnValue(true)
    const held = heldProgram()
    held.exit({ exitCode: 1 })
    expect(await witnessedOnMain({ command: BROWSER_WITNESS, programs: held.programs })).toMatchObject({ verdict: UNCHECKED, detail: expect.stringContaining('the serve command "node server.mjs" exited before') as unknown })
  })

  it('stopping the server signals its process group and waits for its exit, not for its streams', async () => {
    serving.readyTimeoutMs = 0
    const held = heldProgram()
    const kill = vi.spyOn(process, 'kill').mockImplementation((_target, signal) => {
      if (signal === 'SIGTERM')
        held.exit({ exitCode: null, signal })
      return true
    })
    expect(await witnessedOnMain({ command: BROWSER_WITNESS, programs: held.programs })).toMatchObject({ verdict: UNCHECKED, detail: expect.stringContaining('did not answer within 0 ms') as unknown })
    expect(kill.mock.calls).toEqual([[-PID, 'SIGTERM'], [-PID, 'SIGKILL']])
  })
})

describe('the client of the answer node', () => {
  function answerRun(over: Partial<AnswerRun> = {}): AnswerRun {
    const root = scratch()
    return { cwd: '/tree', command: CLIENT, argv: ['answer'], stdoutPath: path.join(root, 'out.log'), stderrPath: path.join(root, 'err.log'), env: { KEPT: 'yes' }, ...over }
  }

  it('runs to its end through the port, and its output is logged and handed over line by line', async () => {
    const held = heldProgram()
    const lines: string[] = []
    const { signal } = new AbortController()
    const run = answerRun({ signal, onLine: line => lines.push(line) })
    const code = spawnClient(run, held.programs)
    expect(held.options()).toEqual({ cwd: '/tree', env: { KEPT: 'yes' }, output: 'piped', errors: A_DESCRIPTOR, stopOn: signal })
    held.output.write('one\ntw')
    held.output.write('o\nlast')
    await vi.waitFor(() => expect(lines).toEqual(['one', 'two']))
    held.close({ exitCode: 3 })
    expect(await code).toBe(3)
    expect(lines).toEqual(['one', 'two', 'last'])
    expect(readFileSync(run.stdoutPath, 'utf8')).toBe('one\ntwo\nlast')
  })

  it('hands over its pid and the signal that ended it', async () => {
    const signalled = vi.fn()
    const started = vi.fn(() => signalled)
    expect(await spawnClient(answerRun({ started }), new InMemoryPrograms(() => ({ signal: 'SIGKILL' })))).toBe(1)
    expect(started).toHaveBeenCalledWith(1)
    expect(signalled).toHaveBeenCalledWith('SIGKILL')
  })

  it('a client that could not start is a thrown error with the message of the port', async () => {
    const started = vi.fn()
    await expect(spawnClient(answerRun({ started }), new InMemoryPrograms(() => MISSING))).rejects.toThrow('spawn ENOENT')
    expect(started).not.toHaveBeenCalled()
  })

  it('an abort ends the wait before the program ends', async () => {
    const held = heldProgram()
    const guard = new AbortController()
    const run = spawnClient(answerRun({ signal: guard.signal }), held.programs)
    guard.abort()
    await expect(run).rejects.toMatchObject({ name: 'AbortError' })
    held.close({ exitCode: null, signal: 'SIGTERM' })
  })
})

describe('the launch node', () => {
  function cardSession(over: Partial<DetachedSpawn> = {}): DetachedSpawn {
    return { command: 'sh', args: ['-c', CLIENT], cwd: '/tree', env: { KEPT: 'yes' }, input: 'the prompt', log: path.join(scratch(), 'logs', 'log-7.txt'), ...over }
  }

  it('starts a card session detached with its prompt on the input and its log as both outputs', async () => {
    const held = heldProgram()
    const ended = vi.fn()
    expect(spawnDetached(cardSession({ ended }), held.programs)).toBe(PID)
    expect(held.options()).toEqual({ cwd: '/tree', env: { KEPT: 'yes' }, detached: true, input: 'piped', output: A_DESCRIPTOR, errors: A_DESCRIPTOR })
    expect(held.options()!.output).toBe(held.options()!.errors)
    expect(String(held.input.read())).toBe('the prompt')
    expect(held.input.writableEnded).toBe(true)
    expect(ended).not.toHaveBeenCalled()
    held.exit({ exitCode: null, signal: 'SIGKILL' })
    await vi.waitFor(() => expect(ended).toHaveBeenCalledWith(null, 'SIGKILL'))
  })

  it('a card session that did not start is a thrown error and has no end', async () => {
    const ended = vi.fn()
    expect(() => spawnDetached(cardSession({ ended }), new InMemoryPrograms(() => MISSING))).toThrow('sh did not start')
    await settled()
    expect(ended).not.toHaveBeenCalled()
  })

  it('a card session the system refuses at once is a thrown error with its cause', () => {
    expect(() => spawnDetached(cardSession(), new InMemoryPrograms(() => REFUSED_AT_ONCE))).toThrow('spawn E2BIG')
  })

  function resumedOn(programs: Programs): boolean {
    const root = scratch()
    const busPath = path.join(root, 'bus.db')
    const { appendEvent, openBus } = busOnFakeStore(DatabaseSync, Rejection)
    const db = openBus(busPath)
    appendEvent(db, { ts: '2026-12-25T09:00:00.000Z', type: 'card.started', actor: 'worker:launch:1', cardId: CARD, pr: null, head: null, dedupeKey: `card.started:launch:${CARD}:1`, payload: { session: 'card-session', worktree: root, branch: 'feat/x' }, legacy: false })
    db.close()
    writeFileSync(path.join(root, 'construct.json'), JSON.stringify({ harness: { command: 'pnpm run quality' }, shift: { prepush: ['pnpm lint'] } }))
    return claudeResume(treePullRequestsOf(treePrBusOnFakeStore(DatabaseSync, Rejection)), claudeClient, busPath, process.env, CLIENT, 5_000, programs)(CARD, root, 'merge a fresh origin/main')
  }

  it('the child of the tree pull request runs in the terminal without an input, under its time limit', () => {
    const programs = new InMemoryPrograms()
    expect(resumedOn(programs)).toBe(true)
    expect(programs.calls).toEqual([{
      form: 'runInTerminal',
      program: CLIENT,
      args: expect.arrayContaining(['card-session', 'merge a fresh origin/main']) as unknown,
      options: { cwd: expect.stringContaining('nodes-port-') as unknown, env: expect.any(Object) as unknown, input: 'dropped', timeoutMs: 5_000, endSignal: 'SIGKILL' },
    }])
  })

  it('a child that failed, did not start or ran past its limit did not resume the card', () => {
    const ends: ProgramAnswer[] = [{ exitCode: 1 }, MISSING, { signal: 'SIGKILL', runError: { code: 'ETIMEDOUT', message: 'spawnSync ETIMEDOUT' } }, { exitCode: 0, runError: { code: 'ETIMEDOUT', message: 'spawnSync ETIMEDOUT' } }]
    expect(ends.map(end => resumedOn(new InMemoryPrograms(() => end)))).toEqual([false, false, false, false])
  })
})

describe('the merge node', () => {
  it('a consumer smoke the port could not start is not a started one', () => {
    const machine = scratch()
    writeFileSync(path.join(machine, MACHINE_SMOKE_FILE), JSON.stringify({ scratchRepo: 'scratch/consumer', remote: 'git@example.com:scratch/consumer.git', browserLab: '/opt/browser-lab/cli.js' }))
    const smokeOn = (programs: Programs) => versionSmokeOnTheMachine(machine, { [MACHINE_DIR_VARIABLE]: machine }, Date.now, new InMemoryGh(() => '{}').port(), () => 'git@github.com:owner/product.git', programs).onHead('a'.repeat(40), () => [])
    expect(smokeOn(new InMemoryPrograms()).kind).toBe('started')
    expect(smokeOn(new InMemoryPrograms(() => MISSING)).kind).not.toBe('started')
    expect(smokeOn(new InMemoryPrograms(() => REFUSED_AT_ONCE))).toMatchObject({ kind: 'not_started', why: expect.stringContaining('spawn E2BIG') as unknown })
  })
})
