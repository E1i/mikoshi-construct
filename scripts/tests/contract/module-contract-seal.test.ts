import type { Graph } from '../../ci/layers.js'
import type { GateWidth, Selection } from '../../ci/prepush.js'
import type { ModuleGraphSpec } from '../../contract/factory/modules.js'
import type { ImportEdge } from '../../contract/module-graph/imports.js'
import type { ModuleDeclaration } from '../../core/layout/declarations.js'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { expect, it } from 'vitest'
import { NO_BASE, repositoryTests, SEAL_TESTS } from '../../ci/layers.js'
import { GATE_WIDTHS, gateSelection, skippedLines } from '../../ci/prepush.js'
import { EVERYTHING } from '../../ci/repository-paths.js'
import { budgetOf } from '../../ci/select.js'
import { matchesGlob, MODULE_GRAPH } from '../../contract/factory/modules.js'
import { boundaryReport, graphModules } from '../../contract/module-graph/boundary.js'
import { ownerOf } from '../../contract/module-graph/ownership.js'
import { repositoryRoot } from '../../core/layout/built-entry.js'
import { readDeclarations } from '../../core/layout/declarations.js'

const REPO_ROOT = repositoryRoot(import.meta.dirname, '../../..')
const SELF = 'scripts/tests/contract/module-contract-seal.test.ts'
const REPO_RUN_TIMEOUT = 180_000

type IdleEntries = Readonly<Record<string, number>>
type DeclaredContract = Pick<ModuleDeclaration, 'module' | 'contract'>

const ENTRIES_NOBODY_IMPORTS: IdleEntries = { bus: 4, intake: 5, ports: 1, quality: 30, session: 2 }

function importedFromOutside(spec: ModuleGraphSpec, graph: readonly ImportEdge[]): Map<string, string[]> {
  const imported = new Map<string, Set<string>>()
  for (const { from, to } of graph) {
    const [importer, holder] = [ownerOf(spec, from)[0], ownerOf(spec, to)[0]]
    if (holder !== undefined && importer !== holder)
      imported.set(holder, (imported.get(holder) ?? new Set()).add(to))
  }
  return new Map([...imported].map(([module, files]) => [module, [...files].sort()]))
}

function names(entry: string, file: string): boolean {
  return matchesGlob(entry.endsWith('/') ? `${entry}**` : entry, file)
}

function idleFinding(module: string, idle: readonly string[], counted: number | undefined): string[] {
  if (idle.length === 0)
    return counted === undefined ? [] : [`${module}: every entry of its contract is imported from outside, remove its row ${counted}`]
  if (counted === undefined || idle.length > counted)
    return [`${module}: ${idle.length} entries of its contract are imported by no file outside it, ${counted ?? 0} counted: ${idle.join(', ')}`]
  return idle.length < counted ? [`${module}: ${idle.length} entries of its contract are imported by no file outside it, lower its row ${counted}`] : []
}

function contractFindings(spec: ModuleGraphSpec, declared: readonly DeclaredContract[], graph: readonly ImportEdge[], counted: IdleEntries): string[] {
  const judged = graphModules(spec)
  const imported = importedFromOutside(spec, graph)
  const ofModules = judged.flatMap((module) => {
    const files = imported.get(module) ?? []
    const contract = declared.find(declaration => declaration.module === module)?.contract
    if (contract === undefined)
      return [`${module}: its declaration has no contract, files outside it import: ${files.join(', ')}`]
    return idleFinding(module, contract.filter(entry => !files.some(file => names(entry, file))), counted[module])
  })
  return [...ofModules, ...Object.keys(counted).filter(module => !judged.includes(module)).map(module => `${module}: is counted and is no module of the graph`)]
}

it('every module declares its contract, and every entry of it is imported from outside or counted in the table', { timeout: REPO_RUN_TIMEOUT }, () => {
  const { graph } = boundaryReport(REPO_ROOT)

  expect(graph.length).toBeGreaterThan(0)
  expect(contractFindings(MODULE_GRAPH, readDeclarations(REPO_ROOT).modules, graph, ENTRIES_NOBODY_IMPORTS)).toEqual([])
})

const MADE_SPEC: ModuleGraphSpec = {
  modules: {
    alpha: { owns: ['scripts/alpha/**'], contract: [], may_use: [], status: 'decided' },
    beta: { owns: ['scripts/beta/**'], contract: [], may_use: [], status: 'undecided' },
    gen: { owns: ['scripts/gen/**'], contract: [], may_use: [], status: 'tool' },
  },
  composition_roots: ['scripts/main.ts'],
  composition_imports: {},
  exclusions: { tests: [], fixtures: [], templates: [], generated: [], tooling: [] },
}

function edge(from: string, to: string): ImportEdge {
  return { from, to, kinds: ['import'] }
}

const MADE_GRAPH = [
  edge('scripts/main.ts', 'scripts/alpha/index.ts'),
  edge('scripts/alpha/index.ts', 'scripts/alpha/inner.ts'),
  edge('scripts/alpha/index.ts', 'scripts/beta/parts/one.ts'),
]
const BETA: DeclaredContract = { module: 'beta', contract: ['scripts/beta/parts/'] }

function madeFindings(contract: readonly string[] | undefined, counted: IdleEntries = {}): string[] {
  return contractFindings(MADE_SPEC, [{ module: 'alpha', ...(contract === undefined ? {} : { contract }) }, BETA, { module: 'gen' }], MADE_GRAPH, counted)
}

it('a module with no contract, an entry nobody imports and a stale number are each named in the finding', () => {
  const lawful = ['scripts/alpha/index.ts']
  const withIdle = [...lawful, 'scripts/alpha/inner.ts']
  const idle = 'imported by no file outside it'

  expect(madeFindings(lawful)).toEqual([])
  expect(madeFindings(withIdle, { alpha: 1 })).toEqual([])
  expect(madeFindings(undefined)).toEqual(['alpha: its declaration has no contract, files outside it import: scripts/alpha/index.ts'])
  expect(madeFindings(withIdle)).toEqual([`alpha: 1 entries of its contract are ${idle}, 0 counted: scripts/alpha/inner.ts`])
  expect(madeFindings([...withIdle, 'scripts/alpha/gone.ts'], { alpha: 1 })).toEqual([`alpha: 2 entries of its contract are ${idle}, 1 counted: scripts/alpha/inner.ts, scripts/alpha/gone.ts`])
  expect(madeFindings(withIdle, { alpha: 2 })).toEqual([`alpha: 1 entries of its contract are ${idle}, lower its row 2`])
  expect(madeFindings(lawful, { alpha: 1 })).toEqual(['alpha: every entry of its contract is imported from outside, remove its row 1'])
  expect(madeFindings(lawful, { alpha: 0 })).toEqual(['alpha: every entry of its contract is imported from outside, remove its row 0'])
  expect(madeFindings(lawful, { gen: 1 })).toEqual(['gen: is counted and is no module of the graph'])
})

it('the gate holds this test as a seal', () => {
  const changed = 'src/version.ts'
  const graph: Graph = new Map([[changed, []], [SELF, []]])
  const textOf = (file: string): string => readFileSync(path.join(REPO_ROOT, file), 'utf8')
  const card = { reading: { layers: [], paths: [], tests: [] }, witnesses: [], touches: [], size: 'XS' }
  const selected = (seconds: number, width: GateWidth): Selection =>
    gateSelection([changed], graph, card, textOf, { files: {}, folders: {} }, { failing: [], slow: [SELF], weights: () => ({ [SELF]: seconds }) }, NO_BASE, width)
  const overBudget = budgetOf(card.size) + 1

  expect(SEAL_TESTS).not.toContain(SELF)
  expect(repositoryTests(graph, textOf)).toEqual(new Map([[SELF, [EVERYTHING]]]))
  for (const width of GATE_WIDTHS)
    expect(selected(budgetOf(card.size), width).run.tests, width).toContain(SELF)
  expect(selected(overBudget, 'closure').run.tests).toContain(SELF)
  for (const width of ['narrow', 'tier'] as const) {
    const { skipped } = selected(overBudget, width)
    expect(skipped?.budget?.trimmed, width).toEqual([SELF])
    expect(skippedLines(skipped).join('\n'), width).toContain(`left to CI: ${SELF}`)
  }
})
