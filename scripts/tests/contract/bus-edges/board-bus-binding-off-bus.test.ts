import type { ImportEdge } from '../../../contract/module-graph/imports.js'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { MODULE_OWNS } from '../../../contract/factory/module-owns.js'
import { MODULE_GRAPH, SOURCE_TREES } from '../../../contract/factory/modules.js'
import { buildImportGraph } from '../../../contract/module-graph/imports.js'
import { ownerOf, sourceFiles } from '../../../contract/module-graph/ownership.js'

const ROOT = path.resolve(import.meta.dirname, '../../../..')
const BUS = 'bus'
const BINDING = 'src/commands/board/bus-binding.ts'
const BINDERS = ['src/program.ts', 'scripts/cli/board-page/board-bus.ts']
const BUS_READINGS = 'scripts/core/bus-readings.ts'
const MEASURE_TIMEOUT = 180_000

function edgesOf(importers: readonly string[]): ImportEdge[] {
  return buildImportGraph(ROOT, sourceFiles(ROOT, SOURCE_TREES), importers)
}

function busTargets(edges: readonly ImportEdge[], from: string): string[] {
  return [...new Set(edges.filter(edge => edge.from === from && ownerOf(MODULE_GRAPH, edge.to).includes(BUS)).map(edge => edge.to))].sort()
}

describe('the board bus binding takes the bus readings through a port its roots pass', () => {
  it('the board bus binding imports no bus-owned file', () => {
    const edges = edgesOf([BINDING])
    expect(edges.map(edge => edge.from)).toContain(BINDING)
    expect((MODULE_OWNS.bus ?? []).filter(file => !ownerOf(MODULE_GRAPH, file).includes(BUS))).toEqual([])
    expect(ownerOf(MODULE_GRAPH, BUS_READINGS)).toContain(BUS)
    expect(busTargets(edges, BINDING)).toEqual([])
  }, MEASURE_TIMEOUT)

  it('the program and the board port, which bind the board bus, each pass it the real bus readings', () => {
    const edges = edgesOf(BINDERS)
    expect(BINDERS.map(binder => ({ binder, readings: busTargets(edges, binder).includes(BUS_READINGS), binding: edges.some(edge => edge.from === binder && edge.to === BINDING) })))
      .toEqual(BINDERS.map(binder => ({ binder, readings: true, binding: true })))
  }, MEASURE_TIMEOUT)
})
