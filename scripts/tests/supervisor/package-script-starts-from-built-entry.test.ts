import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { afterEach, describe, expect, it } from 'vitest'
import { builtFromFile, CHECKOUT_BUILD_DIR, checkoutHead, PACKAGE_SCRIPT_LAUNCHER } from '../../core/layout/built-entry.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..', '..')
const LAUNCHER = 'scripts/core/layout/built-entry.ts'
const HEAD = 'a'.repeat(40)
const OTHER_HEAD = 'b'.repeat(40)
const PROBE = 'scripts/probe/probe.ts'
const PROBE_FLAG = '--probe-flag'
const SCRIPT = 'probe'
const FORKS = 'scripts/probe/forks.ts'
const FORKING_SCRIPT = 'forks'
const TSX_CACHE = /^tsx-/

const PROBE_SOURCE = `import { realpathSync } from 'node:fs'
import { CHECKOUT_BUILD_DIR } from '../core/layout/built-entry.js'
import { Origin } from './origin.js'

const report: Record<string, unknown> = { origin: Origin.Source, build: CHECKOUT_BUILD_DIR, url: import.meta.url, execArgv: process.execArgv, args: process.argv.slice(2), main: realpathSync(process.argv[1] ?? '') === import.meta.filename }
console.log(JSON.stringify(report))
`
const ORIGIN_SOURCE = 'export enum Origin { Source = \'source\' }\n'
const PROBE_BUILT = `import { realpathSync } from 'node:fs'
console.log(JSON.stringify({ origin: 'dist', url: import.meta.url, execArgv: process.execArgv, args: process.argv.slice(2), main: realpathSync(process.argv[1] ?? '') === import.meta.filename }))
`

const FORKS_SOURCE = `import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const child = spawnSync(process.execPath, [...process.execArgv, fileURLToPath(new URL('./child.ts', import.meta.url))], { encoding: 'utf8' })
process.stdout.write(child.stdout)
process.stderr.write(child.stderr)
process.exitCode = child.status ?? 1
`
const CHILD_SOURCE = `import { Origin } from './origin.js'

console.log(JSON.stringify({ origin: Origin.Source, url: import.meta.url, execArgv: process.execArgv, args: [], main: true }))
`

interface ProbeReport { origin: string, url: string, execArgv: string[], args: string[], main: boolean }

const made: string[] = []

function scratch(prefix: string): string {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), prefix)))
  made.push(dir)
  return dir
}

function write(file: string, text: string): void {
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, text)
}

function checkout(stamp: string | null, twin = true): string {
  const root = scratch('package-script-')
  write(path.join(root, '.git', 'HEAD'), `${HEAD}\n`)
  write(path.join(root, 'package.json'), `${JSON.stringify({ type: 'module', scripts: { [SCRIPT]: `${PACKAGE_SCRIPT_LAUNCHER} ${PROBE} ${PROBE_FLAG}`, [FORKING_SCRIPT]: `${PACKAGE_SCRIPT_LAUNCHER} ${FORKS}` } })}\n`)
  mkdirSync(path.dirname(path.join(root, LAUNCHER)), { recursive: true })
  copyFileSync(path.join(REPO_ROOT, LAUNCHER), path.join(root, LAUNCHER))
  symlinkSync(path.join(REPO_ROOT, 'node_modules'), path.join(root, 'node_modules'))
  write(path.join(root, PROBE), PROBE_SOURCE)
  write(path.join(root, 'scripts', 'probe', 'origin.ts'), ORIGIN_SOURCE)
  write(path.join(root, FORKS), FORKS_SOURCE)
  write(path.join(root, 'scripts', 'probe', 'child.ts'), CHILD_SOURCE)
  if (twin)
    write(path.join(root, CHECKOUT_BUILD_DIR, PROBE.replace(/\.ts$/, '.js')), PROBE_BUILT)
  if (stamp !== null)
    write(builtFromFile(root), `${stamp}\n`)
  return root
}

function runScript(root: string, temp: string, name: string = SCRIPT): ProbeReport {
  const command = (JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')) as { scripts: Record<string, string> }).scripts[name]!
  const env = { ...process.env, PATH: `${path.dirname(process.execPath)}${path.delimiter}${process.env.PATH ?? ''}`, TMPDIR: temp, NODE_OPTIONS: '' }
  const run = spawnSync('sh', ['-c', command], { cwd: root, env, encoding: 'utf8' })
  expect(run.stderr).toBe('')
  expect(run.status).toBe(0)
  return JSON.parse(run.stdout.trim()) as ProbeReport
}

function tsxCacheIn(temp: string): boolean {
  return existsSync(temp) && readdirSync(temp).some(entry => TSX_CACHE.test(entry))
}

afterEach(() => {
  for (const dir of made.splice(0))
    rmSync(dir, { recursive: true, force: true })
})

describe('a package script starts from the built entry', () => {
  it('runs its dist twin with no --import tsx on a checkout built from its head', () => {
    const root = checkout(HEAD)
    const temp = scratch('package-script-tmp-')
    const report = runScript(root, temp)
    expect(report.origin).toBe('dist')
    expect(report.url.endsWith(`/${CHECKOUT_BUILD_DIR}/scripts/probe/probe.js`)).toBe(true)
    expect(report.execArgv.join(' ')).not.toContain('tsx')
    expect(report.args).toEqual([PROBE_FLAG])
    expect(report.main).toBe(true)
    expect(tsxCacheIn(temp)).toBe(false)
  })

  it('runs its source through tsx and its cache in a checkout with no current build', () => {
    for (const stamp of [null, OTHER_HEAD]) {
      const root = checkout(stamp)
      const temp = scratch('package-script-tmp-')
      const report = runScript(root, temp)
      expect(report.origin).toBe('source')
      expect(report.url.endsWith(`/${PROBE}`)).toBe(true)
      expect(report.args).toEqual([PROBE_FLAG])
      expect(report.main).toBe(true)
      expect(tsxCacheIn(temp)).toBe(true)
    }
  })

  it('runs its source through tsx on a checkout built from its head when the build holds no twin of the script', () => {
    const root = checkout(HEAD, false)
    const temp = scratch('package-script-tmp-')
    const report = runScript(root, temp)
    expect(report.origin).toBe('source')
    expect(report.url.endsWith(`/${PROBE}`)).toBe(true)
    expect(report.args).toEqual([PROBE_FLAG])
    expect(report.main).toBe(true)
    expect(tsxCacheIn(temp)).toBe(true)
  })

  it('hands --import tsx to a node process a script run from source forks with its own execArgv', () => {
    const root = checkout(null)
    const report = runScript(root, scratch('package-script-tmp-'), FORKING_SCRIPT)
    expect(report.origin).toBe('source')
    expect(report.url.endsWith('/scripts/probe/child.ts')).toBe(true)
    expect(report.execArgv.join(' ')).toContain('--import tsx')
  })

  it('reads the head of a worktree through its gitdir pointer, its common dir and packed refs', () => {
    const common = scratch('package-script-common-')
    const worktree = scratch('package-script-worktree-')
    const gitDir = path.join(common, 'worktrees', 'w')
    write(path.join(worktree, '.git'), `gitdir: ${gitDir}\n`)
    write(path.join(gitDir, 'HEAD'), 'ref: refs/heads/topic\n')
    write(path.join(gitDir, 'commondir'), '../..\n')
    write(path.join(common, 'packed-refs'), `# pack-refs with: peeled\n${OTHER_HEAD} refs/heads/main\n${HEAD} refs/heads/topic\n`)
    expect(checkoutHead(worktree)).toBe(HEAD)
    write(path.join(common, 'refs', 'heads', 'topic'), `${OTHER_HEAD}\n`)
    expect(checkoutHead(worktree)).toBe(OTHER_HEAD)
    expect(checkoutHead(scratch('package-script-bare-'))).toBeNull()
  })
})
