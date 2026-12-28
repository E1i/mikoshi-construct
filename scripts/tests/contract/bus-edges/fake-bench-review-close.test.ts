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
const REVIEW_AND_CLOSE_TESTS = [
  'scripts/tests/bus/close-live.test.ts',
  'scripts/tests/bus/close-removes-tree.test.ts',
  'scripts/tests/bus/owner-github-actions.test.ts',
  'scripts/tests/bus/pr-close.test.ts',
  'scripts/tests/bus/pr-reopen.test.ts',
  'scripts/tests/bus/queue.test.ts',
  'scripts/tests/bus/readmitted-card-closes.test.ts',
  'scripts/tests/bus/review-bar.test.ts',
  'scripts/tests/bus/review-live.test.ts',
  'scripts/tests/bus/review-node.test.ts',
  'scripts/tests/bus/review-planner-limit-degrades.test.ts',
  'scripts/tests/bus/review-pre-session-bounded.test.ts',
  'scripts/tests/bus/review-reads-scope-widened.test.ts',
  'scripts/tests/bus/round-limit-extension.test.ts',
  'scripts/tests/bus/round-limit-recut.test.ts',
  'scripts/tests/ci/attach-required.test.ts',
  'scripts/tests/nodes/close/dropped-card-frees-everything.test.ts',
  'scripts/tests/nodes/review-ceiling-goes-to-the-window.test.ts',
  'scripts/tests/nodes/review-mutation-only-tail.test.ts',
  'scripts/tests/nodes/review-owner-decisions.test.ts',
  'scripts/tests/nodes/review-passes-mutation-only-findings.test.ts',
  'scripts/tests/nodes/review-reads-decisions-in-force.test.ts',
  'scripts/tests/nodes/review-sandbox-norm.test.ts',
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
  const root = mkdtempSync(path.join(tmpdir(), 'fake-bench-review-close-'))
  roots.push(root)
  for (const [file, text] of Object.entries(samples)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    writeFileSync(path.join(root, file), text)
  }
  return root
}

describe('the tests that drive the review or the close node run on the bus fake', () => {
  it('the review and close bench tests reach no bus-owned file', () => {
    const importers = [...REVIEW_AND_CLOSE_TESTS, ...MOVED_HELPERS]
    const edges = edgesOf(ROOT, TREES_WITH_TESTS, importers)
    expect(new Set(REVIEW_AND_CLOSE_TESTS).size).toBe(23)
    expect(new Set(edges.map(edge => edge.from))).toEqual(new Set(importers))
    expect((MODULE_OWNS.bus ?? []).filter(file => !ownerOf(MODULE_GRAPH, file).includes(BUS))).toEqual([])
    expect(busEdges(edges)).toEqual([])
  }, MEASURE_TIMEOUT)

  it('the reader names a value and a type import of a bus-owned file, and passes a chain through product code', () => {
    const samples = {
      'scripts/core/db.ts': 'export const openBus = 1\n',
      'scripts/core/lease.ts': 'export interface Lease { taskKey: string }\n',
      'scripts/supervisor/product.ts': `import { openBus } from '../core/db.js'\nexport const product = openBus\n`,
      'scripts/tests/bus/value.test.ts': `import { openBus } from '../../core/db.js'\nvoid openBus\n`,
      'scripts/tests/bus/type.test.ts': `import type { Lease } from '../../core/lease.js'\nexport type Read = Lease\n`,
      'scripts/tests/bus/accepted.test.ts': `import { product } from '../../supervisor/product.js'\nvoid product\n`,
    }
    const tests = ['accepted', 'type', 'value'].map(name => `scripts/tests/bus/${name}.test.ts`)
    expect(busEdges(edgesOf(sampleTree(samples), ['scripts'], tests))).toEqual([
      'scripts/tests/bus/type.test.ts -> scripts/core/lease.ts',
      'scripts/tests/bus/value.test.ts -> scripts/core/db.ts',
    ])
  })
})
