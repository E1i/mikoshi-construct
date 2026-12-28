import type { ProgramAnswer, ProgramCall } from '../../ports/child-process.js'
import type { RegistryFetchers } from '../../release/registry.js'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { specifiersIn } from '../../contract/module-graph/imports.js'
import { sourceFiles } from '../../contract/module-graph/ownership.js'
import { InMemoryPrograms } from '../../ports/child-process.js'
import { spawnShell } from '../../release/consumer-smoke.js'
import { spawnInvocation } from '../../release/smoke-client.js'
import { STAGE_RECORD_FILE } from '../../release/stage.js'
import { GIT_STEP_MS, PRIVACY_STEP, rehearseVersion, SNAPSHOT_STEP, VERSION_STEP } from '../../release/version-rehearsal.js'

vi.mock('node:child_process', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:child_process')>()
  const refused = (): never => {
    throw new Error('a process was started past the port in memory')
  }
  return { ...real, spawn: refused, spawnSync: refused, exec: refused, execSync: refused, execFile: refused, execFileSync: refused }
})

const ROOT = path.resolve(import.meta.dirname, '../../..')
const CHILD_PROCESS = /^(?:node:)?child_process$/
const PUBLISH = ['stage', 'publish', '--json', '--ignore-scripts', '--access', 'public', '--tag', 'latest']
const STAGED = { output: JSON.stringify({ pkg: { stageId: 'stage-1' } }) }
const TRANSCRIPT_BYTES = 64 * 1024 * 1024
const CHANGESET = '.changeset/a-change.md'

const roots: string[] = []

afterAll(() => {
  roots.forEach(root => rmSync(root, { recursive: true, force: true }))
})

function scratch(files: Record<string, string> = {}): string {
  const root = mkdtempSync(path.join(tmpdir(), 'release-port-'))
  roots.push(root)
  write(root, files)
  return root
}

function write(root: string, files: Record<string, string>): void {
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    writeFileSync(path.join(root, file), text)
  }
}

function registryAnswering(status: number, body: unknown = null): RegistryFetchers {
  return { metadata: async () => Response.json(body, { status }), tarball: async () => new Response(null, { status: 200 }) }
}

async function publishStep(): Promise<typeof import('../../release/stage-publish.js')> {
  return import('../../release/stage-publish.js')
}

describe('scripts/release starts its programs through the port', () => {
  it('no file of scripts/release imports node:child_process', () => {
    const files = sourceFiles(ROOT, ['scripts/release'])
    expect(files).toEqual(expect.arrayContaining(['consumer-smoke', 'version-rehearsal', 'stage-publish'].map(name => `scripts/release/${name}.ts`)))
    expect(files.filter(file => specifiersIn(file, readFileSync(path.join(ROOT, file), 'utf8')).some(({ text }) => CHILD_PROCESS.test(text)))).toEqual([])
  })
})

describe('the publish step', () => {
  const manifest = { 'package.json': JSON.stringify({ name: 'pkg', version: '1.2.3' }) }

  it('the publish step starts one program through the port it is given and returns its exit code', async () => {
    const { startPublish, stageVersion } = await publishStep()
    const programs = new InMemoryPrograms(() => ({ exitCode: 7 }))
    expect((await startPublish(programs)).exitCode).toBe(7)
    expect(programs.calls).toEqual([{ form: 'start', program: 'npm', args: PUBLISH, options: { output: 'piped', errors: 'terminal' } }])

    const root = scratch(manifest)
    await expect(stageVersion({ root, fetchers: registryAnswering(404), programs })).rejects.toThrow(`Command failed: npm ${PUBLISH.join(' ')}`)
    expect(programs.calls).toHaveLength(2)
    expect(existsSync(path.join(root, STAGE_RECORD_FILE))).toBe(false)
  })

  it.each<ProgramAnswer>([
    { ...STAGED, startError: { code: 'ENOENT', message: 'spawnSync npm ENOENT' } },
    { ...STAGED, runError: { code: 'ENOBUFS', message: 'spawnSync npm ENOBUFS' } },
  ])('a publish that broke is a failed step with the words of its failure', async (answer) => {
    const { stageVersion } = await publishStep()
    const root = scratch(manifest)
    await expect(stageVersion({ root, fetchers: registryAnswering(404), programs: new InMemoryPrograms(() => answer) })).rejects.toThrow((answer.startError ?? answer.runError)!.message)
    expect(existsSync(path.join(root, STAGE_RECORD_FILE))).toBe(false)
  })

  it('records the stage the publish answered', async () => {
    const { stageVersion } = await publishStep()
    const root = scratch(manifest)
    expect(await stageVersion({ root, fetchers: registryAnswering(404), programs: new InMemoryPrograms(() => STAGED) })).toBe('pkg@1.2.3 is staged as stage-1 and awaits approval.')
    expect(readFileSync(path.join(root, STAGE_RECORD_FILE), 'utf8')).toBe('{"version":"1.2.3","stageId":"stage-1"}\n')
  })

  it('starts nothing for a version the registry has, or a registry that does not answer', async () => {
    const { stageVersion } = await publishStep()
    const programs = new InMemoryPrograms()
    const root = scratch(manifest)
    const served = registryAnswering(200, { version: '1.2.3', dist: { tarball: 'https://registry.npmjs.org/pkg.tgz' } })
    expect(await stageVersion({ root, fetchers: served, programs })).toBe('pkg@1.2.3 is already on the registry; nothing to stage.')
    await expect(stageVersion({ root, fetchers: registryAnswering(500), programs })).rejects.toThrow('whether to stage it is undetermined')
    expect(programs.calls).toEqual([])
  })

  it('the script started as the program runs the step and prints its line', async () => {
    const root = scratch(manifest)
    const said = vi.spyOn(console, 'log').mockImplementation(() => {})
    const argv = process.argv
    vi.spyOn(process, 'cwd').mockReturnValue(root)
    vi.stubGlobal('fetch', async () => Response.json({ version: '1.2.3', dist: { tarball: 'https://registry.npmjs.org/pkg.tgz' } }))
    vi.resetModules()
    try {
      process.argv = [argv[0]!, path.join(ROOT, 'scripts/release/stage-publish.ts')]
      await publishStep()
      expect(said.mock.calls).toEqual([['pkg@1.2.3 is already on the registry; nothing to stage.']])
    }
    finally {
      process.argv = argv
      vi.unstubAllGlobals()
      vi.restoreAllMocks()
    }
  })
})

describe('the consumer smoke', () => {
  const invocation = { command: 'client-bin', args: ['ignored'], env: { OF_THE_ROLE: '1' }, stdin: 'the prompt' }

  it('starts the session with its arguments, folder, environment and prompt', () => {
    const programs = new InMemoryPrograms(() => ({ exitCode: 3, output: 'said', errors: 'warned' }))
    expect(spawnInvocation(invocation, ['-p'], '/tree', programs)).toEqual({ status: 3, signal: null, stdout: 'said', stderr: 'warned' })
    const [session] = programs.calls
    expect(session).toMatchObject({ form: 'run', program: 'client-bin', args: ['-p'], options: { cwd: '/tree', input: 'the prompt', outputLimit: TRANSCRIPT_BYTES, env: { OF_THE_ROLE: '1', PATH: process.env.PATH } } })
    expect(session).toHaveProperty('options.timeoutMs', expect.any(Number))
    spawnInvocation({ ...invocation, stdin: null }, [], '/tree', programs)
    expect(programs.calls[1]).toHaveProperty('options.input', '')
  })

  it.each<ProgramAnswer>([
    { startError: { code: 'ENOENT', message: 'spawnSync client-bin ENOENT' } },
    { signal: 'SIGTERM', runError: { code: 'ETIMEDOUT', message: 'spawnSync client-bin ETIMEDOUT' } },
  ])('a session that broke carries its failure', (answer) => {
    expect(spawnInvocation(invocation, [], '/tree', new InMemoryPrograms(() => answer))).toEqual({ status: null, signal: answer.signal ?? null, stdout: '', stderr: '', error: new Error((answer.startError ?? answer.runError)!.message) })
  })

  it('a command of the shell returns its output, and a failed one names itself', () => {
    const programs = new InMemoryPrograms(() => ({ output: 'heads' }))
    expect(spawnShell('git', ['ls-remote'], '/repo', programs)).toBe('heads')
    expect(programs.calls).toEqual([{ form: 'run', program: 'git', args: ['ls-remote'], options: { cwd: '/repo', outputLimit: TRANSCRIPT_BYTES, timeoutMs: expect.any(Number) } }])
    expect(() => spawnShell('git', ['push'], '/repo', new InMemoryPrograms(() => ({ exitCode: 1, output: 'out', errors: 'rejected' })))).toThrow('git push failed in /repo (exit 1): rejected')
    expect(() => spawnShell('git', ['push'], '/repo', new InMemoryPrograms(() => ({ startError: { code: 'ENOENT', message: 'spawnSync git ENOENT' } })))).toThrow('git push failed in /repo (exit null): Error: spawnSync git ENOENT')
  })
})

describe('the version rehearsal', () => {
  const EMPTY_CONFIG = { '.changeset/config.json': '{}' }

  function rehearsed(answer: (call: ProgramCall) => ProgramAnswer): { verdict: ReturnType<typeof rehearseVersion>, calls: ProgramCall[] } {
    const programs = new InMemoryPrograms((call) => {
      if (call.program === 'tar')
        write(call.args.at(-1)!, { ...EMPTY_CONFIG, [CHANGESET]: 'pending' })
      if (call.args.includes(VERSION_STEP))
        rmSync(path.join(call.options.cwd!, CHANGESET))
      return answer(call)
    })
    const root = scratch()
    return { verdict: rehearseVersion({ root, modules: root, tests: ['a.test.ts'], packageStepMs: 5000, programs }), calls: programs.calls }
  }

  it('runs every step through the port it is given, in order, without a prompt', () => {
    const { verdict, calls } = rehearsed(() => ({}))
    expect(verdict.passed).toBe(true)
    expect(calls.map(({ program }) => program)).toEqual(['git', 'tar', 'git', 'git', 'git', 'pnpm', 'pnpm', 'pnpm'])
    expect(calls.slice(5).map(({ args }) => args)).toEqual([['run', VERSION_STEP], ['run', PRIVACY_STEP], ['exec', 'vitest', 'run', 'a.test.ts']])
    expect(calls.map(({ options }) => options)).toEqual(calls.map((_, at) => expect.objectContaining({ timeoutMs: at < 5 ? GIT_STEP_MS : 5000, endSignal: 'SIGKILL', outputLimit: 1 << 28, env: expect.objectContaining({ CI: 'true', GIT_TERMINAL_PROMPT: '0' }) })))
  })

  it('a step the port stopped at its time is run once and named', () => {
    const { verdict, calls } = rehearsed(({ args }) => args.includes(VERSION_STEP) ? { signal: 'SIGKILL', output: 'half', errors: ' said', runError: { code: 'ETIMEDOUT', message: 'spawnSync pnpm ETIMEDOUT' } } : {})
    expect(verdict).toMatchObject({ passed: false, step: VERSION_STEP })
    expect(verdict.lines.slice(1)).toEqual([expect.stringContaining(`${VERSION_STEP} was stopped after 5s`), '  half said', '  spawnSync pnpm ETIMEDOUT'])
    expect(calls).toHaveLength(6)
  })

  it('a program that does not start is red at its step with its words', () => {
    const { verdict } = rehearsed(() => ({ startError: { code: 'ENOENT', message: 'spawnSync git ENOENT' } }))
    expect(verdict).toMatchObject({ passed: false, step: SNAPSHOT_STEP })
    expect(verdict.lines.at(-1)).toBe('  spawnSync git ENOENT')
  })
})
