import type { BaseText, Graph } from '../../ci/layers.js'
import { describe, expect, it } from 'vitest'
import { MODULE_FILES, NO_BASE, registryModules, selectRun, sessionRun } from '../../ci/layers.js'
import { baseRevOf, baseTextOf, CI_BASE } from '../../ci/select.js'

const LADDER_TEST = 'scripts/tests/ladder/probe.test.ts'
const LADDER_LAUNCH_TEST = 'scripts/tests/ladder/launch.test.ts'
const WINDOW_TEST = 'scripts/tests/window/view.test.ts'
const GENERATOR_TEST = 'scripts/tests/bus/conveyor/r0-declarations.test.ts'
const OWNERSHIP_TEST = 'scripts/tests/contract/module-ownership-generated.test.ts'
const REGISTRY_READER = 'scripts/tests/contract/owned-by-path.test.ts'
const LAUNCHER_TEST = 'scripts/tests/core/built-entry.test.ts'
const WIDE_TEST = 'scripts/tests/bus/policy.test.ts'

const GRAPH: Graph = new Map([
  ['scripts/core/built-entry.ts', []],
  ['scripts/core/declarations.ts', ['scripts/core/built-entry.ts']],
  ['scripts/contract/factory/modules.ts', ['scripts/core/declarations.ts']],
  ['scripts/policy/touch-scope.ts', []],
  ['scripts/core/queue.ts', ['scripts/policy/touch-scope.ts']],
  ['scripts/ladder/launch.ts', []],
  ['scripts/ladder/probe.ts', []],
  ['scripts/window/view.ts', []],
  [LADDER_TEST, ['scripts/ladder/probe.ts']],
  [LADDER_LAUNCH_TEST, ['scripts/ladder/launch.ts']],
  [WINDOW_TEST, ['scripts/window/view.ts']],
  [GENERATOR_TEST, ['scripts/core/declarations.ts']],
  [OWNERSHIP_TEST, ['scripts/contract/factory/modules.ts']],
  [LAUNCHER_TEST, ['scripts/core/built-entry.ts']],
  [REGISTRY_READER, []],
  [WIDE_TEST, ['scripts/core/queue.ts']],
])

const BEFORE = { ladder: ['scripts/ladder/launch.ts'], window: ['scripts/window/view.ts'] }
const AFTER = { ladder: ['scripts/ladder/launch.ts', 'scripts/ladder/probe.ts'], window: ['scripts/window/view.ts'] }

const PACKAGE = JSON.stringify({ scripts: { 'declarations:update': 'git ls-files | node --disable-warning=ExperimentalWarning scripts/core/built-entry.ts scripts/core/declarations.ts && node --disable-warning=ExperimentalWarning scripts/core/built-entry.ts scripts/contract/factory/modules.ts' } })

const TEXTS: Readonly<Record<string, string>> = {
  'package.json': PACKAGE,
  [MODULE_FILES]: JSON.stringify(AFTER),
  [REGISTRY_READER]: `readFileSync('${MODULE_FILES}')`,
  'scripts/policy/touch-scope.ts': `const moduleFiles = '${MODULE_FILES}'`,
}

function treeText(file: string): string {
  return TEXTS[file] ?? ''
}

const BASE: BaseText = file => file === MODULE_FILES ? JSON.stringify(BEFORE) : null

function layered(run: ReturnType<typeof selectRun>) {
  if (run.kind !== 'layers')
    throw new Error(`expected a layer run, got: ${run.why}`)
  return run
}

describe('a registry edit selects the tests of the module it changes and the generator\'s own tests', () => {
  it('a card adding one contract/module-files.json entry selects only that module\'s tests and the generator\'s own tests, not the reverse closure of the registry', () => {
    const run = layered(selectRun([MODULE_FILES], GRAPH, treeText, undefined, BASE))
    expect(run.tests).toEqual([GENERATOR_TEST, OWNERSHIP_TEST, LADDER_LAUNCH_TEST, LADDER_TEST].sort())
    expect(run.tests).not.toContain(REGISTRY_READER)
    expect(run.tests).not.toContain(WIDE_TEST)
    expect(run.tests).not.toContain(WINDOW_TEST)
    expect(run.tests).not.toContain(LAUNCHER_TEST)
  })

  it('the modules come from the diff of the registry: only the modules whose entries changed', () => {
    expect(registryModules(MODULE_FILES, treeText, BASE)).toEqual(['ladder'])
    expect(registryModules(MODULE_FILES, treeText, () => JSON.stringify(AFTER))).toEqual([])
    expect(registryModules('scripts/ladder/probe.ts', treeText, BASE)).toBeNull()
  })

  it('one declaration file is one module, read from its name', () => {
    expect(registryModules('declarations/modules/window.json', treeText, NO_BASE)).toEqual(['window'])
    const run = layered(selectRun(['declarations/modules/window.json'], GRAPH, treeText))
    expect(run.tests).toEqual([GENERATOR_TEST, OWNERSHIP_TEST, WINDOW_TEST].sort())
  })

  it('the rest of the change keeps its own selection beside the registry edit', () => {
    const run = layered(selectRun([MODULE_FILES, 'scripts/ladder/probe.ts', 'scripts/window/view.ts'], GRAPH, treeText, undefined, BASE))
    expect(run.tests).toEqual([GENERATOR_TEST, OWNERSHIP_TEST, LADDER_LAUNCH_TEST, LADDER_TEST, WINDOW_TEST].sort())
  })

  it('a registry whose base cannot be read keeps the reverse closure of the registry file', () => {
    const run = selectRun([MODULE_FILES], GRAPH, treeText)
    if (run.kind === 'layers')
      expect(run.tests).toContain(WIDE_TEST)
  })

  it('the session gate reach serves the same scoped selection, without the generator\'s whole closure', () => {
    const session = sessionRun([MODULE_FILES], GRAPH, treeText, undefined, BASE)
    expect(session.run.tests).toEqual(layered(selectRun([MODULE_FILES], GRAPH, treeText, undefined, BASE)).tests)
  })

  it('the selector reads the base from git at the revision CI diffs against, or the one --base names', () => {
    expect(baseRevOf(['--stdin'])).toEqual({ rev: CI_BASE, rest: ['--stdin'] })
    expect(baseRevOf(['--base', 'abc123', '--stdin'])).toEqual({ rev: 'abc123', rest: ['--stdin'] })
    const shown: string[][] = []
    const read = baseTextOf((args) => {
      shown.push([...args])
      if (args[1] === `abc123:${MODULE_FILES}`)
        return '{}'
      throw new Error('not in the revision')
    }, 'abc123')
    expect(read(MODULE_FILES)).toBe('{}')
    expect(read('missing.json')).toBeNull()
    expect(shown[0]).toEqual(['show', `abc123:${MODULE_FILES}`])
  })
})
