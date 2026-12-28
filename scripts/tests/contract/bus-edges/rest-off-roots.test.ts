import type { ImportEdge } from '../../../contract/module-graph/imports.js'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { COMPOSITION_IMPORTS, COMPOSITION_MODULE, MODULE_GRAPH, SOURCE_TREES } from '../../../contract/factory/modules.js'
import { buildImportGraph } from '../../../contract/module-graph/imports.js'
import { ownerOf, sourceFiles } from '../../../contract/module-graph/ownership.js'

const ROOT = path.resolve(import.meta.dirname, '../../../..')
const BUS = 'bus'
const BACKFILL = 'scripts/intake/witness-fields-backfill.ts'
const BACKFILL_ROOT = 'scripts/intake/witness-fields-backfill-root.ts'
const BOARD_ROOT = 'scripts/cli/board-root.ts'
const INTAKE_ROOT = 'scripts/cli/intake-root.ts'
const DECISIONS_ADD_ROOT = 'scripts/cli/decisions-add-root.ts'
const CLOSED_EDGES: readonly (readonly [from: string, to: string])[] = [
  ['scripts/cli/board-page/bench.ts', BOARD_ROOT],
  ['scripts/cli/board-page/timer.ts', BOARD_ROOT],
  [BOARD_ROOT, COMPOSITION_MODULE],
  [INTAKE_ROOT, COMPOSITION_MODULE],
  ['scripts/cli/mutate-root.ts', INTAKE_ROOT],
  ['scripts/cli/slot.ts', COMPOSITION_MODULE],
  ['scripts/core/reducer.ts', COMPOSITION_MODULE],
  ['scripts/core/session/report.ts', COMPOSITION_MODULE],
  [BACKFILL, COMPOSITION_MODULE],
  ['scripts/owner/answer.ts', DECISIONS_ADD_ROOT],
  ['scripts/owner/inbox.ts', COMPOSITION_MODULE],
]
const HOLDERS = CLOSED_EDGES.map(([from]) => from)
const CLI_OR_NODE_ROOT = /^scripts\/(?:cli|nodes\/[^/]+)\/[^/]+-root\.ts$/
const ENTRY_BLOCK = /process\.argv\[1\]/
const MEASURE_TIMEOUT = 180_000

function isCompositionRoot(file: string): boolean {
  return file === COMPOSITION_MODULE || CLI_OR_NODE_ROOT.test(file) || file === BACKFILL_ROOT
}

function edgesOf(importers: readonly string[]): ImportEdge[] {
  return buildImportGraph(ROOT, sourceFiles(ROOT, SOURCE_TREES), importers)
}

function named(edges: readonly ImportEdge[]): string[] {
  return edges.map(({ from, to }) => `${from} -> ${to}`).sort()
}

function textOf(file: string): string {
  return readFileSync(path.join(ROOT, file), 'utf8')
}

describe('only composition roots import the bus core, and nothing imports a composition root', () => {
  it('the remaining product modules and roots import no composition root', () => {
    const edges = edgesOf(HOLDERS)
    expect(new Set(HOLDERS).size).toBe(11)
    expect([...HOLDERS, BACKFILL_ROOT, DECISIONS_ADD_ROOT].filter(file => !existsSync(path.join(ROOT, file)))).toEqual([])
    expect(new Set(edges.map(({ from }) => from))).toEqual(new Set(HOLDERS))
    expect(CLOSED_EDGES.filter(([, to]) => !isCompositionRoot(to))).toEqual([])
    expect(named(edges.filter(({ to }) => isCompositionRoot(to)))).toEqual([])
  }, MEASURE_TIMEOUT)

  it('the backfill library imports no bus-owned file, holds no entry block and is not admitted into the composition module', () => {
    expect(named(edgesOf([BACKFILL]).filter(({ to }) => ownerOf(MODULE_GRAPH, to).includes(BUS)))).toEqual([])
    expect(ENTRY_BLOCK.test(textOf(BACKFILL))).toBe(false)
    expect(COMPOSITION_IMPORTS[COMPOSITION_MODULE]).not.toContain(BACKFILL)
  }, MEASURE_TIMEOUT)

  it('nothing imports the backfill root, and pnpm bus:witness-backfill starts it over the composition module', () => {
    const all = sourceFiles(ROOT, SOURCE_TREES)
    const { scripts } = JSON.parse(textOf('package.json')) as { scripts: Record<string, string> }
    expect(named(buildImportGraph(ROOT, all, all).filter(({ to }) => to === BACKFILL_ROOT))).toEqual([])
    expect(named(edgesOf([BACKFILL_ROOT]).filter(({ to }) => to === COMPOSITION_MODULE))).toEqual([`${BACKFILL_ROOT} -> ${COMPOSITION_MODULE}`])
    expect(COMPOSITION_IMPORTS[COMPOSITION_MODULE]).toContain(BACKFILL_ROOT)
    expect(scripts['bus:witness-backfill']!.endsWith(` ${BACKFILL_ROOT}`)).toBe(true)
    expect(ENTRY_BLOCK.test(textOf(BACKFILL_ROOT))).toBe(true)
  }, MEASURE_TIMEOUT)
})
