import type { ImportEdge } from '../../../contract/module-graph/imports.js'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { BUS_PORTS, COMPOSITION_IMPORTS, COMPOSITION_MODULE, MODULE_GRAPH, SOURCE_TREES } from '../../../contract/factory/modules.js'
import { buildImportGraph } from '../../../contract/module-graph/imports.js'
import { ownerOf, sourceFiles } from '../../../contract/module-graph/ownership.js'

const ROOT = path.resolve(import.meta.dirname, '../../../..')
const BUS = 'bus'
const INBOX = 'scripts/owner/inbox.ts'
const ANSWER = 'scripts/owner/answer.ts'
const REDUCER = 'scripts/core/reducer.ts'
const DECISIONS_ADD_ROOT = 'scripts/cli/decisions-add-root.ts'
const DECISIONS_DROP_ROOT = 'scripts/cli/decisions-drop-root.ts'
const SHELL_BUS = 'scripts/owner/shell-bus.ts'
const INBOX_ROOT = 'scripts/owner/inbox-root.ts'
const REDUCE_ROOT = 'scripts/supervisor/reduce-root.ts'
const HOLDERS = [INBOX, ANSWER, REDUCER, SHELL_BUS]
const CREATED_ROOTS = [INBOX_ROOT, REDUCE_ROOT]
const CLI_OR_NODE_ROOT = /^scripts\/(?:cli|nodes\/[^/]+)\/[^/]+-root\.ts$/
const MEASURE_TIMEOUT = 180_000

function isCompositionRoot(file: string): boolean {
  return file === COMPOSITION_MODULE || CLI_OR_NODE_ROOT.test(file) || CREATED_ROOTS.includes(file)
}

function edgesOf(importers: readonly string[]): ImportEdge[] {
  return buildImportGraph(ROOT, sourceFiles(ROOT, SOURCE_TREES), importers)
}

function named(edges: readonly ImportEdge[]): string[] {
  return edges.map(({ from, to }) => `${from} -> ${to}`).sort()
}

function rootEdges(edges: readonly ImportEdge[]): string[] {
  return named(edges.filter(({ to }) => isCompositionRoot(to)))
}

describe('the owner inbox, the answer and the reducer take the bus from a root that nothing imports', () => {
  it('the owner and reducer modules import no composition root', () => {
    const edges = edgesOf(HOLDERS)
    expect([...HOLDERS, ...CREATED_ROOTS].filter(file => !existsSync(path.join(ROOT, file)))).toEqual([])
    expect(new Set(edges.map(({ from }) => from))).toEqual(new Set(HOLDERS))
    expect(rootEdges(edges)).toEqual([])
    const admitted = COMPOSITION_IMPORTS[COMPOSITION_MODULE]!
    expect(CREATED_ROOTS.filter(root => !admitted.includes(root))).toEqual([])
    expect(HOLDERS.filter(file => admitted.includes(file))).toEqual([])
  }, MEASURE_TIMEOUT)

  it('nothing imports the inbox root or the reduce root, and each takes the bus from the composition module', () => {
    const all = sourceFiles(ROOT, SOURCE_TREES)
    expect(named(buildImportGraph(ROOT, all, all).filter(({ to }) => CREATED_ROOTS.includes(to)))).toEqual([])
    expect(named(edgesOf(CREATED_ROOTS).filter(({ to }) => to === COMPOSITION_MODULE))).toEqual(CREATED_ROOTS.map(root => `${root} -> ${COMPOSITION_MODULE}`).sort())
  }, MEASURE_TIMEOUT)

  it('the answer and the decisions shell open the bus only through the declared owner shell port', () => {
    const edges = edgesOf([INBOX, ANSWER, DECISIONS_ADD_ROOT, DECISIONS_DROP_ROOT, SHELL_BUS])
    expect(BUS_PORTS).toContain(SHELL_BUS)
    expect(named(edges.filter(({ to }) => ownerOf(MODULE_GRAPH, to).includes(BUS)))).toEqual([`${SHELL_BUS} -> scripts/core/bus-adapter.ts`])
    expect(named(edges.filter(({ to }) => to === SHELL_BUS))).toEqual([DECISIONS_ADD_ROOT, DECISIONS_DROP_ROOT, ANSWER].map(file => `${file} -> ${SHELL_BUS}`).sort())
  }, MEASURE_TIMEOUT)

  it('pnpm bus:inbox and pnpm bus:reduce start the roots', () => {
    const { scripts } = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')) as { scripts: Record<string, string> }
    expect(scripts['bus:inbox']!.endsWith(` ${INBOX_ROOT}`)).toBe(true)
    expect(scripts['bus:reduce']!.endsWith(` ${REDUCE_ROOT}`)).toBe(true)
  })
})
