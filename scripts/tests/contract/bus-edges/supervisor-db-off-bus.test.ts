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
const DB_MODULES = [
  'scripts/supervisor/bus-heal.ts',
  'scripts/supervisor/bus-snapshot.ts',
  'scripts/supervisor/reducer-loop.ts',
  'scripts/supervisor/reducer-thread.ts',
  'scripts/supervisor/session-view.ts',
  'scripts/supervisor/worker-keeper.ts',
  'scripts/supervisor/gate-run-spool.ts',
  'scripts/supervisor/review-bg.ts',
]
const IMPORTS_THE_ROOT_ALREADY = ['scripts/supervisor/review-bg.ts', 'scripts/supervisor/reducer-thread.ts']
const COMPOSITION = 'scripts/supervisor/composition.ts'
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
  const root = mkdtempSync(path.join(tmpdir(), 'supervisor-db-off-bus-'))
  roots.push(root)
  for (const [file, text] of Object.entries(samples)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    writeFileSync(path.join(root, file), text)
  }
  return root
}

describe('the supervisor db modules take the bus through a port the composition root wires', () => {
  it('the supervisor db modules import no bus-owned file', () => {
    const edges = edgesOf(ROOT, SOURCE_TREES, DB_MODULES)
    expect(new Set(DB_MODULES).size).toBe(8)
    expect(new Set(edges.map(edge => edge.from))).toEqual(new Set(DB_MODULES))
    expect((MODULE_OWNS.bus ?? []).filter(file => !ownerOf(MODULE_GRAPH, file).includes(BUS))).toEqual([])
    expect(busEdges(edges)).toEqual([])
    expect(edges.filter(edge => edge.to === COMPOSITION).map(edge => edge.from).filter(from => !IMPORTS_THE_ROOT_ALREADY.includes(from))).toEqual([])
  }, MEASURE_TIMEOUT)

  it('the root that wires them still reaches the bus core', () => {
    expect(busEdges(edgesOf(ROOT, SOURCE_TREES, [COMPOSITION])).length).toBeGreaterThan(0)
  }, MEASURE_TIMEOUT)

  it('the reader names a value and a type import of a bus-owned file, and passes a chain through product code', () => {
    const samples = {
      'scripts/core/db.ts': 'export const BUSY = 1\n',
      'scripts/core/reducer.ts': `export interface Projections { folds: string[] }\n`,
      'scripts/supervisor/through.ts': `import { BUSY } from '../core/db.js'\nexport const through = BUSY\n`,
      'scripts/supervisor/value.ts': `import { BUSY } from '../core/db.js'\nvoid BUSY\n`,
      'scripts/supervisor/type.ts': `import type { Projections } from '../core/reducer.js'\nexport type Folds = Projections\n`,
      'scripts/supervisor/accepted.ts': `import { through } from './through.js'\nvoid through\n`,
    }
    const modules = ['accepted', 'type', 'value'].map(name => `scripts/supervisor/${name}.ts`)
    expect(busEdges(edgesOf(sampleTree(samples), ['scripts'], modules))).toEqual([
      'scripts/supervisor/type.ts -> scripts/core/reducer.ts',
      'scripts/supervisor/value.ts -> scripts/core/db.ts',
    ])
  })
})
