import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { MODULE_GRAPH } from '../../contract/factory/modules.js'
import { adapterSuiteBreaks, adapterSuiteOf, BUS_ADAPTER_SUITE, BUS_FAKE, checkRatchet, gateNumbers, readRatchet } from '../../contract/ratchet.js'

const ROOT = path.resolve(import.meta.dirname, '../../..')
const GATE_KEY = 'gate:bus'
const MEASURE_TIMEOUT = 180_000
const GIT_IDENTITY = ['-c', 'user.name=bus-gate', '-c', 'user.email=bus-gate@example.invalid', '-c', 'commit.gpgsign=false']
const BUS_FILE = 'scripts/core/db.ts'
const REACHES_BUS = 'import { openBus } from \'../core/db.js\'\nexport const n = openBus\n'
const ON_THE_FAKE = 'export const n = 1\n'
const NEW_BUS_TEST = 'scripts/tests/new-witness.test.ts'
const ADAPTER_TEST = 'scripts/tests/adapter.test.ts'
const ON_FAKE_LATER = 'scripts/tests/turned.test.ts'
const MERGE_NODE = 'scripts/nodes/merge'
const READ_SPEC = { readSpec: () => MODULE_GRAPH }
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

function suite(files: readonly string[]): string {
  return `${JSON.stringify(files, null, 2)}\n`
}

function branchedFrom(files: Readonly<Record<string, string>>): string {
  const root = mkdtempSync(path.join(tmpdir(), 'bus-gate-only-falls-'))
  roots.push(root)
  write(root, { [BUS_FILE]: 'export const openBus = 1\n', ...files })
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

const MAIN = {
  [ADAPTER_TEST]: REACHES_BUS,
  [ON_FAKE_LATER]: REACHES_BUS,
  'tests/free.test.ts': 'export const c = 1\n',
  [BUS_ADAPTER_SUITE]: suite([ADAPTER_TEST]),
}

describe('gate:bus only falls', () => {
  it('a branch that adds one test file reaching the bus core is red with no allowance, its cause naming the file and the bus fake', () => {
    const root = branchedFrom(MAIN)
    const recorded = gateNumbers(root)
    write(root, { [NEW_BUS_TEST]: REACHES_BUS })
    commitAll(root)
    const breaks = checkRatchet(root, recorded, gateNumbers(root), { mainRefs: ['main'], ...READ_SPEC })
    expect(breaks).toEqual([`${GATE_KEY} grew from 1 to 2: the test file ${NEW_BUS_TEST} reaches the bus core outside the adapter-contract suite ${BUS_ADAPTER_SUITE}: write it on the bus fake ${BUS_FAKE}. ${GATE_KEY} only falls; a test that needs the real SQLite joins the suite only by the owner's decision`])
  })

  it('a test file not committed yet is named the same way', () => {
    const root = branchedFrom(MAIN)
    const recorded = gateNumbers(root)
    write(root, { [NEW_BUS_TEST]: REACHES_BUS })
    expect(checkRatchet(root, recorded, gateNumbers(root), { mainRefs: ['main'], ...READ_SPEC })).toEqual([expect.stringContaining(`the test file ${NEW_BUS_TEST} reaches the bus core`)])
  })

  it('an existing test that turns to reach the bus core is named as well', () => {
    const root = branchedFrom(MAIN)
    const recorded = gateNumbers(root)
    write(root, { 'tests/free.test.ts': 'import { openBus } from \'../scripts/core/db.js\'\nexport const c = openBus\n' })
    commitAll(root)
    expect(checkRatchet(root, recorded, gateNumbers(root), { mainRefs: ['main'], ...READ_SPEC })).toEqual([expect.stringContaining(`${GATE_KEY} grew from 1 to 2: the test file tests/free.test.ts reaches the bus core`)])
  })

  it('a growth whose base cannot be read is still red and still names the bus fake', () => {
    const root = branchedFrom(MAIN)
    const recorded = gateNumbers(root)
    write(root, { [NEW_BUS_TEST]: REACHES_BUS })
    expect(checkRatchet(root, recorded, gateNumbers(root), { mainRefs: ['no-such-ref'], env: {}, ...READ_SPEC })).toEqual([expect.stringMatching(new RegExp(`^${GATE_KEY} grew from 1 to 2: a test file reaches the bus core .*${BUS_FAKE}.*the base could not be read`))])
  })

  it('a branch that turns a bus-reaching test onto the fake lowers gate:bus and stays green once the row is lowered', () => {
    const root = branchedFrom(MAIN)
    const recorded = gateNumbers(root)
    write(root, { [ON_FAKE_LATER]: ON_THE_FAKE })
    commitAll(root)
    const lowered = gateNumbers(root)
    expect(lowered[GATE_KEY]).toBe(recorded[GATE_KEY]! - 1)
    expect(checkRatchet(root, recorded, lowered, { mainRefs: ['main'], ...READ_SPEC })).toEqual([expect.stringContaining(`${GATE_KEY} went down from 1 to 0`)])
    expect(checkRatchet(root, lowered, lowered, { mainRefs: ['main'], ...READ_SPEC })).toEqual([])
  })

  it('nothing in the merge node raises or owes gate:bus', () => {
    const sources = readdirSync(path.join(ROOT, MERGE_NODE)).filter(file => file.endsWith('.ts'))
    expect(sources.length).toBeGreaterThan(0)
    expect(existsSync(path.join(ROOT, MERGE_NODE, 'new-bus-test-files.ts'))).toBe(false)
    for (const file of sources) {
      const text = readFileSync(path.join(ROOT, MERGE_NODE, file), 'utf8')
      expect(text, file).not.toMatch(/gate:bus|raise_gate_bus|contract\/ratchet\.json|newBusTestFiles|owedRaise|settleOwedRaises|raiseAfter/)
    }
  })

  it('gate:bus counts only the bus-reaching test files outside the named adapter suite', { timeout: MEASURE_TIMEOUT }, () => {
    const root = branchedFrom(MAIN)
    expect(gateNumbers(root)).toEqual({ [GATE_KEY]: 1 })
    write(root, { [BUS_ADAPTER_SUITE]: suite([]) })
    expect(gateNumbers(root)).toEqual({ [GATE_KEY]: 2 })
    write(root, { [BUS_ADAPTER_SUITE]: suite([ADAPTER_TEST, ON_FAKE_LATER]) })
    expect(gateNumbers(root)).toEqual({ [GATE_KEY]: 0 })

    write(root, { [BUS_ADAPTER_SUITE]: suite([ADAPTER_TEST, 'scripts/tests/gone.test.ts', 'tests/free.test.ts']) })
    expect(adapterSuiteBreaks(root)).toEqual([
      `${BUS_ADAPTER_SUITE} lists scripts/tests/gone.test.ts, which does not exist: take it out of the adapter-contract suite`,
      `${BUS_ADAPTER_SUITE} lists tests/free.test.ts, which does not reach the bus core: take it out of the adapter-contract suite`,
    ])
    expect(checkRatchet(root, gateNumbers(root), gateNumbers(root))).toEqual(adapterSuiteBreaks(root))
    write(root, { [BUS_ADAPTER_SUITE]: suite([ADAPTER_TEST, ADAPTER_TEST]) })
    expect(adapterSuiteBreaks(root)).toEqual([`${BUS_ADAPTER_SUITE} lists ${ADAPTER_TEST} more than once`])
    write(root, { [BUS_ADAPTER_SUITE]: '{"files":[]}\n' })
    expect(() => gateNumbers(root)).toThrow(`${BUS_ADAPTER_SUITE} is not a list of test file paths`)

    const listed = adapterSuiteOf(ROOT)
    expect(listed.length).toBeGreaterThan(0)
    expect(adapterSuiteBreaks(ROOT)).toEqual([])
    expect(readRatchet(ROOT)[GATE_KEY]).toBe(gateNumbers(ROOT)[GATE_KEY])
  })
})
