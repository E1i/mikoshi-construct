import type { GitOptions, GitRunner } from '../../../ports/git.js'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { liveMergeRun } from '../../../nodes/merge/merge-worker.js'
import { MEASURE_TREE, measureCauseText, NEW_BUS_TEST_FILES_FLAG, newBusTestFilesAt, RATCHET_SCRIPT } from '../../../nodes/merge/new-bus-test-files.js'
import { processGit } from '../../../ports/git.js'

const ROOT = path.resolve(import.meta.dirname, '../../../..')
const roots: string[] = []

afterAll(() => {
  for (const root of roots)
    rmSync(root, { recursive: true, force: true })
})

function git(root: string, ...args: string[]): string {
  return execFileSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim()
}

function repoWith(ratchet: string | null): { root: string, commit: string } {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'new-bus-test-files-repo-')))
  roots.push(root)
  git(root, 'init', '-q')
  writeFileSync(path.join(root, 'README.md'), 'x\n')
  if (ratchet !== null) {
    mkdirSync(path.dirname(path.join(root, RATCHET_SCRIPT)), { recursive: true })
    writeFileSync(path.join(root, RATCHET_SCRIPT), ratchet)
  }
  git(root, 'add', '-A')
  git(root, 'commit', '-q', '-m', 'merge commit')
  symlinkSync(path.join(ROOT, 'node_modules'), path.join(root, 'node_modules'))
  return { root, commit: git(root, 'rev-parse', 'HEAD') }
}

function fetches(): { runner: GitRunner, asked: string[][], options: (GitOptions | undefined)[] } {
  const asked: string[][] = []
  const options: (GitOptions | undefined)[] = []
  const runner = { ...processGit, readOrNull: (tree: string, args: readonly string[], given?: GitOptions) => {
    if (args[0] !== 'fetch')
      return processGit.readOrNull(tree, args, given)
    asked.push([...args])
    options.push(given)
    return null
  } } as GitRunner
  return { asked, options, runner }
}

function withoutItsBlob(root: string): void {
  const blob = git(root, 'rev-parse', 'HEAD:README.md')
  rmSync(path.join(root, '.git', 'objects', blob.slice(0, 2), blob.slice(2)))
}

function addFailingWithItsTreeGone(saying: (tree: string) => string): GitRunner {
  const { runner } = fetches()
  return { ...runner, read: (tree: string, args: readonly string[], given?: GitOptions) => {
    if (args[0] !== 'worktree' || args[1] !== 'add')
      return runner.read(tree, args, given)
    const made = args[3]!
    rmSync(made, { recursive: true, force: true })
    throw new Error(saying(made))
  } }
}

function treesOf(root: string): string[] {
  return git(root, 'worktree', 'list', '--porcelain').split('\n').filter(line => line.startsWith('worktree ')).map(line => line.slice('worktree '.length))
}

describe('the merge measures the new bus-reaching test files of the merge commit through the ratchet script', () => {
  it('passes the merge commit to the ratchet script after fetching main, and returns the files it prints', () => {
    const { root, commit } = repoWith('process.stdout.write(JSON.stringify(process.argv.slice(2)))\n')
    const { runner, asked } = fetches()
    expect(newBusTestFilesAt(commit, root, runner)).toEqual({ files: [NEW_BUS_TEST_FILES_FLAG, commit] })
    expect(asked).toEqual([['fetch', 'origin', 'main']])
  })

  it('runs the ratchet script of a detached tree at the merge commit, never the checkout, and removes the tree after', () => {
    const { root, commit } = repoWith('process.stdout.write(JSON.stringify([process.cwd()]))\n')
    const measured = newBusTestFilesAt(commit, root, fetches().runner)
    const [cwd] = (measured as { files: string[] }).files
    expect(realpathSync(path.dirname(cwd!))).toBe(realpathSync(tmpdir()))
    expect(cwd).not.toBe(root)
    expect(existsSync(cwd!)).toBe(false)
    expect(treesOf(root)).toEqual([root])
  })

  it('removes the tree when the measurement fails too', () => {
    const { root, commit } = repoWith('process.exit(1)\n')
    newBusTestFilesAt(commit, root, fetches().runner)
    expect(treesOf(root)).toEqual([root])
  })

  it('the fetch of main has a timeout and never waits on a credential prompt', () => {
    const { root, commit } = repoWith('process.stdout.write(\'[]\')\n')
    const { runner, options } = fetches()
    newBusTestFilesAt(commit, root, runner)
    expect(options).toEqual([expect.objectContaining({ timeoutMs: expect.any(Number), env: expect.objectContaining({ GIT_TERMINAL_PROMPT: '0' }) })])
  })

  it('a repository with no ratchet script has no gate:bus row to raise and measures nothing', () => {
    const { root, commit } = repoWith(null)
    const { runner, asked } = fetches()
    expect(newBusTestFilesAt(commit, root, runner)).toEqual({ files: [] })
    expect(asked).toEqual([])
  })

  it('a ratchet script that fails carries its exit code and stderr as the cause', () => {
    const { root, commit } = repoWith('process.stderr.write(\'ratchet exploded\')\nprocess.exit(3)\n')
    const measured = newBusTestFilesAt(commit, root, fetches().runner)
    expect(measured).toEqual({ cause: { exit: 3, signal: null, timedOut: false, stderrTail: 'ratchet exploded' } })
    expect(measureCauseText((measured as { cause: Parameters<typeof measureCauseText>[0] }).cause)).toBe('exit 3, stderr: ratchet exploded')
  })

  it('a ratchet script that prints anything but a list of paths is a cause, not a measure', () => {
    const { root, commit } = repoWith('process.stdout.write(JSON.stringify({ n: 1 }))\n')
    expect(newBusTestFilesAt(commit, root, fetches().runner)).toEqual({ cause: expect.objectContaining({ exit: 0, stderrTail: expect.stringContaining('not a list of paths') }) })
  })

  it('a commit the repository does not have is a cause carrying git\'s words', () => {
    const { root } = repoWith('process.stdout.write(\'[]\')\n')
    expect(newBusTestFilesAt('b'.repeat(40), root, fetches().runner)).toEqual({ cause: expect.objectContaining({ stderrTail: expect.stringContaining('fatal') }) })
  })

  it('a timeout and a signal read as such in the cause', () => {
    expect(measureCauseText({ exit: null, signal: null, timedOut: true, stderrTail: '' })).toContain('timed out')
    expect(measureCauseText({ exit: null, signal: 'SIGKILL', timedOut: false, stderrTail: '' })).toBe('killed by SIGKILL')
  })

  it('a ratchet script that outlives its limit is a timeout in the cause, not a kill', () => {
    const { root, commit } = repoWith('setTimeout(() => {}, 60_000)\n')
    const measured = newBusTestFilesAt(commit, root, fetches().runner, 300)
    expect(measured).toEqual({ cause: expect.objectContaining({ timedOut: true }) })
    expect(measureCauseText((measured as { cause: Parameters<typeof measureCauseText>[0] }).cause)).toContain('timed out')
  })

  it('a failure with no stderr carries the error message as its cause', () => {
    const { root, commit } = repoWith('process.stdout.write(\'not json\')\n')
    expect(newBusTestFilesAt(commit, root, fetches().runner)).toEqual({ cause: expect.objectContaining({ exit: null, stderrTail: expect.stringContaining('not valid JSON') }) })
  })

  it('stderr naming the random tree reads the same on every attempt, the tree named by a stable mark', () => {
    const { root, commit } = repoWith('process.stderr.write(process.cwd() + \' failed\')\nprocess.exit(1)\n')
    const first = newBusTestFilesAt(commit, root, fetches().runner)
    expect(first).toEqual({ cause: expect.objectContaining({ stderrTail: `${MEASURE_TREE} failed` }) })
    expect(newBusTestFilesAt(commit, root, fetches().runner)).toEqual(first)
  })

  it('a worktree add that fails and removes its tree is a cause carrying git\'s words, not a throw', () => {
    const { root, commit } = repoWith('process.stdout.write(\'[]\')\n')
    withoutItsBlob(root)
    const measured = newBusTestFilesAt(commit, root, fetches().runner)
    expect(measured).toEqual({ cause: expect.objectContaining({ exit: 128, stderrTail: expect.stringContaining('unable to read sha1 file') }) })
    expect(JSON.stringify(measured)).not.toContain('new-bus-test-files-')
    expect(treesOf(root)).toEqual([root])
  })

  it('a failure with no stderr whose message names the tree reads the same on every attempt, the tree named by a stable mark', () => {
    const { root, commit } = repoWith('process.stdout.write(\'[]\')\n')
    const runner = addFailingWithItsTreeGone(tree => `git worktree add ${tree} failed`)
    const first = newBusTestFilesAt(commit, root, runner)
    expect(first).toEqual({ cause: expect.objectContaining({ stderrTail: `git worktree add ${MEASURE_TREE} failed` }) })
    expect(newBusTestFilesAt(commit, root, runner)).toEqual(first)
  })

  it('the live merge worker measures the merge commit in its own repository through the ratchet script', () => {
    const { root, commit } = repoWith('process.stdout.write(JSON.stringify(process.argv.slice(2)))\n')
    const measure = liveMergeRun(root, path.join(root, 'bus.db')).newBusTestFiles
    expect(measure).toBeTypeOf('function')
    expect(measure!(commit)).toEqual({ files: [NEW_BUS_TEST_FILES_FLAG, commit] })
  })
})
