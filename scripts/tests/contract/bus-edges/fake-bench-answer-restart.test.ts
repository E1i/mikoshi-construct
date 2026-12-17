import type { ImportEdge } from '../../../contract/module-graph/imports.js'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { MODULE_OWNS } from '../../../contract/factory/module-owns.js'
import { MODULE_GRAPH, SOURCE_TREES } from '../../../contract/factory/modules.js'
import { buildImportGraph } from '../../../contract/module-graph/imports.js'
import { ownerOf, sourceFiles } from '../../../contract/module-graph/ownership.js'

const ROOT = path.resolve(import.meta.dirname, '../../../..')
const BUS = 'bus'
const MOVED_HELPERS = ['scripts/tests/bus/bus-fake.ts']
const ANSWER_AND_RESTART_TESTS = [
  'scripts/tests/bus/question-loop.test.ts',
  'scripts/tests/bus/release-requeues-answer.test.ts',
  'scripts/tests/bus/restart-queue.test.ts',
  'scripts/tests/bus/roundlimit.test.ts',
  'scripts/tests/bus/stop-lift.test.ts',
  'scripts/tests/bus/takeover-push-releases.test.ts',
  'scripts/tests/bus/update-measures-growth-before-merging-main.test.ts',
  'scripts/tests/bus/window-takeover.test.ts',
  'scripts/tests/nodes/answer/answer-touches-at-the-edit.test.ts',
  'scripts/tests/nodes/empty-round-wait-reads-current-state.test.ts',
  'scripts/tests/nodes/owner-only-question-mutations.test.ts',
  'scripts/tests/nodes/owner-only-question.test.ts',
  'scripts/tests/nodes/widen-from-the-tree-question-path.test.ts',
  'scripts/tests/nodes/widen-from-the-tree.test.ts',
  'scripts/tests/window/owner-answer-moves-the-card.test.ts',
]
const TREES_WITH_TESTS = [...SOURCE_TREES, 'tests']
const MEASURE_TIMEOUT = 180_000
const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function edgesOf(root: string, trees: readonly string[], importers: readonly string[]): ImportEdge[] {
  return buildImportGraph(root, sourceFiles(root, trees), importers)
}

function busEdges(edges: readonly ImportEdge[]): string[] {
  return edges.filter(({ to }) => ownerOf(MODULE_GRAPH, to).includes(BUS)).map(({ from, to }) => `${from} -> ${to}`).sort()
}

function sampleTree(samples: Readonly<Record<string, string>>): string {
  const root = mkdtempSync(path.join(tmpdir(), 'fake-bench-answer-restart-'))
  roots.push(root)
  for (const [file, text] of Object.entries(samples)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    writeFileSync(path.join(root, file), text)
  }
  return root
}

describe('the tests that drive the answer or the restart node run on the bus fake', () => {
  it('the answer and restart bench tests reach no bus-owned file', () => {
    const importers = [...ANSWER_AND_RESTART_TESTS, ...MOVED_HELPERS]
    const edges = edgesOf(ROOT, TREES_WITH_TESTS, importers)
    expect(new Set(ANSWER_AND_RESTART_TESTS).size).toBe(15)
    expect(new Set(edges.map(edge => edge.from))).toEqual(new Set(importers))
    expect((MODULE_OWNS.bus ?? []).filter(file => !ownerOf(MODULE_GRAPH, file).includes(BUS))).toEqual([])
    expect(busEdges(edges)).toEqual([])
  }, MEASURE_TIMEOUT)

  it('the reader names a value and a type import of a bus-owned file, and passes a chain through product code', () => {
    const samples = {
      'scripts/core/reducer.ts': 'export const reduce = 1\n',
      'scripts/core/queue.ts': 'export interface QueuedTask { cardId: number }\n',
      'scripts/supervisor/product.ts': `import { reduce } from '../core/reducer.js'\nexport const product = reduce\n`,
      'scripts/tests/bus/value.test.ts': `import { reduce } from '../../core/reducer.js'\nvoid reduce\n`,
      'scripts/tests/bus/type.test.ts': `import type { QueuedTask } from '../../core/queue.js'\nexport type Read = QueuedTask\n`,
      'scripts/tests/bus/accepted.test.ts': `import { product } from '../../supervisor/product.js'\nvoid product\n`,
    }
    const tests = ['accepted', 'type', 'value'].map(name => `scripts/tests/bus/${name}.test.ts`)
    expect(busEdges(edgesOf(sampleTree(samples), ['scripts'], tests))).toEqual([
      'scripts/tests/bus/type.test.ts -> scripts/core/queue.ts',
      'scripts/tests/bus/value.test.ts -> scripts/core/reducer.ts',
    ])
  })
})
