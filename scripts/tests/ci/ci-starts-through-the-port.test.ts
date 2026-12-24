import type { ProgramCall } from '../../ports/child-process.js'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CONTRACT_BUMP_ARGS, contractBump, contractBumpGate, eslint, lintGate } from '../../ci/prepush.js'
import { collectedInCi } from '../../ci/sandbox-liveness.js'
import { cruise } from '../../ci/select.js'
import { runVitest, testScript } from '../../ci/test-command.js'
import { specifiersIn } from '../../contract/module-graph/imports.js'
import { InMemoryPrograms } from '../../ports/child-process.js'

vi.mock('node:child_process', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:child_process')>()
  const refused = (): never => {
    throw new Error('a process was started past the port in memory')
  }
  return { ...real, spawn: refused, spawnSync: refused, exec: refused, execSync: refused, execFile: refused, execFileSync: refused }
})

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..', '..')
const CI_FOLDER = 'scripts/ci'
const CHILD_PROCESS = /^(?:node:)?child_process$/
const STILL_PAST_THE_PORT = ['browser-tests-ran.mjs', 'sandbox-trace-child.mjs', 'sandbox-trace.ts'].map(file => `${CI_FOLDER}/${file}`)
const WIDE_OUTPUT = 64 * 1024 * 1024
const ABSENT = { startError: { code: 'ENOENT', message: 'spawnSync tool ENOENT' } }
const CUT_SHORT = { exitCode: null, output: '{"modules":', runError: { code: 'ENOBUFS', message: 'spawnSync tool ENOBUFS' } }

afterEach(() => {
  vi.restoreAllMocks()
})

function onlyCall({ calls }: InMemoryPrograms): ProgramCall {
  expect(calls).toHaveLength(1)
  return calls[0]!
}

function valueOf(args: readonly string[], flag: string): string {
  return args.find(arg => arg.startsWith(flag))!.slice(flag.length)
}

describe('the checks before a push start programs through the port', () => {
  it('only the sandbox trace and the browser check of scripts/ci import node:child_process', () => {
    const files = readdirSync(path.join(REPO_ROOT, CI_FOLDER), { recursive: true, encoding: 'utf8' }).filter(file => /\.(?:ts|mjs)$/.test(file)).map(file => `${CI_FOLDER}/${file}`)
    const past = files.filter(file => specifiersIn(file, readFileSync(path.join(REPO_ROOT, file), 'utf8')).some(({ text }) => CHILD_PROCESS.test(text)))
    expect(past.sort()).toEqual(STILL_PAST_THE_PORT)
  })
})

describe('the dependency reader', () => {
  it('reads the graph of the repository under a wide output limit', () => {
    const programs = new InMemoryPrograms(() => ({ exitCode: 1, output: JSON.stringify({ modules: [{ source: 'a.ts', dependencies: [{ resolved: 'b.ts' }] }] }) }))
    expect(cruise(programs)).toEqual(new Map([['a.ts', ['b.ts']]]))
    expect(onlyCall(programs)).toEqual({
      form: 'run',
      program: process.execPath,
      args: [path.join(REPO_ROOT, 'node_modules/dependency-cruiser/bin/dependency-cruiser.mjs'), '--config', '.dependency-cruiser.mjs', '--output-type', 'json', 'scripts', 'src', 'tests'],
      options: { cwd: REPO_ROOT, outputLimit: 256 * 1024 * 1024 },
    })
  })

  it('the dependency reader that cannot be started is told from one that found nothing', () => {
    expect(() => cruise(new InMemoryPrograms(() => ABSENT))).toThrow('depcruise did not start: spawnSync tool ENOENT')
    expect(() => cruise(new InMemoryPrograms(() => CUT_SHORT))).toThrow('depcruise did not finish: spawnSync tool ENOBUFS')
    expect(() => cruise(new InMemoryPrograms(() => ({ exitCode: 1, errors: 'no config' })))).toThrow('depcruise printed no result: no config')
    expect(cruise(new InMemoryPrograms(() => ({ output: '{"modules":[]}' })))).toEqual(new Map())
  })
})

describe('the test command', () => {
  it('runs the test script in the terminal without its input and reads the report it wrote', () => {
    const written = { testResults: [] }
    const programs = new InMemoryPrograms(({ args }) => {
      writeFileSync(valueOf(args, '--outputFile.json='), JSON.stringify(written))
      return { exitCode: 1 }
    })
    expect(runVitest(['a.test.ts'], { A: 'b' }, REPO_ROOT, programs)).toEqual({ status: 1, report: written, error: null })
    const [command, ...script] = testScript()
    expect(onlyCall(programs)).toEqual({
      form: 'runInTerminal',
      program: command,
      args: [...script, 'a.test.ts', '--reporter=default', '--reporter=json', expect.stringMatching(/^--outputFile\.json=.+report\.json$/)],
      options: { cwd: REPO_ROOT, env: { A: 'b' }, input: 'dropped' },
    })
  })

  it('a test command that did not start or did not finish gives its error and no report', () => {
    expect(runVitest([], {}, REPO_ROOT, new InMemoryPrograms(() => ABSENT))).toEqual({ status: null, report: null, error: ABSENT.startError.message })
    expect(runVitest([], {}, REPO_ROOT, new InMemoryPrograms(() => CUT_SHORT))).toEqual({ status: null, report: null, error: CUT_SHORT.runError.message })
  })
})

describe('the list of the tests CI runs', () => {
  it('is read from the file vitest wrote, with the errors of vitest shown', () => {
    const programs = new InMemoryPrograms(({ args }) => {
      writeFileSync(valueOf(args, '--json='), JSON.stringify([{ file: path.join(REPO_ROOT, 'a.test.ts'), name: 'holds' }]))
      return {}
    })
    expect(collectedInCi(['a.test.ts'], programs)).toEqual([{ file: 'a.test.ts', name: 'holds' }])
    expect(onlyCall(programs)).toEqual({
      form: 'run',
      program: process.execPath,
      args: [path.join(REPO_ROOT, 'node_modules/vitest/vitest.mjs'), 'list', '--staticParse=false', expect.stringMatching(/^--json=.+list\.json$/), 'a.test.ts'],
      options: { cwd: REPO_ROOT, output: 'dropped', errors: 'shown', outputLimit: WIDE_OUTPUT },
    })
  })

  it('is not known when vitest failed, wrote no file or did not start', () => {
    const failed = new InMemoryPrograms(({ args }) => {
      writeFileSync(valueOf(args, '--json='), '[]')
      return { exitCode: 1 }
    })
    expect([failed, new InMemoryPrograms(), new InMemoryPrograms(() => ABSENT)].map(programs => collectedInCi([], programs))).toEqual([null, null, null])
  })
})

describe('eslint and the bump of the contract', () => {
  it('eslint of a round runs over its files under a wide output limit', () => {
    const programs = new InMemoryPrograms()
    expect(lintGate(['a.ts', 'b.ts'], files => eslint(files, programs))).toBeNull()
    expect(onlyCall(programs)).toEqual({ form: 'run', program: process.execPath, args: [expect.stringMatching(/eslint\.js$/), '--no-warn-ignored', 'a.ts', 'b.ts'], options: { cwd: REPO_ROOT, outputLimit: WIDE_OUTPUT } })
  })

  it('the bump runs the package script under a wide output limit', () => {
    const programs = new InMemoryPrograms()
    expect(contractBumpGate(contractBump(programs))).toEqual({ lines: ['contract:bump green'], code: 0 })
    expect(onlyCall(programs)).toEqual({ form: 'run', program: 'pnpm', args: [...CONTRACT_BUMP_ARGS], options: { cwd: REPO_ROOT, outputLimit: WIDE_OUTPUT } })
  })

  it('one that did not start or printed too much breaks the gate and does not redden the change', () => {
    for (const [answer, message] of [[ABSENT, ABSENT.startError.message], [CUT_SHORT, CUT_SHORT.runError.message]] as const) {
      const programs = new InMemoryPrograms(() => answer)
      const lint = lintGate(['a.ts'], files => eslint(files, programs))
      const bump = contractBumpGate(contractBump(programs))
      expect([lint?.code, bump.code]).toEqual([2, 2])
      expect(lint?.lines.join('\n')).toContain(`the round's lint did not start: ${message}`)
      expect(bump.lines.join('\n')).toContain(`contract:bump did not start: ${message}`)
    }
  })
})
