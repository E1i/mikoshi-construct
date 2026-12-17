import type { ImportEdge } from '../../../contract/module-graph/imports.js'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { MODULE_OWNS } from '../../../contract/factory/module-owns.js'
import { MODULE_GRAPH, SOURCE_TREES } from '../../../contract/factory/modules.js'
import { buildImportGraph } from '../../../contract/module-graph/imports.js'
import { ownerOf, sourceFiles } from '../../../contract/module-graph/ownership.js'

const ROOT = path.resolve(import.meta.dirname, '../../../..')
const BUS = 'bus'
const ADAPTER_SUITE = 'contract/bus-adapter-suite.json'
const MOVED_HELPERS = ['scripts/tests/bus/bus-fake.ts']
const SIX_NEW_BUS_TESTS = [
  'scripts/tests/bus/archived-card-is-no-launch-candidate.test.ts',
  'scripts/tests/bus/lane-chain-only-real-overlap.test.ts',
  'scripts/tests/bus/lane-head-earlier-release.test.ts',
  'scripts/tests/bus/moved-card-launches-from-its-new-lane.test.ts',
  'scripts/tests/ports/task-start-archived-depends.test.ts',
  'scripts/tests/supervisor/review-lease-names-its-session.test.ts',
]
const TREES_WITH_TESTS = [...SOURCE_TREES, 'tests']
const MEASURE_TIMEOUT = 180_000

function adapterSuite(): Set<string> {
  return new Set(JSON.parse(readFileSync(path.join(ROOT, ADAPTER_SUITE), 'utf8')) as string[])
}

function busEdges(edges: readonly ImportEdge[]): string[] {
  return edges.filter(({ to }) => ownerOf(MODULE_GRAPH, to).includes(BUS)).map(({ from, to }) => `${from} -> ${to}`).sort()
}

describe('the six bus tests no probe batch classified', () => {
  it('each of the six new bus tests is on the fake or in the adapter suite', () => {
    const suite = adapterSuite()
    const outsideTheSuite = SIX_NEW_BUS_TESTS.filter(test => !suite.has(test))
    const importers = [...outsideTheSuite, ...MOVED_HELPERS]
    const edges = buildImportGraph(ROOT, sourceFiles(ROOT, TREES_WITH_TESTS), importers)
    expect(new Set(SIX_NEW_BUS_TESTS).size).toBe(6)
    expect(new Set(edges.map(edge => edge.from))).toEqual(new Set(importers))
    expect((MODULE_OWNS.bus ?? []).filter(file => !ownerOf(MODULE_GRAPH, file).includes(BUS))).toEqual([])
    expect(busEdges(edges)).toEqual([])
  }, MEASURE_TIMEOUT)
})
