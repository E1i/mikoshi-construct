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
  'scripts/tests/bus/decisions.test.ts',
  'scripts/tests/bus/witness-could-not-check.test.ts',
  'scripts/tests/bus/witness-serve.test.ts',
  'scripts/tests/contract/cards-fold-in-composition.test.ts',
  'scripts/tests/core/card-decisions.test.ts',
  'scripts/tests/decisions/decision-history.test.ts',
  'scripts/tests/decisions/decisions-in-bus.test.ts',
  'scripts/tests/decisions/import-until.test.ts',
  'scripts/tests/owner/decision-cut-over-marker.test.ts',
  'scripts/tests/supervisor/superseded-shard-expiry.test.ts',
  'scripts/tests/witness/unfit-witness.test.ts',
]
const MEASURE_TIMEOUT = 180_000
const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function edgesOf(root: string, importers: readonly string[]): ImportEdge[] {
  return buildImportGraph(root, sourceFiles(root, SOURCE_TREES.filter(tree => root === ROOT || tree !== 'src')), importers)
}

function busOwnedImports(edges: readonly ImportEdge[]): string[] {
  return edges.filter(edge => ownerOf(MODULE_GRAPH, edge.to).includes(BUS)).map(edge => `${edge.from} -> ${edge.to}`)
}

describe('the decisions and policy readers are tested on the projection store of the bus fake', () => {
  it('the decisions and policy reader tests reach no bus-owned file', () => {
    const edges = edgesOf(ROOT, [...READER_TESTS, BUS_FAKE])
    expect(READER_TESTS).toHaveLength(11)
    expect(edges.filter(edge => edge.to === BUS_FAKE).map(edge => edge.from)).toEqual(READER_TESTS)
    expect(busOwnedImports(edges)).toEqual([])
  }, MEASURE_TIMEOUT)

  it('the reader names a value import, a type import and a re-export of a bus-owned file', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'fake-projection-store-'))
    roots.push(root)
    const samples = {
      [DB]: 'export const openBus = 1\n',
      'scripts/tests/value.test.ts': `import { openBus } from '../core/db.js'\n`,
      'scripts/tests/type.test.ts': `import type { BusEvent } from '../core/db.js'\n`,
      'scripts/tests/again.test.ts': `export { openBus } from '../core/db.js'\n`,
    }
    for (const [file, text] of Object.entries(samples)) {
      mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
      writeFileSync(path.join(root, file), text)
    }
    expect(busOwnedImports(edgesOf(root, Object.keys(samples)))).toEqual(['again', 'type', 'value'].map(name => `scripts/tests/${name}.test.ts -> ${DB}`))
  })
})
