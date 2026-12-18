import type { ImportEdge } from '../../../contract/module-graph/imports.js'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { MODULE_OWNS } from '../../../contract/factory/module-owns.js'
import { BUS_PORTS, COMPOSITION_IMPORTS, COMPOSITION_MODULE, COMPOSITION_ROOTS, MODULE_GRAPH, SOURCE_TREES } from '../../../contract/factory/modules.js'
import { buildImportGraph } from '../../../contract/module-graph/imports.js'
import { ownerOf, sourceFiles } from '../../../contract/module-graph/ownership.js'

const ROOT = path.resolve(import.meta.dirname, '../../../..')
const BUS = 'bus'
const BENCH = 'scripts/cli/board-page/bench.ts'
const TIMER = 'scripts/cli/board-page/timer.ts'
const BOARD_ROOT = 'scripts/cli/board-root.ts'
const INTAKE_ROOT = 'scripts/cli/intake-root.ts'
const MUTATE_ROOT = 'scripts/cli/mutate-root.ts'
const BOARD_PORT = 'scripts/cli/board-page/board-bus.ts'
const INTAKE_PORT = 'scripts/intake/intake-ports.ts'
const HOLDERS = [BENCH, TIMER, BOARD_ROOT, INTAKE_ROOT, MUTATE_ROOT]
const OWNER_SHELL_PORT = 'scripts/owner/shell-bus.ts'
const PORTS = [BOARD_PORT, INTAKE_PORT, OWNER_SHELL_PORT]
const CLI_OR_NODE_ROOT = /^scripts\/(?:cli|nodes\/[^/]+)\/[^/]+-root\.ts$/
const MEASURE_TIMEOUT = 180_000
const trees: string[] = []

afterEach(() => {
  for (const tree of trees.splice(0))
    rmSync(tree, { recursive: true, force: true })
})

function isCompositionRoot(file: string): boolean {
  return file === COMPOSITION_MODULE || CLI_OR_NODE_ROOT.test(file)
}

function edgesOf(root: string, trees: readonly string[], importers: readonly string[]): ImportEdge[] {
  return buildImportGraph(root, sourceFiles(root, trees), importers)
}

function named(edges: readonly ImportEdge[]): string[] {
  return edges.map(({ from, to }) => `${from} -> ${to}`).sort()
}

function rootEdges(edges: readonly ImportEdge[]): string[] {
  return named(edges.filter(({ to }) => isCompositionRoot(to)))
}

function busImporters(edges: readonly ImportEdge[]): string[] {
  return [...new Set(edges.filter(({ to }) => ownerOf(MODULE_GRAPH, to).includes(BUS)).map(({ from }) => from))].sort()
}

function undeclaredBusEdges(edges: readonly ImportEdge[], ports: readonly string[]): string[] {
  return named(edges.filter(({ from, to }) => !ports.includes(from) && ownerOf(MODULE_GRAPH, to).includes(BUS)))
}

function sampleTree(samples: Readonly<Record<string, string>>): string {
  const tree = mkdtempSync(path.join(tmpdir(), 'rest-off-roots-board-intake-'))
  trees.push(tree)
  for (const [file, text] of Object.entries(samples)) {
    mkdirSync(path.dirname(path.join(tree, file)), { recursive: true })
    writeFileSync(path.join(tree, file), text)
  }
  return tree
}

describe('the board and intake roots take the bus from declared ports, not from another root', () => {
  it('the board and intake roots import no composition root', () => {
    const edges = edgesOf(ROOT, SOURCE_TREES, [...HOLDERS, ...PORTS])
    expect(rootEdges(edges)).toEqual([])
    expect([...HOLDERS, ...PORTS].filter(file => !existsSync(path.join(ROOT, file)))).toEqual([])
    expect(new Set(edges.map(edge => edge.from))).toEqual(new Set([...HOLDERS, ...PORTS]))
    expect((MODULE_OWNS.bus ?? []).filter(file => !ownerOf(MODULE_GRAPH, file).includes(BUS))).toEqual([])
    expect(undeclaredBusEdges(edges.filter(({ from }) => PORTS.includes(from)), BUS_PORTS)).toEqual([])
  }, MEASURE_TIMEOUT)

  it('the declared ports are the board, intake and owner shell bindings, each reaches the bus and none is a composition root', () => {
    expect([...BUS_PORTS].sort()).toEqual([...PORTS].sort())
    expect(busImporters(edgesOf(ROOT, SOURCE_TREES, PORTS))).toEqual([...PORTS].sort())
    expect(BUS_PORTS.filter(file => isCompositionRoot(file) || COMPOSITION_ROOTS.includes(file))).toEqual([])
  }, MEASURE_TIMEOUT)

  it('the composition module admits neither the board root, the intake root nor a port', () => {
    const admitted = COMPOSITION_IMPORTS[COMPOSITION_MODULE]!
    expect([...HOLDERS, ...PORTS].filter(file => admitted.includes(file))).toEqual([])
  })

  it('the reader names a type import and a value import of a root, and a bus import of an undeclared file only', () => {
    const samples = {
      'scripts/core/db.ts': 'export const BUSY = 1\n',
      'scripts/supervisor/composition.ts': 'export const WIRED = 1\n',
      'scripts/cli/a-root.ts': 'export interface Port { open: string }\n',
      'scripts/nodes/x/x-root.ts': 'export const X = 1\n',
      'scripts/cli/port.ts': `import { BUSY } from '../core/db.js'\nexport const port = BUSY\n`,
      'scripts/cli/stray.ts': `import { BUSY } from '../core/db.js'\nvoid BUSY\n`,
      'scripts/cli/type.ts': `import type { Port } from './a-root.js'\nexport type Held = Port\n`,
      'scripts/cli/value.ts': `import { X } from '../nodes/x/x-root.js'\nimport { WIRED } from '../supervisor/composition.js'\nvoid [X, WIRED]\n`,
      'scripts/cli/accepted.ts': `import { port } from './port.js'\nvoid port\n`,
    }
    const edges = edgesOf(sampleTree(samples), ['scripts'], ['accepted', 'port', 'stray', 'type', 'value'].map(name => `scripts/cli/${name}.ts`))
    expect(rootEdges(edges)).toEqual([
      'scripts/cli/type.ts -> scripts/cli/a-root.ts',
      'scripts/cli/value.ts -> scripts/nodes/x/x-root.ts',
      'scripts/cli/value.ts -> scripts/supervisor/composition.ts',
    ])
    expect(undeclaredBusEdges(edges, ['scripts/cli/port.ts'])).toEqual(['scripts/cli/stray.ts -> scripts/core/db.ts'])
  })
})
