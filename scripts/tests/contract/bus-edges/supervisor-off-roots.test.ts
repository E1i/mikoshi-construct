import type { ImportEdge } from '../../../contract/module-graph/imports.js'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { MODULE_OWNS } from '../../../contract/factory/module-owns.js'
import { COMPOSITION_MODULE, MODULE_GRAPH, SOURCE_TREES } from '../../../contract/factory/modules.js'
import { buildImportGraph } from '../../../contract/module-graph/imports.js'
import { ownerOf, sourceFiles } from '../../../contract/module-graph/ownership.js'

const ROOT = path.resolve(import.meta.dirname, '../../../..')
const BUS = 'bus'
const TESTS = /^(?:scripts\/)?tests\//
const HOLDERS = ['run', 'start', 'supervisor', 'review-bg'].map(name => `scripts/supervisor/${name}-process.ts`).concat('scripts/supervisor/heartbeat.ts')
const ROOTS = ['run', 'start-root', 'supervisor', 'review-bg', 'netwatch-root', 'reducer-thread'].map(name => `scripts/supervisor/${name}.ts`).concat('scripts/cli/board-root.ts')
const MEASURE_TIMEOUT = 180_000
const trees: string[] = []

afterEach(() => {
  for (const tree of trees.splice(0))
    rmSync(tree, { recursive: true, force: true })
})

function graphOf(root: string, trees: readonly string[]): ImportEdge[] {
  const files = sourceFiles(root, trees)
  return buildImportGraph(root, files, files).filter(({ from }) => !TESTS.test(from))
}

function compositionRootsIn(edges: readonly ImportEdge[]): Set<string> {
  return new Set([COMPOSITION_MODULE, ...edges.filter(({ to }) => to === COMPOSITION_MODULE).map(({ from }) => from)])
}

function heldEdges(edges: readonly ImportEdge[], holders: readonly string[]): string[] {
  const roots = compositionRootsIn(edges)
  return edges.filter(({ from, to }) => holders.includes(from) && (ownerOf(MODULE_GRAPH, to).includes(BUS) || roots.has(to))).map(({ from, to }) => `${from} -> ${to}`).sort()
}

function rootToRootEdges(edges: readonly ImportEdge[], roots: readonly string[]): string[] {
  return edges.filter(({ from, to }) => roots.includes(from) && roots.includes(to)).map(({ from, to }) => `${from} -> ${to}`).sort()
}

function sampleTree(samples: Readonly<Record<string, string>>): string {
  const tree = mkdtempSync(path.join(tmpdir(), 'supervisor-off-roots-'))
  trees.push(tree)
  for (const [file, text] of Object.entries(samples)) {
    mkdirSync(path.dirname(path.join(tree, file)), { recursive: true })
    writeFileSync(path.join(tree, file), text)
  }
  return tree
}

describe('the supervisor processes take the bus from one thin root each', () => {
  it('the supervisor modules import no composition root and no bus-owned file', () => {
    const edges = graphOf(ROOT, SOURCE_TREES)
    expect([...HOLDERS, ...ROOTS].filter(file => !existsSync(path.join(ROOT, file)))).toEqual([])
    expect((MODULE_OWNS.bus ?? []).filter(file => !ownerOf(MODULE_GRAPH, file).includes(BUS))).toEqual([])
    expect(heldEdges(edges, HOLDERS)).toEqual([])
    expect(rootToRootEdges(edges, ROOTS)).toEqual([])
  }, MEASURE_TIMEOUT)

  it('the reader names a bus file, a composition root and a root that imports another root, and passes a chain through a library', () => {
    const samples = {
      'scripts/core/db.ts': 'export const BUSY = 1\n',
      'scripts/supervisor/composition.ts': 'export const WIRED = 1\n',
      'scripts/supervisor/a.ts': `import { WIRED } from './composition.js'\nexport const A = WIRED\n`,
      'scripts/supervisor/b.ts': `import { WIRED } from './composition.js'\nimport { A } from './a.js'\nvoid [WIRED, A]\n`,
      'scripts/supervisor/through.ts': `import { BUSY } from '../core/db.js'\nexport const through = BUSY\n`,
      'scripts/supervisor/value-process.ts': `import { BUSY } from '../core/db.js'\nvoid BUSY\n`,
      'scripts/supervisor/root-process.ts': `import { A } from './a.js'\nvoid A\n`,
      'scripts/supervisor/accepted-process.ts': `import { through } from './through.js'\nvoid through\n`,
    }
    const edges = graphOf(sampleTree(samples), ['scripts'])
    expect(heldEdges(edges, ['accepted', 'root', 'value'].map(name => `scripts/supervisor/${name}-process.ts`))).toEqual([
      'scripts/supervisor/root-process.ts -> scripts/supervisor/a.ts',
      'scripts/supervisor/value-process.ts -> scripts/core/db.ts',
    ])
    expect(rootToRootEdges(edges, ['scripts/supervisor/a.ts', 'scripts/supervisor/b.ts'])).toEqual(['scripts/supervisor/b.ts -> scripts/supervisor/a.ts'])
  })
})
