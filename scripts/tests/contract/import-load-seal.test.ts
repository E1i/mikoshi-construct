import type { Graph } from '../../ci/layers.js'
import type { SessionCard, SessionLists } from '../../ci/prepush.js'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { expect, it } from 'vitest'
import { NO_BASE, repositoryTests, SEAL_TESTS } from '../../ci/layers.js'
import { GATE_WIDTHS, gateSelection } from '../../ci/prepush.js'
import { isCodeFile } from '../../contract/module-graph/imports.js'
import { sourceFiles } from '../../contract/module-graph/ownership.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const SELF = 'scripts/tests/contract/import-load-seal.test.ts'
const TESTS_FOLDER = 'scripts/tests/'
const REPO_RUN_TIMEOUT = 180_000
const COUNTED_FROM = 30

type ImportCounts = Readonly<Record<string, number>>

const FILES_AT_THE_LINE: ImportCounts = {
  'scripts/ci/prepush.ts': 31,
  'scripts/cli/board-page.ts': 63,
  'scripts/cli/intake-root.ts': 34,
  'scripts/contract/surface.ts': 35,
  'scripts/ladder/supervise.ts': 30,
  'scripts/nodes/answer/answer-executor.ts': 40,
  'scripts/nodes/answer/answer-root.ts': 38,
  'scripts/nodes/launch/launch-holds.ts': 32,
  'scripts/nodes/launch/launch-root.ts': 58,
  'scripts/nodes/merge/merge-executor.ts': 33,
  'scripts/nodes/merge/merge-root.ts': 38,
  'scripts/nodes/review/review-executor.ts': 33,
  'scripts/nodes/review/review-root.ts': 38,
  'scripts/supervisor/composition-merge.ts': 35,
  'scripts/supervisor/composition.ts': 147,
  'scripts/supervisor/supervisor-process.ts': 34,
  'scripts/supervisor/supervisor.ts': 32,
  'scripts/window/requests/index.ts': 30,
  'src/command-tree.ts': 39,
  'src/commands/attach/index.ts': 31,
  'src/commands/board/index.ts': 41,
  'src/commands/intake/admit.ts': 37,
  'src/commands/intake/index.ts': 31,
}

const SPLIT_BY_DUTY = [
  'scripts/nodes/answer/answer-prompts.ts',
  'scripts/nodes/answer/answer-publication.ts',
  'scripts/nodes/answer/answer-thresholds.ts',
  'scripts/nodes/answer/answer-tree-scope.ts',
  'scripts/nodes/answer/answerer-contract.ts',
  'scripts/nodes/answer/answerer-tools.ts',
  'scripts/nodes/answer/answerer.ts',
  'scripts/nodes/answer/finding-proofs.ts',
  'scripts/nodes/answer/round-timer.ts',
  'scripts/nodes/launch/ended-session.ts',
  'scripts/nodes/launch/ended-with-questions.ts',
  'scripts/nodes/launch/launch-duty-contract.ts',
  'scripts/nodes/launch/launch-worker.ts',
  'scripts/nodes/launch/running-sessions.ts',
  'scripts/nodes/launch/session-publication.ts',
]

function isInternalImport(statement: ts.Statement): boolean {
  return ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier) && statement.moduleSpecifier.text.startsWith('.')
}

function internalImportsIn(file: string, text: string): number {
  return ts.createSourceFile(file, text, ts.ScriptTarget.Latest).statements.filter(isInternalImport).length
}

function countsOf(sources: Readonly<Record<string, string>>): ImportCounts {
  return Object.fromEntries(Object.entries(sources).map(([file, text]) => [file, internalImportsIn(file, text)]))
}

function repositoryCounts(): ImportCounts {
  const files = sourceFiles(REPO_ROOT).filter(file => isCodeFile(file) && !file.startsWith(TESTS_FOLDER))
  return countsOf(Object.fromEntries(files.map(file => [file, readFileSync(path.join(REPO_ROOT, file), 'utf8')])))
}

function findingOf(file: string, measured: number | undefined, row: number | undefined): string[] {
  if (measured === undefined)
    return [`${file}: is not in the tree, remove its row ${row}`]
  if (row === undefined)
    return measured < COUNTED_FROM ? [] : [`${file}: ${measured} internal imports and no row, a file stays below ${COUNTED_FROM}`]
  if (measured > row)
    return [`${file}: ${measured} internal imports, its row holds ${row}: a file gathers no more imports than it has`]
  if (measured < COUNTED_FROM)
    return [`${file}: ${measured} internal imports, below ${COUNTED_FROM}, remove its row ${row}`]
  return measured < row ? [`${file}: ${measured} internal imports, lower its row ${row}`] : []
}

function findings(measured: ImportCounts, rows: ImportCounts): string[] {
  return [...new Set([...Object.keys(measured), ...Object.keys(rows)])].sort().flatMap(file => findingOf(file, measured[file], rows[file]))
}

it('every file with 30 or more internal imports has its row, and the row holds its number', { timeout: REPO_RUN_TIMEOUT }, () => {
  const measured = repositoryCounts()

  expect(findings(measured, FILES_AT_THE_LINE)).toEqual([])
  expect(SPLIT_BY_DUTY.filter(file => measured[file] === undefined), 'split by duty and not in the tree').toEqual([])
  expect(SPLIT_BY_DUTY.filter(file => file in FILES_AT_THE_LINE), 'split by duty and given a row').toEqual([])
})

function sourceWith(imports: number): string {
  return Array.from({ length: imports }, (_, index) => `import { part${index} } from './part-${index}.js'`).join('\n')
}

it('a file that grows, a new file that reaches 30 and a stale row are each named in the finding', () => {
  const file = 'scripts/made.ts'
  const found = (imports: number, rows: ImportCounts): string[] => findings(countsOf({ [file]: sourceWith(imports) }), rows)

  expect(found(31, { [file]: 31 })).toEqual([])
  expect(found(30, { [file]: 30 })).toEqual([])
  expect(found(29, {})).toEqual([])
  expect(found(32, { [file]: 31 })).toEqual([`${file}: 32 internal imports, its row holds 31: a file gathers no more imports than it has`])
  expect(found(30, {})).toEqual([`${file}: 30 internal imports and no row, a file stays below 30`])
  expect(found(30, { [file]: 31 })).toEqual([`${file}: 30 internal imports, lower its row 31`])
  expect(found(29, { [file]: 30 })).toEqual([`${file}: 29 internal imports, below 30, remove its row 30`])
  expect(findings({}, { [file]: 30 })).toEqual([`${file}: is not in the tree, remove its row 30`])
})

it('an internal import is one static import statement with a relative path', () => {
  const counted = {
    'a named import': [`import { a } from './a.js'`, 1],
    'a type import': [`import type { A } from '../a.js'`, 1],
    'an import over several lines': [`import {\n  a,\n  b,\n} from './a.js'`, 1],
    'an import for its effect': [`import './a.js'`, 1],
    'two statements of one path': [`import type { A } from './a.js'\nimport { a } from './a.js'`, 2],
    'a re-export': [`export { a } from './a.js'\nexport * from './b.js'`, 0],
    'a package and a builtin': [`import ts from 'typescript'\nimport path from 'node:path'`, 0],
    'a dynamic import': [`const a = await import('./a.js')`, 0],
    'an import inside a text': [`const text = \`\nimport { a } from './a.js'\n\``, 0],
  } as const

  for (const [name, [text, imports]] of Object.entries(counted))
    expect(internalImportsIn('made.ts', text), name).toBe(imports)
})

it('the gate holds this test as a seal', () => {
  const crowd = Array.from({ length: 20 }, (_, index) => `scripts/tests/crowd/crowd-${index}.test.ts`)
  const ownText = readFileSync(import.meta.filename, 'utf8')
  const textOf = (file: string): string => file === SELF ? ownText : file.startsWith('scripts/tests/crowd/') ? '' : readFileSync(path.join(REPO_ROOT, file), 'utf8')
  const lists: SessionLists = { failing: [], slow: [SELF], weights: () => ({ [SELF]: 200, ...Object.fromEntries(crowd.map(test => [test, 100])) }) }

  expect(SEAL_TESTS).not.toContain(SELF)
  for (const changed of ['scripts/supervisor/composition.ts', 'src/command-tree.ts']) {
    const graph: Graph = new Map([SELF, changed, ...crowd].map((file): [string, string[]] => [file, []]))
    expect(repositoryTests(graph, textOf).has(SELF), changed).toBe(true)
    for (const size of ['XS', 'S', 'M', 'L']) {
      const card: SessionCard = { reading: { layers: [], paths: [], tests: crowd }, witnesses: [], touches: [], size }
      for (const width of GATE_WIDTHS)
        expect(gateSelection([changed], graph, card, textOf, undefined, lists, NO_BASE, width).run.tests, `${changed} ${width} ${size}`).toContain(SELF)
      expect(gateSelection([changed], graph, card, textOf, undefined, lists, NO_BASE, 'tier').skipped?.budget?.trimmed.length, `${changed} ${size}`).toBeGreaterThan(0)
    }
  }
})
