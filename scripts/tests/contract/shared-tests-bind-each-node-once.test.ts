import { readFileSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

const ROOT = path.resolve(import.meta.dirname, '../../..')
const MERGE_BENCH = 'scripts/tests/bus/merge-bench.ts'
const BINDINGS = ['update', 'witness', 'merge', 'close', 'review', 'launch', 'answer'].map(node => `scripts/tests/bus/${node}-detection.ts`)
const SHARED_TESTS = [
  MERGE_BENCH,
  'scripts/tests/bus/merge-node.test.ts',
  'scripts/tests/bus/merge-queue.test.ts',
  'scripts/tests/bus/merge-requeue.test.ts',
  'scripts/tests/bus/pr-status.test.ts',
  'scripts/tests/bus/reviewloop.test.ts',
  'scripts/tests/bus/red-ci-pr-waits-for-nobody.test.ts',
  'scripts/tests/bus/checkcatalogauto.test.ts',
  'scripts/tests/bus/layersinfra.test.ts',
  'scripts/tests/bus/dependency-merge-states.test.ts',
  'scripts/tests/bus/conveyor/o3-turn-drives-update-merge.test.ts',
  'scripts/tests/bus/conveyor/o4-decision-supersedes-tasks.test.ts',
  'scripts/tests/ci/card-automaton.test.ts',
  'scripts/tests/shift/push-none.test.ts',
  'scripts/tests/supervisor/dead-ends.test.ts',
  'scripts/tests/supervisor/dead-end-dependency-wait.test.ts',
]
const NODE_CANDIDATES = ['updateCandidates', 'mergeCandidates', 'witnessCandidates', 'closeCandidates', 'reviewCandidates', 'answerCandidates']
const NODE_EXECUTORS = ['UpdateExecutor', 'MergeExecutor', 'WitnessExecutor', 'AnswerExecutor', 'ReviewExecutor']
const NODE_SOURCES = ['updateSource', 'mergeSource', 'witnessSource', 'answerSource', 'launchSource']
const BOUND_ONLY = new Set([...NODE_CANDIDATES, ...NODE_EXECUTORS, ...NODE_SOURCES])
const NODE_FILE = /^scripts\/nodes\/[^/]+\/[^/]+-(?:candidates|executor|source)\.ts$/
const DERIVED_QUEUES = 'scripts/supervisor/derive-queues.ts'
const WHOLE_MODULE = '*'

interface ModuleImport { name: string, from: string }

function namesOfClause(clause: ts.ImportClause | undefined): string[] {
  const bindings = clause?.namedBindings
  const named = bindings === undefined ? [] : ts.isNamedImports(bindings) ? bindings.elements.map(element => (element.propertyName ?? element.name).text) : [WHOLE_MODULE]
  const names = clause?.name === undefined ? named : ['default', ...named]
  return names.length === 0 ? [WHOLE_MODULE] : names
}

function namesOfExport({ exportClause }: ts.ExportDeclaration): string[] {
  return exportClause !== undefined && ts.isNamedExports(exportClause) ? exportClause.elements.map(element => (element.propertyName ?? element.name).text) : [WHOLE_MODULE]
}

function importsAt(node: ts.Node): ModuleImport[] {
  const under = (specifier: ts.Node | undefined, names: string[]): ModuleImport[] => specifier !== undefined && ts.isStringLiteralLike(specifier) ? names.map(name => ({ name, from: specifier.text })) : []
  if (ts.isImportDeclaration(node))
    return under(node.moduleSpecifier, namesOfClause(node.importClause))
  if (ts.isExportDeclaration(node))
    return under(node.moduleSpecifier, namesOfExport(node))
  if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword)
    return under(node.arguments[0], [WHOLE_MODULE])
  if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument))
    return under(node.argument.literal, [WHOLE_MODULE])
  return []
}

function importsIn(text: string): ModuleImport[] {
  const found: ModuleImport[] = []
  const visit = (node: ts.Node): void => {
    found.push(...importsAt(node))
    ts.forEachChild(node, visit)
  }
  visit(ts.createSourceFile('shared.ts', text, ts.ScriptTarget.Latest))
  return found
}

function importsOf(file: string): ModuleImport[] {
  return importsIn(readFileSync(path.join(ROOT, file), 'utf8'))
}

function resolvedFrom(file: string, from: string): string {
  return path.posix.join(path.posix.dirname(file), from).replace(/\.js$/, '.ts')
}

function reachesPastTheBinding(file: string, { name, from }: ModuleImport): boolean {
  const target = resolvedFrom(file, from)
  return NODE_FILE.test(target) || (target === DERIVED_QUEUES && name === WHOLE_MODULE) || (BOUND_ONLY.has(name) && !BINDINGS.includes(target))
}

function pastTheBindings(file: string, imports: ModuleImport[]): string[] {
  return imports.filter(found => reachesPastTheBinding(file, found)).map(({ name, from }) => `${file}: ${name} from ${from}`)
}

describe('the shared tests bind each node once', () => {
  it('no shared test imports the candidates, the source or the executor of a node outside its binding', () => {
    expect(SHARED_TESTS.flatMap(file => pastTheBindings(file, importsOf(file)))).toEqual([])
  })

  it('the merge bench imports only bindings that do not import it back', () => {
    const bindingsOfTheBench = [...new Set(importsOf(MERGE_BENCH).map(({ from }) => resolvedFrom(MERGE_BENCH, from)).filter(file => BINDINGS.includes(file)))]
    expect(bindingsOfTheBench.length).toBeGreaterThan(0)
    expect(bindingsOfTheBench.filter(binding => importsOf(binding).some(({ from }) => resolvedFrom(binding, from) === MERGE_BENCH))).toEqual([])
  })

  it.each([
    ['a named import', `import { mergeCandidates as merges } from '../../nodes/merge/merge-candidates.js'`, ['mergeCandidates']],
    ['a type import', `import type { UpdateOutcome } from '../../nodes/update/update-executor.js'`, ['UpdateOutcome']],
    ['a namespace import', `import * as mergeRows from '../../nodes/merge/merge-candidates.js'`, ['*']],
    ['a default import beside a named one', `import rows, { mergeSkips } from '../../nodes/merge/merge-candidates.js'`, ['default', 'mergeSkips']],
    ['an import for its effect', `import '../../nodes/review/review-executor.js'`, ['*']],
    ['a named re-export', `export { mergeSkips as skips } from '../../nodes/merge/merge-candidates.js'`, ['mergeSkips']],
    ['a re-export of the whole file', `export * from '../../nodes/merge/merge-candidates.js'`, ['*']],
    ['a dynamic import', `async function read() { return (await import('../../nodes/merge/merge-candidates.js')).mergeSkips }`, ['*']],
    ['a type read through import()', `type Rows = typeof import('../../nodes/merge/merge-candidates.js')`, ['*']],
    ['the source file of a node', `import { rows } from '../../nodes/answer/answer-source.js'`, ['rows']],
    ['the candidates kept beside the derived queues', `import { restartSource, reviewCandidates } from '../../supervisor/derive-queues.js'`, ['reviewCandidates']],
    ['the derived queues as a whole', `import * as queues from '../../supervisor/derive-queues.js'`, ['*']],
    ['an executor handed on by another helper', `import { ReviewExecutor } from './bus-fake.js'`, ['ReviewExecutor']],
  ])('the law refuses %s that goes past the binding', (_form, text, names) => {
    const from = importsIn(text)[0]!.from
    expect(pastTheBindings(MERGE_BENCH, importsIn(text))).toEqual(names.map(name => `${MERGE_BENCH}: ${name} from ${from}`))
  })

  it('the law passes what a binding exports, the other derived queues and the rest of a node', () => {
    const text = `import { mergeCandidatesOf } from './merge-detection.js'\nimport { restartSource } from '../../supervisor/derive-queues.js'\nimport { CATALOG_REBUILD_FAILED } from '../../nodes/merge/merge-worker.js'\n`
    expect(importsIn(text)).toHaveLength(3)
    expect(pastTheBindings(MERGE_BENCH, importsIn(text))).toEqual([])
  })
})
