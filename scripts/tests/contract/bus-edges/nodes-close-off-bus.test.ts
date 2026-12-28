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
const CLOSE_MODULES = [
  'scripts/nodes/close/artifact-lifetimes.ts',
  'scripts/nodes/close/close-executor.ts',
  'scripts/nodes/close/close-worker.ts',
  'scripts/nodes/close/ended-card-trees.ts',
  'scripts/nodes/close/task-close.ts',
  'scripts/nodes/close/task-merged.ts',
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

function busEdges(edges: readonly ImportEdge[]): string[] {
  return edges.filter(({ to }) => ownerOf(MODULE_GRAPH, to).includes(BUS)).map(({ from, to }) => `${from} -> ${to}`).sort()
}

function sampleTree(samples: Readonly<Record<string, string>>): string {
  const root = mkdtempSync(path.join(tmpdir(), 'nodes-close-off-bus-'))
  roots.push(root)
  for (const [file, text] of Object.entries(samples)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    writeFileSync(path.join(root, file), text)
  }
  return root
}

describe('the close node modules take the bus through a port the composition root wires', () => {
  it('the close node modules import no bus-owned file', () => {
    const edges = edgesOf(ROOT, SOURCE_TREES, CLOSE_MODULES)
    expect(new Set(CLOSE_MODULES).size).toBe(6)
    expect(new Set(edges.map(edge => edge.from))).toEqual(new Set(CLOSE_MODULES))
    expect((MODULE_OWNS.bus ?? []).filter(file => !ownerOf(MODULE_GRAPH, file).includes(BUS))).toEqual([])
    expect(busEdges(edges)).toEqual([])
  }, MEASURE_TIMEOUT)

  it('the reader names a value and a type import of a bus-owned file, and passes a chain through product code', () => {
    const samples = {
      'scripts/core/db.ts': 'export const BUSY = 1\n',
      'scripts/core/lease.ts': `export interface Lease { id: number }\n`,
      'scripts/nodes/close/through.ts': `import { BUSY } from '../../core/db.js'\nexport const through = BUSY\n`,
      'scripts/nodes/close/value.ts': `import { BUSY } from '../../core/db.js'\nvoid BUSY\n`,
      'scripts/nodes/close/type.ts': `import type { Lease } from '../../core/lease.js'\nexport type Held = Lease\n`,
      'scripts/nodes/close/accepted.ts': `import { through } from './through.js'\nvoid through\n`,
    }
    const modules = ['accepted', 'type', 'value'].map(name => `scripts/nodes/close/${name}.ts`)
    expect(busEdges(edgesOf(sampleTree(samples), ['scripts'], modules))).toEqual([
      'scripts/nodes/close/type.ts -> scripts/core/lease.ts',
      'scripts/nodes/close/value.ts -> scripts/core/db.ts',
    ])
  })
})
