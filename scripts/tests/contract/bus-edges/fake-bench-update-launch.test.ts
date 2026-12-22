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
const UPDATE_AND_LAUNCH_TESTS = [
  'scripts/tests/bus/checkcatalogauto.test.ts',
  'scripts/tests/bus/held-stop-generated-twin.test.ts',
  'scripts/tests/bus/layersinfra.test.ts',
  'scripts/tests/bus/merge-after-update.test.ts',
  'scripts/tests/bus/merge-node.test.ts',
  'scripts/tests/bus/merge-queue.test.ts',
  'scripts/tests/bus/one-overlap-verdict.test.ts',
  'scripts/tests/bus/prepush-timeout-relaunches-on-its-tree.test.ts',
  'scripts/tests/bus/relaunch-honours-the-card-branch.test.ts',
  'scripts/tests/bus/stopped-card-holds-no-touches.test.ts',
  'scripts/tests/bus/update-live.test.ts',
  'scripts/tests/bus/update-node.test.ts',
  'scripts/tests/bus/update-only-at-the-merge-turn.test.ts',
  'scripts/tests/bus/update-queue.test.ts',
  'scripts/tests/bus/weights-drift-admits.test.ts',
  'scripts/tests/contract/ratchet-threshold-set.test.ts',
  'scripts/tests/nodes/launch-latest-admission.test.ts',
  'scripts/tests/ports/host-fault.test.ts',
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
  const root = mkdtempSync(path.join(tmpdir(), 'fake-bench-update-launch-'))
  roots.push(root)
  for (const [file, text] of Object.entries(samples)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    writeFileSync(path.join(root, file), text)
  }
  return root
}

describe('the tests that drive the update or the launch node run on the bus fake', () => {
  it('the update and launch bench tests reach no bus-owned file', () => {
    const importers = [...UPDATE_AND_LAUNCH_TESTS, ...MOVED_HELPERS]
    const edges = edgesOf(ROOT, TREES_WITH_TESTS, importers)
    expect(new Set(UPDATE_AND_LAUNCH_TESTS).size).toBe(18)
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
