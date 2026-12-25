import type { ImportEdge } from '../../../contract/module-graph/imports.js'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { MODULE_OWNS } from '../../../contract/factory/module-owns.js'
import { COMPOSITION_MODULE, COMPOSITION_ROOTS, MODULE_GRAPH, SOURCE_TREES } from '../../../contract/factory/modules.js'
import { buildImportGraph } from '../../../contract/module-graph/imports.js'
import { ownerOf, sourceFiles } from '../../../contract/module-graph/ownership.js'

const ROOT = path.resolve(import.meta.dirname, '../../../..')
const BUS = 'bus'
const START_ENTRY = 'scripts/supervisor/start-root.ts'
const START_PROCESS = 'scripts/supervisor/start-process.ts'
const KEEP_ALIVE = 'scripts/supervisor/launchd/install-process.ts'
const MIKO = 'scripts/window/miko.ts'
const ROOTS_THAT_BIND_NO_BUS = [MIKO]
const NODE_OR_CLI_ROOT = /^scripts\/.+-root\.ts$/
const ONEWORD = 'scripts/tests/supervisor/oneword.test.ts'
const TESTS_OF_START = [
  'scripts/tests/bus/launchd-install.test.ts',
  'scripts/tests/supervisor/factory-starts-through-miko.test.ts',
  ONEWORD,
  'scripts/tests/supervisor/shardscope.test.ts',
  'tests/factory-start.test.ts',
  'tests/package-factory.test.ts',
]
const MERGE_BENCH = 'scripts/tests/bus/merge-bench.ts'
const TREES_WITH_TESTS = [...SOURCE_TREES, 'tests']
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

function isCompositionRoot(file: string): boolean {
  return (COMPOSITION_ROOTS.includes(file) || NODE_OR_CLI_ROOT.test(file)) && !ROOTS_THAT_BIND_NO_BUS.includes(file)
}

function isForbidden(file: string): boolean {
  return ownerOf(MODULE_GRAPH, file).includes(BUS) || isCompositionRoot(file)
}

function importsOf(edges: readonly ImportEdge[]): Map<string, string[]> {
  const imports = new Map<string, string[]>()
  for (const { from, to } of edges)
    imports.set(from, [...imports.get(from) ?? [], to])
  return imports
}

function directlyForbidden(edges: readonly ImportEdge[], files: readonly string[]): string[] {
  return edges.filter(({ from, to }) => files.includes(from) && isForbidden(to)).map(({ from, to }) => `${from} -> ${to}`).sort()
}

function chainsFrom(start: string, edges: readonly ImportEdge[]): string[] {
  const imports = importsOf(edges)
  const chains = new Map([[start, start]])
  for (const [file, chain] of chains) {
    if (file !== start && isForbidden(file))
      continue
    for (const to of imports.get(file) ?? []) {
      if (!chains.has(to))
        chains.set(to, `${chain} -> ${to}`)
    }
  }
  return [...chains].filter(([file]) => file !== start && isForbidden(file)).map(([, chain]) => chain).sort()
}

function sampleTree(samples: Readonly<Record<string, string>>): string {
  const tree = mkdtempSync(path.join(tmpdir(), 'supervisor-start-off-roots-'))
  trees.push(tree)
  for (const [file, text] of Object.entries(samples)) {
    mkdirSync(path.dirname(path.join(tree, file)), { recursive: true })
    writeFileSync(path.join(tree, file), text)
  }
  return tree
}

describe('the start of the factory takes the bus from its entry', () => {
  it('the start process and the tests of start import no bus-owned file and no composition root', () => {
    const measured = [START_PROCESS, ...TESTS_OF_START]
    expect(measured.filter(file => !existsSync(path.join(ROOT, file)))).toEqual([])
    expect((MODULE_OWNS.bus ?? []).filter(file => !ownerOf(MODULE_GRAPH, file).includes(BUS))).toEqual([])
    expect([START_ENTRY, 'scripts/supervisor/launchd/install-root.ts', COMPOSITION_MODULE].filter(file => !isForbidden(file))).toEqual([])
    const edges = edgesOf(ROOT, TREES_WITH_TESTS)
    expect(directlyForbidden(edges, measured)).toEqual([])
    expect(edges.filter(({ to }) => to === START_ENTRY).map(({ from }) => from)).toEqual([])
  }, MEASURE_TIMEOUT)

  it('no chain of imports leads from the start process or a test of start to the bus, but the one the merge bench of oneword holds', () => {
    const edges = edgesOf(ROOT, TREES_WITH_TESTS)
    const chained = [START_PROCESS, KEEP_ALIVE, ...ROOTS_THAT_BIND_NO_BUS, ...TESTS_OF_START.filter(file => file !== ONEWORD)]
    expect(chained.flatMap(file => chainsFrom(file, edges))).toEqual([])
    expect(chainsFrom(ONEWORD, edges.filter(({ from }) => from !== MERGE_BENCH))).toEqual([])
  }, MEASURE_TIMEOUT)

  it('the reader names a bus-owned file, the start entry and a composition root, directly and through a library', () => {
    const samples = {
      'scripts/core/db.ts': 'export const BUSY = 1\n',
      [COMPOSITION_MODULE]: 'export const WIRED = 1\n',
      [START_ENTRY]: `import { WIRED } from './composition.js'\nexport const STARTED = WIRED\n`,
      [KEEP_ALIVE]: 'export const KEPT = 1\n',
      'scripts/supervisor/between.ts': `import { BUSY } from '../core/db.js'\nexport const between = BUSY\n`,
      'scripts/supervisor/through.ts': `import { between } from './between.js'\nvoid between\n`,
      'scripts/supervisor/entry.ts': `import { STARTED } from './start-root.js'\nvoid STARTED\n`,
      'scripts/supervisor/root.ts': `import { WIRED } from './composition.js'\nvoid WIRED\n`,
      'scripts/supervisor/free.ts': `import { KEPT } from './launchd/install-process.js'\nvoid KEPT\n`,
    }
    const edges = edgesOf(sampleTree(samples), ['scripts'])
    const files = ['entry', 'free', 'root', 'through'].map(name => `scripts/supervisor/${name}.ts`)
    expect(directlyForbidden(edges, files)).toEqual(['scripts/supervisor/entry.ts -> scripts/supervisor/start-root.ts', 'scripts/supervisor/root.ts -> scripts/supervisor/composition.ts'])
    expect(files.flatMap(file => chainsFrom(file, edges))).toEqual([
      'scripts/supervisor/entry.ts -> scripts/supervisor/start-root.ts',
      'scripts/supervisor/root.ts -> scripts/supervisor/composition.ts',
      'scripts/supervisor/through.ts -> scripts/supervisor/between.ts -> scripts/core/db.ts',
    ])
  })
})
