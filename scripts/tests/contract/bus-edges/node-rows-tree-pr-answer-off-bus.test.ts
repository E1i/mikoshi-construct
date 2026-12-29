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
const NODE_ROWS = 'scripts/nodes/node-rows.ts'
const FACTORY_NODES = 'scripts/contract/factory/nodes.ts'
const TREE_PR = 'scripts/nodes/launch/tree-pr-process.ts'
const ANSWER = 'scripts/owner/answer-process.ts'
const TREE_PR_ENTRY = 'scripts/nodes/launch/tree-pr-cli.ts'
const MCP_ROOT = 'scripts/supervisor/mcp-root.ts'
const ANSWER_ENTRY = 'scripts/owner/answer.ts'
const BOARD_SERVER_ROOT = 'scripts/cli/board-server-root.ts'
const OFF_THE_BUS = [NODE_ROWS, FACTORY_NODES, TREE_PR, ANSWER]
const NODE_ROOTS = ['answer', 'close', 'launch', 'merge', 'review', 'update', 'witness'].map(node => `scripts/nodes/${node}/${node}-root.ts`)
const CLI_OR_NODE_ROOT = /^scripts\/(?:cli|nodes\/[^/]+)\/[^/]+-root\.ts$/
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
  return COMPOSITION_ROOTS.includes(file) || CLI_OR_NODE_ROOT.test(file) || file === TREE_PR_ENTRY
}

function forbiddenToALibrary(file: string): boolean {
  return isBusOwned(file) || isCompositionRoot(file)
}

function chainsFrom(start: string, edges: readonly ImportEdge[]): string[] {
  const importsOf = new Map<string, string[]>()
  for (const { from, to } of edges)
    importsOf.set(from, [...importsOf.get(from) ?? [], to])
  const chains = new Map([[start, start]])
  for (const [file, chain] of chains) {
    if (file !== start && forbiddenToALibrary(file))
      continue
    for (const to of importsOf.get(file) ?? []) {
      if (!chains.has(to))
        chains.set(to, `${chain} -> ${to}`)
    }
  }
  return [...chains].filter(([file]) => file !== start && forbiddenToALibrary(file)).map(([, chain]) => chain).sort()
}

function sampleTree(samples: Readonly<Record<string, string>>): string {
  const tree = mkdtempSync(path.join(tmpdir(), 'node-rows-tree-pr-answer-'))
  trees.push(tree)
  for (const [file, text] of Object.entries(samples)) {
    mkdirSync(path.dirname(path.join(tree, file)), { recursive: true })
    writeFileSync(path.join(tree, file), text)
  }
  return tree
}

describe('the node rows, the tree-pr process and the owner answer process stand off the bus', () => {
  it('the node rows, the tree-pr process and the owner answer process import no bus-owned file and no composition root', () => {
    expect(OFF_THE_BUS.filter(file => !existsSync(path.join(ROOT, file)))).toEqual([])
    expect((MODULE_OWNS.bus ?? []).filter(file => !isBusOwned(file))).toEqual([])
    const edges = edgesOf(ROOT, SOURCE_TREES)
    expect(OFF_THE_BUS.flatMap(file => chainsFrom(file, edges))).toEqual([])
  }, MEASURE_TIMEOUT)

  it('the factory contract and the seven node roots take the node rows from the one module, and the entries take their process', () => {
    const edges = edgesOf(ROOT, SOURCE_TREES)
    const importersOf = (file: string): string[] => edges.filter(({ from, to }) => to === file && !from.startsWith('scripts/tests/')).map(({ from }) => from).sort()
    expect(importersOf(NODE_ROWS)).toEqual([FACTORY_NODES, ...NODE_ROOTS].sort())
    expect(importersOf(TREE_PR)).toEqual([TREE_PR_ENTRY, MCP_ROOT])
    expect(importersOf(ANSWER)).toEqual([BOARD_SERVER_ROOT, ANSWER_ENTRY])
  }, MEASURE_TIMEOUT)

  it('the reader names the chain to a bus-owned file and to each kind of root', () => {
    const samples = {
      'scripts/core/db.ts': 'export const BUSY = 1\n',
      'scripts/nodes/x/x-root.ts': 'export const ROW = 1\n',
      'scripts/nodes/launch/tree-pr-cli.ts': 'export const RUN = 1\n',
      'scripts/owner/between.ts': `import { BUSY } from '../core/db.js'\nexport const between = BUSY\n`,
      'scripts/owner/through.ts': `import { between } from './between.js'\nvoid between\n`,
      'scripts/owner/row.ts': `import { ROW } from '../nodes/x/x-root.js'\nvoid ROW\n`,
      'scripts/owner/entry.ts': `import { RUN } from '../nodes/launch/tree-pr-cli.js'\nvoid RUN\n`,
      'scripts/owner/free.ts': 'export const free = 1\n',
    }
    const edges = edgesOf(sampleTree(samples), ['scripts'])
    expect(['through', 'row', 'entry', 'free'].flatMap(name => chainsFrom(`scripts/owner/${name}.ts`, edges))).toEqual([
      'scripts/owner/through.ts -> scripts/owner/between.ts -> scripts/core/db.ts',
      'scripts/owner/row.ts -> scripts/nodes/x/x-root.ts',
      'scripts/owner/entry.ts -> scripts/nodes/launch/tree-pr-cli.ts',
    ])
  })
})
