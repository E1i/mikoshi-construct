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
const SEVERAL_NODE_TESTS = [
  'scripts/tests/bus/continuationhandoff.test.ts',
  'scripts/tests/bus/launch-git-denied.test.ts',
  'scripts/tests/bus/launch-ladder-handoff.test.ts',
  'scripts/tests/bus/launch-overload-spawns-nothing.test.ts',
  'scripts/tests/bus/launch-thermal.test.ts',
  'scripts/tests/bus/machine-sessions.test.ts',
  'scripts/tests/bus/merge-requeue.test.ts',
  'scripts/tests/bus/outside-touches-stop.test.ts',
  'scripts/tests/bus/priority-only-amend.test.ts',
  'scripts/tests/bus/red-ci-pr-waits-for-nobody.test.ts',
  'scripts/tests/bus/repeat-finding.test.ts',
  'scripts/tests/bus/review-drip-finding.test.ts',
  'scripts/tests/bus/reviewloop.test.ts',
  'scripts/tests/bus/round-limit-decision.test.ts',
  'scripts/tests/bus/scopeflow.test.ts',
  'scripts/tests/bus/sessioninstall.test.ts',
  'scripts/tests/bus/tree-origin.test.ts',
  'scripts/tests/bus/update-conflict.test.ts',
  'scripts/tests/bus/verdict-rules-version.test.ts',
  'scripts/tests/bus/window-requests.test.ts',
  'scripts/tests/bus/worktree-reuse.test.ts',
  'scripts/tests/ci/prepush-session-selection.test.ts',
  'scripts/tests/nodes/close/artifact-lifetimes.test.ts',
  'scripts/tests/nodes/node-laws.test.ts',
  'scripts/tests/owner/answer-stop-word.test.ts',
  'scripts/tests/quality/machine-load.test.ts',
  'scripts/tests/shift/push-none.test.ts',
  'scripts/tests/shift/report-tree.test.ts',
  'scripts/tests/shift/tree-pr.test.ts',
  'scripts/tests/window/owner-moves-a-card.test.ts',
  'scripts/tests/window/rejected-start-opens-no-session.test.ts',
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
  const root = mkdtempSync(path.join(tmpdir(), 'fake-bench-several-nodes-'))
  roots.push(root)
  for (const [file, text] of Object.entries(samples)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    writeFileSync(path.join(root, file), text)
  }
  return root
}

describe('the tests that drive several nodes run on the bus fake', () => {
  it('the several-node bench tests reach no bus-owned file', () => {
    const importers = [...SEVERAL_NODE_TESTS, ...MOVED_HELPERS]
    const edges = edgesOf(ROOT, TREES_WITH_TESTS, importers)
    expect(new Set(SEVERAL_NODE_TESTS).size).toBe(31)
    expect(new Set(edges.map(edge => edge.from))).toEqual(new Set(importers))
    expect((MODULE_OWNS.bus ?? []).filter(file => !ownerOf(MODULE_GRAPH, file).includes(BUS))).toEqual([])
    expect(busEdges(edges)).toEqual([])
  }, MEASURE_TIMEOUT)

  it('the reader names a value and a type import of a bus-owned file, and passes a chain through product code', () => {
    const samples = {
      'scripts/core/queue.ts': 'export const queueTask = 1\n',
      'scripts/core/node.ts': `export type DetectionMode = 'shadow' | 'live'\n`,
      'scripts/supervisor/product.ts': `import { queueTask } from '../core/queue.js'\nexport const product = queueTask\n`,
      'scripts/tests/bus/value.test.ts': `import { queueTask } from '../../core/queue.js'\nvoid queueTask\n`,
      'scripts/tests/bus/type.test.ts': `import type { DetectionMode } from '../../core/node.js'\nexport type Read = DetectionMode\n`,
      'scripts/tests/bus/accepted.test.ts': `import { product } from '../../supervisor/product.js'\nvoid product\n`,
    }
    const tests = ['accepted', 'type', 'value'].map(name => `scripts/tests/bus/${name}.test.ts`)
    expect(busEdges(edgesOf(sampleTree(samples), ['scripts'], tests))).toEqual([
      'scripts/tests/bus/type.test.ts -> scripts/core/node.ts',
      'scripts/tests/bus/value.test.ts -> scripts/core/queue.ts',
    ])
  })
})
