import { readFileSync } from 'node:fs'
import path from 'node:path'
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
const NODE_EXECUTORS = ['UpdateExecutor', 'MergeExecutor', 'WitnessExecutor', 'AnswerExecutor']
const NODE_SOURCES = ['updateSource', 'mergeSource', 'witnessSource', 'answerSource', 'launchSource']
const BOUND_ONLY = new Set([...NODE_CANDIDATES, ...NODE_EXECUTORS, ...NODE_SOURCES])
const IMPORT = /import\s+(?:type\s+)?\{([^}]*)\}\s+from\s+'([^']+)'/g

interface NamedImport { name: string, from: string }

function namedImportsOf(text: string): NamedImport[] {
  return [...text.matchAll(IMPORT)].flatMap(([, names, from]) => names!.split(',').map(name => name.trim().replace(/^type\s+/, '').split(/\s+as\s+/)[0]!).filter(name => name !== '').map(name => ({ name, from: from! })))
}

function importsOf(file: string): NamedImport[] {
  return namedImportsOf(readFileSync(path.join(ROOT, file), 'utf8'))
}

function resolvedFrom(file: string, from: string): string {
  return path.posix.join(path.posix.dirname(file), from).replace(/\.js$/, '.ts')
}

function boundImportsOutsideTheBindings(file: string): string[] {
  return importsOf(file).filter(({ name, from }) => BOUND_ONLY.has(name) && !BINDINGS.includes(resolvedFrom(file, from))).map(({ name, from }) => `${file}: ${name} from ${from}`)
}

describe('the shared tests bind each node once', () => {
  it('no shared test imports the candidates, the source or the executor of a node outside its binding', () => {
    expect(SHARED_TESTS.flatMap(boundImportsOutsideTheBindings)).toEqual([])
  })

  it('the merge bench imports only bindings that do not import it back', () => {
    const bindingsOfTheBench = [...new Set(importsOf(MERGE_BENCH).map(({ from }) => resolvedFrom(MERGE_BENCH, from)).filter(file => BINDINGS.includes(file)))]
    expect(bindingsOfTheBench.length).toBeGreaterThan(0)
    expect(bindingsOfTheBench.filter(binding => importsOf(binding).some(({ from }) => resolvedFrom(binding, from) === MERGE_BENCH))).toEqual([])
  })

  it('the reader names a node symbol imported past the binding and passes one the binding exports', () => {
    const text = `import { mergeCandidates as merges, NO_FAST_LANE } from '../../nodes/merge/merge-candidates.js'\nimport { mergeCandidatesOf } from './merge-detection.js'\nimport type { UpdateExecutor } from '../../nodes/update/update-executor.js'\n`
    const found = namedImportsOf(text).filter(({ name }) => BOUND_ONLY.has(name)).map(({ name }) => name)
    expect(found).toEqual(['mergeCandidates', 'UpdateExecutor'])
  })
})
