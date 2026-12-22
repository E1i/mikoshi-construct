import type { ShellResult } from '../../ports/worktree.js'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { cardHeadOf, runOnTree, testTargetOf } from '../../ports/witnesses.js'
import { withWorktree } from '../../ports/worktree.js'

const CREATED = 'tests/created.test.ts'
const KEPT = 'tests/kept.test.ts'
const NAME = 'makes the change'
const FAILS = 'FAILS'
const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function git(repo: string, ...args: string[]): string {
  return execFileSync('git', ['-C', repo, '-c', 'user.name=bus', '-c', 'user.email=bus@example.invalid', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim()
}

function commit(repo: string, files: Record<string, string>): string {
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(repo, file)), { recursive: true })
    writeFileSync(path.join(repo, file), content)
    git(repo, 'add', file)
  }
  git(repo, 'commit', '-q', '--allow-empty', '-m', 'files')
  return git(repo, 'rev-parse', 'HEAD')
}

function testFile(...names: string[]): string {
  return `describe('the card', () => {\n${names.map(name => `  it('${name}', () => {})\n`).join('')}})\n`
}

function vitestShell(ran: string[]): (command: string, cwd: string) => ShellResult {
  return (command, cwd) => {
    ran.push(command)
    const target = testTargetOf(command)
    if (target === null)
      return { status: 0, output: '' }
    const file = path.join(cwd, target.file)
    if (!existsSync(file))
      return { status: 1, output: `No test files found, exiting with code 1` }
    const source = readFileSync(file, 'utf8')
    if (target.name !== null && !source.includes(target.name))
      return { status: 1, output: `the name filter ${target.name} matched no test: a witness that matches nothing cannot fail, so this run fails` }
    return source.includes(FAILS) ? { status: 1, output: ' Tests  1 failed (1)' } : { status: 0, output: ' Tests  1 passed (1)' }
  }
}

interface Outcome { refusals: string[], log: string[], ran: string[] }

function witnessOn(file: string, headFiles: Record<string, string>, creates: readonly string[]): Outcome {
  const root = mkdtempSync(path.join(tmpdir(), 'created-waits-'))
  roots.push(root)
  const repo = path.join(root, 'repo')
  execFileSync('git', ['init', '-q', repo])
  const base = commit(repo, { 'README.md': 'base\n', [KEPT]: testFile('keeps the old') })
  const head = commit(repo, headFiles)
  const outcome: Outcome = { refusals: [], log: [], ran: [] }
  const command = `pnpm exec vitest run ${file} -t '${NAME}'`
  withWorktree(repo, base, tree => runOnTree(
    { tree, base, shell: vitestShell(outcome.ran), log: line => outcome.log.push(line), refuse: (step, problem) => {
      if (problem !== null)
        outcome.refusals.push(`${step}: ${problem}`)
    }, time: (_name, run) => run() },
    { acceptance: [{ criterion: 'W1: the change is made', command }], invariants: [], harnessCommand: null, sketchSha: head, changed: [], witnessesDir: tree, creates: [...creates] },
  ))
  return outcome
}

const WAITS = /^positive control "W1: the change is made": not run and not red on the sketch \w{7} staged on the base \w{7}: the head does not carry the created test yet/

describe('a witness on a created file does not run until the head carries a test its filter selects', () => {
  it('records no red and no positive-control failure while the head lacks the created test', () => {
    const heads: Record<string, string>[] = [{}, { [CREATED]: testFile('keeps the old') }]
    for (const headFiles of heads) {
      const outcome = witnessOn(CREATED, headFiles, [CREATED])
      expect({ headFiles, refusals: outcome.refusals }).toEqual({ headFiles, refusals: [] })
      expect(outcome.log).toContainEqual(expect.stringMatching(WAITS))
      expect(outcome.log.some(line => line.includes(CREATED))).toBe(true)
    }
  })

  it('runs as before once the head carries the created test', () => {
    const green = witnessOn(CREATED, { [CREATED]: testFile(NAME) }, [CREATED])
    expect(green.refusals).toEqual([])
    expect(green.log.filter(line => WAITS.test(line))).toEqual([])
    expect(green.ran).toContainEqual(expect.stringContaining(CREATED))

    const red = witnessOn(CREATED, { [CREATED]: testFile(NAME, FAILS) }, [CREATED])
    expect(red.refusals).toEqual([expect.stringMatching(/^P8: positive control "W1: the change is made" exits 1 on the sketch/)])
  })

  it('a filter on a file the card does not create stays a positive-control failure on the head', () => {
    const outcome = witnessOn(KEPT, { [KEPT]: testFile('keeps the old', 'another') }, [CREATED])
    expect(outcome.refusals).toEqual([expect.stringMatching(/^P8: positive control "W1: the change is made" matched no test on the sketch/)])
    expect(outcome.log.filter(line => WAITS.test(line))).toEqual([])
  })
})

describe('the head a card\'s witness filter is resolved against', () => {
  const CARD = 7
  const BRANCH = 'feat/the-card'
  const BODY = `card: #7 the-card\nbranch: ${BRANCH}\n`

  function cardRepo(): { repo: string, base: string } {
    const root = mkdtempSync(path.join(tmpdir(), 'card-head-'))
    roots.push(root)
    const repo = path.join(root, 'repo')
    execFileSync('git', ['init', '-q', repo])
    const base = commit(repo, { [KEPT]: 'base' })
    git(repo, 'update-ref', 'refs/remotes/origin/main', base)
    git(repo, 'checkout', '-q', '-b', BRANCH)
    return { repo, base }
  }

  it('is the pull request head first, then the published branch, then the local one', () => {
    const { repo } = cardRepo()
    const reads = { prHead: () => null, body: () => BODY }
    const local = commit(repo, { [KEPT]: 'local' })
    expect(cardHeadOf(repo, reads)(CARD)?.(KEPT)).toBe('local')
    const published = commit(repo, { [KEPT]: 'published' })
    git(repo, 'update-ref', `refs/remotes/origin/${BRANCH}`, published)
    const pr = commit(repo, { [KEPT]: 'pr' })
    git(repo, 'reset', '-q', '--hard', local)
    expect(cardHeadOf(repo, reads)(CARD)?.(KEPT)).toBe('published')
    expect(cardHeadOf(repo, { ...reads, prHead: () => pr })(CARD)?.(KEPT)).toBe('pr')
    expect(cardHeadOf(repo, { ...reads, prHead: () => 'f'.repeat(40) })(CARD)?.(KEPT)).toBe('published')
    expect(cardHeadOf(repo, reads)(CARD)?.(CREATED)).toBeNull()
  })

  it('is absent for a card with no body, no known branch, or nothing over main', () => {
    const { repo, base } = cardRepo()
    expect(cardHeadOf(repo, { prHead: () => base, body: () => BODY })(CARD)).toBeNull()
    commit(repo, { [KEPT]: 'local' })
    expect(cardHeadOf(repo, { prHead: () => null, body: () => null })(CARD)).toBeNull()
    expect(cardHeadOf(repo, { prHead: () => null, body: () => 'branch: feat/unknown\n' })(CARD)).toBeNull()
  })
})
