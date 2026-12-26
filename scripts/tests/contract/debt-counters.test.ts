import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { deadExceptions, DEBT_PREFIX, debtFiles, debtNumbers } from '../../contract/debt-counters.js'
import { checkRatchet, generateNumbers, readRatchet } from '../../contract/ratchet.js'

const ROOT = path.resolve(import.meta.dirname, '../../..')
const MEASURE_TIMEOUT = 180_000
const GIT_IDENTITY = ['-c', 'user.name=debt', '-c', 'user.email=debt@example.invalid', '-c', 'commit.gpgsign=false']
const OPENS_DB = 'import { DatabaseSync } from \'node:sqlite\'\nexport const db = DatabaseSync\n'
const SPAWNS = 'import { spawn } from \'node:child_process\'\nexport const run = spawn\n'
const READS_ENV = 'import process from \'node:process\'\nexport const home = process.env.HOME\n'
const READS_DISK = 'import { readFileSync } from \'node:fs\'\nexport const read = readFileSync\n'
const DOMAIN_FOLDERS = ['scripts/policy', 'src/card', 'src/model', 'src/presets']
const OWES_NOTHING = 'export const n = 1\n'
const FROM_MAIN = { mainRefs: ['main'], env: {} }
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

function treeOf(files: Readonly<Record<string, string>>): string {
  const root = mkdtempSync(path.join(tmpdir(), 'debt-counters-'))
  roots.push(root)
  for (const tree of ['scripts', 'src', 'tests'])
    write(root, { [`${tree}/index.ts`]: OWES_NOTHING })
  write(root, files)
  return root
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

function envDebtOf(text: string): number {
  return debtNumbers(treeOf({ 'scripts/window/a.ts': text }))['debt:env:scripts/window'] ?? 0
}

describe('the debt counters', () => {
  it('a new file that imports node:sqlite outside the core raises the key of its node', () => {
    const root = treeOf({ 'scripts/nodes/answer/a.ts': OPENS_DB, 'scripts/core/db.ts': OPENS_DB })
    expect(debtNumbers(root)).toEqual({ 'debt:db:scripts/nodes/answer': 1 })
    write(root, { 'scripts/nodes/answer/deep/b.ts': OPENS_DB, 'scripts/nodes/merge/c.ts': OPENS_DB })
    expect(debtNumbers(root)).toEqual({ 'debt:db:scripts/nodes/answer': 2, 'debt:db:scripts/nodes/merge': 1 })
  })

  it('outside a node the key is the first two folders, and a file above them is keyed by its own folder', () => {
    const root = treeOf({
      'src/commands/cost/deep/a.ts': SPAWNS,
      'scripts/window/a.ts': SPAWNS,
      'scripts/nodes/laws.ts': SPAWNS,
      'src/cli.ts': SPAWNS,
    })
    expect(debtNumbers(root)).toEqual({ 'debt:spawn:src/commands': 1, 'debt:spawn:scripts/window': 1, 'debt:spawn:scripts/nodes': 1, 'debt:spawn:src': 1 })
  })

  it('a type-only import counts and a string that names the module does not', () => {
    const root = treeOf({
      'scripts/window/typed.ts': 'import type { DatabaseSync } from \'node:sqlite\'\nexport type Db = DatabaseSync\n',
      'scripts/window/named.ts': 'export const sample = `import { DatabaseSync } from \'node:sqlite\'`\nexport const name = \'node:child_process\'\nexport const read = \'process.env\'\n',
    })
    expect(debtNumbers(root)).toEqual({ 'debt:db:scripts/window': 1 })
  })

  it('a spawn inside the ports and an environment read in a root are not debt', () => {
    const root = treeOf({
      'scripts/ports/git.ts': SPAWNS,
      'scripts/window/loop-root.ts': READS_ENV,
      'scripts/nodes/answer/answer-root.ts': READS_ENV,
      'scripts/ports/home.ts': READS_ENV,
      'src/commands/home.ts': READS_ENV,
    })
    expect(debtNumbers(root)).toEqual({})
    write(root, { 'scripts/core/spawns.ts': SPAWNS, 'scripts/window/loop.ts': READS_ENV, 'scripts/supervisor/run.ts': READS_ENV, 'scripts/nodes/answer/answerer.ts': READS_ENV })
    expect(debtNumbers(root)).toEqual({ 'debt:spawn:scripts/core': 1, 'debt:env:scripts/window': 1, 'debt:env:scripts/supervisor': 1, 'debt:env:scripts/nodes/answer': 1 })
  })

  it('a named file that starts a program is not debt, and another file of its folder is', () => {
    const root = treeOf({ 'src/detect/git.ts': SPAWNS, 'scripts/ci/sandbox-trace.ts': SPAWNS })
    expect(debtNumbers(root)).toEqual({})
    write(root, { 'src/detect/other.ts': SPAWNS, 'scripts/ci/deep/sandbox-trace.ts': SPAWNS })
    expect(debtNumbers(root)).toEqual({ 'debt:spawn:src/detect': 1, 'debt:spawn:scripts/ci': 1 })
  })

  it('a file named for the programs it starts still owes the other kinds', () => {
    expect(debtNumbers(treeOf({ 'src/detect/git.ts': `${SPAWNS}${OPENS_DB}` }))).toEqual({ 'debt:db:src/detect': 1 })
  })

  it('an unnamed file that takes the place of a named one is refused as growth from zero', () => {
    const root = branchedFrom({ 'src/detect/git.ts': SPAWNS })
    write(root, { 'src/detect/git.ts': OWES_NOTHING, 'src/detect/other.ts': SPAWNS })
    expect(checkRatchet(root, {}, debtNumbers(root), FROM_MAIN)).toEqual([expect.stringContaining('debt:spawn:src/detect grew from 0 to 1: new in the row: src/detect/other.ts. ')])
  })

  it('a named file that is gone or starts no program any more is named as a dead exception', { timeout: MEASURE_TIMEOUT }, () => {
    const dead = deadExceptions(treeOf({ 'src/detect/git.ts': SPAWNS, 'src/detect/package-manager.ts': OWES_NOTHING }))
    expect(dead).toContain('src/detect/package-manager.ts')
    expect(dead).toContain('src/commands/board/opener.ts')
    expect(dead).not.toContain('src/detect/git.ts')
    expect(deadExceptions(ROOT)).toEqual([])
  })

  it('no key of the ratchet counts a program started outside the ports', { timeout: MEASURE_TIMEOUT }, () => {
    const keys = [...Object.keys(readRatchet(ROOT)), ...Object.keys(debtNumbers(ROOT))]
    expect(keys.filter(key => key.startsWith(`${DEBT_PREFIX}spawn:`))).toEqual([])
  })

  it('a domain file that imports the disk is debt under each of its four names', () => {
    const root = treeOf({
      'src/model/a.ts': READS_DISK,
      'src/model/b.ts': 'import fs from \'fs\'\nexport const read = fs.readFileSync\n',
      'src/model/c.ts': 'import { readFile } from \'node:fs/promises\'\nexport const read = readFile\n',
      'src/model/deep/d.ts': 'export const read = async () => import(\'fs/promises\')\n',
      'src/model/named.ts': 'import path from \'node:path\'\nexport const names = [path.sep, \'node:fs\', \'fs\', \'node:fs/promises\', \'fs/promises\']\n',
    })
    expect([...debtFiles(root)].map(([key, files]) => [key, [...files].sort()])).toEqual([
      ['debt:fs:src/model', ['src/model/a.ts', 'src/model/b.ts', 'src/model/c.ts', 'src/model/deep/d.ts']],
    ])
  })

  it('the disk imported outside the domain is no debt', () => {
    const outside = ['scripts/ports/disk.ts', 'scripts/core/a.ts', 'src/detect/repository-files.ts', 'src/commands/a.ts', 'src/card.ts']
    expect(debtNumbers(treeOf(Object.fromEntries(outside.map(file => [file, READS_DISK]))))).toEqual({})
  })

  it('no file of the domain imports the disk', { timeout: MEASURE_TIMEOUT }, () => {
    const planted = treeOf(Object.fromEntries(DOMAIN_FOLDERS.map(folder => [`${folder}/a.ts`, READS_DISK])))
    expect(debtNumbers(planted)).toEqual(Object.fromEntries(DOMAIN_FOLDERS.map(folder => [`debt:fs:${folder}`, 1])))
    const keys = [...Object.keys(readRatchet(ROOT)), ...debtFiles(ROOT).keys()]
    expect(keys.filter(key => key.startsWith(`${DEBT_PREFIX}fs:`))).toEqual([])
  })

  it('a first import of the disk in a rule is refused as growth from zero and names its file', () => {
    const root = branchedFrom({ 'scripts/policy/a.ts': OWES_NOTHING })
    write(root, { 'scripts/policy/a.ts': READS_DISK })
    expect(checkRatchet(root, {}, debtNumbers(root), FROM_MAIN)).toEqual([
      'debt:fs:scripts/policy grew from 0 to 1: new in the row: scripts/policy/a.ts. a rule receives data and never imports the disk: under scripts/ the disk is a port of scripts/ports/, under src/ the reader is src/detect/repository-files.ts and the command writes. The row only falls',
    ])
  })

  it('a test file and a fixture are not counted', () => {
    expect(debtNumbers(treeOf({ 'scripts/tests/window/a.ts': OPENS_DB, 'scripts/window/a.test.ts': SPAWNS, 'scripts/window/fixtures/a.ts': READS_ENV }))).toEqual({})
  })

  it.each([
    ['a property read', 'export const e = process.env'],
    ['a quoted read', 'export const e = process[\'env\']'],
    ['a destructured read', 'const { env } = process\nexport const e = env'],
    ['a renamed destructured read', 'const { env: e } = process\nexport const f = e'],
    ['a quoted destructured read', 'const { \'env\': e } = process\nexport const f = e'],
    ['a named import', 'import { env } from \'node:process\'\nexport const e = env'],
    ['a renamed import from the bare module', 'import { env as e } from \'process\'\nexport const f = e'],
  ])('%s of the environment counts once per file', (_, text) => {
    expect(envDebtOf(`${text}\n${text.includes('import') || text.includes('const {') ? '' : 'export const again = process.env.HOME\n'}`)).toBe(1)
  })

  it.each([
    ['another property of process', 'export const e = process.argv'],
    ['another quoted property of process', 'export const e = process[\'argv\']'],
    ['a property chosen at run time', 'export const e = (key: \'argv\') => process[key]'],
    ['env of another object', 'export const e = (options: { env: string }) => options.env + options[\'env\']'],
    ['env taken from another object', 'export const e = (options: { env: string }) => { const { env } = options\nreturn env }'],
    ['another name taken from process', 'const { argv } = process\nexport const e = argv'],
    ['the whole process', 'const all = process\nexport const e = all'],
    ['another name of the process module', 'import { argv } from \'node:process\'\nexport const e = argv'],
    ['the process module as a namespace', 'import * as all from \'node:process\'\nexport const e = all.argv'],
    ['env of another module', 'import { env } from \'./env.js\'\nexport const e = env'],
    ['a module imported for its effect', 'import \'node:process\''],
  ])('%s is no environment debt', (_, text) => {
    expect(envDebtOf(`${text}\n`)).toBe(0)
  })

  it('a grown debt key is refused with the names of the files that grew it', () => {
    const root = branchedFrom({ 'scripts/window/old.ts': `${OPENS_DB}${SPAWNS}`, 'scripts/window/older.ts': OWES_NOTHING })
    const recorded = debtNumbers(root)
    write(root, { 'scripts/window/new.ts': OPENS_DB, 'scripts/window/older.ts': OPENS_DB, 'scripts/nodes/answer/runs.ts': SPAWNS, 'scripts/window/home.ts': READS_ENV })
    const breaks = checkRatchet(root, recorded, debtNumbers(root), FROM_MAIN)
    expect(breaks).toEqual([
      'debt:db:scripts/window grew from 1 to 3: new in the row: scripts/window/new.ts, scripts/window/older.ts. node:sqlite is imported only under scripts/core/: take what the file needs from a repository, not from a database connection. The row only falls',
      'debt:env:scripts/window grew from 0 to 1: new in the row: scripts/window/home.ts. process.env is read only in a composition root, a file named *-root.ts: read it there and pass the value in. The row only falls',
      'debt:spawn:scripts/nodes/answer grew from 0 to 1: new in the row: scripts/nodes/answer/runs.ts. node:child_process is imported only under scripts/ports/: start the process through a port. The row only falls',
    ])
  })

  it('a grown key is still refused with its files when no file is new or the base cannot be read', () => {
    const root = branchedFrom({ 'scripts/window/old.ts': OPENS_DB, 'scripts/window/older.ts': OPENS_DB })
    const lowered = { 'debt:db:scripts/window': 1 }
    expect(checkRatchet(root, lowered, debtNumbers(root), FROM_MAIN)).toEqual([
      expect.stringContaining('debt:db:scripts/window grew from 1 to 2: no file is new over the base, and the row counts scripts/window/old.ts, scripts/window/older.ts. node:sqlite'),
    ])
    expect(checkRatchet(root, lowered, debtNumbers(root), { mainRefs: ['no-such-ref'], env: {} })).toEqual([
      expect.stringMatching(/^debt:db:scripts\/window grew from 1 to 2: the row counts scripts\/window\/old\.ts, scripts\/window\/older\.ts; .*the base could not be read: .*no-such-ref/),
    ])
  })

  it('a fallen debt key has to be lowered, and an equal one is no break', () => {
    const root = treeOf({ 'scripts/window/old.ts': OPENS_DB })
    expect(checkRatchet(root, { 'debt:db:scripts/window': 2 }, debtNumbers(root))).toEqual([expect.stringContaining('debt:db:scripts/window went down from 2 to 1: lower it in contract/ratchet.json')])
    expect(checkRatchet(root, debtNumbers(root), debtNumbers(root))).toEqual([])
  })

  it('the ratchet generates the debt keys and its record holds them for this tree', { timeout: MEASURE_TIMEOUT }, () => {
    expect(generateNumbers(treeOf({ 'scripts/window/old.ts': OPENS_DB }), 800)).toMatchObject({ 'debt:db:scripts/window': 1 })
    expect(Object.fromEntries(Object.entries(readRatchet(ROOT)).filter(([key]) => key.startsWith(DEBT_PREFIX)))).toEqual(debtNumbers(ROOT))
  })
})
