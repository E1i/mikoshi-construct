import type { GitOptions, GitRunner } from '../../ports/git.js'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { MODULE_GRAPH } from '../../contract/factory/modules.js'
import { addedSince, checkRatchet, gateNumbers, newBusTestFiles, newBusTestFilesAt, ratchetBreaks, readRatchet, renamesSince } from '../../contract/ratchet.js'
import { gateBusRaiseAtMerge } from '../../policy/derived-files.js'
import { processGit } from '../../ports/git.js'

const ROOT = path.resolve(import.meta.dirname, '../../..')
const GATE_KEY = 'gate:bus'
const BUS_FILE = 'scripts/core/db.ts'
const MEASURE_TIMEOUT = 180_000
const GIT_IDENTITY = ['-c', 'user.name=bus-gate', '-c', 'user.email=bus-gate@example.invalid', '-c', 'commit.gpgsign=false']
const NEW_BUS_TEST = 'scripts/tests/new-witness.test.ts'
const REACHES_BUS = 'import { openBus } from \'../core/db.js\'\nexport const n = openBus\n'
const roots: string[] = []

afterAll(() => {
  for (const root of roots)
    rmSync(root, { recursive: true, force: true })
})

function write(root: string, files: Readonly<Record<string, string>>): void {
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    writeFileSync(path.join(root, file), text)
  }
}

function git(root: string, ...args: string[]): void {
  execFileSync('git', ['-C', root, ...GIT_IDENTITY, ...args], { stdio: 'ignore' })
}

function branchedFrom(files: Readonly<Record<string, string>>): string {
  const root = treeOf(files)
  git(root, 'init', '-q', '-b', 'main')
  git(root, 'add', '-A')
  git(root, 'commit', '-q', '-m', 'main')
  git(root, 'checkout', '-q', '-b', 'card')
  return root
}

function commitAll(root: string): void {
  git(root, 'add', '-A')
  git(root, 'commit', '-q', '-m', 'card')
}

function treeOf(files: Readonly<Record<string, string>>): string {
  const root = mkdtempSync(path.join(tmpdir(), 'bus-gate-'))
  roots.push(root)
  for (const [file, text] of Object.entries({ [BUS_FILE]: 'export const openBus = 1\n', ...files })) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    writeFileSync(path.join(root, file), text)
  }
  return root
}

const FIXTURE_TREE = {
  'scripts/tests/fixture.ts': 'export { openBus } from \'../core/db.js\'\n',
  'scripts/tests/direct.test.ts': 'import { openBus } from \'../core/db.js\'\nexport const a = openBus\n',
  'tests/through-fixture.test.ts': 'import { openBus } from \'../scripts/tests/fixture.js\'\nexport const b = openBus\n',
  'tests/free.test.ts': 'export const c = 1\n',
  'src/unrelated.ts': 'export const d = 1\n',
}

describe('the bus gate', () => {
  it('counts every test file with an import path to a bus file, directly or through a fixture, and no other', () => {
    expect(gateNumbers(treeOf(FIXTURE_TREE))).toEqual({ [GATE_KEY]: 2 })
  })

  it('a new test that reaches bus grows the row and is red; a test that leaves it is red until the row is lowered', () => {
    const recorded = gateNumbers(treeOf(FIXTURE_TREE))
    const grown = gateNumbers(treeOf({ ...FIXTURE_TREE, 'tests/free.test.ts': 'import { openBus } from \'../scripts/core/db.js\'\nexport const c = openBus\n' }))
    const fallen = gateNumbers(treeOf({ ...FIXTURE_TREE, 'scripts/tests/direct.test.ts': 'export const a = 1\n' }))
    expect(ratchetBreaks(recorded, grown)).toEqual([expect.stringContaining(`${GATE_KEY} grew from 2 to 3`)])
    expect(ratchetBreaks(recorded, fallen)).toEqual([expect.stringContaining(`${GATE_KEY} went down from 2 to 1`)])
    expect(ratchetBreaks(fallen, fallen)).toEqual([])
  })

  it('a pull request that adds one bus witness file passes with the row unraised, because the merge raises it', () => {
    const root = branchedFrom(FIXTURE_TREE)
    const recorded = gateNumbers(root)
    write(root, { [NEW_BUS_TEST]: REACHES_BUS })
    commitAll(root)
    expect(checkRatchet(root, recorded, gateNumbers(root), { mainRefs: ['main'] })).toEqual([])
  })

  it('a bus witness file not yet committed counts as added over the merge-base', () => {
    const root = branchedFrom(FIXTURE_TREE)
    const recorded = gateNumbers(root)
    write(root, { [NEW_BUS_TEST]: REACHES_BUS })
    expect(checkRatchet(root, recorded, gateNumbers(root), { mainRefs: ['main'] })).toEqual([])
  })

  it('growth beyond the bus witness files the pull request adds is red and stays the owner\'s', () => {
    const root = branchedFrom(FIXTURE_TREE)
    const recorded = gateNumbers(root)
    write(root, { [NEW_BUS_TEST]: REACHES_BUS, 'tests/free.test.ts': 'import { openBus } from \'../scripts/core/db.js\'\nexport const c = openBus\n' })
    commitAll(root)
    expect(checkRatchet(root, recorded, gateNumbers(root), { mainRefs: ['main'] })).toEqual([expect.stringContaining(`${GATE_KEY} grew from 2 to 4, 1 beyond the 1 new bus witness files the merge raises it by`)])
  })

  it('a test file that already existed on the merge-base and now reaches bus is red', () => {
    const root = branchedFrom(FIXTURE_TREE)
    const recorded = gateNumbers(root)
    write(root, { 'tests/free.test.ts': 'import { openBus } from \'../scripts/core/db.js\'\nexport const c = openBus\n' })
    commitAll(root)
    expect(checkRatchet(root, recorded, gateNumbers(root), { mainRefs: ['main'] })).toEqual([expect.stringContaining(`${GATE_KEY} grew from 2 to 3: raising it`)])
  })

  it('on main, the squashed merge is judged against its first parent until the bus commits the raise', () => {
    const root = branchedFrom(FIXTURE_TREE)
    const recorded = gateNumbers(root)
    git(root, 'checkout', '-q', 'main')
    write(root, { [NEW_BUS_TEST]: REACHES_BUS })
    commitAll(root)
    expect(checkRatchet(root, recorded, gateNumbers(root), { mainRefs: ['main'] })).toEqual([])
  })

  it('the merge raises by the one count CI applies, so main is green after the raise whatever the files are', () => {
    const root = branchedFrom(FIXTURE_TREE)
    const recorded = gateNumbers(root)
    git(root, 'checkout', '-q', 'main')
    write(root, { [NEW_BUS_TEST]: REACHES_BUS, 'tests/not-a-bus-witness.test.ts': 'export const e = 1\n', 'scripts/tests/direct.test.ts': `${REACHES_BUS}export const a = openBus\n` })
    commitAll(root)
    const counted = newBusTestFilesAt(root, 'HEAD', { readSpec: () => MODULE_GRAPH })
    expect(counted).toEqual([NEW_BUS_TEST])
    expect(newBusTestFiles(root, { mainRefs: ['main'] })).toEqual(counted)
    const raised = { [GATE_KEY]: recorded[GATE_KEY]! + gateBusRaiseAtMerge(counted, undefined)!.by }
    expect(checkRatchet(root, raised, gateNumbers(root), { mainRefs: ['main'] })).toEqual([])
  })

  it('every git listing the count and the renames make carries a timeout, so a git that does not answer never holds CI or the bus', () => {
    const root = branchedFrom(FIXTURE_TREE)
    write(root, { [NEW_BUS_TEST]: REACHES_BUS })
    commitAll(root)
    write(root, { 'tests/untracked.test.ts': REACHES_BUS })
    const listings: { args: string[], options: GitOptions | undefined }[] = []
    const recording: GitRunner = { ...processGit, readOrNull: (tree, args, options) => {
      listings.push({ args: [...args], options })
      return processGit.readOrNull(tree, args, options)
    } }
    expect(addedSince(root, 'main', recording)).toEqual(new Set([NEW_BUS_TEST, 'tests/untracked.test.ts']))
    renamesSince(root, 'main', recording)
    expect(listings.map(listing => listing.args.slice(0, 2))).toEqual([['ls-files', '--others'], ['diff', '--name-status'], ['diff', '--name-status']])
    expect(listings.filter(listing => !(typeof listing.options?.timeoutMs === 'number' && listing.options.timeoutMs > 0))).toEqual([])
  })

  it('on a shallow clone with no base the count goes red with the reason, never waits and never counts zero', () => {
    const origin = branchedFrom(FIXTURE_TREE)
    write(origin, { [NEW_BUS_TEST]: REACHES_BUS })
    commitAll(origin)
    const clone = mkdtempSync(path.join(tmpdir(), 'bus-gate-shallow-'))
    roots.push(clone)
    execFileSync('git', ['clone', '-q', '--depth=1', '--branch', 'card', `file://${origin}`, clone], { stdio: 'ignore' })
    expect(() => newBusTestFilesAt(clone, 'HEAD', { readSpec: () => MODULE_GRAPH })).toThrow(/cannot list the files added over HEAD\^1\.\.HEAD within 60s: the base is not in this clone/)
  })

  it('the bus gate is a ratchet row and grows only by the bus witness files this branch adds', { timeout: MEASURE_TIMEOUT }, () => {
    const recorded = readRatchet(ROOT)
    expect(recorded[GATE_KEY]).toBeGreaterThan(0)
    expect(checkRatchet(ROOT, { [GATE_KEY]: recorded[GATE_KEY]! }, gateNumbers(ROOT))).toEqual([])
  })
})
