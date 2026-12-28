import type { ImportEdge } from '../../../contract/module-graph/imports.js'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { MODULE_OWNS } from '../../../contract/factory/module-owns.js'
import { COMPOSITION_IMPORTS, COMPOSITION_MODULE, MODULE_GRAPH, SOURCE_TREES } from '../../../contract/factory/modules.js'
import { buildImportGraph } from '../../../contract/module-graph/imports.js'
import { ownerOf, sourceFiles } from '../../../contract/module-graph/ownership.js'
import { FACTORY_WORKERS } from '../../../core/layout/factory-paths.js'

const ROOT = path.resolve(import.meta.dirname, '../../../..')
const BUS = 'bus'
const WORKERS = [
  'scripts/nodes/answer/answer-worker.ts',
  'scripts/nodes/close/close-worker.ts',
  'scripts/nodes/launch/launch-worker.ts',
  'scripts/nodes/merge/merge-worker.ts',
  'scripts/nodes/restart/restart-worker.ts',
  'scripts/nodes/review/review-worker.ts',
  'scripts/nodes/update/update-worker.ts',
  'scripts/nodes/witness/witness-worker.ts',
]
const CREATED_ROOTS = ['answer', 'close', 'merge', 'restart', 'review', 'update', 'witness'].map(node => `scripts/nodes/${node}/${node}-root.ts`)
const LAUNCH_ROOT = 'scripts/nodes/launch/launch-root.ts'
const NODE_DECLARATIONS = 'scripts/contract/factory/nodes.ts'
const TESTS = 'scripts/tests/'
const CLI_ROOT = /^scripts\/cli\/[^/]+-root\.ts$/
const MEASURE_TIMEOUT = 180_000
const trees: string[] = []

afterEach(() => {
  for (const tree of trees.splice(0))
    rmSync(tree, { recursive: true, force: true })
})

function isCompositionRoot(file: string): boolean {
  return file === COMPOSITION_MODULE || CLI_ROOT.test(file) || CREATED_ROOTS.includes(file) || file === LAUNCH_ROOT
}

function edgesOf(root: string, trees: readonly string[], importers: readonly string[]): ImportEdge[] {
  return buildImportGraph(root, sourceFiles(root, trees), importers)
}

function heldEdges(edges: readonly ImportEdge[]): string[] {
  return edges.filter(({ to }) => ownerOf(MODULE_GRAPH, to).includes(BUS) || isCompositionRoot(to)).map(({ from, to }) => `${from} -> ${to}`).sort()
}

function sampleTree(samples: Readonly<Record<string, string>>): string {
  const tree = mkdtempSync(path.join(tmpdir(), 'nodes-workers-off-roots-'))
  trees.push(tree)
  for (const [file, text] of Object.entries(samples)) {
    mkdirSync(path.dirname(path.join(tree, file)), { recursive: true })
    writeFileSync(path.join(tree, file), text)
  }
  return tree
}

describe('the node workers take the bus from a root that nothing imports', () => {
  it('the node workers import no composition root and no bus-owned file', () => {
    const edges = edgesOf(ROOT, SOURCE_TREES, WORKERS)
    expect(new Set(WORKERS).size).toBe(8)
    expect(WORKERS.filter(worker => !existsSync(path.join(ROOT, worker)))).toEqual([])
    expect(new Set(edges.map(edge => edge.from))).toEqual(new Set(WORKERS))
    expect((MODULE_OWNS.bus ?? []).filter(file => !ownerOf(MODULE_GRAPH, file).includes(BUS))).toEqual([])
    expect(heldEdges(edges)).toEqual([])
  }, MEASURE_TIMEOUT)

  it('each worker process starts from its root, which is admitted into the composition module and is no holder', () => {
    const entries = Object.values(FACTORY_WORKERS)
    expect([...entries].sort()).toEqual([...CREATED_ROOTS, LAUNCH_ROOT].sort())
    expect(entries.filter(entry => WORKERS.includes(entry))).toEqual([])
    expect(entries.filter(entry => !COMPOSITION_IMPORTS[COMPOSITION_MODULE]!.includes(entry))).toEqual([])
  })

  it('nothing imports a node root, the contract generator included, and every root takes the bus from the composition module', () => {
    const roots = [...CREATED_ROOTS, LAUNCH_ROOT]
    const all = sourceFiles(ROOT, SOURCE_TREES)
    const importers = new Set(buildImportGraph(ROOT, all, all).filter(({ from, to }) => roots.includes(to) && !from.startsWith(TESTS)).map(({ from }) => from))
    expect(all).toContain(NODE_DECLARATIONS)
    expect([...importers]).toEqual([])
    expect(edgesOf(ROOT, SOURCE_TREES, roots).filter(({ to }) => to === COMPOSITION_MODULE).map(({ from }) => from).sort()).toEqual([...roots].sort())
  }, MEASURE_TIMEOUT)

  it('the reader names a type import, a value import and a root import, and passes a chain through a library', () => {
    const samples = {
      'scripts/core/db.ts': 'export const BUSY = 1\n',
      'scripts/core/reducer.ts': 'export interface Projections { folds: string[] }\n',
      'scripts/supervisor/composition.ts': 'export const WIRED = 1\n',
      'scripts/nodes/x/x-root.ts': 'export const ROOT = 1\n',
      'scripts/nodes/x/through.ts': `import { BUSY } from '../../core/db.js'\nexport const through = BUSY\n`,
      'scripts/nodes/x/value.ts': `import { BUSY } from '../../core/db.js'\nvoid BUSY\n`,
      'scripts/nodes/x/type.ts': `import type { Projections } from '../../core/reducer.js'\nexport type Folds = Projections\n`,
      'scripts/nodes/x/wired.ts': `import { WIRED } from '../../supervisor/composition.js'\nvoid WIRED\n`,
      'scripts/nodes/x/accepted.ts': `import { through } from './through.js'\nvoid through\n`,
    }
    const modules = ['accepted', 'type', 'value', 'wired'].map(name => `scripts/nodes/x/${name}.ts`)
    expect(heldEdges(edgesOf(sampleTree(samples), ['scripts'], modules))).toEqual([
      'scripts/nodes/x/type.ts -> scripts/core/reducer.ts',
      'scripts/nodes/x/value.ts -> scripts/core/db.ts',
      'scripts/nodes/x/wired.ts -> scripts/supervisor/composition.ts',
    ])
  })
})
