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
const BUS_FAKE = 'scripts/tests/bus/bus-fake.ts'
const DB = 'scripts/core/db.ts'
const REMAINING_READER_TESTS = [
  'scripts/tests/bus/inbox.test.ts',
  'scripts/tests/bus/released-takeover-card-answers.test.ts',
  'scripts/tests/bus/role.test.ts',
  'scripts/tests/bus/window-prs.test.ts',
  'scripts/tests/ci/card-runs-gates.test.ts',
  'scripts/tests/ci/layer-has-tests.test.ts',
  'scripts/tests/ci/session-gate-budget.test.ts',
  'scripts/tests/contract/bus-cut/node-refuses-injected.test.ts',
  'scripts/tests/core/pr-order.test.ts',
  'scripts/tests/ghosts/role.test.ts',
  'scripts/tests/miko/loop.test.ts',
  'scripts/tests/miko/turn-watch.test.ts',
  'scripts/tests/miko/watch-held-card.test.ts',
  'scripts/tests/miko/watch-held-no-closed-pr.test.ts',
  'scripts/tests/supervisor/dead-end-dependency-wait.test.ts',
  'scripts/tests/supervisor/hold-until-merge-lifts.test.ts',
  'scripts/tests/supervisor/slice-parent-backfill-step.test.ts',
]
const MEASURE_TIMEOUT = 180_000
const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function edgesOf(root: string, trees: readonly string[], importers: readonly string[]): ImportEdge[] {
  return buildImportGraph(root, sourceFiles(root, trees), importers)
}

function busOwnedImports(edges: readonly ImportEdge[]): string[] {
  return edges.filter(edge => ownerOf(MODULE_GRAPH, edge.to).includes(BUS)).map(edge => `${edge.from} -> ${edge.to}`).sort()
}

describe('the remaining readers are tested on the projection store of the bus fake', () => {
  it('the remaining reader tests reach no bus-owned file', () => {
    const edges = edgesOf(ROOT, SOURCE_TREES, [...REMAINING_READER_TESTS, BUS_FAKE])
    expect(new Set(REMAINING_READER_TESTS).size).toBe(17)
    expect(edges.filter(edge => edge.to === BUS_FAKE).map(edge => edge.from).sort()).toEqual([...REMAINING_READER_TESTS].sort())
    expect((MODULE_OWNS.bus ?? []).filter(file => !ownerOf(MODULE_GRAPH, file).includes(BUS))).toEqual([])
    expect(busOwnedImports(edges)).toEqual([])
  }, MEASURE_TIMEOUT)

  it('the reader names a bus-owned import of a test and of a helper it reads, and passes a chain through product code', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'fake-projection-store-other-'))
    roots.push(root)
    const helper = 'scripts/tests/miko/helper.ts'
    const samples = {
      [DB]: 'export const openBus = 1\n',
      'scripts/supervisor/product.ts': `import { openBus } from '../core/db.js'\nexport const product = openBus\n`,
      [helper]: `import { openBus } from '../../core/db.js'\nexport const helper = openBus\n`,
      'scripts/tests/miko/reader.test.ts': `import type { BusEvent } from '../../core/db.js'\nexport type Read = BusEvent\n`,
      'scripts/tests/miko/accepted.test.ts': `import { product } from '../../supervisor/product.js'\nimport { helper } from './helper.js'\nvoid [product, helper]\n`,
    }
    for (const [file, text] of Object.entries(samples)) {
      mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
      writeFileSync(path.join(root, file), text)
    }
    const tests = Object.keys(samples).filter(file => file.endsWith('.test.ts'))
    expect(busOwnedImports(edgesOf(root, ['scripts'], tests))).toEqual([`scripts/tests/miko/reader.test.ts -> ${DB}`])
    expect(busOwnedImports(edgesOf(root, ['scripts'], [...tests, helper]))).toEqual([`${helper} -> ${DB}`, `scripts/tests/miko/reader.test.ts -> ${DB}`])
  })
})
