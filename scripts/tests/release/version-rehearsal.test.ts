import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { afterAll, describe, expect, it } from 'vitest'
import YAML from 'yaml'
import { processGit } from '../../ports/git.js'
import { VERSION_PR_BRANCH_PREFIX } from '../../release/version-pr-guard.js'
import { NOTHING_TO_REHEARSE, PRIVACY_STEP, rehearseVersion, SNAPSHOT_STEP, TEST_STEP, VERSION_STEP, VERSIONED_TREE_TESTS } from '../../release/version-rehearsal.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..', '..')
const MODULES = path.join(REPO_ROOT, 'node_modules')
const REHEARSAL_SCRIPT = path.join(REPO_ROOT, 'scripts', 'release', 'version-rehearsal.ts')
const FEATURE_BRANCH = 'feat/a-change'
const REHEARSAL_TIMEOUT = 120_000
const COPIED = ['.changeset/config.json', 'scripts/release-notes', 'scripts/privacy', 'scripts/core/command-registry/owner-commands.ts', 'scripts/core/command-registry/consumer-commands.ts', 'scripts/core/layout/built-entry.ts']
const REAL_SCRIPTS = ['version-packages', 'release-notes:render', 'privacy:check']
const DOTTED_EVENT_NAME = 'shift.run'
const CONSUMED_CHANGESET_TEST = 'tests/reads-pending-changesets.test.ts'

const roots: string[] = []

afterAll(() => {
  roots.forEach(root => rmSync(root, { recursive: true, force: true }))
})

function changeset(summary: string): string {
  return `---\n'mikoshi-construct': patch\n---\n\n${summary}\n`
}

function fixtureRepository(summary: string | null, files: Record<string, string> = {}, extra: Record<string, unknown> = {}): string {
  const root = mkdtempSync(path.join(tmpdir(), 'construct-version-rehearsal-fixture-'))
  roots.push(root)
  const scripts = (JSON.parse(readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')) as { scripts: Record<string, string> }).scripts
  const manifest = {
    name: 'mikoshi-construct',
    version: '0.1.0',
    type: 'module',
    scripts: Object.fromEntries(REAL_SCRIPTS.map(name => [name, scripts[name]])),
    ...extra,
  }
  for (const copied of COPIED)
    cpSync(path.join(REPO_ROOT, copied), path.join(root, copied), { recursive: true })
  const written: Record<string, string> = {
    'package.json': `${JSON.stringify(manifest, null, 2)}\n`,
    'CHANGELOG.md': '# mikoshi-construct\n',
    'README.md': '# fixture\n',
    'docs/release-notes/index.md': '# Release notes\n',
    'templates/README.md': 'templates\n',
    'tests/fixtures/README.md': 'fixtures\n',
    ...(summary === null ? {} : { '.changeset/rehearsed-change.md': changeset(summary) }),
    ...files,
  }
  for (const [file, text] of Object.entries(written)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    writeFileSync(path.join(root, file), text)
  }
  processGit.read(root, ['init', '--quiet', '--initial-branch=main'])
  processGit.read(root, ['add', '--all'])
  processGit.read(root, ['-c', 'user.name=fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '--quiet', '-m', 'fixture'])
  return root
}

function runRehearsal(root: string, headRef: string): { status: number | null, stdout: string, stderr: string } {
  symlinkSync(MODULES, path.join(root, 'node_modules'), 'dir')
  const ran = spawnSync(process.execPath, ['--import', 'tsx', REHEARSAL_SCRIPT], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, GITHUB_HEAD_REF: headRef },
  })
  return { status: ran.status, stdout: ran.stdout, stderr: ran.stderr }
}

describe('the version rehearsal run as CI runs it', () => {
  const breaking = `The bus records \`${DOTTED_EVENT_NAME}\` when a shift starts.`

  it('on the version pull request rehearses nothing and exits 0, even when the tree would be red', { timeout: REHEARSAL_TIMEOUT }, () => {
    const headRef = `${VERSION_PR_BRANCH_PREFIX}main`
    const root = fixtureRepository(breaking)

    const ran = runRehearsal(root, headRef)

    expect(ran).toEqual({ status: 0, stdout: expect.stringContaining(`${headRef} is the version pull request`), stderr: '' })
    expect(ran.stdout).not.toContain('version rehearsal is')
  })

  it('on any other pull request a red rehearsal exits 1 and writes its verdict to stderr only', { timeout: REHEARSAL_TIMEOUT }, () => {
    const root = fixtureRepository(breaking)

    const ran = runRehearsal(root, FEATURE_BRANCH)

    expect(ran.status).toBe(1)
    expect(ran.stdout).not.toContain('version rehearsal is')
    expect(ran.stderr).toContain(`version rehearsal is red at ${PRIVACY_STEP}, docs/release-notes/index.md:`)
  })

  it('a green rehearsal exits 0 and writes its verdict to stdout only', { timeout: REHEARSAL_TIMEOUT }, () => {
    const passing = ['import { expect, it } from \'vitest\'', 'it(\'passes\', () => { expect(true).toBe(true) })', ''].join('\n')
    const root = fixtureRepository('The bus records a shift when it starts.', Object.fromEntries(VERSIONED_TREE_TESTS.map(test => [test, passing])))

    const ran = runRehearsal(root, FEATURE_BRANCH)

    expect(ran.stderr).toBe('')
    expect(ran.stdout).toContain('version rehearsal is green:')
    expect(ran.status).toBe(0)
  })

  it('prints a line before each step, so a step that hangs is named in the log at once', { timeout: REHEARSAL_TIMEOUT }, () => {
    const passing = ['import { expect, it } from \'vitest\'', 'it(\'passes\', () => { expect(true).toBe(true) })', ''].join('\n')
    const root = fixtureRepository('The bus records a shift when it starts.', Object.fromEntries(VERSIONED_TREE_TESTS.map(test => [test, passing])))

    const announced = runRehearsal(root, FEATURE_BRANCH).stdout.split('\n').filter(line => line.startsWith('version rehearsal: ')).map(line => line.split(' ')[2])

    expect(announced).toEqual([SNAPSHOT_STEP, VERSION_STEP, PRIVACY_STEP, ...VERSIONED_TREE_TESTS.map(() => TEST_STEP)])
  })
})

describe('every pull request rehearses the version step its changesets will take', () => {
  it('a changeset that breaks the versioned tree is red in the rehearsal', { timeout: REHEARSAL_TIMEOUT }, () => {
    const root = fixtureRepository(`The bus records \`${DOTTED_EVENT_NAME}\` when a shift starts.`)

    const verdict = rehearseVersion({ root, modules: MODULES, tests: [] })

    expect(verdict.passed).toBe(false)
    expect(verdict.passed ? null : { step: verdict.step, file: verdict.file }).toEqual({ step: PRIVACY_STEP, file: 'docs/release-notes/index.md' })
    expect(verdict.lines.join('\n')).toContain(`"${DOTTED_EVENT_NAME}"`)
  })

  it('a test that reads the changesets the release consumes is red in the rehearsal, named by its file', { timeout: REHEARSAL_TIMEOUT }, () => {
    const root = fixtureRepository('The bus records a shift when it starts.', {
      [CONSUMED_CHANGESET_TEST]: [
        'import { existsSync } from \'node:fs\'',
        'import { expect, it } from \'vitest\'',
        'it(\'reads a pending changeset\', () => { expect(existsSync(\'.changeset/rehearsed-change.md\')).toBe(true) })',
        '',
      ].join('\n'),
    })

    const verdict = rehearseVersion({ root, modules: MODULES, tests: [CONSUMED_CHANGESET_TEST] })

    expect(verdict.passed ? null : { step: verdict.step, file: verdict.file }).toEqual({ step: 'vitest', file: CONSUMED_CHANGESET_TEST })
  })

  it('a version step that consumes no changeset is red, not a vacuous pass', { timeout: REHEARSAL_TIMEOUT }, () => {
    const root = fixtureRepository('The bus records a shift when it starts.', {}, { private: true })

    const verdict = rehearseVersion({ root, modules: MODULES, tests: [] })

    expect(verdict.passed ? null : { step: verdict.step, file: verdict.file }).toEqual({ step: VERSION_STEP, file: '.changeset/rehearsed-change.md' })
  })

  it('a tree with no pending changeset passes the rehearsal with nothing to rehearse', { timeout: REHEARSAL_TIMEOUT }, () => {
    const root = fixtureRepository(null, {}, { private: true })

    const verdict = rehearseVersion({ root, modules: MODULES, tests: [] })

    expect(verdict).toEqual({ passed: true, lines: [NOTHING_TO_REHEARSE] })
    expect(readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8')).toBe('# mikoshi-construct\n')
    expect(processGit.read(root, ['worktree', 'list', '--porcelain']).match(/^worktree /gm)).toHaveLength(1)
  })

  it('a shallow clone whose remote cannot be reached passes, because the version step reads a one-commit snapshot and fetches nothing', { timeout: REHEARSAL_TIMEOUT }, () => {
    const origin = fixtureRepository('The bus records a shift when it starts.')
    const clone = mkdtempSync(path.join(tmpdir(), 'construct-version-rehearsal-shallow-'))
    roots.push(clone)
    processGit.read(tmpdir(), ['clone', '--quiet', '--depth=1', `file://${origin}`, clone])
    processGit.read(clone, ['remote', 'set-url', 'origin', `file://${path.join(clone, 'no-such-remote')}`])
    expect(processGit.read(clone, ['rev-parse', '--is-shallow-repository']).trim()).toBe('true')

    const verdict = rehearseVersion({ root: clone, modules: MODULES, tests: [] })

    expect(verdict).toEqual({ passed: true, lines: [expect.stringContaining(VERSION_STEP)] })
    expect(processGit.read(clone, ['status', '--porcelain'])).toBe('')
  })

  function ownerOfKilledLaunchers(kills: number): { modules: string, inodes: () => number[], runs: (name: string) => number } {
    const owner = realpathSync(mkdtempSync(path.join(tmpdir(), 'construct-version-rehearsal-owner-')))
    roots.push(owner)
    const modules = path.join(owner, 'node_modules')
    const files = ['changeset', 'vitest'].map(name => path.join(modules, '.bin', name))
    mkdirSync(path.join(modules, '.bin'), { recursive: true })
    for (const file of files) {
      const runs = path.join(owner, `${path.basename(file)}.runs`)
      writeFileSync(file, `#!/bin/sh\necho run >> '${runs}'\n[ "$(wc -l < '${runs}')" -gt ${kills} ] || kill -9 $$\nrm -f .changeset/rehearsed-change.md\n`, { mode: 0o755 })
    }
    return { modules, inodes: () => files.map(file => statSync(file).ino), runs: name => readFileSync(path.join(owner, `${name}.runs`), 'utf8').trim().split('\n').length }
  }

  const LAUNCHER_SCRIPTS = { 'version-packages': 'changeset version', 'privacy:check': 'node -e ""' }

  it('a killed launcher is recreated in the checkout that owns the modules, and the step is repeated', { timeout: REHEARSAL_TIMEOUT }, () => {
    const root = fixtureRepository('The bus records a shift when it starts.', {}, { scripts: LAUNCHER_SCRIPTS })
    const owner = ownerOfKilledLaunchers(1)
    const before = owner.inodes()

    const verdict = rehearseVersion({ root, modules: owner.modules, tests: ['a.test.ts'] })

    expect(verdict).toMatchObject({ passed: true })
    expect([owner.runs('changeset'), owner.runs('vitest')]).toEqual([2, 2])
    expect(owner.inodes().filter((inode, index) => inode === before[index])).toEqual([])
  })

  it('a launcher killed again is red at its step and is named by its file', { timeout: REHEARSAL_TIMEOUT }, () => {
    const root = fixtureRepository('The bus records a shift when it starts.', {}, { scripts: LAUNCHER_SCRIPTS })
    const owner = ownerOfKilledLaunchers(100)

    const verdict = rehearseVersion({ root, modules: owner.modules, tests: [] })

    expect(verdict.passed ? null : verdict.step).toBe(VERSION_STEP)
    expect(verdict.lines.join('\n')).toContain(`the host killed the launcher ${path.join(owner.modules, '.bin', 'changeset')}`)
    expect(owner.runs('changeset')).toBe(2)
  })

  it('a step that does not finish in its time is red, named, and never waits', { timeout: REHEARSAL_TIMEOUT }, () => {
    const started = path.join(mkdtempSync(path.join(tmpdir(), 'construct-version-rehearsal-started-')), 'started')
    roots.push(path.dirname(started))
    const scripts = { 'version-packages': `echo run >> '${started}'; node -e "setTimeout(() => {}, 600000)"` }
    const root = fixtureRepository('The bus records a shift when it starts.', {}, { scripts })

    const verdict = rehearseVersion({ root, modules: MODULES, tests: [], packageStepMs: 3000 })

    expect(verdict.passed ? null : { step: verdict.step, file: verdict.file }).toEqual({ step: VERSION_STEP, file: null })
    expect(verdict.lines.join('\n')).toContain(`${VERSION_STEP} was stopped after 3s`)
    expect(readFileSync(started, 'utf8')).toBe('run\n')
  })

  it('a clean changeset passes the rehearsal', { timeout: REHEARSAL_TIMEOUT }, () => {
    const root = fixtureRepository('The bus records a shift when it starts.')

    const verdict = rehearseVersion({ root, modules: MODULES, tests: [] })

    expect(verdict).toEqual({ passed: true, lines: [expect.stringContaining(VERSION_STEP)] })
    expect(processGit.read(root, ['worktree', 'list', '--porcelain']).match(/^worktree /gm)).toHaveLength(1)
    expect(processGit.read(root, ['status', '--porcelain'])).toBe('')
  })

  it('the CI step that runs the rehearsal carries its own timeout-minutes', () => {
    const workflow = YAML.parse(readFileSync(path.join(REPO_ROOT, '.github', 'workflows', 'ci.yml'), 'utf8')) as { jobs: Record<string, { steps?: { 'run'?: string, 'timeout-minutes'?: unknown }[] }> }
    const script = path.relative(REPO_ROOT, REHEARSAL_SCRIPT)
    const rehearsals = Object.values(workflow.jobs).flatMap(job => job.steps ?? []).filter(step => step.run?.includes(script))

    expect(rehearsals.length).toBeGreaterThan(0)
    expect(rehearsals.map(step => step['timeout-minutes'])).toEqual(rehearsals.map(() => expect.any(Number)))
    expect(rehearsals.filter(step => !((step['timeout-minutes'] as number) > 0))).toEqual([])
  })

  it('rehearses every test that reads .changeset or CHANGELOG.md of this repository', () => {
    const readers = ['tests', 'scripts/tests']
      .flatMap(dir => processGit.read(REPO_ROOT, ['ls-files', '--', `${dir}/*.test.ts`]).split('\n'))
      .filter(file => file !== '' && file !== path.relative(REPO_ROOT, import.meta.filename))
      .filter(file => /CHANGELOG_PATH|'\.\.\/\.changeset'|'CHANGELOG\.md',/.test(readFileSync(path.join(REPO_ROOT, file), 'utf8')))

    expect(readers.length).toBeGreaterThan(0)
    expect(VERSIONED_TREE_TESTS.filter(test => !existsSync(path.join(REPO_ROOT, test)))).toEqual([])
    expect(readers.filter(file => !(VERSIONED_TREE_TESTS as readonly string[]).includes(file))).toEqual([])
  })
})
