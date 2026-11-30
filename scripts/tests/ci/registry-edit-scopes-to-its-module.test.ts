import type { BaseText, Graph } from '../../ci/layers.js'
import type { PrepushParts } from '../../ci/prepush.js'
import type { VitestRun } from '../../ci/test-command.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { EVERY_CHANGE_READERS } from '../../../src/card/covering-tests.js'
import { MODULE_FILES, NO_BASE, registryModules, selectRun, sessionRun, windowGate } from '../../ci/layers.js'
import { CI_DIFF, prepush, ROUND_FLAG } from '../../ci/prepush.js'
import { baseRevOf, baseTextOf, CI_BASE } from '../../ci/select.js'
import { layersInOf, repositoryLayerMap } from '../../core/layer-map.js'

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

  it('a --base with no value is dropped from the paths and the base stays the one CI diffs against', () => {
    expect(baseRevOf(['--stdin', '--base'])).toEqual({ rev: CI_BASE, rest: ['--stdin'] })
  })
})

const OWN_TEST = 'scripts/tests/ladder/own.test.ts'
const UNMAPPED = 'nowhere/unmapped.ts'

function treeWith(registry: object): (file: string) => string {
  return file => file === MODULE_FILES ? JSON.stringify(registry) : treeText(file)
}

function baseOf(registry: object): BaseText {
  return file => file === MODULE_FILES ? JSON.stringify(registry) : null
}

describe('a registry edit reaches every file the module owned on either side, and nothing it does not own', () => {
  it('a file the module no longer owns keeps its tests, read from the base registry', () => {
    const run = layered(selectRun([MODULE_FILES], GRAPH, treeWith(BEFORE), undefined, baseOf(AFTER)))
    expect(run.tests).toContain(LADDER_TEST)
    expect(run.tests).toContain(LADDER_LAUNCH_TEST)
  })

  it('a test file the module owns is selected itself', () => {
    const graph: Graph = new Map([...GRAPH, [OWN_TEST, []]])
    const run = layered(selectRun([MODULE_FILES], graph, treeWith({ ...BEFORE, ladder: [...BEFORE.ladder, OWN_TEST] }), undefined, BASE))
    expect(run.tests).toContain(OWN_TEST)
  })

  it('a test every change reaches is selected beside a registry-only edit', () => {
    const reader = EVERY_CHANGE_READERS[0]!
    const graph: Graph = new Map([...GRAPH, [reader, []]])
    expect(layered(selectRun([MODULE_FILES], graph, treeText, undefined, BASE)).tests).toContain(reader)
  })

  it('the layers of a registry edit are the layers of the files the module owns and of the registry itself', () => {
    const map = repositoryLayerMap()
    const owned = [...new Set([...BEFORE.ladder, ...AFTER.ladder])]
    const ownedLayers = owned.flatMap(file => layersInOf(map, file))
    const registryLayers = layersInOf(map, MODULE_FILES)
    expect(ownedLayers.filter(layer => !registryLayers.includes(layer))).not.toEqual([])
    const run = layered(selectRun([MODULE_FILES], GRAPH, treeText, map, BASE))
    expect(run.layers).toEqual([...new Set([...ownedLayers, ...registryLayers])].sort())
  })

  it('a registry edit beside a path that runs everything runs everything', () => {
    expect(selectRun([MODULE_FILES, UNMAPPED], GRAPH, treeText, undefined, BASE)).toMatchObject({ kind: 'full', why: expect.stringContaining(UNMAPPED) })
  })

  it('the window gate scopes a registry edit by its base, with and without a package.json beside it', () => {
    const scoped = layered(selectRun([MODULE_FILES], GRAPH, treeText, undefined, BASE)).tests
    expect(layered(windowGate([MODULE_FILES], GRAPH, treeText, BASE)).tests).toEqual(scoped)
    const withManifest = layered(windowGate(['package.json', MODULE_FILES], GRAPH, treeText, BASE))
    expect(withManifest.tests).toEqual(expect.arrayContaining(scoped))
    expect(withManifest.tests).not.toContain(WIDE_TEST)
  })
})

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..', '..')
const ROUND_HEAD = 'c'.repeat(40)
const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function passing(files: readonly string[]): VitestRun {
  return { status: 0, error: null, report: { testResults: files.map(file => ({ name: path.join(REPO_ROOT, file), status: 'passed', assertionResults: [{ ancestorTitles: [], title: 'passes', status: 'passed', failureMessages: [] }] })) } }
}

describe('the prepush reads the registry base at the revision it diffs from', () => {
  it('a round whose change is a registry edit runs the scoped selection, not the registry\'s reverse closure', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'registry-prepush-'))
    roots.push(root)
    const answers = new Map<string, string>([
      ['status --porcelain', ` M ${MODULE_FILES}`],
      ['rev-list --count HEAD --not --remotes=origin', '1'],
      [[...CI_DIFF, ROUND_HEAD].join(' '), `${MODULE_FILES}\0`],
      ['ls-files --others --exclude-standard -z', ''],
      ['rev-parse HEAD', `${ROUND_HEAD}\n`],
      [`show ${ROUND_HEAD}:${MODULE_FILES}`, JSON.stringify(BEFORE)],
    ])
    const git = (args: readonly string[]): string => {
      const answer = answers.get(args.join(' '))
      if (answer === undefined)
        throw new Error(`unexpected git ${args.join(' ')}`)
      return answer
    }
    const vitest = vi.fn((args: readonly string[]) => passing(args.filter(arg => !arg.startsWith('-'))))
    const parts: PrepushParts = {
      argv: [ROUND_FLAG, ROUND_HEAD],
      git,
      ci: { successfulRunsOnMain: () => { throw new Error('a round reads no CI runs') } },
      cruise: () => GRAPH,
      card: () => null,
      testText: treeText,
      exists: () => false,
      lint: () => { throw new Error('no file to lint') },
      suite: { vitest, liveness: () => [], queue: async step => step() },
      log: () => {},
      root,
      busPath: path.join(root, 'missing.db'),
    }
    expect(await prepush(parts)).toBe(0)
    const ran = vitest.mock.calls[0]![0].filter(arg => !arg.startsWith('-') && arg.endsWith('.ts'))
    expect(ran).toEqual(layered(selectRun([MODULE_FILES], GRAPH, treeText, undefined, BASE)).tests)
    expect(ran).not.toContain(WIDE_TEST)
  })
})
