import type * as ChildProcess from 'node:child_process'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import YAML from 'yaml'
import { CI_BASE, mergeBaseWithMain } from '../../ci/select.js'
import { BaseMissing, GIT_NETWORK_TIMEOUT_MS, GIT_TIMEOUT_MS, GitTimedOut, processGit, requireBase } from '../../ports/git.js'

const seen = vi.hoisted(() => [] as { args: readonly string[], timeout: unknown }[])

vi.mock('node:child_process', async (importOriginal) => {
  const real = await importOriginal<typeof ChildProcess>()
  const watched = ((file: string, args: readonly string[], options: { timeout?: unknown }) => {
    if (file === 'git')
      seen.push({ args, timeout: options?.timeout })
    return real.execFileSync(file, args, options as ChildProcess.ExecFileSyncOptions)
  }) as typeof real.execFileSync
  return { ...real, execFileSync: watched }
})

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..', '..')
const IDENTITY = ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null']
const roots: string[] = []

afterEach(() => {
  seen.splice(0)
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function scratch(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'git-timeout-'))
  roots.push(root)
  return root
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', [...IDENTITY, '-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
}

function repoWithTwoCommits(root: string): string {
  const origin = path.join(root, 'origin')
  execFileSync('git', ['init', '-q', '-b', 'main', origin])
  for (const text of ['one', 'two']) {
    writeFileSync(path.join(origin, 'file.txt'), `${text}\n`)
    git(origin, 'add', '-A')
    git(origin, 'commit', '-q', '-m', text)
  }
  return origin
}

const COMMAND_POSITION = /(?:^|[|;&{(]|\bthen\b|\belse\b|\bdo\b)\s*((?:timeout\s+\d+\s+)?)git\s/gm
const SPAWNED_GIT = /(?:execFileSync|execFile|spawnSync|spawn)\(\s*["']git["'][^\n]*/g

function shellLimitOf(prefix: string): number {
  return Number(/\d+/.exec(prefix)?.[0] ?? 0)
}

function spawnLimitOf(call: string, run: string): number {
  const value = /\btimeout\s*:\s*(\w+)/.exec(call)?.[1] ?? '0'
  const literal = /^\d/.test(value) ? value : new RegExp(`\\bconst ${value}\\s*=\\s*(\\d\\w*)`).exec(run)?.[1] ?? '0'
  return Number(literal.replaceAll('_', ''))
}

function unboundedGit(run: string): string[] {
  const shell = [...run.matchAll(COMMAND_POSITION)].filter(match => shellLimitOf(match[1]!) === 0).map(match => match[0].trim())
  const spawned = [...run.matchAll(SPAWNED_GIT)].map(match => match[0]).filter(call => !(spawnLimitOf(call, run) > 0))
  return [...shell, ...spawned]
}

function gitCallsIn(run: string): number {
  return [...run.matchAll(COMMAND_POSITION)].length + [...run.matchAll(SPAWNED_GIT)].length
}

interface Step { id?: string, shell?: string, run?: string }

function ciSteps(): Step[] {
  const workflow = YAML.parse(readFileSync(path.join(REPO_ROOT, '.github/workflows/ci.yml'), 'utf8')) as { jobs: Record<string, { steps?: Step[] }> }
  return Object.values(workflow.jobs).flatMap(job => job.steps ?? [])
}

function ciStepsNamed(id: string): Step[] {
  return ciSteps().filter(step => step.id === id)
}

describe('every git call is bounded', () => {
  it('processGit applies a default timeout when the caller passes none', () => {
    const repo = repoWithTwoCommits(scratch())
    seen.splice(0)
    processGit.read(repo, ['rev-parse', 'HEAD'])
    processGit.readOrNull(repo, ['fetch', path.join(repo, 'nowhere')])
    processGit.read(repo, ['rev-parse', 'HEAD'], { timeoutMs: 5_000 })

    expect(seen.map(call => typeof call.timeout)).toEqual(['number', 'number', 'number'])
    expect(seen.map(call => call.timeout)).toEqual([GIT_TIMEOUT_MS, GIT_NETWORK_TIMEOUT_MS, 5_000])
    expect(GIT_NETWORK_TIMEOUT_MS).toBeGreaterThan(GIT_TIMEOUT_MS)
  })

  it('readLater kills git after its timeout', { timeout: 15_000 }, async () => {
    const repo = repoWithTwoCommits(scratch())
    const started = Date.now()
    const waiting = processGit.readLater(repo, ['hash-object', '--stdin'], { timeoutMs: 300 })

    await expect(waiting).rejects.toThrow(GitTimedOut)
    await expect(waiting).rejects.toThrow(/git -C .* hash-object --stdin did not answer within 0\.3s/)
    expect(Date.now() - started).toBeLessThan(10_000)
  })

  it('a diff against a base missing from a shallow clone is red with a reason naming the base', () => {
    const root = scratch()
    const origin = repoWithTwoCommits(root)
    const clone = path.join(root, 'clone')
    execFileSync('git', ['clone', '-q', '--depth=1', `file://${origin}`, clone], { stdio: 'ignore' })
    const read = (args: readonly string[]): string => processGit.read(clone, args)

    expect(() => requireBase(read, 'HEAD^1')).toThrow(BaseMissing)
    expect(() => requireBase(read, 'HEAD^1')).toThrow(/the base HEAD\^1 is not in this clone/)
    expect(requireBase(read, 'HEAD')).toBe(git(clone, 'rev-parse', 'HEAD').trim())

    git(clone, 'update-ref', '-d', 'refs/remotes/origin/main')
    expect(() => mergeBaseWithMain(read)).toThrow(/the base origin\/main is not in this clone/)
  })

  it('ci.yml runs no git outside a timeout', () => {
    const runs = ciSteps().map(step => step.run ?? '')

    expect(runs.reduce((sum, run) => sum + gitCallsIn(run), 0)).toBeGreaterThan(3)
    expect(runs.flatMap(unboundedGit)).toEqual([])
  })

  it('the ci.yml reading names an unbounded git', () => {
    expect(unboundedGit('git diff HEAD^1 HEAD | xargs -0 x')).toHaveLength(1)
    expect(unboundedGit('timeout 60 git diff HEAD^1 HEAD | x')).toEqual([])
    expect(unboundedGit('const git = (...a) => execFileSync("git", a, { encoding: "utf8" })')).toHaveLength(1)
    expect(unboundedGit('execFileSync("git", a, { encoding: "utf8", timeout: 60000 })')).toEqual([])
    expect(unboundedGit('echo "or git did not answer"')).toEqual([])
  })

  it('an inline git of ci.yml with a zero timeout counts as unbounded', () => {
    const inline = ciSteps().map(step => step.run ?? '').filter(run => run.search(SPAWNED_GIT) !== -1)
    expect(inline).toHaveLength(1)
    const run = inline[0]!
    const zeroAtTheCall = run.replace('timeout: GIT_MS', 'timeout: 0')
    const zeroInTheConstant = run.replace(/const GIT_MS = \d+/, 'const GIT_MS = 0')

    expect(unboundedGit(run)).toEqual([])
    for (const zeroed of [zeroAtTheCall, zeroInTheConstant]) {
      expect(zeroed).not.toBe(run)
      expect(unboundedGit(zeroed)).toHaveLength(1)
    }
    expect(unboundedGit('execFileSync("git", a, { timeout: UNDECLARED })')).toHaveLength(1)
    expect(unboundedGit('execFileSync("git", a, { timeout: 60_000 })')).toEqual([])
    expect(unboundedGit('timeout 0 git diff HEAD^1 HEAD | x')).toHaveLength(1)
  })

  it('the select and classify steps of ci.yml run under bash and guard their base', () => {
    const select = ciStepsNamed('select')
    const classify = ciStepsNamed('classify')
    expect(select.map(step => step.shell)).toEqual(['bash'])
    expect(classify.map(step => step.shell)).toEqual(['bash'])

    const lines = classify[0]!.run!.split('\n').map(line => line.trim())
    const guard = lines.findIndex(line => line.startsWith(`timeout 60 git rev-parse --verify --quiet '${CI_BASE}^{commit}' > /dev/null || {`) && line.endsWith('exit 1; }'))
    const diff = lines.findIndex(line => line.includes(`git diff --name-only --no-renames -z ${CI_BASE} HEAD |`))
    expect(guard).toBeGreaterThanOrEqual(0)
    expect(diff).toBeGreaterThan(guard)

    expect(select[0]!.run).toContain(`-z ${CI_BASE} HEAD | pnpm exec tsx scripts/ci/select.ts --stdin`)
  })
})
