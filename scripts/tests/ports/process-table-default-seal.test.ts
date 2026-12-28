import type { Graph } from '../../ci/layers.js'
import type { GateWidth, Selection } from '../../ci/prepush.js'
import type { ParsedFile } from '../../contract/factory/walk.js'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { expect, it } from 'vitest'
import { judgesMet, NO_BASE, repositoryTests, SEAL_TESTS } from '../../ci/layers.js'
import { GATE_WIDTHS, gateSelection } from '../../ci/prepush.js'
import { budgetOf } from '../../ci/select.js'
import { repositoryRoot } from '../../core/layout/built-entry.js'

const REPO_ROOT = repositoryRoot(import.meta.dirname, '../../..')
const SELF = 'scripts/tests/ports/process-table-default-seal.test.ts'
const TREES = ['scripts', 'src']
const CODE_FILE = /\.[cm]?[jt]s$/
const TEST_FILE = /(?:^|\/)tests\/|\.(?:test|spec|e2e)\.[cm]?[jt]s$/
const TABLES: ReadonlySet<string> = new Set(['OsProcessTable', 'StoredProcessTable'])
const BUILDERS_FILE = 'scripts/supervisor/machine-table.ts'
const PLANTED = 'scripts/supervisor/planted.ts'

function textOf(file: string): string {
  return readFileSync(path.join(REPO_ROOT, file), 'utf8')
}

function sourceFiles(): string[] {
  return TREES
    .flatMap(tree => readdirSync(path.join(REPO_ROOT, tree), { recursive: true, encoding: 'utf8' }).map(file => `${tree}/${file.split(path.sep).join('/')}`))
    .filter(file => CODE_FILE.test(file) && !TEST_FILE.test(file) && !file.includes('node_modules/'))
    .sort()
}

function parsed(file: string, text: string): ParsedFile {
  return { file, source: ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true) }
}

function machineTableBuilders(): ReadonlySet<string> {
  const { source } = parsed(BUILDERS_FILE, textOf(BUILDERS_FILE))
  const declared = source.statements.filter(ts.isVariableStatement).flatMap(({ declarationList }) => [...declarationList.declarations])
  return new Set(declared.filter(({ initializer }) => initializer !== undefined && ts.isArrowFunction(initializer)).map(({ name }) => name.getText()))
}

const BUILDERS = machineTableBuilders()

function tableMadeBy(node: ts.Node): string | null {
  if (ts.isIdentifier(node))
    return BUILDERS.has(node.text) ? node.text : null
  if (!ts.isNewExpression(node))
    return null
  const made = ts.isPropertyAccessExpression(node.expression) ? node.expression.name.text : node.expression.getText()
  return TABLES.has(made) ? `new ${made}` : null
}

function defaultsIn({ file, source }: ParsedFile): string[] {
  const found: string[] = []
  const visit = (node: ts.Node, inParameter: boolean): void => {
    const made = inParameter ? tableMadeBy(node) : null
    if (made !== null)
      found.push(`${file}:${source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1}: ${made}`)
    ts.forEachChild(node, child => visit(child, inParameter || ts.isParameter(node)))
  }
  visit(source, false)
  return found
}

it('no parameter in scripts or src has a made process table as its default', () => {
  const files = sourceFiles()
  const namingATable = files.map(file => ({ file, text: textOf(file) })).filter(({ text }) => [...TABLES].some(table => text.includes(table)) || [...BUILDERS].some(builder => text.includes(builder)))

  expect(files).toEqual(expect.arrayContaining(['scripts/contract/factory/concepts.ts', 'scripts/supervisor/recorded-worker.ts', 'src/cli.ts']))
  expect(namingATable.map(({ file }) => file)).toEqual(expect.arrayContaining(['scripts/ports/process-table.ts', 'scripts/supervisor/machine-table.ts']))
  expect(namingATable.flatMap(({ file, text }) => defaultsIn(parsed(file, text)))).toEqual([])
})

it('a default with either table is found and a table made in a body is not', () => {
  const unlawful = [
    'export function live(table: ProcessTable = new OsProcessTable()) { return table }',
    'export function stored(pid: number, table: ProcessTable = new StoredProcessTable(machineProcesses())) { return table }',
    'export const list = (processes: ProcessList = psList(new OsProcessTable())) => processes()',
    'export function own(read: () => Identity = () => ownIdentity(new ports.OsProcessTable())) { return read() }',
    'export function parts({ table = new StoredProcessTable(machineProcesses()) }: Parts) { return table }',
    'class Sessions {',
    '  constructor(private readonly table: ProcessTable = new OsProcessTable()) {}',
    '}',
  ].join('\n')
  const lawful = [
    'export function made() { return new OsProcessTable().snapshot() }',
    'const table = new StoredProcessTable(machineProcesses())',
    'export function given(table: ProcessTable, now: () => number = Date.now) { return new StoredProcessTable(source, undefined, now) }',
    'export function memory(table: ProcessTable = new InMemoryProcessTable({})) { return table }',
    'supervise(() => ownIdentity(new OsProcessTable()))',
  ].join('\n')

  expect(defaultsIn(parsed(PLANTED, unlawful))).toEqual([
    `${PLANTED}:1: new OsProcessTable`,
    `${PLANTED}:2: new StoredProcessTable`,
    `${PLANTED}:3: new OsProcessTable`,
    `${PLANTED}:4: new OsProcessTable`,
    `${PLANTED}:5: new StoredProcessTable`,
    `${PLANTED}:7: new OsProcessTable`,
  ])
  expect(defaultsIn(parsed(PLANTED, lawful))).toEqual([])
})

it('a default that names a machine table builder is found, and a builder called by a root is not', () => {
  const unlawful = [
    'export function live(table: ProcessTable = liveMachineTable()) { return table }',
    'export function stored(own: () => Identity = () => storedMachineIdentities().ownIdentity()) { return own() }',
    'export function named(make: () => ProcessTable = storedMachineTable) { return make() }',
  ].join('\n')
  const lawful = 'supervise(busDir, sampledMachineTable(liveMachineTable()))'

  expect([...BUILDERS].sort()).toEqual(['liveMachineTable', 'liveThenStoredMachineTable', 'storedMachineIdentities', 'storedMachineTable', 'tickTables'])
  expect(defaultsIn(parsed(PLANTED, unlawful))).toEqual([
    `${PLANTED}:1: liveMachineTable`,
    `${PLANTED}:2: storedMachineIdentities`,
    `${PLANTED}:3: storedMachineTable`,
  ])
  expect(defaultsIn(parsed(PLANTED, lawful))).toEqual([])
})

it('the gate holds this test as a seal', () => {
  const changed = 'scripts/supervisor/recorded-worker.ts'
  const graph: Graph = new Map([[changed, []], [SELF, []]])
  const card = { reading: { layers: [], paths: [], tests: [] }, witnesses: [], touches: [], size: 'XS' }
  const selected = (seconds: number, width: GateWidth): Selection =>
    gateSelection([changed], graph, card, textOf, { files: {}, folders: {} }, { failing: [], slow: [SELF], weights: () => ({ [SELF]: seconds }) }, NO_BASE, width)
  const overBudget = budgetOf(card.size) + 1

  expect(SEAL_TESTS).not.toContain(SELF)
  for (const file of [changed, 'src/cli.ts'])
    expect(judgesMet(repositoryTests(graph, textOf), [file]), file).toEqual([SELF])
  for (const width of GATE_WIDTHS)
    expect(selected(budgetOf(card.size), width).run.tests, width).toContain(SELF)
  expect(selected(overBudget, 'closure').run.tests).toContain(SELF)
  for (const width of ['narrow', 'tier'] as const)
    expect(selected(overBudget, width).skipped?.budget?.trimmed, width).toEqual([SELF])
})
