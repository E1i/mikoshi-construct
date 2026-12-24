import type { Readable } from 'node:stream'
import { Buffer } from 'node:buffer'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import process from 'node:process'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { InMemoryPrograms, outputOf, processPrograms, unlessRefused } from '../../ports/child-process.js'

const NODE = process.execPath
const ABSENT = '/no/such/program'
const ENDED_WELL = { exitCode: 0, signal: null, startError: null, runError: null }
const TOO_LONG_AN_ARGUMENT = 'x'.repeat(8 * 1024 * 1024)
const STAYS_ALIVE = 'setInterval(() => {}, 1000)'

function script(code: string): string[] {
  return ['--eval', code]
}

async function textOf(stream: Readable | null): Promise<string> {
  let text = ''
  for await (const chunk of stream!)
    text += String(chunk)
  return text
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('the real form of the port', () => {
  it('a program that cannot be started is an answer of the port, not a thrown error', async () => {
    const absent = { exitCode: null, signal: null, runError: null, startError: { code: 'ENOENT', message: expect.stringContaining('ENOENT') } }
    expect(processPrograms.run(ABSENT, [])).toEqual({ ...absent, output: '', errors: '' })
    expect(processPrograms.runInTerminal(ABSENT, [])).toEqual(absent)
    const started = processPrograms.start(ABSENT, [], { input: 'piped' })
    expect(started).toMatchObject({ pid: null, input: null, output: null, errors: null })
    await expect(started.ended).resolves.toEqual(absent)
    expect(processPrograms.run(NODE, script('process.exit(3)'))).toEqual({ ...ENDED_WELL, exitCode: 3, output: '', errors: '' })
  })

  it('a start the system refuses at once is the same answer', async () => {
    const started = processPrograms.start(NODE, [TOO_LONG_AN_ARGUMENT])
    expect(started.pid).toBeNull()
    await expect(started.ended).resolves.toMatchObject({ exitCode: null, startError: { code: 'E2BIG' } })
    expect(started.refusedAtOnce).toMatchObject({ code: 'E2BIG' })
    expect(() => unlessRefused(started)).toThrow('E2BIG')
  })

  it('a program that is not there is not refused at once', async () => {
    const started = processPrograms.start(ABSENT, [])
    expect(started.refusedAtOnce).toBeUndefined()
    expect(unlessRefused(started)).toBe(started)
    await expect(started.ended).resolves.toMatchObject({ startError: { code: 'ENOENT' } })
  })

  it('a program run to its end gets its input, folder and environment and gives back both outputs', () => {
    const cwd = realpathSync(mkdtempSync(`${tmpdir()}/child-process-port-`))
    try {
      const code = 'process.stdin.on("data", d => process.stdout.write([d, process.cwd(), process.env.MARK].join("|"))); process.stderr.write("warned")'
      expect(processPrograms.run(NODE, script(code), { cwd, env: { ...process.env, MARK: 'marked' }, input: Buffer.from('given') })).toEqual({ ...ENDED_WELL, output: `given|${cwd}|marked`, errors: 'warned' })
    }
    finally {
      rmSync(cwd, { recursive: true, force: true })
    }
  })

  it('a program ended at the time limit or at the output limit did start, and the answer names the limit', () => {
    expect(processPrograms.run(NODE, script(STAYS_ALIVE), { timeoutMs: 300, endSignal: 'SIGKILL' })).toMatchObject({ exitCode: null, signal: 'SIGKILL', startError: null, runError: { code: 'ETIMEDOUT' } })
    const printsTwoMebibytes = script('process.stdout.write("x".repeat(2 * 1024 * 1024))')
    expect(processPrograms.run(NODE, printsTwoMebibytes)).toMatchObject({ startError: null, runError: { code: 'ENOBUFS' } })
    expect(processPrograms.run(NODE, printsTwoMebibytes, { outputLimit: 4 * 1024 * 1024 })).toMatchObject(ENDED_WELL)
  })

  it('dropped outputs are not kept, and shown errors are kept and written to the terminal of the caller', () => {
    const shown = vi.spyOn(process.stderr, 'write').mockReturnValue(true)
    const speaks = script('process.stdout.write("said"); process.stderr.write("warned")')
    expect(processPrograms.run(NODE, speaks, { output: 'dropped', errors: 'dropped' })).toEqual({ ...ENDED_WELL, output: '', errors: '' })
    expect(processPrograms.run(NODE, speaks)).toEqual({ ...ENDED_WELL, output: 'said', errors: 'warned' })
    expect(shown).not.toHaveBeenCalled()
    expect(processPrograms.run(NODE, speaks, { errors: 'shown' })).toEqual({ ...ENDED_WELL, output: 'said', errors: 'warned' })
    expect(shown.mock.calls).toEqual([['warned']])
  })

  it('a program run in the terminal of the caller answers how it ended', () => {
    expect(processPrograms.runInTerminal(NODE, script('process.exit(4)'))).toEqual({ ...ENDED_WELL, exitCode: 4 })
    expect(processPrograms.runInTerminal(NODE, script('process.kill(process.pid, "SIGKILL")'))).toEqual({ ...ENDED_WELL, exitCode: null, signal: 'SIGKILL' })
  })

  it('a program run in the terminal ends at its time limit and may be given no input', () => {
    expect(processPrograms.runInTerminal(NODE, script(STAYS_ALIVE), { timeoutMs: 300, endSignal: 'SIGKILL' })).toMatchObject({ exitCode: null, signal: 'SIGKILL', startError: null, runError: { code: 'ETIMEDOUT' } })
    const inputIsTheNullDevice = script('const fs = require("node:fs"); process.exit(fs.fstatSync(0).rdev === fs.statSync("/dev/null").rdev ? 0 : 5)')
    expect(processPrograms.runInTerminal(NODE, inputIsTheNullDevice, { input: 'dropped' })).toEqual(ENDED_WELL)
  })

  it('a program has exited before its end when a child of its own still holds its output', async () => {
    const leavesAChild = 'const child = require("node:child_process").spawn(process.execPath, ["--eval", "setInterval(() => {}, 1000)"], { detached: true, stdio: ["ignore", "inherit", "ignore"] }); process.stdout.write(String(child.pid), () => process.exit(6))'
    const started = processPrograms.start(NODE, script(leavesAChild))
    let ended = false
    void started.ended.then(() => {
      ended = true
    })
    const firstWords = new Promise<string>(resolve => started.output!.once('data', chunk => resolve(String(chunk))))
    started.errors!.resume()
    const child = Number(await firstWords)
    try {
      await expect(started.exited).resolves.toEqual({ ...ENDED_WELL, exitCode: 6 })
      expect(ended).toBe(false)
    }
    finally {
      process.kill(child, 'SIGKILL')
    }
    await expect(started.ended).resolves.toEqual({ ...ENDED_WELL, exitCode: 6 })
  })

  it('a started program is a handle with its pid, its streams and its end', async () => {
    const started = processPrograms.start(NODE, script('process.stdin.on("data", d => process.stdout.write(process.pid + " " + d)); process.stderr.write("warned")'), { input: 'piped' })
    started.input!.end('given')
    const [output, errors, end] = await Promise.all([textOf(started.output), textOf(started.errors), started.ended])
    expect(output).toBe(`${started.pid} given`)
    expect(errors).toBe('warned')
    expect(end).toEqual(ENDED_WELL)
  })

  it('a detached program leads a process group of its own and holds no stream of the caller', async () => {
    const started = processPrograms.start(NODE, script(STAYS_ALIVE), { detached: true })
    expect(started).toMatchObject({ input: null, output: null, errors: null })
    process.kill(-started.pid!, 'SIGKILL')
    await expect(started.ended).resolves.toEqual({ ...ENDED_WELL, exitCode: null, signal: 'SIGKILL' })
  })

  it('an abort stops a started program, before or after its start, and its end is the end it had', async () => {
    const stopped = { ...ENDED_WELL, exitCode: null, signal: 'SIGTERM' }
    const guard = new AbortController()
    const started = processPrograms.start(NODE, script(STAYS_ALIVE), { stopOn: guard.signal })
    guard.abort()
    await expect(started.ended).resolves.toEqual(stopped)
    await expect(processPrograms.start(NODE, script(STAYS_ALIVE), { stopOn: guard.signal }).ended).resolves.toEqual(stopped)
    await expect(processPrograms.start(ABSENT, [], { stopOn: guard.signal }).ended).resolves.toMatchObject({ startError: { code: 'ENOENT' } })
  })
})

describe('the port in memory', () => {
  it('the port in memory records the program, its arguments and its folder and starts nothing', async () => {
    const programs = new InMemoryPrograms(({ form }) => ({ output: `${form} said`, errors: 'warned' }))
    expect(programs.run(ABSENT, ['a'], { cwd: '/one' })).toEqual({ ...ENDED_WELL, output: 'run said', errors: 'warned' })
    expect(programs.runInTerminal(ABSENT, ['b'], { cwd: '/two' })).toEqual(ENDED_WELL)
    const started = programs.start(ABSENT, ['c'], { cwd: '/three' })
    expect(started).toMatchObject({ pid: 3, input: null })
    expect(await textOf(started.output)).toBe('start said')
    expect(await textOf(started.errors)).toBe('warned')
    await expect(started.ended).resolves.toEqual(ENDED_WELL)
    expect(programs.calls).toEqual([
      { form: 'run', program: ABSENT, args: ['a'], options: { cwd: '/one' } },
      { form: 'runInTerminal', program: ABSENT, args: ['b'], options: { cwd: '/two' } },
      { form: 'start', program: ABSENT, args: ['c'], options: { cwd: '/three' } },
    ])
  })

  it('gives the streams the caller asked for, as the real form does', () => {
    const programs = new InMemoryPrograms()
    expect(programs.start(ABSENT, [], { input: 'piped' }).input).not.toBeNull()
    expect(programs.start(ABSENT, [], { detached: true })).toMatchObject({ input: null, output: null, errors: null })
  })

  it('answers a failed start and an end by a signal with no exit code', async () => {
    const startError = { code: 'ENOENT', message: 'absent' }
    const refused = new InMemoryPrograms(() => ({ startError }))
    expect(refused.run(ABSENT, [])).toMatchObject({ exitCode: null, startError })
    const started = refused.start(ABSENT, [])
    expect(started).toMatchObject({ pid: null, output: null })
    await expect(started.ended).resolves.toMatchObject({ exitCode: null, startError })
    expect(new InMemoryPrograms(() => ({ signal: 'SIGTERM' })).run(ABSENT, [])).toMatchObject({ exitCode: null, signal: 'SIGTERM' })
  })
})

describe('the output of a program that has to succeed', () => {
  it('is the output, and a failure names the command and what it wrote to its errors', () => {
    expect(outputOf('tool', ['x'], {}, new InMemoryPrograms(() => ({ output: 'said' })))).toBe('said')
    expect(() => outputOf('tool', ['x', 'y'], {}, new InMemoryPrograms(() => ({ exitCode: 1, errors: 'why' })))).toThrow(/^Command failed: tool x y\nwhy$/)
    expect(() => outputOf('tool', ['x'], {}, new InMemoryPrograms(() => ({ signal: 'SIGTERM' })))).toThrow(/^Command failed: tool x$/)
  })

  it('a failed start and a run ended at a limit throw their own message', () => {
    expect(() => outputOf('tool', [], {}, new InMemoryPrograms(() => ({ startError: { code: 'ENOENT', message: 'tool is absent' } })))).toThrow(/^tool is absent$/)
    expect(() => outputOf('tool', [], {}, new InMemoryPrograms(() => ({ runError: { code: 'ETIMEDOUT', message: 'tool ran too long' } })))).toThrow(/^tool ran too long$/)
  })

  it('runs on the real form when no port is given', () => {
    expect(outputOf(NODE, script('process.stdout.write("said")'))).toBe('said')
  })
})
