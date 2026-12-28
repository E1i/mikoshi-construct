import type { ImportEdge } from '../../../contract/module-graph/imports.js'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { COMPOSITION_IMPORTS, COMPOSITION_MODULE, SOURCE_TREES } from '../../../contract/factory/modules.js'
import { buildImportGraph } from '../../../contract/module-graph/imports.js'
import { sourceFiles } from '../../../contract/module-graph/ownership.js'

const ROOT = path.resolve(import.meta.dirname, '../../../..')
const SLOT = 'scripts/cli/slot.ts'
const REPORT = 'scripts/core/session/report.ts'
const HANDOFF_CHECK = 'scripts/window/handoff-check.ts'
const LIBRARIES = [SLOT, REPORT, HANDOFF_CHECK]
const ROOT_OF_COMMAND: Readonly<Record<string, string>> = {
  'bus:slot': 'scripts/supervisor/slot-root.ts',
  'bus:report': 'scripts/supervisor/report-root.ts',
  'handoff:check': 'scripts/window/handoff-check-root.ts',
}
const ROOTS = Object.values(ROOT_OF_COMMAND)
const CLI_ROOT = /^scripts\/cli\/[^/]+-root\.ts$/
const CLI_OR_NODE_ROOT = /^scripts\/(?:cli|nodes\/[^/]+)\/[^/]+-root\.ts$/
const ENTRY_BLOCK = /process\.argv\[1\]/
const MEASURE_TIMEOUT = 180_000

function isCompositionRoot(file: string): boolean {
  return file === COMPOSITION_MODULE || CLI_OR_NODE_ROOT.test(file) || ROOTS.includes(file)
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

describe('bus:slot, bus:report and handoff:check take the bus from a root that nothing imports', () => {
  it('the slot, report and handoff check entries import no composition root', () => {
    const edges = edgesOf(LIBRARIES)
    expect([...LIBRARIES, ...ROOTS].filter(file => !existsSync(path.join(ROOT, file)))).toEqual([])
    expect(new Set(edges.map(({ from }) => from))).toEqual(new Set(LIBRARIES))
    expect(named(edges.filter(({ to }) => isCompositionRoot(to)))).toEqual([])
    expect(LIBRARIES.filter(file => ENTRY_BLOCK.test(textOf(file)))).toEqual([])
    const admitted = COMPOSITION_IMPORTS[COMPOSITION_MODULE]!
    expect(ROOTS.filter(root => !admitted.includes(root))).toEqual([])
    expect(LIBRARIES.filter(file => admitted.includes(file))).toEqual([])
  }, MEASURE_TIMEOUT)

  it('nothing imports the three roots, and each takes the bus from the composition module', () => {
    const all = sourceFiles(ROOT, SOURCE_TREES)
    expect(named(buildImportGraph(ROOT, all, all).filter(({ to }) => ROOTS.includes(to)))).toEqual([])
    expect(named(edgesOf(ROOTS).filter(({ to }) => to === COMPOSITION_MODULE))).toEqual(ROOTS.map(root => `${root} -> ${COMPOSITION_MODULE}`).sort())
  }, MEASURE_TIMEOUT)

  it('no cli root imports the composition module', () => {
    const cliRoots = sourceFiles(ROOT, SOURCE_TREES).filter(file => CLI_ROOT.test(file))
    expect(cliRoots.length).toBeGreaterThan(0)
    expect(named(edgesOf(cliRoots).filter(({ to }) => to === COMPOSITION_MODULE))).toEqual([])
  }, MEASURE_TIMEOUT)

  it('pnpm bus:slot, bus:report and handoff:check start the roots', () => {
    const { scripts } = JSON.parse(textOf('package.json')) as { scripts: Record<string, string> }
    for (const [command, root] of Object.entries(ROOT_OF_COMMAND)) {
      expect(scripts[command]!.endsWith(` ${root}`), command).toBe(true)
      expect(ENTRY_BLOCK.test(textOf(root)), root).toBe(true)
    }
  })
})
