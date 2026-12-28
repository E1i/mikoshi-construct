import type { GitOptions, GitRunner } from '../../ports/git.js'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { MODULE_GRAPH } from '../../contract/factory/modules.js'
import { checkRatchet, gateNumbers, ratchetBreaks, readRatchet, renamesSince } from '../../contract/ratchet.js'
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

  it('a pull request that adds one bus-reaching test file is red: the row is never raised for it', () => {
    const root = branchedFrom(FIXTURE_TREE)
    const recorded = gateNumbers(root)
    write(root, { [NEW_BUS_TEST]: REACHES_BUS })
    commitAll(root)
    expect(checkRatchet(root, recorded, gateNumbers(root), { mainRefs: ['main'], readSpec: () => MODULE_GRAPH })).toEqual([expect.stringContaining(`${GATE_KEY} grew from 2 to 3: the test file ${NEW_BUS_TEST} reaches the bus core`)])
  })

  it('on main, a squashed merge that adds a bus-reaching test file is red against its first parent', () => {
    const root = branchedFrom(FIXTURE_TREE)
    const recorded = gateNumbers(root)
    git(root, 'checkout', '-q', 'main')
    write(root, { [NEW_BUS_TEST]: REACHES_BUS })
    commitAll(root)
    expect(checkRatchet(root, recorded, gateNumbers(root), { mainRefs: ['main'], readSpec: () => MODULE_GRAPH })).toEqual([expect.stringContaining(`${GATE_KEY} grew from 2 to 3: the test file ${NEW_BUS_TEST} reaches the bus core`)])
  })

  it('every git listing the renames make carries a timeout, so a git that does not answer never holds CI', () => {
    const root = branchedFrom(FIXTURE_TREE)
    write(root, { [NEW_BUS_TEST]: REACHES_BUS })
    commitAll(root)
    const listings: { args: string[], options: GitOptions | undefined }[] = []
    const recording: GitRunner = { ...processGit, readOrNull: (tree, args, options) => {
      listings.push({ args: [...args], options })
      return processGit.readOrNull(tree, args, options)
    } }
    renamesSince(root, 'main', recording)
    expect(listings.map(listing => listing.args.slice(0, 2))).toEqual([['diff', '--name-status']])
    expect(listings.filter(listing => !(typeof listing.options?.timeoutMs === 'number' && listing.options.timeoutMs > 0))).toEqual([])
  })

  it('the bus gate is a ratchet row at zero that matches this tree', { timeout: MEASURE_TIMEOUT }, () => {
    const recorded = readRatchet(ROOT)
    expect(recorded[GATE_KEY]).toBe(0)
    expect(gateNumbers(ROOT)).toEqual({ [GATE_KEY]: 0 })
    expect(checkRatchet(ROOT, { [GATE_KEY]: recorded[GATE_KEY]! }, gateNumbers(ROOT))).toEqual([])
  })
})
