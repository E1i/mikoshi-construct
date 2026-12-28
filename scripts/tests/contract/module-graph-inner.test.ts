import type { ModuleGraphSpec, ModuleParts, ModuleSpec } from '../../contract/factory/modules.js'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { carvedOut, graphOfSection, MODULE_GRAPH, modulesSection } from '../../contract/factory/modules.js'
import { boundaryReport, innerViolationLine, innerViolations, violationLine } from '../../contract/module-graph/boundary.js'
import { partCycleLine, partCycles } from '../../contract/module-graph/cycles.js'
import { faultLine, ownerOf, ownershipFaults, sourceFiles } from '../../contract/module-graph/ownership.js'
import { repositoryReport } from '../../contract/module-graph/report.js'
import { repositoryRoot } from '../../core/layout/built-entry.js'

const REPO_ROOT = repositoryRoot(import.meta.dirname, '../../..')
const NODES_GROUP = ['node-answer', 'node-close', 'node-merge', 'node-restart', 'node-review', 'node-update', 'node-witness']
const LEAF_A_GROUP = ['atlas', 'layout', 'model', 'events']
const LEAF_B_GROUP = ['decisions', 'release', 'ui', 'command-registry', 'cost']
const BOARD_PLAN_GROUP = ['board', 'plan']
const RULES_MODULE = 'rules'
const PORTS_MODULE = 'ports'
const PR_MODULE = 'pr'
const INTAKE_MODULE = 'intake'
const QUALITY_MODULE = 'quality'
const PROJECT_MODULE = 'project'
const CLI_MODULE = 'cli'
const CARD_MODULE = 'card'
const BUS_MODULE = 'bus'
const CONTRACT_GENERATOR_MODULE = 'contract-generator'
const ROOT = 'composition root'
const roots: string[] = []

afterAll(() => {
  for (const root of roots)
    rmSync(root, { recursive: true, force: true })
})

function treeOf(files: Record<string, string>): string {
  const root = mkdtempSync(path.join(tmpdir(), 'module-inner-'))
  roots.push(root)
  mkdirSync(path.join(root, 'src'))
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    writeFileSync(path.join(root, file), text)
  }
  return root
}

const importing = (...targets: string[]): string => `${targets.map(target => `import '${target}'\n`).join('')}export const value = 1\n`

function decided(name: string, may_use: string[] = []): ModuleSpec {
  return { owns: [`scripts/${name}/**`], contract: [`scripts/${name}/index.ts`], may_use, status: 'decided' }
}

const LAYERED: ModuleParts = {
  alpha: [
    { id: 'base', owns: ['scripts/alpha/base/**'], contract: ['scripts/alpha/base/api.ts'] },
    { id: 'top', owns: ['scripts/alpha/top/**', 'scripts/alpha/index.ts'], contract: ['scripts/alpha/top/api.ts', 'scripts/alpha/index.ts'] },
  ],
}

function specOf(parts: ModuleParts = LAYERED): ModuleGraphSpec {
  return {
    modules: carvedOut({ alpha: decided('alpha'), beta: decided('beta') }),
    composition_roots: ['scripts/main.ts'],
    composition_imports: {},
    exclusions: { tests: ['scripts/tests/**'], fixtures: [], templates: [], generated: [], tooling: [] },
    parts,
  }
}

const LAWFUL = {
  'scripts/alpha/index.ts': importing('./top/api.js'),
  'scripts/alpha/top/api.ts': importing('../base/api.js'),
  'scripts/alpha/base/api.ts': importing('./inner.js'),
  'scripts/alpha/base/inner.ts': importing(),
  'scripts/beta/index.ts': importing(),
  'scripts/main.ts': importing('./alpha/index.js', './beta/index.js'),
}

const PART_FAULT = 'part'

function partFaultLines(spec: ModuleGraphSpec, files: readonly string[]): string[] {
  return ownershipFaults(spec, files).filter(({ kind }) => kind.startsWith(PART_FAULT)).map(faultLine)
}

function innerLines(files: Record<string, string>, spec: ModuleGraphSpec = specOf()): string[] {
  return repositoryReport(treeOf(files), spec).inner.violations.map(innerViolationLine)
}

describe('the inner structure of a module', () => {
  it('the module-graph check reports an upward edge between the declared parts of one module', () => {
    const files = { ...LAWFUL, 'scripts/alpha/base/inner.ts': importing('../top/api.js') }

    expect(innerLines(LAWFUL)).toEqual([])
    expect(innerLines(files)).toEqual(['alpha: scripts/alpha/base/inner.ts (base) -> scripts/alpha/top/api.ts (top): upward'])
    expect(repositoryReport(treeOf(files), specOf()).inner.cycles.map(partCycleLine)).toEqual(['part cycle in alpha: base, top'])
  })

  it('the parts are the declaration: the same tree under parts drawn the other way round reads the other edges as upward', () => {
    const reversed: ModuleParts = { alpha: [{ ...LAYERED.alpha![1]!, contract: LAYERED.alpha![1]!.owns }, { ...LAYERED.alpha![0]!, contract: LAYERED.alpha![0]!.owns }] }

    expect(innerLines(LAWFUL, specOf(reversed))).toEqual(['alpha: scripts/alpha/top/api.ts (top) -> scripts/alpha/base/api.ts (base): upward'])
    expect(innerLines(LAWFUL, specOf({}))).toEqual([])
  })

  it('a lower part is reached only through its contract', () => {
    expect(innerLines({ ...LAWFUL, 'scripts/alpha/top/api.ts': importing('../base/inner.js') })).toEqual(['alpha: scripts/alpha/top/api.ts (top) -> scripts/alpha/base/inner.ts (base): outside-part-contract'])
  })

  it('a file of a parted module in none of its parts is unplaced, in the check and in the ownership faults', () => {
    const files = { ...LAWFUL, 'scripts/alpha/loose.ts': importing('./base/api.js') }
    const spec = specOf()

    expect(innerLines(files, spec)).toEqual(['alpha: scripts/alpha/loose.ts (no part) -> scripts/alpha/base/api.ts (base): unplaced'])
    expect(partFaultLines(spec, Object.keys(files))).toEqual(['alpha: scripts/alpha/loose.ts is in none of its parts'])
  })

  it('a placed file importing an unplaced file of its own parted module is unplaced too', () => {
    const files = { ...LAWFUL, 'scripts/alpha/loose.ts': importing(), 'scripts/alpha/base/inner.ts': importing('../loose.js') }

    expect(innerLines(files)).toEqual(['alpha: scripts/alpha/base/inner.ts (base) -> scripts/alpha/loose.ts (no part): unplaced'])
  })

  it('a part contract naming a file of a sibling part is not inside the part', () => {
    const spec = specOf({ alpha: [LAYERED.alpha![0]!, { ...LAYERED.alpha![1]!, contract: ['scripts/alpha/base/api.ts'] }] })

    expect(partFaultLines(spec, Object.keys(LAWFUL))).toEqual(['alpha: the contract scripts/alpha/base/api.ts of part top is not inside the part'])
  })

  it('a file in two parts, a part naming nothing and parts of no module are ownership faults', () => {
    const spec = specOf({
      alpha: [...LAYERED.alpha!, { id: 'again', owns: ['scripts/alpha/base/inner.ts', 'scripts/alpha/gone.ts'], contract: ['scripts/alpha/elsewhere.ts'] }],
      gamma: [],
    })

    expect(partFaultLines(spec, Object.keys(LAWFUL))).toEqual([
      'alpha: scripts/alpha/base/inner.ts is in the parts base, again',
      'alpha: part again names scripts/alpha/gone.ts, which matches no file of the module',
      'alpha: the contract scripts/alpha/elsewhere.ts of part again is not inside the part',
      'parts: gamma is not a module',
    ])
  })

  it('a composition root reaches a module only through its contract', () => {
    const report = boundaryReport(treeOf({ ...LAWFUL, 'scripts/main.ts': importing('./alpha/index.js', './beta/index.js', './alpha/base/inner.js') }), specOf())

    expect(report.violations.map(violationLine)).toEqual(['scripts/main.ts -> scripts/alpha/base/inner.ts: outside-contract'])
    expect(report.violations[0]).toMatchObject({ fromModule: ROOT, toHolder: 'alpha' })
  })

  it('the parts travel in the factory section and are read back from it', () => {
    const spec = specOf()

    expect(modulesSection(spec, []).parts).toEqual(LAYERED)
    expect(graphOfSection(modulesSection(spec, [])).parts).toEqual(LAYERED)
    expect(graphOfSection(modulesSection({ ...spec, parts: undefined }, []))).not.toHaveProperty('parts')
  })
})

describe('the inner structure of this repository', () => {
  it('the tree has no intra-module violation and the root reaches modules only through their contracts', () => {
    const report = boundaryReport(REPO_ROOT)
    expect(Object.keys(MODULE_GRAPH.parts ?? {}).sort()).toEqual(['atlas', 'board', 'bus', 'card', 'cli', 'command-registry', 'contract-generator', 'cost', 'decisions', 'events', 'intake', 'ladder', 'layout', 'model', 'node-answer', 'node-close', 'node-launch', 'node-merge', 'node-restart', 'node-review', 'node-update', 'node-witness', 'plan', 'ports', 'pr', 'project', 'quality', 'release', 'rules', 'session', 'ui', 'window'])
    expect(partFaultLines(MODULE_GRAPH, sourceFiles(REPO_ROOT))).toEqual([])
    expect(innerViolations(MODULE_GRAPH, report.graph).map(innerViolationLine)).toEqual([])
    expect(partCycles(MODULE_GRAPH, report.graph).map(partCycleLine)).toEqual([])
    expect(report.violations.filter(({ fromModule }) => fromModule === ROOT).map(violationLine)).toEqual([])
  })

  const filesOf = (module: string): number => sourceFiles(REPO_ROOT).filter(file => ownerOf(MODULE_GRAPH, file)[0] === module).length
  const partsOf = (module: string): number => MODULE_GRAPH.parts?.[module]?.length ?? 0

  it('the nodes modules each declare at least two parts', () => {
    expect(NODES_GROUP.filter(module => filesOf(module) < 2)).toEqual([])
    expect(NODES_GROUP.filter(module => partsOf(module) < 2)).toEqual([])
  })

  it('atlas, layout, model and events each declare at least two parts', () => {
    expect(LEAF_A_GROUP.filter(module => filesOf(module) < 2)).toEqual([])
    expect(LEAF_A_GROUP.filter(module => partsOf(module) < 2)).toEqual([])
  })

  it('decisions, release, ui, command-registry and cost each declare at least two parts', () => {
    expect(LEAF_B_GROUP.filter(module => filesOf(module) < 2)).toEqual([])
    expect(LEAF_B_GROUP.filter(module => filesOf(module) >= 2 && partsOf(module) < 2)).toEqual([])
  })

  it('board and plan each declare at least two parts', () => {
    expect(BOARD_PLAN_GROUP.filter(module => filesOf(module) < 2)).toEqual([])
    expect(BOARD_PLAN_GROUP.filter(module => partsOf(module) < 2)).toEqual([])
  })

  it('rules declares at least two parts', () => {
    expect(filesOf(RULES_MODULE)).toBeGreaterThanOrEqual(2)
    expect(partsOf(RULES_MODULE)).toBeGreaterThanOrEqual(2)
  })

  it('ports declares at least two parts', () => {
    expect(filesOf(PORTS_MODULE)).toBeGreaterThanOrEqual(2)
    expect(partsOf(PORTS_MODULE)).toBeGreaterThanOrEqual(2)
  })

  it('pr declares at least two parts', () => {
    expect(filesOf(PR_MODULE)).toBeGreaterThanOrEqual(2)
    expect(partsOf(PR_MODULE)).toBeGreaterThanOrEqual(2)
  })

  it('intake declares at least two parts', () => {
    expect(filesOf(INTAKE_MODULE)).toBeGreaterThanOrEqual(2)
    expect(partsOf(INTAKE_MODULE)).toBeGreaterThanOrEqual(2)
  })

  it('quality declares at least two parts', () => {
    expect(filesOf(QUALITY_MODULE)).toBeGreaterThanOrEqual(2)
    expect(partsOf(QUALITY_MODULE)).toBeGreaterThanOrEqual(2)
  })

  it('project declares at least two parts', () => {
    expect(filesOf(PROJECT_MODULE)).toBeGreaterThanOrEqual(2)
    expect(partsOf(PROJECT_MODULE)).toBeGreaterThanOrEqual(2)
  })

  it('cli declares at least two parts', () => {
    expect(filesOf(CLI_MODULE)).toBeGreaterThanOrEqual(2)
    expect(partsOf(CLI_MODULE)).toBeGreaterThanOrEqual(2)
  })

  it('card declares at least two parts', () => {
    expect(filesOf(CARD_MODULE)).toBeGreaterThanOrEqual(2)
    expect(partsOf(CARD_MODULE)).toBeGreaterThanOrEqual(2)
  })

  it('contract-generator declares its parts bottom-up, and no import between its files points up', () => {
    const judgedAsDecided: ModuleGraphSpec = { ...MODULE_GRAPH, modules: { ...MODULE_GRAPH.modules, [CONTRACT_GENERATOR_MODULE]: { ...MODULE_GRAPH.modules[CONTRACT_GENERATOR_MODULE]!, status: 'decided' } } }
    const violations = innerViolations(judgedAsDecided, boundaryReport(REPO_ROOT, judgedAsDecided).graph)
    expect(MODULE_GRAPH.parts?.[CONTRACT_GENERATOR_MODULE]?.map(({ id }) => id)).toEqual(['factory', 'module-graph', 'commands'])
    expect(violations.filter(({ module }) => module === CONTRACT_GENERATOR_MODULE).map(innerViolationLine)).toEqual([])
  })

  it('bus declares at least two parts', () => {
    expect(filesOf(BUS_MODULE)).toBeGreaterThanOrEqual(2)
    expect(partsOf(BUS_MODULE)).toBeGreaterThanOrEqual(2)
  })
})
