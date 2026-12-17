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
const COMPOSITION_ROOT = 'composition root'
const FORBIDDEN_HOLDERS = [BUS, COMPOSITION_ROOT]
const COMPOSITION = 'scripts/supervisor/composition.ts'
const BENCHES = [
  'scripts/tests/bus/merge-bench.ts',
  'scripts/tests/bus/net-watch-bench.ts',
  'scripts/tests/owner/request-on-channel.ts',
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

function forbiddenEdges(edges: readonly ImportEdge[]): string[] {
  return edges
    .filter(({ to }) => ownerOf(MODULE_GRAPH, to).some(holder => FORBIDDEN_HOLDERS.includes(holder)))
    .map(({ from, to }) => `${from} -> ${to}`)
    .sort()
}

function sampleTree(samples: Readonly<Record<string, string>>): string {
  const root = mkdtempSync(path.join(tmpdir(), 'test-benches-off-roots-'))
  roots.push(root)
  for (const [file, text] of Object.entries(samples)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    writeFileSync(path.join(root, file), text)
  }
  return root
}

describe('the bus test benches stand off the composition roots', () => {
  it('the module graph holds composition.ts as a composition root', () => {
    expect(ownerOf(MODULE_GRAPH, COMPOSITION)).toContain(COMPOSITION_ROOT)
  })

  it('the bus test benches import no composition root and no bus-owned file', () => {
    const edges = edgesOf(ROOT, TREES_WITH_TESTS, BENCHES)
    expect(new Set(edges.map(edge => edge.from))).toEqual(new Set(BENCHES))
    expect(forbiddenEdges(edges)).toEqual([])
  }, MEASURE_TIMEOUT)

  it('the reader names a direct import of a composition root and of a bus-owned file, and passes a chain through product code', () => {
    const samples = {
      'scripts/core/lease.ts': 'export const leaseNext = 1\n',
      [COMPOSITION]: 'export const composed = 1\n',
      'scripts/supervisor/product.ts': `import { composed } from './composition.js'\nexport const product = composed\n`,
      'scripts/tests/bus/root.ts': `import { composed } from '../../supervisor/composition.js'\nvoid composed\n`,
      'scripts/tests/bus/owned.ts': `import { leaseNext } from '../../core/lease.js'\nvoid leaseNext\n`,
      'scripts/tests/bus/chained.ts': `import { product } from '../../supervisor/product.js'\nvoid product\n`,
    }
    const benches = ['chained', 'owned', 'root'].map(name => `scripts/tests/bus/${name}.ts`)
    expect(forbiddenEdges(edgesOf(sampleTree(samples), ['scripts'], benches))).toEqual([
      'scripts/tests/bus/owned.ts -> scripts/core/lease.ts',
      'scripts/tests/bus/root.ts -> scripts/supervisor/composition.ts',
    ])
  })
})
