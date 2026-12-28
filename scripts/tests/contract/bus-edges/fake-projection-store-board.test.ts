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
const BOARD_READER_TESTS = [
  'scripts/tests/bus/card-deferred.test.ts',
  'scripts/tests/bus/card-wait-states.test.ts',
  'scripts/tests/bus/lane-startable.test.ts',
  'scripts/tests/bus/lanes-retired-board.test.ts',
  'scripts/tests/bus/merged-card-end.test.ts',
  'scripts/tests/bus/outside-touches-stop-names-its-reason.test.ts',
  'scripts/tests/bus/planboard.test.ts',
  'scripts/tests/cli/board-dialog-on-demand.test.ts',
  'scripts/tests/cli/board-ignores-service-events.test.ts',
  'scripts/tests/cli/board-live-filter.test.ts',
  'scripts/tests/cli/board-live-only.test.ts',
  'scripts/tests/cli/board-projects-only-for-a-viewer.test.ts',
  'scripts/tests/cli/board-projects-only-what-changed.test.ts',
  'scripts/tests/core/merged-card-end.test.ts',
  'tests/board/boardread.test.ts',
  'tests/board/boardtruth.test.ts',
  'tests/board/goal.test.ts',
  'tests/board/lane-head-blocker.test.ts',
  'tests/board/owner-wait-hint.test.ts',
  'tests/board/queue-stage.test.ts',
  'tests/board/slice-admission-group.test.ts',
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

function busOwnedImports(edges: readonly ImportEdge[]): string[] {
  return edges.filter(edge => ownerOf(MODULE_GRAPH, edge.to).includes(BUS)).map(edge => `${edge.from} -> ${edge.to}`).sort()
}

describe('the board readers are tested on the projection store of the bus fake', () => {
  it('the board reader tests reach no bus-owned file', () => {
    const edges = edgesOf(ROOT, TREES_WITH_TESTS, [...BOARD_READER_TESTS, BUS_FAKE])
    expect(new Set(BOARD_READER_TESTS).size).toBe(21)
    expect(edges.filter(edge => edge.to === BUS_FAKE).map(edge => edge.from).sort()).toEqual([...BOARD_READER_TESTS].sort())
    expect((MODULE_OWNS.bus ?? []).filter(file => !ownerOf(MODULE_GRAPH, file).includes(BUS))).toEqual([])
    expect(busOwnedImports(edges)).toEqual([])
  }, MEASURE_TIMEOUT)

  it('the reader names a bus-owned import of a test in either test tree, and passes a chain through product code', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'fake-projection-store-board-'))
    roots.push(root)
    const product = 'scripts/supervisor/product.ts'
    const samples = {
      [DB]: 'export const openBus = 1\n',
      [product]: `import { openBus } from '../core/db.js'\nexport const product = openBus\n`,
      'scripts/tests/cli/reader.test.ts': `import { openBus } from '../../core/db.js'\nvoid openBus\n`,
      'scripts/tests/cli/accepted.test.ts': `import { product } from '../../supervisor/product.js'\nvoid product\n`,
      'tests/board/reader.test.ts': `import type { BusEvent } from '../../scripts/core/db.js'\nexport type Read = BusEvent\n`,
    }
    for (const [file, text] of Object.entries(samples)) {
      mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
      writeFileSync(path.join(root, file), text)
    }
    const tests = Object.keys(samples).filter(file => file.endsWith('.test.ts'))
    expect(busOwnedImports(edgesOf(root, ['scripts', 'tests'], tests))).toEqual([`scripts/tests/cli/reader.test.ts -> ${DB}`, `tests/board/reader.test.ts -> ${DB}`])
  })
})
