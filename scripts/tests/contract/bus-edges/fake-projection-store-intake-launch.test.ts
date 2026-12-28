import type { ImportEdge } from '../../../contract/module-graph/imports.js'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { MODULE_GRAPH, SOURCE_TREES } from '../../../contract/factory/modules.js'
import { buildImportGraph } from '../../../contract/module-graph/imports.js'
import { ownerOf, sourceFiles } from '../../../contract/module-graph/ownership.js'

const ROOT = path.resolve(import.meta.dirname, '../../../..')
const BUS = 'bus'
const BUS_FAKE = 'scripts/tests/bus/bus-fake.ts'
const DB = 'scripts/core/db.ts'
const READER_TESTS = [
  'scripts/tests/bus/amend-of-an-ended-card-never-launches.test.ts',
  'scripts/tests/bus/card-amend-request.test.ts',
  'scripts/tests/bus/card-bodies.test.ts',
  'scripts/tests/bus/card.test.ts',
  'scripts/tests/bus/held-card-pr-holds-no-files.test.ts',
  'scripts/tests/bus/hold-keeps-launch-and-merge.test.ts',
  'scripts/tests/bus/lane-assign-owner-merge.test.ts',
  'scripts/tests/bus/lane-assign-release.test.ts',
  'scripts/tests/bus/lane-chain-dead-cards.test.ts',
  'scripts/tests/bus/lane-order-follows-priority.test.ts',
  'scripts/tests/bus/lane-order-mutual-precedence.test.ts',
  'scripts/tests/bus/lanereflow.test.ts',
  'scripts/tests/bus/lanes-retired-launch.test.ts',
  'scripts/tests/bus/lanes-retired.test.ts',
  'scripts/tests/bus/launch-pr.test.ts',
  'scripts/tests/bus/no-parking-reads.test.ts',
  'scripts/tests/bus/parking-reads.test.ts',
  'scripts/tests/bus/planfield.test.ts',
  'scripts/tests/bus/probedone.test.ts',
  'scripts/tests/bus/start-order.test.ts',
  'scripts/tests/bus/startable-without-holder-starts.test.ts',
  'scripts/tests/bus/wait-binding-refuses-cycles.test.ts',
  'scripts/tests/bus/waits-close.test.ts',
  'scripts/tests/bus/witness-fields-backfill.test.ts',
  'scripts/tests/decisions/add.test.ts',
  'scripts/tests/intake/amend-reads-latest-admission.test.ts',
  'scripts/tests/intake/card-body-events.test.ts',
  'scripts/tests/intake/card-body-readers.test.ts',
  'scripts/tests/policy/decisions-seal.test.ts',
  'tests/card/closed.test.ts',
  'tests/intake-admit.test.ts',
  'tests/intake-amend.test.ts',
  'tests/intake-bus-only.test.ts',
  'tests/intake-dead-witness.test.ts',
  'tests/intake-factory-numbers.test.ts',
  'tests/intake-move.test.ts',
  'tests/intake-priority-kept.test.ts',
  'tests/intake-sliced-drop-repoints.test.ts',
  'tests/intake-touches-forms.test.ts',
  'tests/intake-unfit-witness.test.ts',
  'tests/intakecut.test.ts',
  'tests/ownerrule.test.ts',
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
  return edges.filter(edge => ownerOf(MODULE_GRAPH, edge.to).includes(BUS)).map(edge => `${edge.from} -> ${edge.to}`)
}

describe('the intake and launch readers are tested on the projection store of the bus fake', () => {
  it('the intake and launch reader tests reach no bus-owned file', () => {
    const edges = edgesOf(ROOT, TREES_WITH_TESTS, [...READER_TESTS, BUS_FAKE])
    expect(READER_TESTS).toHaveLength(42)
    expect(edges.filter(edge => edge.to === BUS_FAKE).map(edge => edge.from).sort()).toEqual([...READER_TESTS].sort())
    expect(busOwnedImports(edges)).toEqual([])
  }, MEASURE_TIMEOUT)

  it('the reader names a bus-owned import of a test in either test tree', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'fake-projection-store-intake-'))
    roots.push(root)
    const samples = {
      [DB]: 'export const openBus = 1\n',
      'scripts/tests/bus/reader.test.ts': `import { openBus } from '../../core/db.js'\n`,
      'tests/reader.test.ts': `import type { BusEvent } from '../scripts/core/db.js'\n`,
    }
    for (const [file, text] of Object.entries(samples)) {
      mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
      writeFileSync(path.join(root, file), text)
    }
    expect(busOwnedImports(edgesOf(root, ['scripts', 'tests'], Object.keys(samples))).sort()).toEqual([`scripts/tests/bus/reader.test.ts -> ${DB}`, `tests/reader.test.ts -> ${DB}`])
  })
})
