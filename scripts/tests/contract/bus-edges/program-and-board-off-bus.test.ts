import type { ImportEdge } from '../../../contract/module-graph/imports.js'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { MODULE_OWNS } from '../../../contract/factory/module-owns.js'
import { COMPOSITION_ROOTS, MODULE_GRAPH, SOURCE_TREES } from '../../../contract/factory/modules.js'
import { buildImportGraph } from '../../../contract/module-graph/imports.js'
import { ownerOf, sourceFiles } from '../../../contract/module-graph/ownership.js'

const ROOT = path.resolve(import.meta.dirname, '../../../..')
const BUS = 'bus'
const PROGRAM = 'src/program.ts'
const COMMAND_TREE = 'src/command-tree.ts'
const BOARD_ROOT = 'scripts/cli/board-root.ts'
const SURFACE = 'scripts/contract/surface.ts'
const OFF_THE_BUS = [COMMAND_TREE, 'scripts/window/watch-holds.ts', 'scripts/cli/board-page/timer.ts']
const TAKE_THE_TREE = [SURFACE, 'scripts/cli/intake-root.ts', 'scripts/cli/mutate-root.ts']
const CLI_OR_NODE_ROOT = /^scripts\/(?:cli|nodes\/[^/]+)\/[^/]+-root\.ts$/
const TESTS = 'scripts/tests/'
const MEASURE_TIMEOUT = 180_000
const trees: string[] = []

afterEach(() => {
  for (const tree of trees.splice(0))
    rmSync(tree, { recursive: true, force: true })
})

function edgesOf(root: string, sources: readonly string[]): ImportEdge[] {
  const files = sourceFiles(root, sources)
  return buildImportGraph(root, files, files)
}

function isBusOwned(file: string): boolean {
  return ownerOf(MODULE_GRAPH, file).includes(BUS)
}

function isCompositionRoot(file: string): boolean {
  return COMPOSITION_ROOTS.includes(file) || CLI_OR_NODE_ROOT.test(file)
}

function chainsFrom(start: string, edges: readonly ImportEdge[], forbidden: (file: string) => boolean): string[] {
  const importsOf = new Map<string, string[]>()
  for (const { from, to } of edges)
    importsOf.set(from, [...importsOf.get(from) ?? [], to])
  const chains = new Map([[start, start]])
  for (const [file, chain] of chains) {
    if (file !== start && forbidden(file))
      continue
    for (const to of importsOf.get(file) ?? []) {
      if (!chains.has(to))
        chains.set(to, `${chain} -> ${to}`)
    }
  }
  return [...chains].filter(([file]) => file !== start && forbidden(file)).map(([, chain]) => chain).sort()
}

function forbiddenToALibrary(file: string): boolean {
  return isBusOwned(file) || isCompositionRoot(file)
}

function sampleTree(samples: Readonly<Record<string, string>>): string {
  const tree = mkdtempSync(path.join(tmpdir(), 'program-and-board-off-bus-'))
  trees.push(tree)
  for (const [file, text] of Object.entries(samples)) {
    mkdirSync(path.dirname(path.join(tree, file)), { recursive: true })
    writeFileSync(path.join(tree, file), text)
  }
  return tree
}

describe('the program and the board bind the bus at their roots only', () => {
  it('the command tree, watch-holds and the board page timer import no bus-owned file and no composition root', () => {
    expect(OFF_THE_BUS.filter(file => !existsSync(path.join(ROOT, file)))).toEqual([])
    expect((MODULE_OWNS.bus ?? []).filter(file => !isBusOwned(file))).toEqual([])
    const edges = edgesOf(ROOT, SOURCE_TREES)
    expect(OFF_THE_BUS.flatMap(file => chainsFrom(file, edges, forbiddenToALibrary))).toEqual([])
    expect(edges.filter(({ from, to }) => TAKE_THE_TREE.includes(from) && to === PROGRAM)).toEqual([])
    expect(TAKE_THE_TREE.filter(file => !edges.some(({ from, to }) => from === file && to === COMMAND_TREE))).toEqual([])
    expect(chainsFrom(SURFACE, edges, file => file === PROGRAM)).toEqual([])
    const productImportersOf = (file: string): string[] => edges.filter(({ from, to }) => to === file && !from.startsWith(TESTS)).map(({ from }) => from)
    expect(productImportersOf(PROGRAM)).toEqual(['src/cli.ts'])
    expect(productImportersOf(BOARD_ROOT)).toEqual([])
  }, MEASURE_TIMEOUT)

  it('the reader names the chain to a bus-owned file through product code, a type import and a composition root', () => {
    const samples = {
      'scripts/core/db.ts': 'export const BUSY = 1\n',
      'scripts/core/lease.ts': 'export interface Lease { id: number }\n',
      'scripts/cli/a-root.ts': `import { BUSY } from '../core/db.js'\nexport const bound = BUSY\n`,
      'scripts/window/between.ts': `import { BUSY } from '../core/db.js'\nexport const between = BUSY\n`,
      'scripts/window/through.ts': `import { between } from './between.js'\nvoid between\n`,
      'scripts/window/type.ts': `import type { Lease } from '../core/lease.js'\nexport type Held = Lease\n`,
      'scripts/window/root.ts': `import { bound } from '../cli/a-root.js'\nvoid bound\n`,
      'scripts/window/port.ts': `import type { Port } from './shape.js'\nexport const read = (port: Port): number => port.read()\n`,
      'scripts/window/shape.ts': 'export interface Port { read: () => number }\n',
    }
    const edges = edgesOf(sampleTree(samples), ['scripts'])
    expect(['through', 'type', 'root', 'port'].flatMap(name => chainsFrom(`scripts/window/${name}.ts`, edges, forbiddenToALibrary))).toEqual([
      'scripts/window/through.ts -> scripts/window/between.ts -> scripts/core/db.ts',
      'scripts/window/type.ts -> scripts/core/lease.ts',
      'scripts/window/root.ts -> scripts/cli/a-root.ts',
    ])
  })
})
