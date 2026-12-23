import type { SpawnSyncReturns } from 'node:child_process'
import type { Graph } from '../../ci/layers.js'
import type { Git, PrepushParts } from '../../ci/prepush.js'
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CONTRACT_BUMP_ARGS, prepush, processParts } from '../../ci/prepush.js'
import { bump, UNCHECKED_EXIT } from '../../contract/bump.js'
import { processGit } from '../../ports/git.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..', '..')
const SURFACE = 'contract/surface.json'
const PRINT = 'scripts/notes/print.ts'
const PRINT_TEST = 'scripts/tests/notes/print.test.ts'
const HEAD = 'e'.repeat(40)
const TAG = 'v0.1.0'
const BUMP_FLAGS = CONTRACT_BUMP_ARGS.slice(CONTRACT_BUMP_ARGS.indexOf('contract:bump') + 1)
const LINT_RED: SpawnSyncReturns<string> = exited(1, 'lint said no')

const roots: string[] = []

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function noBus(): never {
  throw new Error('no bus here')
}

function scratch(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'bump-before-push-'))
  roots.push(root)
  return root
}

function git(root: string, ...args: string[]): void {
  processGit.read(root, ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', ...args])
}

function writeSurface(root: string, change: (surface: Record<string, unknown>) => void): void {
  const surface = JSON.parse(readFileSync(path.join(REPO_ROOT, SURFACE), 'utf8')) as Record<string, unknown>
  change(surface)
  writeFileSync(path.join(root, SURFACE), JSON.stringify(surface))
}

function changedContract(atTag: (surface: Record<string, unknown>) => void = (surface) => {
  surface.contours = {}
}): string {
  const root = scratch()
  mkdirSync(path.join(root, '.changeset'))
  for (const recorded of ['contract/factory', 'contract/factory.json'])
    cpSync(path.join(REPO_ROOT, recorded), path.join(root, recorded), { recursive: true })
  writeFileSync(path.join(root, 'package.json'), JSON.stringify({ version: TAG.slice(1) }))
  writeSurface(root, atTag)
  git(root, 'init', '-q', '-b', 'main')
  git(root, 'add', '.')
  git(root, 'commit', '-q', '-m', 'release')
  git(root, 'tag', '-a', TAG, '-m', TAG)
  writeSurface(root, () => {})
  return root
}

function exited(status: number | null, stderr = '', rest: Partial<SpawnSyncReturns<string>> = {}): SpawnSyncReturns<string> {
  return { pid: 1, output: [], stdout: '', stderr, status, signal: null, ...rest }
}

function bumpOf(root: string): SpawnSyncReturns<string> {
  const said: string[] = []
  vi.spyOn(console, 'error').mockImplementation(line => void said.push(String(line)))
  vi.spyOn(console, 'warn').mockImplementation(line => void said.push(String(line)))
  return exited(bump([...BUMP_FLAGS], root), said.join('\n'))
}

async function gateWith(contractBump: () => SpawnSyncReturns<string>, overrides: Partial<PrepushParts> = {}): Promise<{ code: number, output: string, order: string[] }> {
  const lines: string[] = []
  const order: string[] = []
  const read: Git = (args) => {
    if (args[0] === 'status')
      return ` M ${PRINT}`
    if (args[0] === 'diff')
      return `${PRINT}\0`
    return args[0] === 'rev-parse' ? HEAD : ''
  }
  const graph: Graph = new Map([[PRINT, []], [PRINT_TEST, [PRINT]]])
  const code = await prepush({
    argv: ['--round', HEAD],
    git: read,
    ci: { successfulRunsOnMain: () => { throw new Error('a round reads no CI runs') } },
    cruise: () => graph,
    card: () => null,
    testText: () => '',
    exists: () => true,
    lint: () => {
      order.push('lint')
      return exited(0)
    },
    contractBump: () => {
      order.push('contract:bump')
      return contractBump()
    },
    suite: {
      vitest: () => {
        order.push('tests')
        return { status: 0, error: null, report: { testResults: [{ name: path.join(REPO_ROOT, PRINT_TEST), status: 'passed', assertionResults: [{ ancestorTitles: [], title: 'holds', status: 'passed', failureMessages: [] }] }] } }
      },
      liveness: () => [],
      queue: async step => step(),
    },
    log: line => lines.push(line),
    root: path.join(REPO_ROOT, 'no-such-tree'),
    bus: { open: noBus, appendEvent: noBus },
    busPath: path.join(REPO_ROOT, 'no-such-tree', 'bus.db'),
    map: { files: {}, folders: {} },
    ...overrides,
  })
  return { code, output: lines.join('\n'), order }
}

describe('the pre-push runs contract:bump after lint and before the tests', () => {
  it('a contract change without its bump is red before the push and prints what the command said', async () => {
    const root = changedContract()
    const { code, output, order } = await gateWith(() => bumpOf(root))

    expect(output).toContain('prepush: red — contract:bump is red')
    expect(output).toContain('declared none is weaker than required patch: add a changeset of level patch for mikoshi-construct')
    expect(code).toBe(1)
    expect(order).toEqual(['lint', 'contract:bump'])
  })

  it('the same change with its changeset is green on a line of its own, and the tests run after it', async () => {
    const root = changedContract()
    writeFileSync(path.join(root, '.changeset', 'grown.md'), '---\n\'mikoshi-construct\': patch\n---\n\nGrown.\n')
    const { code, output, order } = await gateWith(() => bumpOf(root))

    expect(output.split('\n')).toContain('contract:bump green')
    expect(code).toBe(0)
    expect(order).toEqual(['lint', 'contract:bump', 'tests'])
  })

  it('a tree with no release tag prints unchecked and does not stop the push', async () => {
    const root = changedContract()
    git(root, 'tag', '-d', TAG)
    const { code, output, order } = await gateWith(() => bumpOf(root))

    expect(output.split('\n')).toContain('contract:bump unchecked: the tree reaches no release tag, CI judges')
    expect(code).toBe(0)
    expect(order).toEqual(['lint', 'contract:bump', 'tests'])
  })

  it('a tag whose surface has to be generated from its code prints unchecked and checks nothing out', async () => {
    const root = changedContract((surface) => {
      surface.surfaceVersion = 1
    })
    const read = vi.spyOn(processGit, 'read')
    const { code, output } = await gateWith(() => bumpOf(root))

    expect(output).toMatch(/^contract:bump unchecked: v0\.1\.0 carries contract\/surface\.json of surfaceVersion 1, this generator writes \d+, so its code has to be checked out and installed, CI judges$/m)
    expect(code).toBe(0)
    expect(read.mock.calls.filter(([, args]) => args[0] === 'worktree')).toEqual([])
  })

  it('a tree git cannot read is an error of the command, not an unchecked tag', () => {
    expect(() => bump([...BUMP_FLAGS], path.join(scratch(), 'missing'))).toThrow(/cannot change to/)
  })

  it('a red lint stops the gate before contract:bump', async () => {
    const { code, order } = await gateWith(() => exited(0), { lint: () => LINT_RED })
    expect(code).toBe(1)
    expect(order).toEqual([])
  })

  it('a command that did not start or was killed is a broken gate, not a red change', async () => {
    const unstarted = await gateWith(() => exited(null, '', { error: new Error('spawnSync pnpm ENOENT') }))
    expect(unstarted.output).toContain('finding: the pre-push test command is broken: contract:bump did not start: spawnSync pnpm ENOENT')
    expect(unstarted.code).toBe(2)
    const killed = await gateWith(() => exited(null, '', { signal: 'SIGTERM' }))
    expect(killed.output).toContain('contract:bump was killed by SIGTERM')
    expect(killed.code).toBe(2)
  })

  it('the gate of a session spawns the package script with the recorded base only', () => {
    const bin = scratch()
    writeFileSync(path.join(bin, 'pnpm'), `#!/bin/sh\necho "$@"\nexit ${UNCHECKED_EXIT}\n`)
    chmodSync(path.join(bin, 'pnpm'), 0o755)
    vi.stubEnv('PATH', `${bin}${path.delimiter}${process.env.PATH}`)
    const run = processParts(async step => step(), { open: noBus, openReadOnly: noBus, appendEvent: noBus, events: noBus }).contractBump?.()

    expect(run?.stdout.trim()).toBe('--silent contract:bump --recorded-base')
    expect(run?.status).toBe(UNCHECKED_EXIT)
  })
})
