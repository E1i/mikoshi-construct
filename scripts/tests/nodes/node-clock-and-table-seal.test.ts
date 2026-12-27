import type { Graph } from '../../ci/layers.js'
import type { GateWidth, Selection } from '../../ci/prepush.js'
import type { ParsedFile } from '../../contract/factory/walk.js'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { expect, it } from 'vitest'
import { NO_BASE, repositoryTests, SEAL_TESTS } from '../../ci/layers.js'
import { GATE_WIDTHS, gateSelection } from '../../ci/prepush.js'
import { EVERYTHING } from '../../ci/repository-paths.js'
import { budgetOf } from '../../ci/select.js'
import { COMPOSITION_IMPORTS, COMPOSITION_MODULE, COMPOSITION_ROOTS } from '../../contract/factory/modules.js'
import { eachNode, parsedFiles } from '../../contract/factory/walk.js'
import { repositoryRoot } from '../../core/built-entry.js'

const REPO_ROOT = repositoryRoot(import.meta.dirname, '../../..')
const SELF = 'scripts/tests/nodes/node-clock-and-table-seal.test.ts'
const NODES = 'scripts/nodes'
const SEALED_ON_ITS_OWN = `${NODES}/launch/`
const GOES_WITH_THE_WINDOW = `${NODES}/restart/chain-process.ts`
const PLANTED = `${NODES}/answer/planted.ts`
const ROOTS: ReadonlySet<string> = new Set([...COMPOSITION_ROOTS, ...COMPOSITION_IMPORTS[COMPOSITION_MODULE]!])
const ROOTS_OF_THE_OTHER_NODES = ['answer/answer-root', 'close/close-root', 'merge/merge-root', 'restart/restart-root', 'review/review-planner-worker', 'review/review-root', 'update/update-root', 'witness/witness-root'].map(root => `${NODES}/${root}.ts`)
const TABLES: ReadonlySet<string> = new Set(['OsProcessTable', 'StoredProcessTable'])

function nameOf(node: ts.Expression): string | null {
  if (ts.isIdentifier(node))
    return node.text
  return ts.isPropertyAccessExpression(node) ? node.name.text : null
}

function madeInPlace(node: ts.Node): string | null {
  if (ts.isPropertyAccessExpression(node) && node.name.text === 'now' && nameOf(node.expression) === 'Date')
    return 'Date.now'
  if (!ts.isNewExpression(node))
    return null
  const made = nameOf(node.expression)
  if (made === 'Date' && (node.arguments ?? []).length === 0)
    return 'new Date()'
  return made !== null && TABLES.has(made) ? `new ${made}` : null
}

function findingsIn({ file, source }: ParsedFile): string[] {
  const found: string[] = []
  eachNode(source, (node) => {
    const made = madeInPlace(node)
    if (made !== null)
      found.push(`${file}:${source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1}: ${made}`)
  })
  return found
}

function planted(lines: readonly string[]): ParsedFile {
  return { file: PLANTED, source: ts.createSourceFile(PLANTED, lines.join('\n'), ts.ScriptTarget.Latest) }
}

function textOf(file: string): string {
  return readFileSync(path.join(REPO_ROOT, file), 'utf8')
}

it('no file of the other nodes outside their roots reads the clock or makes a process table', () => {
  const files = parsedFiles(REPO_ROOT, [NODES]).filter(({ file }) => !file.startsWith(SEALED_ON_ITS_OWN) && file !== GOES_WITH_THE_WINDOW)
  const judged = files.filter(({ file }) => !ROOTS.has(file))

  expect(files.map(({ file }) => file).filter(file => ROOTS.has(file)).sort()).toEqual(ROOTS_OF_THE_OTHER_NODES)
  expect(judged.length).toBeGreaterThan(0)
  expect(judged.flatMap(findingsIn)).toEqual([])
})

it('a called clock, a clock that is only named, a bare new Date and a table made in place are each found', () => {
  const unlawful = planted([
    'const called = Date.now()',
    'function named(now: () => number = Date.now) { return now() }',
    'const bare = new Date()',
    'const live = new OsProcessTable()',
    'const stored = new StoredProcessTable(machineProcesses())',
  ])
  const lawful = planted(['const read = now()', 'const at = new Date(now())', 'const parsed = Date.parse(ts)', 'const table = new InMemoryProcessTable({})'])

  expect(findingsIn(unlawful)).toEqual([
    `${PLANTED}:1: Date.now`,
    `${PLANTED}:2: Date.now`,
    `${PLANTED}:3: new Date()`,
    `${PLANTED}:4: new OsProcessTable`,
    `${PLANTED}:5: new StoredProcessTable`,
  ])
  expect(findingsIn(lawful)).toEqual([])
})

it('the gate holds this test as a seal', () => {
  const changed = `${NODES}/answer/answer-source.ts`
  const graph: Graph = new Map([[changed, []], [SELF, []]])
  const card = { reading: { layers: [], paths: [], tests: [] }, witnesses: [], touches: [], size: 'XS' }
  const selected = (seconds: number, width: GateWidth): Selection =>
    gateSelection([changed], graph, card, textOf, { files: {}, folders: {} }, { failing: [], slow: [SELF], weights: () => ({ [SELF]: seconds }) }, NO_BASE, width)
  const overBudget = budgetOf(card.size) + 1

  expect(SEAL_TESTS).not.toContain(SELF)
  expect(repositoryTests(graph, textOf)).toEqual(new Map([[SELF, [EVERYTHING]]]))
  for (const width of GATE_WIDTHS)
    expect(selected(budgetOf(card.size), width).run.tests, width).toContain(SELF)
  expect(selected(overBudget, 'closure').run.tests).toContain(SELF)
  for (const width of ['narrow', 'tier'] as const)
    expect(selected(overBudget, width).skipped?.budget?.trimmed, width).toEqual([SELF])
})
