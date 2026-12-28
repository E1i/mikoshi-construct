import type { ProgramAnswer, ProgramCall } from '../../ports/child-process.js'
import { Buffer } from 'node:buffer'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { tagObserver } from '../../contract/bump.js'
import { HEAD_CLI, tagJsonKeys } from '../../contract/json-samples.js'
import { specifiersIn } from '../../contract/module-graph/imports.js'
import { sourceFiles } from '../../contract/module-graph/ownership.js'
import { busTestFilesGainedOverBase, ownershipMoves } from '../../contract/ratchet.js'
import { unknownFlagRefusals } from '../../contract/surface-observed.js'
import { commandsFromHelp, tagSurfaceReading } from '../../contract/surface.js'
import { InMemoryPrograms } from '../../ports/child-process.js'
import { InMemoryGit } from '../../ports/git.js'

vi.mock('node:child_process', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:child_process')>()
  const refused = (): never => {
    throw new Error('a process was started past the port in memory')
  }
  return { ...real, spawn: refused, spawnSync: refused, exec: refused, execSync: refused, execFile: refused, execFileSync: refused }
})

const ROOT = path.resolve(import.meta.dirname, '../../..')
const CHILD_PROCESS = /^(?:node:)?child_process$/
const TREE = '/tag-tree'
const LOADED = ['--import', import.meta.resolve('tsx')]
const CLI = [...LOADED, path.join(TREE, 'src/cli.ts')]
const TAG = { root: TREE, holdsHeadInvariants: false }
const ROOT_HELP = 'A tool (construct v1)\n\nUSAGE construct doctor\n'
const DOCTOR_HELP = 'Checks (construct doctor v1)\n\nOPTIONS\n\n  --json  Print JSON\n'
const UNSEEN = { output: 'dropped', errors: 'dropped' }

function homeOf(call: ProgramCall | undefined): string {
  return call?.options.env?.HOME ?? ''
}

function helpAnswer({ args }: ProgramCall): ProgramAnswer {
  return { output: args.includes('doctor') ? DOCTOR_HELP : ROOT_HELP }
}

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('scripts/contract starts its programs through the port', () => {
  it('no file of scripts/contract imports node:child_process', () => {
    const files = sourceFiles(ROOT, ['scripts/contract'])
    expect(files).toContain('scripts/contract/surface.ts')
    expect(files.filter(file => specifiersIn(file, readFileSync(path.join(ROOT, file), 'utf8')).some(({ text }) => CHILD_PROCESS.test(text)))).toEqual([])
  })

  it('bump installs the CLI of the tag in its tree and runs its help under a home of its own', () => {
    vi.stubEnv('CLAUDECODE', '1')
    const programs = new InMemoryPrograms()
    const observer = tagObserver(programs)
    observer.install(TREE)
    observer.run(TREE)
    const [install, help] = programs.calls
    expect(install).toEqual({ form: 'run', program: 'pnpm', args: ['install', '--frozen-lockfile'], options: { cwd: TREE } })
    expect(help).toMatchObject({ form: 'run', program: process.execPath, args: [...CLI, '--help'], options: { env: { NO_COLOR: '1' } } })
    expect(help?.options.env).not.toHaveProperty('CLAUDECODE')
    expect(homeOf(help)).toContain('construct-run-')
    expect(existsSync(homeOf(help))).toBe(false)
    expect(() => tagObserver(new InMemoryPrograms(() => ({ exitCode: 1, errors: 'no lockfile' }))).install(TREE)).toThrow('Command failed: pnpm install --frozen-lockfile\nno lockfile')
  })

  it('the surface reads the commands from the help the port answers', () => {
    const programs = new InMemoryPrograms(helpAnswer)
    expect(commandsFromHelp(TAG, programs)).toEqual({ doctor: { flags: { json: { type: 'boolean' } } } })
    expect(programs.calls.map(call => call.args)).toEqual([[...CLI, '--help'], [...CLI, 'doctor', '--help']])
  })

  it('the surface probes the refusal of an unknown flag for a minute at most and unseen', () => {
    const commands = { 'mutate judge': { flags: {} } }
    const programs = new InMemoryPrograms(() => ({ exitCode: 2 }))
    expect(unknownFlagRefusals(TAG, commands, programs)).toEqual({ 'mutate judge': 2 })
    const [probe] = programs.calls
    expect(probe).toMatchObject({ program: process.execPath, args: [...CLI, 'mutate', 'judge', '--undeclared-flag-probe'], options: { ...UNSEEN, timeoutMs: 60_000 } })
    expect(probe?.options.cwd).toBe(homeOf(probe))
    expect(() => unknownFlagRefusals(TAG, commands, new InMemoryPrograms(() => ({ signal: 'SIGTERM' })))).toThrow('did not exit within 60000 ms')
  })

  it('the reading of a tag asks the port for its presets, its init and the copy of the sample, and names the step that failed', () => {
    const programs = new InMemoryPrograms((call) => {
      if (call.program === 'cp')
        return { exitCode: 1, errors: 'no space' }
      return call.args.includes('--eval') ? { output: '["node-library"]' } : helpAnswer(call)
    })
    const reading = tagSurfaceReading(TREE, programs)
    const [presets, init, copy] = programs.calls
    expect(presets).toMatchObject({ program: process.execPath, args: [...LOADED, '--eval', expect.stringContaining('PRESET_LIST')], options: { cwd: TREE } })
    expect(init).toMatchObject({ program: process.execPath, args: [...CLI, 'init', '--yes', '--preset', 'node-library', '--dir', expect.stringContaining('init-node-library')], options: UNSEEN })
    expect(copy).toMatchObject({ program: 'cp', args: ['-R', path.join(ROOT, 'tests/fixtures/existing-monorepo'), expect.stringContaining('attach')], options: { errors: 'shown' } })
    expect(reading.formats).toEqual({ unbaselined: expect.stringMatching(/^init and attach could not be observed from the tag: Command failed: cp -R /) })
    expect(reading.commands).toEqual({ doctor: { flags: { json: { type: 'boolean' } } } })
    expect(reading.unknownFlag).toEqual({ doctor: 0 })
  })

  it('the json samples are taken from the output the port answers', () => {
    const programs = new InMemoryPrograms(({ args }) => args.includes('init') ? { exitCode: 1 } : { output: '{"ok":true}' })
    const keys = tagJsonKeys(TAG, programs) as Record<string, Record<string, unknown>>
    expect(keys.doctor?.noManifest).toEqual({ root: 'object', keys: ['ok'] })
    expect(keys.doctor?.attached).toEqual({ root: 'object', keys: ['ok'] })
    expect(keys.doctor?.ok).toEqual({ unbaselined: expect.stringContaining('init --preset node-library exited 1') })
    const sample = programs.calls.find(call => call.args.includes('doctor'))
    expect(sample).toMatchObject({ form: 'run', program: process.execPath, args: [...CLI, 'doctor', '--json', '--dir', expect.any(String)] })
    expect(homeOf(sample)).toMatch(/home$/)
  })

  it('the observed CLI of the head is the one of this repository', () => {
    const programs = new InMemoryPrograms(helpAnswer)
    commandsFromHelp(HEAD_CLI, programs)
    expect(programs.calls[0]?.args[LOADED.length]).toBe(path.join(ROOT, 'src/cli.ts'))
  })

  it('the ratchet unpacks the base with tar under the time limit of its git reads', () => {
    const git = new InMemoryGit(({ args }) => args[0] === 'archive' ? Buffer.from('packed') : 'base\n')
    const programs = new InMemoryPrograms()
    const readSpec = (tree: string): never => {
      throw new Error(`the spec is read in ${tree}`)
    }
    expect(() => ownershipMoves('/repo', ['boundary:a->b'], { git, programs, readSpec, env: {} })).toThrow('the spec is read in')
    const [unpack] = programs.calls
    expect(unpack).toEqual({ form: 'run', program: 'tar', args: ['-x', '-C', expect.stringContaining('ratchet-base-')], options: { timeoutMs: 60_000, endSignal: 'SIGKILL', errors: 'shown', input: Buffer.from('packed') } })
    expect(() => busTestFilesGainedOverBase('/repo', { git, programs, readSpec, env: {} })).toThrow('the spec is read in')
    expect(programs.calls).toHaveLength(2)
    expect(() => ownershipMoves('/repo', ['boundary:a->b'], { git, programs: new InMemoryPrograms(() => ({ exitCode: 2 })), readSpec, env: {} })).toThrow(/^Command failed: tar -x -C /)
  })
})
