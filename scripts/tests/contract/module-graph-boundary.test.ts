import type { ModuleGraphSpec, ModuleSpec } from '../../contract/factory/modules.js'
import type { BoundarySide } from '../../contract/module-graph/boundary.js'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'
import { recordedFactory } from '../../contract/factory/by-concept.js'
import { carvedOut, MODULE_GRAPH } from '../../contract/factory/modules.js'
import { BOUNDARY_PREFIX, boundaryKey, boundaryNumbers, boundaryReport, exportedNames, identifiedViolations, movedRows, renderBoundaryReport, violationLine } from '../../contract/module-graph/boundary.js'
import { buildImportGraph } from '../../contract/module-graph/imports.js'
import { checkRatchet, ratchetBreaks, readRatchet } from '../../contract/ratchet.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const REPO_RUN_TIMEOUT = 180_000
const SPEC_FILE = 'spec.json'
const GIT_IDENTITY = ['-c', 'user.name=fixture', '-c', 'user.email=fixture', '-c', 'commit.gpgsign=false']
const roots: string[] = []

afterAll(() => {
  for (const root of roots)
    rmSync(root, { recursive: true, force: true })
})

function treeOf(files: Record<string, string>): string {
  const root = mkdtempSync(path.join(tmpdir(), 'module-boundary-'))
  roots.push(root)
  mkdirSync(path.join(root, 'src'))
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    writeFileSync(path.join(root, file), text)
  }
  return root
}

const SPEC: ModuleGraphSpec = {
  modules: carvedOut({
    alpha: { owns: ['scripts/alpha/**'], contract: ['scripts/alpha/index.ts'], may_use: ['beta'], status: 'decided' },
    beta: { owns: ['scripts/beta/**'], contract: ['scripts/beta/index.ts'], may_use: ['alpha'], status: 'decided' },
    gamma: { owns: ['scripts/gamma/**'], contract: [], may_use: [], status: 'undecided' },
  }),
  composition_roots: ['scripts/main.ts'],
  composition_imports: {},
  exclusions: { tests: ['scripts/tests/**'], fixtures: [], templates: [], generated: [], tooling: [] },
}

const LAWFUL = {
  'scripts/alpha/index.ts': 'export const alpha = 1\n',
  'scripts/beta/index.ts': 'export const beta = 1\n',
  'scripts/beta/impl.ts': 'export const impl = 1\n',
  'scripts/gamma/index.ts': 'export const gamma = 1\n',
  'scripts/main.ts': 'import \'./alpha/index.js\'\nimport \'./beta/index.js\'\nimport \'./gamma/index.js\'\n',
  'scripts/tests/alpha.test.ts': 'import \'../beta/impl.js\'\n',
}

function linesFor(files: Record<string, string>): string[] {
  return boundaryReport(treeOf(files), SPEC, {}).violations.map(violationLine)
}

describe('module graph imports', () => {
  it('counts type-only imports, re-exports, dynamic import() and path aliases', () => {
    const root = treeOf({
      'scripts/a.ts': [
        'import type { B } from \'./b.js\'',
        'export { c } from \'./c.js\'',
        'const d = await import(\'./d.js\')',
        'import { e } from \'@lib/e.js\'',
        'type F = typeof import(\'./f.js\')',
        'import { type G } from \'./g.js\'',
        'import pkg from \'node:path\'',
        'import h = require(\'./h.js\')',
        'import { root } from \'@root\'',
      ].join('\n'),
      ...Object.fromEntries(['b', 'c', 'd', 'f', 'g', 'h', 'root'].map(name => [`scripts/${name}.ts`, 'export {}\n'])),
      'scripts/lib/e.ts': 'export {}\n',
    })
    const files = ['scripts/a.ts', 'scripts/b.ts', 'scripts/c.ts', 'scripts/d.ts', 'scripts/f.ts', 'scripts/g.ts', 'scripts/h.ts', 'scripts/lib/e.ts', 'scripts/root.ts']

    expect(buildImportGraph(root, files, ['scripts/a.ts'], { '@lib/*': ['scripts/lib/*'], '@root': ['scripts/root.ts'] })).toEqual([
      { from: 'scripts/a.ts', to: 'scripts/b.ts', kinds: ['type'] },
      { from: 'scripts/a.ts', to: 'scripts/c.ts', kinds: ['re-export'] },
      { from: 'scripts/a.ts', to: 'scripts/d.ts', kinds: ['dynamic'] },
      { from: 'scripts/a.ts', to: 'scripts/f.ts', kinds: ['type'] },
      { from: 'scripts/a.ts', to: 'scripts/g.ts', kinds: ['type'] },
      { from: 'scripts/a.ts', to: 'scripts/h.ts', kinds: ['import'] },
      { from: 'scripts/a.ts', to: 'scripts/lib/e.ts', kinds: ['import'] },
      { from: 'scripts/a.ts', to: 'scripts/root.ts', kinds: ['import'] },
    ])
  })
})

describe('module graph boundary (law 3)', () => {
  it('an import into the contract of a module in may_use is lawful, a root reaching contracts is lawful, and tests are outside the law', () => {
    expect(linesFor({ ...LAWFUL, 'scripts/alpha/use.ts': 'import { beta } from \'../beta/index.js\'\n' })).toEqual([])
  })

  it('a root reaching the internals of a decided module is red, and an undecided module has no contract drawn to hold it to', () => {
    expect(linesFor({ ...LAWFUL, 'scripts/main.ts': 'import \'./beta/impl.js\'\nimport \'./gamma/index.js\'\n' }))
      .toEqual(['scripts/main.ts -> scripts/beta/impl.ts: outside-contract'])
  })

  it('an import into the impl of another module is red', () => {
    expect(linesFor({ ...LAWFUL, 'scripts/alpha/use.ts': 'import type { impl } from \'../beta/impl.js\'\n' }))
      .toEqual(['scripts/alpha/use.ts -> scripts/beta/impl.ts: outside-contract'])
  })

  it('an import into a module that is not in may_use is red', () => {
    const narrow: ModuleGraphSpec = { ...SPEC, modules: { ...SPEC.modules, alpha: { ...SPEC.modules.alpha!, may_use: [] } } }

    expect(boundaryReport(treeOf({ ...LAWFUL, 'scripts/alpha/use.ts': 'export { beta } from \'../beta/index.js\'\n' }), narrow, {}).violations.map(violationLine))
      .toEqual(['scripts/alpha/use.ts -> scripts/beta/index.ts: not-in-may-use'])
  })

  it('an import into an undecided module is red', () => {
    expect(linesFor({ ...LAWFUL, 'scripts/alpha/use.ts': 'const gamma = await import(\'../gamma/index.js\')\n' }))
      .toEqual(['scripts/alpha/use.ts -> scripts/gamma/index.ts: into-undecided, not-in-may-use, outside-contract'])
  })

  it('an import out of an undecided module is red', () => {
    expect(linesFor({ ...LAWFUL, 'scripts/gamma/use.ts': 'import \'../alpha/index.js\'\n' }))
      .toEqual(['scripts/gamma/use.ts -> scripts/alpha/index.ts: from-undecided, not-in-may-use'])
  })

  it('an import from a module into an exclusion is red', () => {
    expect(linesFor({ ...LAWFUL, 'scripts/tests/helper.ts': 'export {}\n', 'scripts/alpha/use.ts': 'import \'../tests/helper.js\'\n' }))
      .toEqual(['scripts/alpha/use.ts -> scripts/tests/helper.ts: into-exclusion'])
  })

  it('an import from a module into a file no module holds is red', () => {
    expect(linesFor({ ...LAWFUL, 'scripts/stray.ts': 'export {}\n', 'scripts/alpha/use.ts': 'import \'../stray.js\'\n' }))
      .toEqual(['scripts/alpha/use.ts -> scripts/stray.ts: into-unowned'])
  })

  it('an import from a module into a composition root is red', () => {
    expect(linesFor({ ...LAWFUL, 'scripts/alpha/use.ts': 'import \'../main.js\'\n' }))
      .toEqual(['scripts/alpha/use.ts -> scripts/main.ts: into-composition-root'])
  })
})

describe('module graph boundary (law 3) holds the edges the unranked core and ports contours left to it', () => {
  const LOWEST_LAYER = ['scripts/core/layout/built-entry.ts', 'scripts/ports/git.ts']
  const RANKED_CONTOURS = ['scripts/policy/policy.ts', 'scripts/nodes/review/review-worker.ts', 'scripts/supervisor/heartbeat.ts', 'scripts/window/loop.ts']

  it('an import from a core or ports file of the lowest layer into policy, nodes, supervisor or window is not in may_use', () => {
    const root = treeOf({
      ...Object.fromEntries(RANKED_CONTOURS.map(file => [file, 'export {}\n'])),
      ...Object.fromEntries(LOWEST_LAYER.map(from => [from, RANKED_CONTOURS.map(to => `import '${path.posix.relative(path.posix.dirname(from), to).replace(/\.ts$/, '.js')}'\n`).join('')])),
    })
    const violations = boundaryReport(root, MODULE_GRAPH, {}).violations

    expect(violations.map(({ from, to }) => `${from} -> ${to}`).sort()).toEqual(LOWEST_LAYER.flatMap(from => RANKED_CONTOURS.map(to => `${from} -> ${to}`)).sort())
    expect(violations.filter(({ reasons }) => !reasons.includes('not-in-may-use'))).toEqual([])
  })
})

describe('module graph boundary: composition_imports', () => {
  const PROCESS_ROOT = 'scripts/alpha/start.ts'
  const admitting: ModuleGraphSpec = { ...SPEC, composition_imports: { 'scripts/main.ts': [PROCESS_ROOT] } }
  const linesAdmitting = (files: Record<string, string>): string[] =>
    boundaryReport(treeOf({ ...LAWFUL, ...files }), admitting, {}).violations.map(violationLine)

  it('a listed process root imports a composition root without a violation', () => {
    expect(linesAdmitting({ [PROCESS_ROOT]: 'import \'../main.js\'\n' })).toEqual([])
  })

  it('an unlisted importer of a composition root is still a violation', () => {
    expect(linesAdmitting({
      [PROCESS_ROOT]: 'import \'../main.js\'\nimport \'../beta/impl.js\'\n',
      'scripts/alpha/use.ts': 'import \'../main.js\'\n',
    })).toEqual([
      `${PROCESS_ROOT} -> scripts/beta/impl.ts: outside-contract`,
      'scripts/alpha/use.ts -> scripts/main.ts: into-composition-root',
    ])
  })

  it('the repository spec admits importers only into the supervisor composition module and the window door', () => {
    expect(Object.keys(MODULE_GRAPH.composition_imports)).toEqual(['scripts/supervisor/composition.ts', 'scripts/window/window-door.ts'])
    expect(MODULE_GRAPH.composition_imports['scripts/window/window-door.ts']).toEqual(['scripts/cli/board-server-root.ts', 'scripts/cli/decisions-add-root.ts', 'scripts/cli/decisions-drop-root.ts', 'scripts/owner/answer.ts'])
  })

  it('the dependency-cruiser config takes composition_imports from contract/factory.json and spawns no process', async () => {
    const config = path.join(REPO_ROOT, '.dependency-cruiser.mjs')
    const { modules: published } = recordedFactory(REPO_ROOT) as { modules: ModuleGraphSpec }
    const { default: { forbidden } } = await import(pathToFileURL(config).href) as { default: { forbidden: CruiserRule[] } }
    const guards = forbidden.filter(rule => rule.name === 'composition-module-only-from-its-listed-roots')

    expect(readFileSync(config, 'utf8')).not.toMatch(/child_process|execFileSync|--eval/)
    expect(published.composition_imports).toEqual(JSON.parse(JSON.stringify(MODULE_GRAPH.composition_imports)))
    expect(guards).toHaveLength(Object.keys(published.composition_imports).length)
    for (const [module, importers] of Object.entries(published.composition_imports)) {
      const guard = guards.find(rule => rule.to.path === `^${module.replaceAll('.', '\\.')}$`)
      expect(guard, module).toBeDefined()
      expect(guard?.from.pathNot).toEqual(expect.arrayContaining(importers.map(file => `^${file.replaceAll('.', '\\.')}$`)))
    }
  })
})

interface CruiserRule {
  name: string
  from: { pathNot?: string[] }
  to: { path?: string }
}

describe('module graph boundary: an ownership move carries the symbols an import names', () => {
  const FROM = ['scripts/alpha/a.ts', 'scripts/alpha/b.ts', 'scripts/alpha/c.ts']
  const GROWN = `${BOUNDARY_PREFIX}alpha->gamma`
  const moved: ModuleGraphSpec = { ...SPEC, modules: carvedOut({ ...SPEC.modules, epsilon: { owns: ['scripts/epsilon/**'], contract: [], may_use: [], status: 'undecided' } }) }
  const sideOf = (spec: ModuleGraphSpec, imports: readonly string[]): BoundarySide =>
    ({ spec, violations: identifiedViolations(treeOf({ ...LAWFUL, ...Object.fromEntries(FROM.map((file, index) => [file, imports[index]!])) }), spec, {}) })
  const base = sideOf(SPEC, FROM.map(() => 'import { impl } from \'../beta/impl.js\'\n'))

  it('an import with no named symbols carries no moved symbols', () => {
    const head = sideOf(moved, ['import gamma from \'../gamma/index.js\'\n', 'import * as gamma from \'../gamma/index.js\'\n', 'import \'../gamma/index.js\'\n'])
    const intoGamma = head.violations.filter(violation => boundaryKey(violation) === GROWN)

    expect(intoGamma.map(({ from, symbols }) => [from, symbols])).toEqual(FROM.map(file => [file, []]))
    expect(movedRows(base, head, [GROWN])).toEqual(new Map())
    expect(movedRows(base, { ...head, violations: head.violations.map(violation => ({ ...violation, symbols: ['impl'] })) }, [GROWN])).toEqual(new Map())
  })
})

describe('module graph boundary: an ownership move covers only the edges whose owner it changes', () => {
  const ALPHA_GAMMA = `${BOUNDARY_PREFIX}alpha->gamma`
  const DECIDED_GAMMA: ModuleSpec = { owns: ['scripts/gamma/**'], contract: ['scripts/gamma/index.ts'], may_use: [], status: 'decided' }
  const DELTA: ModuleSpec = { owns: ['scripts/delta/**'], contract: [], may_use: [], status: 'undecided' }
  const specWith = (modules: ModuleGraphSpec['modules']): ModuleGraphSpec => ({ ...SPEC, modules: carvedOut({ ...SPEC.modules, ...modules }) })
  const alphaUsing = (...may_use: string[]): ModuleGraphSpec['modules'] => ({ alpha: { ...SPEC.modules.alpha!, may_use } })
  const sideOf = (spec: ModuleGraphSpec, files: Record<string, string>): BoundarySide => {
    const root = treeOf({ ...LAWFUL, ...files })
    return { spec, violations: identifiedViolations(root, spec, {}), exportsOf: exportedNames(root) }
  }
  const grownBreaks = (base: BoundarySide, head: BoundarySide, row: string): string[] => {
    const [recorded, generated] = [boundaryNumbers(base.violations.filter(({ reasons }) => reasons.length > 0)), boundaryNumbers(head.violations.filter(({ reasons }) => reasons.length > 0))]
    return ratchetBreaks(recorded, generated, movedRows(base, head, [row])).filter(line => line.startsWith(row))
  }
  const USES_GAMMA = 'import { gamma } from \'../gamma/index.js\'\nexport const use = gamma\n'
  const USES_IMPL = 'import { impl } from \'../beta/impl.js\'\nexport const b = impl\n'
  const NO_IMPORT = 'export const b = 1\n'

  it('a growing row whose edges keep their owners stays growth when another module is carved out in the same diff', () => {
    const base = sideOf(specWith({ gamma: DECIDED_GAMMA, ...alphaUsing('beta', 'gamma') }), { 'scripts/alpha/use.ts': USES_GAMMA, 'scripts/alpha/b.ts': USES_IMPL })
    const head = sideOf(specWith({ gamma: DECIDED_GAMMA, ...alphaUsing('beta'), epsilon: { owns: ['scripts/epsilon/**'], contract: [], may_use: [], status: 'undecided' } }), {
      'scripts/alpha/use.ts': USES_GAMMA,
      'scripts/alpha/b.ts': NO_IMPORT,
      'scripts/epsilon/index.ts': 'export const epsilon = 1\n',
    })

    expect(movedRows(base, head, [ALPHA_GAMMA])).toEqual(new Map())
    expect(grownBreaks(base, head, ALPHA_GAMMA)).toEqual([expect.stringContaining(`${ALPHA_GAMMA} grew from 0 to 1:`)])
  })

  it('a row grown by two edges of which one changed owner counts one edge as growth', () => {
    const files = { 'scripts/alpha/use.ts': USES_GAMMA, 'scripts/delta/x.ts': USES_GAMMA }
    const base = sideOf(specWith({ gamma: DECIDED_GAMMA, delta: DELTA, ...alphaUsing('beta', 'gamma') }), { ...files, 'scripts/alpha/b.ts': USES_IMPL })
    const head = sideOf(specWith({ gamma: DECIDED_GAMMA, delta: DELTA, alpha: { ...SPEC.modules.alpha!, owns: ['scripts/alpha/**', 'scripts/delta/x.ts'], may_use: ['beta'] } }), { ...files, 'scripts/alpha/b.ts': NO_IMPORT })

    expect(movedRows(base, head, [ALPHA_GAMMA])).toEqual(new Map([[ALPHA_GAMMA, 1]]))
    expect(grownBreaks(base, head, ALPHA_GAMMA)).toEqual([expect.stringContaining(`${ALPHA_GAMMA} grew from 0 to 2, 1 beyond the 1 edges an ownership move carries`)])
  })

  it('the former home of a symbol importing it from its new place is an ownership move', () => {
    const base = sideOf(SPEC, { 'scripts/alpha/a.ts': 'export const impl = 1\n', 'scripts/alpha/b.ts': USES_IMPL })
    const head = sideOf(SPEC, {
      'scripts/alpha/a.ts': 'import { impl } from \'../gamma/impl.js\'\nexport { impl }\n',
      'scripts/alpha/b.ts': NO_IMPORT,
      'scripts/gamma/impl.ts': 'export const impl = 1\n',
    })

    expect(movedRows(base, head, [ALPHA_GAMMA])).toEqual(new Map([[ALPHA_GAMMA, 1]]))
    expect(grownBreaks(base, head, ALPHA_GAMMA)).toEqual([])
  })

  it('a symbol the from file imported on base is no former-home move', () => {
    const base = sideOf(SPEC, { 'scripts/alpha/a.ts': 'import { impl } from \'../beta/impl.js\'\nexport { impl }\n' })
    const head = sideOf(SPEC, { 'scripts/alpha/a.ts': 'export { impl } from \'../gamma/impl.js\'\n', 'scripts/gamma/impl.ts': 'export const impl = 1\n' })

    expect(movedRows(base, head, [ALPHA_GAMMA])).toEqual(new Map())
  })

  it('a row whose every grown edge changed owner in the diff passes as a move', () => {
    const [before, after] = [specWith({ gamma: DECIDED_GAMMA, delta: DELTA }), specWith({ gamma: DECIDED_GAMMA, delta: DELTA, alpha: { ...SPEC.modules.alpha!, owns: ['scripts/alpha/**', 'scripts/delta/x.ts'] } })]
    const root = treeOf({ ...LAWFUL, 'scripts/delta/x.ts': USES_GAMMA, 'src/.keep': '', [SPEC_FILE]: JSON.stringify(before) })
    const git = (...args: string[]): void => {
      execFileSync('git', ['-C', root, ...GIT_IDENTITY, ...args], { stdio: 'ignore' })
    }
    git('init', '-q', '-b', 'main')
    git('add', '-A')
    git('commit', '-q', '-m', 'main')
    git('checkout', '-q', '-b', 'card')
    const recorded = boundaryNumbers(boundaryReport(root, before, {}).violations)
    writeFileSync(path.join(root, SPEC_FILE), JSON.stringify(after))
    const generated = boundaryNumbers(boundaryReport(root, after, {}).violations)
    const readSpec = (tree: string): ModuleGraphSpec => JSON.parse(readFileSync(path.join(tree, SPEC_FILE), 'utf8')) as ModuleGraphSpec

    expect([recorded[ALPHA_GAMMA], generated[ALPHA_GAMMA]]).toEqual([undefined, 1])
    expect(checkRatchet(root, recorded, generated, { headSpec: after, readSpec, mainRefs: ['main'] }).filter(line => line.startsWith(ALPHA_GAMMA))).toEqual([])
  })
})

describe('module graph boundary: the status of each side of an edge', () => {
  const DELTA_INDEX = 'scripts/delta/index.ts'
  const withModules = (modules: ModuleGraphSpec['modules']): ModuleGraphSpec => ({
    ...SPEC,
    modules: carvedOut({ ...SPEC.modules, delta: { owns: ['scripts/delta/**'], contract: [], may_use: [], status: 'undecided' }, ...modules }),
  })
  const gammaUsing = (...may_use: string[]): ModuleGraphSpec => withModules({ gamma: { ...SPEC.modules.gamma!, may_use } })
  const linesUnder = (spec: ModuleGraphSpec, use: string, target: string): string[] =>
    boundaryReport(treeOf({ ...LAWFUL, [DELTA_INDEX]: 'export const delta = 1\n', [use]: `import '../${target.split('/').slice(1).join('/').replace(/\.ts$/, '.js')}'\n` }), spec, {}).violations.map(violationLine)

  it('case 1: undecided to decided written in may_use into the contract is lawful', () => {
    expect(linesUnder(gammaUsing('alpha'), 'scripts/gamma/use.ts', 'scripts/alpha/index.ts')).toEqual([])
  })

  it('case 2: undecided to decided not written in may_use is a violation', () => {
    expect(linesUnder(gammaUsing(), 'scripts/gamma/use.ts', 'scripts/alpha/index.ts'))
      .toEqual(['scripts/gamma/use.ts -> scripts/alpha/index.ts: from-undecided, not-in-may-use'])
  })

  it('case 3: decided to undecided is a violation', () => {
    const alphaUsingGamma = withModules({ alpha: { ...SPEC.modules.alpha!, may_use: ['beta', 'gamma'] } })

    expect(linesUnder(alphaUsingGamma, 'scripts/alpha/use.ts', 'scripts/gamma/index.ts'))
      .toEqual(['scripts/alpha/use.ts -> scripts/gamma/index.ts: into-undecided, outside-contract'])
  })

  it('case 4: undecided to undecided written in may_use is still a violation', () => {
    expect(linesUnder(gammaUsing('delta'), 'scripts/gamma/use.ts', DELTA_INDEX))
      .toEqual([`scripts/gamma/use.ts -> ${DELTA_INDEX}: from-undecided, into-undecided, outside-contract`])
  })

  it('may_use never makes an import into internals lawful', () => {
    expect(linesUnder(gammaUsing('beta'), 'scripts/gamma/use.ts', 'scripts/beta/impl.ts'))
      .toEqual(['scripts/gamma/use.ts -> scripts/beta/impl.ts: from-undecided, outside-contract'])
    expect(linesUnder(SPEC, 'scripts/alpha/use.ts', 'scripts/beta/impl.ts'))
      .toEqual(['scripts/alpha/use.ts -> scripts/beta/impl.ts: outside-contract'])
  })

  it('an owner-commands reader imports the command-registry contract with no violation', () => {
    const readers = ['src/atlas/chrome.ts', 'src/commands/board/screens.ts', 'src/commands/doctor/factory.ts', 'src/commands/intake/check.ts', 'src/ui/lore/lore.ts']
    const registry = 'scripts/core/command-registry/owner-commands.ts'
    const root = treeOf({
      [registry]: 'export const commands = 1\n',
      ...Object.fromEntries(readers.map(reader => [reader, `import '${path.relative(path.dirname(reader), registry).replace(/\.ts$/, '.js')}'\n`])),
    })
    const report = boundaryReport(root, MODULE_GRAPH, {})

    expect(report.graph.filter(({ to }) => to === registry).map(({ from }) => from)).toEqual(readers)
    expect(report.violations.map(violationLine)).toEqual([])
  })
})

describe('module graph reproducibility (law 6)', () => {
  it('a cycle between modules is one SCC', () => {
    const report = boundaryReport(treeOf({
      ...LAWFUL,
      'scripts/alpha/index.ts': 'import \'../beta/index.js\'\n',
      'scripts/beta/index.ts': 'import \'../alpha/index.js\'\n',
    }), SPEC, {})

    expect(report.scc).toEqual([['alpha', 'beta']])
    expect(report.violations).toEqual([])
  })

  it('two runs on one commit give byte-identical graph, violations and SCC', { timeout: REPO_RUN_TIMEOUT }, () => {
    const [first, second] = [boundaryReport(REPO_ROOT), boundaryReport(REPO_ROOT)]

    expect(first.graph.length).toBeGreaterThan(0)
    expect(renderBoundaryReport(second)).toBe(renderBoundaryReport(first))
  })
})

describe('module graph baseline (law 5)', () => {
  it('a new violation row is red and a vanished one must leave the ledger', () => {
    const recorded = { [`${BOUNDARY_PREFIX}alpha->beta`]: 1 }

    expect(ratchetBreaks(recorded, { ...recorded, [`${BOUNDARY_PREFIX}alpha->gamma`]: 1 })).toEqual([expect.stringContaining(`${BOUNDARY_PREFIX}alpha->gamma grew from 0 to 1`)])
    expect(ratchetBreaks(recorded, {})).toEqual([expect.stringContaining(`${BOUNDARY_PREFIX}alpha->beta went down from 1 to 0`)])
  })

  it('the violation ledger does not grow and holds no vanished row', { timeout: REPO_RUN_TIMEOUT }, () => {
    const ledger = Object.fromEntries(Object.entries(readRatchet(REPO_ROOT)).filter(([key]) => key.startsWith(BOUNDARY_PREFIX)))

    expect(checkRatchet(REPO_ROOT, ledger, boundaryNumbers(boundaryReport(REPO_ROOT).violations))).toEqual([])
  })
})
