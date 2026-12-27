import type { RequestToolsPort } from '../../core/repositories/window-request-repository.js'
import type { ProgramAnswer, ProgramEnd, Programs } from '../../ports/child-process.js'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { specifiersIn } from '../../contract/module-graph/imports.js'
import { sourceFiles } from '../../contract/module-graph/ownership.js'
import { roleStampOf } from '../../policy/role-contract.js'
import { InMemoryPrograms } from '../../ports/child-process.js'
import { factoryText } from '../../ports/repository-text.js'
import { EXIT_REQUEST_VARIABLE, LOOP_PID_VARIABLE, WINDOW_MARK, WINDOW_VARIABLE } from '../../ports/session.js'
import { LOADED_ROLE_VARIABLE } from '../../window/eddies-measure.js'
import { claudeArgv, runSession, runTabSession, sessionScript, TAB_MODE } from '../../window/loop.js'
import { runRoute } from '../../window/miko.js'
import { HANDOFF_WRITE_SCRIPT, realPreCompactDeps } from '../../window/pre-compact.js'
import { runTurnWatchRoot, TURN_WATCH_ROOT } from '../../window/turn-watch.js'
import { projectionsOnTheFake } from '../bus/merge-bench.js'
import { realRequestTools } from '../bus/window-requests-on.js'
import { claudeClient } from '../client/claude-client.js'

const ROOT = path.resolve(import.meta.dirname, '../../..')
const CHILD_PROCESS = /^(?:node:)?child_process$/
const CLIENT = 'the-client'
const PID = 4242
const POLL_MS = 5
const MISSING: ProgramAnswer = { startError: { code: 'ENOENT', message: 'spawn ENOENT' } }
const REFUSED_AT_ONCE: ProgramAnswer = { refusedAtOnce: { code: 'E2BIG', message: 'spawn E2BIG' } }
const KILLED: ProgramAnswer = { signal: 'SIGKILL' }

const roots: string[] = []

afterEach(() => {
  vi.restoreAllMocks()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function scratch(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'window-port-'))
  roots.push(root)
  return root
}

function heldClient(): { programs: Programs, end: (end: Partial<ProgramEnd>) => void } {
  let settle: (end: ProgramEnd) => void = () => {}
  const ended = new Promise<ProgramEnd>((resolve) => {
    settle = resolve
  })
  const programs: Programs = Object.assign(new InMemoryPrograms(), {
    start: () => ({ pid: PID, input: null, output: null, errors: null, exited: ended, ended }),
  })
  return { programs, end: end => settle({ exitCode: null, signal: null, startError: null, runError: null, ...end }) }
}

describe('scripts/window starts its programs through the port', () => {
  it('no file of scripts/window imports node:child_process', () => {
    const files = sourceFiles(ROOT, ['scripts/window'])
    expect(files).toContain('scripts/window/loop.ts')
    expect(files.filter(file => specifiersIn(file, readFileSync(path.join(ROOT, file), 'utf8')).some(({ text }) => CHILD_PROCESS.test(text)))).toEqual([])
  })
})

describe('the client of the window', () => {
  const stamp = roleStampOf('window', factoryText)

  async function sessionOn(programs: Programs, request = path.join(scratch(), 'request')): ReturnType<typeof runSession> {
    return runSession(CLIENT, 'go on', request, { KEPT: 'yes' }, () => null, POLL_MS, () => stamp, programs)
  }

  it('the loop starts the client with the terminal of the person through the port it is given', async () => {
    const programs = new InMemoryPrograms(() => ({ exitCode: 3 }))
    const request = path.join(scratch(), 'request')
    expect(await sessionOn(programs, request)).toEqual({ code: 3, signal: null })
    expect(programs.calls).toEqual([{
      form: 'start',
      program: 'sh',
      args: claudeArgv(CLIENT, 'go on'),
      options: {
        input: 'terminal',
        output: 'terminal',
        errors: 'terminal',
        env: expect.objectContaining({ KEPT: 'yes', [LOOP_PID_VARIABLE]: String(process.pid), [WINDOW_VARIABLE]: WINDOW_MARK, [EXIT_REQUEST_VARIABLE]: request, [LOADED_ROLE_VARIABLE]: JSON.stringify(stamp) }) as unknown,
      },
    }])
  })

  it('the loop tells the signal that ended the client, and a client that did not start has no code and no signal', async () => {
    expect(await sessionOn(new InMemoryPrograms(() => ({ signal: 'SIGINT' })))).toEqual({ code: null, signal: 'SIGINT' })
    expect(await sessionOn(new InMemoryPrograms(() => MISSING))).toEqual({ code: null, signal: null })
  })

  it('a client the system refuses at once is a thrown error', async () => {
    await expect(sessionOn(new InMemoryPrograms(() => REFUSED_AT_ONCE))).rejects.toThrow('spawn E2BIG')
  })

  it('an exit request ends the client with SIGTERM, and one that meets a gone client changes nothing', async () => {
    const held = heldClient()
    const kill = vi.spyOn(process, 'kill').mockImplementation(() => {
      throw Object.assign(new Error('kill ESRCH'), { code: 'ESRCH' })
    })
    const request = path.join(scratch(), 'request')
    const session = sessionOn(held.programs, request)
    writeFileSync(request, '')
    await vi.waitFor(() => expect(kill).toHaveBeenCalled())
    expect(kill.mock.calls).toEqual([[PID, 'SIGTERM']])
    expect(existsSync(request)).toBe(false)
    held.end({ signal: 'SIGTERM' })
    expect(await session).toEqual({ code: null, signal: 'SIGTERM' })
  })

  it('a tab hands its terminal to the client and ends with its code, or 1 when it has none', () => {
    const programs = new InMemoryPrograms(() => ({ exitCode: 7 }))
    expect(runTabSession(CLIENT, ['the word'], { KEPT: 'yes' }, programs)).toBe(7)
    expect(programs.calls).toEqual([{
      form: 'runInTerminal',
      program: 'sh',
      args: ['-c', sessionScript(CLIENT), 'miko', 'the word'],
      options: { env: { KEPT: 'yes', [LOOP_PID_VARIABLE]: '', [EXIT_REQUEST_VARIABLE]: '', [LOADED_ROLE_VARIABLE]: '', [WINDOW_VARIABLE]: TAB_MODE } },
    }])
    expect([MISSING, KILLED].map(end => runTabSession(CLIENT, [], {}, new InMemoryPrograms(() => end)))).toEqual([1, 1])
  })
})

describe('the scripts that hand their terminal over', () => {
  it.each([
    ['miko', (programs: Programs) => runRoute({ script: '/x/exit-root.ts', args: ['--now'] }, programs), ['/x/exit-root.ts', '--now']],
    ['the turn watch', (programs: Programs) => runTurnWatchRoot(['--now'], programs), [TURN_WATCH_ROOT, '--now']],
  ] as const)('%s runs its script in the terminal and ends with its code, or 1 when it has none', (_name, run, args) => {
    const programs = new InMemoryPrograms(() => ({ exitCode: 5 }))
    expect(run(programs)).toBe(5)
    expect(programs.calls).toEqual([{ form: 'runInTerminal', program: process.execPath, args: [...process.execArgv, ...args], options: {} }])
    expect([MISSING, KILLED].map(end => run(new InMemoryPrograms(() => end)))).toEqual([1, 1])
  })
})

describe('the insurance handoff', () => {
  const HANDOFF = '/h/miko.md'

  function writtenOn(programs: Programs): { status: number | null, stderr: string } {
    return realPreCompactDeps(claudeClient, { KEPT: 'yes' }, Date.now, scratch(), programs).handoffWrite(HANDOFF, 'the draft')
  }

  it('is written by the handoff command from a draft that is gone afterwards', () => {
    const drafts: string[] = []
    const programs = new InMemoryPrograms(({ args }) => {
      drafts.push(readFileSync(args.at(-1)!, 'utf8'))
      return { exitCode: 2, errors: 'refused' }
    })
    expect(writtenOn(programs)).toEqual({ status: 2, stderr: 'refused' })
    expect(drafts).toEqual(['the draft'])
    expect(programs.calls).toEqual([{
      form: 'run',
      program: process.execPath,
      args: ['--import', 'tsx', HANDOFF_WRITE_SCRIPT, HANDOFF, expect.stringMatching(/draft\.md$/) as unknown],
      options: { cwd: `${ROOT}${path.sep}`, env: { KEPT: 'yes' }, timeoutMs: 20_000 },
    }])
    expect(existsSync(programs.calls[0]!.args.at(-1)!)).toBe(false)
  })

  it('a command that did not start or ran past its limit gives the message of the port', () => {
    expect(writtenOn(new InMemoryPrograms(() => MISSING))).toEqual({ status: null, stderr: 'spawn ENOENT' })
    expect(writtenOn(new InMemoryPrograms(() => ({ ...KILLED, errors: 'half a line', runError: { code: 'ETIMEDOUT', message: 'spawnSync ETIMEDOUT' } })))).toEqual({ status: null, stderr: 'spawnSync ETIMEDOUT' })
  })
})

describe('the tree cut of a window request', () => {
  function cutOn(programs: Programs): void {
    const root = scratch()
    const db = new DatabaseSync(':memory:')
    try {
      realRequestTools({} as RequestToolsPort, db, path.join(root, 'bus.db'), '/repo', { KEPT: 'yes', [WINDOW_VARIABLE]: 'tab' }, projectionsOnTheFake(), {} as Parameters<typeof realRequestTools>[6], programs).cutTree('feat/x', '#7 x')
    }
    finally {
      db.close()
    }
  }

  it('starts the task in the repository without the marks of a window', () => {
    const programs = new InMemoryPrograms()
    cutOn(programs)
    expect(programs.calls).toEqual([{
      form: 'run',
      program: 'pnpm',
      args: ['--silent', 'task:start', 'feat/x', '--card', '#7 x'],
      options: { cwd: '/repo', env: { KEPT: 'yes', [WINDOW_VARIABLE]: '', [LOOP_PID_VARIABLE]: '', [EXIT_REQUEST_VARIABLE]: '' } },
    }])
  })

  it('a refused or missing task start is a thrown error with its words', () => {
    expect(() => cutOn(new InMemoryPrograms(() => ({ exitCode: 1, errors: 'the branch is held' })))).toThrow('Command failed: pnpm --silent task:start feat/x --card #7 x\nthe branch is held')
    expect(() => cutOn(new InMemoryPrograms(() => MISSING))).toThrow('spawn ENOENT')
  })
})
