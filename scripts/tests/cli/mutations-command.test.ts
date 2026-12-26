import type { SpawnSyncReturns } from 'node:child_process'
import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { afterEach, describe, expect, it } from 'vitest'
import { factoryEntries, OUT_DIR } from '../../../tsup.config.js'
import { NIGHT_FILE, SURVIVORS_FILE } from '../../ci/mutants/survivors.js'

const REPOSITORY = path.resolve(import.meta.dirname, '..', '..', '..')
const COMMAND = path.join(REPOSITORY, 'scripts', 'cli', 'mutations-root.ts')
const REAL_RUN_MS = 120_000
const FILE = 'lib/price.ts'
const TEST = 'lib/price.test.ts'
const TOOLS = ['typescript', 'vitest']
const TOKENS = ['GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN']
const DEFAULT_BRANCH = 'trunk'
const PULL_REQUEST = 7

const BEFORE = 'export const cheap = (price: number): boolean => price < 20\n'
const AFTER = 'export const cheap = (price: number): boolean => price < 10\n'
const TEST_TEXT = `import { expect, it } from "vitest"
import { cheap } from "./price.js"
it("knows a cheap price", () => expect(cheap(5)).toBe(true))
it("gets no token", () => expect(${JSON.stringify(TOKENS)}.filter(name => name in process.env)).toEqual([]))
`

interface Project {
  root: string
  head: string
  merge: string
}

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function folder(): string {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'mutations-command-')))
  roots.push(root)
  return root
}

function write(root: string, file: string, text: string): void {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
  writeFileSync(path.join(root, file), text)
}

function git(root: string, ...args: string[]): string {
  return execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', '-C', root, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
}

function mergedProject(tools: readonly string[] = TOOLS): Project {
  const root = folder()
  write(root, '.gitignore', 'node_modules\nout\n')
  write(root, 'package.json', '{ "type": "module" }')
  write(root, FILE, BEFORE)
  write(root, TEST, TEST_TEXT)
  mkdirSync(path.join(root, 'node_modules'))
  for (const tool of tools)
    symlinkSync(realpathSync(path.join(REPOSITORY, 'node_modules', tool)), path.join(root, 'node_modules', tool))
  git(root, 'init', '-q', '-b', DEFAULT_BRANCH)
  git(root, 'add', '.')
  git(root, 'commit', '-q', '-m', 'before')
  git(root, 'checkout', '-q', '-b', 'change')
  write(root, FILE, AFTER)
  git(root, 'commit', '-q', '-a', '-m', 'after')
  const head = git(root, 'rev-parse', 'HEAD')
  git(root, 'checkout', '-q', DEFAULT_BRANCH)
  git(root, 'merge', '-q', '--no-ff', '-m', 'merge', 'change')
  return { root, head, merge: git(root, 'rev-parse', 'HEAD') }
}

function started(cwd: string, args: readonly string[], env: NodeJS.ProcessEnv = {}): SpawnSyncReturns<string> {
  const tokens = Object.fromEntries(TOKENS.map(name => [name, 'secret']))
  return spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', '--import', import.meta.resolve('tsx'), COMMAND, ...args], { cwd, encoding: 'utf8', env: { ...process.env, ...tokens, ...env } })
}

function readIn(root: string, file: string): unknown {
  return JSON.parse(readFileSync(path.join(root, 'out', file), 'utf8'))
}

function ghAnswering({ merge, head }: Project): { bin: string, asked: () => string[] } {
  const bin = folder()
  const log = path.join(bin, 'asked.log')
  const pull = { number: PULL_REQUEST, updated_at: '2026-12-20T10:00:00Z', merged_at: '2026-12-20T10:00:00Z', merge_commit_sha: merge, head: { sha: head } }
  write(bin, 'gh', `#!/bin/sh
echo "$PWD $GH_TOKEN $2" >> '${log}'
case "$2" in
  *artifacts*) echo '{"artifacts":[]}' ;;
  *pulls*) echo '${JSON.stringify([pull])}' ;;
  *) echo '{"default_branch":"${DEFAULT_BRANCH}"}' ;;
esac
`)
  chmodSync(path.join(bin, 'gh'), 0o755)
  return { bin, asked: () => readFileSync(log, 'utf8').trim().split('\n') }
}

function expectRefusal(run: SpawnSyncReturns<string>, line: RegExp): void {
  expect(run.status, run.stderr).toBe(2)
  expect(run.stderr.trim().split('\n')).toEqual([expect.stringMatching(line)])
  expect(run.stdout).toBe('')
}

describe('construct-mutations in the project it is started in', () => {
  it('pr writes the artifact of the survivors for the project it is started in', () => {
    const { root, head } = mergedProject()
    const run = started(path.join(root, 'lib'), ['pr', '--out', '../out'])

    expect(run.status, run.stderr).toBe(0)
    expect(run.stdout).toMatch(new RegExp(`^mutations on ${head}: 1 changed files, 2 judged, 2 survived, 0 unchecked, `, 'm'))
    expect(readIn(root, SURVIVORS_FILE)).toMatchObject({
      head,
      unchecked: [],
      survivors: [{ file: FILE, operator: 'code:<' }, { file: FILE, operator: 'code:number' }],
    })
  }, REAL_RUN_MS)

  it('night judges the range on the default branch and asks gh in that repository', () => {
    const project = mergedProject()
    const { bin, asked } = ghAnswering(project)
    const run = started(project.root, ['night', '--out', 'out', '--range', `${PULL_REQUEST}-${PULL_REQUEST}`], { PATH: `${bin}${path.delimiter}${process.env.PATH}`, CONSTRUCT_GH_ACCOUNT: '' })

    expect(run.status, run.stderr).toBe(0)
    expect(readIn(project.root, NIGHT_FILE)).toMatchObject({
      head: project.merge,
      taken: [PULL_REQUEST],
      unchecked: [],
      survivors: [{ file: FILE, operator: 'code:<', pr: PULL_REQUEST }, { file: FILE, operator: 'code:number', pr: PULL_REQUEST }],
    })
    expect(asked().filter(line => !line.startsWith(`${project.root} secret repos/{owner}/{repo}`))).toEqual([])
    expect(asked().filter(line => line.includes('/pulls?')).every(line => line.includes(`&base=${DEFAULT_BRANCH}&`))).toBe(true)
  }, REAL_RUN_MS)

  it('a run that cannot finish exits 1 and writes nothing', () => {
    const { root } = mergedProject()
    git(root, 'checkout', '-q', 'change')
    const run = started(root, ['pr', '--out', 'out'])

    expect(run.status).toBe(1)
    expect(run.stderr).toContain('[construct-mutations] ')
    expect(existsSync(path.join(root, 'out'))).toBe(false)
  })
})

describe('what construct-mutations refuses in one line', () => {
  it('a project without vitest gets one line that names it and exit 2', () => {
    const { root } = mergedProject(['typescript'])

    expectRefusal(started(root, ['pr', '--out', 'out']), /^\[construct-mutations\] vitest is missing in /)
    expect(existsSync(path.join(root, 'out'))).toBe(false)
  })

  it('a project without typescript gets one line that names it and exit 2', () => {
    expectRefusal(started(mergedProject(['vitest']).root, ['night', '--out', 'out']), /^\[construct-mutations\] typescript is missing in /)
  })

  it('a project without both gets both in the one line', () => {
    expectRefusal(started(mergedProject([]).root, ['pr', '--out', 'out']), /vitest is missing in .*; typescript is missing in /)
  })

  it('a directory in no git repository', () => {
    expectRefusal(started(folder(), ['pr', '--out', 'out']), /is in no git repository/)
  })

  it.each([
    [[], /name one mode/],
    [['day', '--out', 'out'], /name one mode/],
    [['pr', 'night', '--out', 'out'], /name one mode/],
    [['pr'], /--out names the directory/],
    [['pr', '--out', ''], /--out names the directory/],
    [['pr', '--out', '--minutes', '3'], /--out/],
    [['pr', '--out', 'out', '--minutes', '0'], /--minutes is a whole number from 1 up/],
    [['pr', '--out', 'out', '--minutes', '1.5'], /--minutes is a whole number from 1 up/],
    [['pr', '--out', 'out', '--range', '1-2'], /--range belongs to night/],
    [['night', '--out', 'out', '--minutes', '3'], /--minutes belongs to pr/],
    [['night', '--out', 'out', '--range', '9-2'], /the range of pull requests is not/],
    [['pr', '--out', 'out', '--fast'], /--fast/],
  ])('the arguments %j', (args, line) => {
    expectRefusal(started(REPOSITORY, args), line)
  })

  it('--help prints the usage and exits 0', () => {
    const run = started(REPOSITORY, ['--help'])

    expect(run.status).toBe(0)
    expect(run.stdout).toMatch(/^usage: construct-mutations pr --out <directory> \[--minutes <n>\]$/m)
  })
})

describe('construct-mutations in the published package', () => {
  it('the bin construct-mutations is an entry of the build', () => {
    const { bin } = JSON.parse(readFileSync(path.join(REPOSITORY, 'package.json'), 'utf8')) as { bin: Record<string, string> }

    expect(factoryEntries().map(entry => `${OUT_DIR}/${entry.replace(/\.ts$/, '.js')}`)).toContain(bin['construct-mutations'])
  })
})
