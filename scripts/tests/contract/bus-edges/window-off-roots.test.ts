import type { ImportEdge } from '../../../contract/module-graph/imports.js'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { MODULE_OWNS } from '../../../contract/factory/module-owns.js'
import { COMPOSITION_IMPORTS, COMPOSITION_MODULE, COMPOSITION_ROOTS, MODULE_GRAPH, SOURCE_TREES } from '../../../contract/factory/modules.js'
import { buildImportGraph } from '../../../contract/module-graph/imports.js'
import { ownerOf, sourceFiles } from '../../../contract/module-graph/ownership.js'

const ROOT = path.resolve(import.meta.dirname, '../../../..')
const BUS = 'bus'
const WINDOW_MODULES = ['card-measure', 'exit', 'handoff-check', 'handoff-write', 'loop', 'owner-command', 'turn-watch', 'watch', 'window-requests', 'window-subagents', 'window'].map(name => `scripts/window/${name}.ts`)
const CREATED_ROOTS = ['card-measure', 'handoff-check', 'owner-command', 'window-subagents'].map(name => `scripts/window/${name}-root.ts`)
const MEASURE_TIMEOUT = 180_000

function edgesOf(importers: readonly string[]): ImportEdge[] {
  return buildImportGraph(ROOT, sourceFiles(ROOT, SOURCE_TREES), importers)
}

function heldEdges(edges: readonly ImportEdge[]): string[] {
  return edges.filter(({ to }) => ownerOf(MODULE_GRAPH, to).includes(BUS) || COMPOSITION_ROOTS.includes(to)).map(({ from, to }) => `${from} -> ${to}`).sort()
}

const WINDOW_DIR = 'scripts/window/'

function windowReach(edges: (importers: readonly string[]) => readonly ImportEdge[]): ImportEdge[] {
  const seen = new Set<string>(WINDOW_MODULES)
  const reached: ImportEdge[] = []
  let frontier: readonly string[] = WINDOW_MODULES
  while (frontier.length > 0) {
    const found = edges(frontier)
    reached.push(...found)
    frontier = [...new Set(found.map(({ to }) => to))].filter(to => to.startsWith(WINDOW_DIR) && !COMPOSITION_ROOTS.includes(to) && !seen.has(to))
    frontier.forEach(file => seen.add(file))
  }
  return reached
}

describe('the window modules take the bus from a root that nothing imports', () => {
  it('the window modules import no composition root and no bus-owned file', () => {
    expect(new Set(WINDOW_MODULES).size).toBe(11)
    expect(WINDOW_MODULES.filter(file => !existsSync(path.join(ROOT, file)))).toEqual([])
    expect((MODULE_OWNS.bus ?? []).filter(file => !ownerOf(MODULE_GRAPH, file).includes(BUS))).toEqual([])
    expect(heldEdges(edgesOf(WINDOW_MODULES))).toEqual([])
  }, MEASURE_TIMEOUT)

  it('no window file the window modules reach imports a composition root on their behalf', () => {
    const relayed = windowReach(edgesOf).filter(({ from, to }) => !WINDOW_MODULES.includes(from) && COMPOSITION_ROOTS.includes(to))
    expect(relayed.map(({ from, to }) => `${from} -> ${to}`).sort()).toEqual([])
  }, MEASURE_TIMEOUT)

  it('each created root is a composition root admitted into the composition module', () => {
    expect(CREATED_ROOTS.filter(root => !COMPOSITION_ROOTS.includes(root))).toEqual([])
    expect(CREATED_ROOTS.filter(root => !COMPOSITION_IMPORTS[COMPOSITION_MODULE]!.includes(root))).toEqual([])
  })
})
