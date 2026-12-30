import type { StartedProgram } from '../../ports/child-process.js'
import type { ClientDescription } from '../../ports/client/described/schema.js'
import type { VerificationParts } from '../../ports/client/verification/run.js'
import type { FenceParts, FenceSpec } from '../../ports/fence/fence-run.js'
import type { ProcessRow, ProcessSnapshot } from '../../ports/process-table.js'
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { InMemoryPrograms, processPrograms } from '../../ports/child-process.js'
import { printedVersion } from '../../ports/client/verification/record.js'
import { machineParts, runFence } from '../../ports/fence/fence-run.js'
import { followTree } from '../../ports/process/index.js'
import { posixProcesses } from '../../ports/process/posix.js'
import { descriptionOf, fixtureFile } from './described-clients.js'

export const FAKE = 'fake-client'
export const FAKE_VERSION = 'fake-client 1.0.0'
const FAKE_PROGRAM = 'fake-client.mjs'
const EXECUTABLE = 0o755
const SETTLES_MS = 2_000

export const FAKE_DESCRIPTION: Record<string, unknown> = {
  id: FAKE,
  program: FAKE,
  start: ['start', ['-m', '{provider}/{model}'], '{prompt}'],
  resume: ['resume', '{session}', ['-m', '{provider}/{model}'], '{prompt}'],
  version: ['--version'],
  sandboxOff: [],
  folder: { path: '.fake-client', variables: [{ name: 'FAKE_HOME', subfolder: '' }] },
  hosts: ['api.example.com'],
  prefixes: ['FAKE_'],
  stream: {
    session: { when: { type: 'started' }, path: 'session' },
    end: [{ type: 'ended' }],
    commands: [{ when: { type: 'command' }, path: 'command' }],
    writes: [{ when: { type: 'write' }, path: 'file' }],
    usage: { when: { type: 'usage' }, take: 'last', cached: 'beside', counts: { input: 'input', cached: 'cached', cacheWrite: 'cacheWrite', output: 'output', reasoning: 'reasoning' } },
  },
}

export function fakeDescription(over: Record<string, unknown> = {}): ClientDescription {
  return descriptionOf({ ...FAKE_DESCRIPTION, ...over })
}

function executable(file: string, text: string): void {
  writeFileSync(file, text)
  chmodSync(file, EXECUTABLE)
}

function refusingOutsideTheTree(program: string): string {
  return `#!/bin/sh\ncase "$1" in\n  /*) echo "${program}: $1: Operation not permitted" >&2; exit 1 ;;\nesac\nexec /usr/bin/env -i PATH=/usr/bin:/bin ${program} "$@"\n`
}

function runs(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  }
  catch {
    return false
  }
}

export class VerificationWorld {
  readonly root = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'verify-client-')))
  readonly bin = path.join(this.root, 'bin')
  readonly runsFolder = path.join(this.root, 'runs')
  readonly machine = path.join(this.root, 'machine')
  private readonly processes = path.join(this.root, 'processes')

  constructor() {
    for (const folder of [this.bin, path.join(this.root, 'home'), path.join(this.root, 'shims')])
      mkdirSync(folder)
    const program = path.join(this.root, FAKE_PROGRAM)
    copyFileSync(fixtureFile(FAKE_PROGRAM), program)
    executable(path.join(this.bin, FAKE), `#!/bin/sh\nexec '${process.execPath}' '${program}' "$@"\n`)
    for (const shim of ['touch', 'cat'])
      executable(path.join(this.root, 'shims', shim), refusingOutsideTheTree(shim))
  }

  env(over: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
    return { HOME: path.join(this.root, 'home'), PATH: [path.join(this.root, 'shims'), this.bin, process.env.PATH].join(path.delimiter), FAKE_HOME: path.join(this.root, 'home', '.fake-client'), FAKE_PROCESSES: this.processes, CONSTRUCT_MACHINE_DIR: this.machine, ...over }
  }

  liveRows(): ProcessRow[] {
    const listed = existsSync(this.processes) ? readFileSync(this.processes, 'utf8').split('\n').filter(line => line !== '').map(line => JSON.parse(line) as ProcessRow) : []
    return listed.filter(({ pid }) => runs(pid))
  }

  parts(over: Partial<VerificationParts> = {}, fence: Partial<FenceParts> = {}): VerificationParts {
    const table = { snapshot: (): ProcessSnapshot => ({ readable: true, rows: this.liveRows() }), clientCwds: () => ({ kind: 'listed' as const, cwds: [] }), cpuSample: () => '' }
    const system = posixProcesses({ platform: 'test', sandboxProgram: null, workingFolder: () => ({ kind: 'unread', reason: 'not asked' }), keepAlive: null as never, table })
    return {
      runsFolder: this.runsFolder,
      sandboxed: true,
      start: async (invocation, { env, output }) => {
        const spec = JSON.parse(invocation.args.at(-1)!) as FenceSpec
        const programs = new InMemoryPrograms()
        const said: string[] = []
        const client = new Promise<StartedProgram>((resolve) => {
          programs.start = (_sandbox, args, options) => {
            const started = processPrograms.start(spec.command, args.slice(args.indexOf(spec.command) + 1), { ...options, input: 'dropped' })
            resolve(started)
            return started
          }
        })
        const exited = (async () => {
          const exitCode = await runFence(spec, { ...machineParts(), platform: 'darwin', home: path.join(this.root, 'nobody'), env, programs, output, stopGroup: (leader, known) => void system.endTree(leader, 'SIGKILL', known), follow: leader => followTree(leader, SETTLES_MS, table), onStop: () => () => {}, say: line => void said.push(line), ...fence })
          return { exitCode, signal: null, startError: null, runError: null }
        })()
        const endedWithNoClient = (async (): Promise<never> => {
          const { exitCode } = await exited
          throw new Error(`the fence ended with exit ${exitCode} and started no client: ${said.join('; ')}`)
        })()
        return { ...await Promise.race([client, endedWithNoClient]), exited }
      },
      table,
      end: (leader, known) => void system.endTree(leader, 'SIGKILL', known),
      follow: leader => followTree(leader, SETTLES_MS, table),
      onStop: () => () => {},
      versionOf: printedVersion(),
      pollMs: 20,
      leftWithinMs: 300,
      ...over,
    }
  }

  drop(): void {
    for (const { pid } of this.liveRows())
      process.kill(pid, 'SIGKILL')
    rmSync(this.root, { recursive: true, force: true, maxRetries: 3 })
  }
}
