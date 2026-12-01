import type * as ChildProcess from 'node:child_process'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import YAML from 'yaml'
import { mergeBaseWithMain } from '../../ci/select.js'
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

function unboundedGit(run: string): string[] {
  const shell = [...run.matchAll(COMMAND_POSITION)].filter(match => match[1] === '').map(match => match[0].trim())
  const spawned = [...run.matchAll(SPAWNED_GIT)].filter(match => !/\btimeout\s*:/.test(match[0])).map(match => match[0])
  return [...shell, ...spawned]
}

function gitCallsIn(run: string): number {
  return [...run.matchAll(COMMAND_POSITION)].length + [...run.matchAll(SPAWNED_GIT)].length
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
    const workflow = YAML.parse(readFileSync(path.join(REPO_ROOT, '.github/workflows/ci.yml'), 'utf8')) as { jobs: Record<string, { steps?: { run?: string }[] }> }
    const runs = Object.values(workflow.jobs).flatMap(job => job.steps ?? []).map(step => step.run ?? '')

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
})
