import type { Graph } from '../../ci/layers.js'
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { Readable } from 'node:stream'
import { describe, expect, it } from 'vitest'
import { DECLARED_PATH_READERS, EVERY_CHANGE_READERS, TRACED_TREE_SPAWNERS, TRACED_TREE_WALKERS } from '../../../src/card/covering-tests.js'
import { BUS_CORE as CORE_PATTERN, registryTier, selectRun, BUS_SERVICE as SERVICE_PATTERN, windowGate } from '../../ci/layers.js'
import { BASE_FLAG, changedPathsOf, CI_BASE, ciRun, outputLines, pathsOf, reportedRun, runSummary, windowLines } from '../../ci/select.js'
import { layerOf } from '../../core/quality/layer-map.js'

const GRAPH: Graph = new Map([
  ['scripts/core/db.ts', []],
  ['scripts/nodes/merge/merge-worker.ts', ['scripts/core/db.ts']],
  ['scripts/nodes/review/review-worker.ts', ['scripts/core/db.ts']],
  ['scripts/ladder/launch.ts', ['scripts/core/db.ts']],
  ['scripts/notes/print.ts', []],
  ['scripts/tests/bus/merge-worker.test.ts', ['scripts/nodes/merge/merge-worker.ts']],
  ['scripts/tests/bus/review-service.test.ts', ['scripts/nodes/review/review-worker.ts']],
  ['scripts/tests/ghosts/launch.test.ts', ['scripts/ladder/launch.ts']],
  ['scripts/tests/notes/spawn.test.ts', []],
])

function layersRun(changed: string[], testText: (test: string) => string = () => '') {
  const run = selectRun(changed, GRAPH, testText)
  if (run.kind !== 'layers')
    throw new Error(`expected a layer run, got: ${run.why}`)
  return run
}

describe('the checks a change reaches follow the layers of the dependency graph', () => {
  it('a change in a service runs that service\'s layer and not the others', () => {
    const run = layersRun(['scripts/nodes/merge/merge-worker.ts'])
    expect(run.layers).toEqual(['bus:merge'])
    expect(run.tests).toEqual(['scripts/tests/bus/merge-worker.test.ts'])
  })

  it('a change in the core runs the core and every dependent layer', () => {
    const run = layersRun(['scripts/core/db.ts'])
    expect(run.layers).toEqual(['bus-core', 'bus:merge', 'bus:review', 'ladder'])
    expect(run.tests).toEqual([
      'scripts/tests/bus/merge-worker.test.ts',
      'scripts/tests/bus/review-service.test.ts',
      'scripts/tests/ghosts/launch.test.ts',
    ])
  })

  it('a non-code file in a layer folder runs the layers of the code beside it, not the full run', () => {
    const graph: Graph = new Map([...GRAPH, ['scripts/nodes/launch/launch-worker.ts', []], ['scripts/tests/bus/launch-worker.test.ts', ['scripts/nodes/launch/launch-worker.ts']]])
    const run = selectRun(['scripts/nodes/launch/header.md'], graph, () => '')
    if (run.kind !== 'layers')
      throw new Error(`expected a layer run, got: ${run.why}`)
    expect(run.layers).toContain('bus:launch')
    expect(run.tests).toContain('scripts/tests/bus/launch-worker.test.ts')
  })

  it('a path in no layer of the graph takes the full run', () => {
    expect(selectRun(['CONTRIBUTING.md'], GRAPH, () => '').kind).toBe('full')
    expect(selectRun(['scripts/bus/unknown.ts'], GRAPH, () => '').kind).toBe('full')
    expect(selectRun([], GRAPH, () => '').kind).toBe('full')
  })

  it('a changeset path keeps the run on layers and adds no test the graph lacks, while .changeset/config.json still takes the full run', () => {
    expect(selectRun(['.changeset/hygiene.md'], GRAPH, () => '')).toEqual({ kind: 'layers', layers: [], tests: [] })
    expect(layersRun(['.changeset/hygiene.md', 'scripts/nodes/merge/merge-worker.ts'])).toEqual(layersRun(['scripts/nodes/merge/merge-worker.ts']))
    expect(selectRun(['.changeset/config.json'], GRAPH, () => '').kind).toBe('full')
  })

  it('a change with a changeset note selects the changeset tests', () => {
    const reader = 'tests/changesets-one-line.test.ts'
    const graph: Graph = new Map([...GRAPH, [reader, []]])
    expect(selectRun(['.changeset/hygiene.md'], graph, () => '')).toEqual({ kind: 'layers', layers: [], tests: [reader] })
    const run = selectRun(['.changeset/hygiene.md', 'scripts/nodes/merge/merge-worker.ts'], graph, () => '')
    expect(run).toEqual({ kind: 'layers', layers: ['bus:merge'], tests: ['scripts/tests/bus/merge-worker.test.ts', reader] })
    expect(selectRun(['scripts/nodes/merge/merge-worker.ts'], graph, () => '')).toEqual({ kind: 'layers', layers: ['bus:merge'], tests: ['scripts/tests/bus/merge-worker.test.ts'] })
  })

  it('a change to src/card/risk.ts runs the morse tests that read its rule', () => {
    const graph: Graph = new Map([...GRAPH, ['src/card/risk.ts', []], ['scripts/tests/morse/cli.test.ts', []], ['scripts/tests/morse/rules.test.ts', []]])
    const run = selectRun(['src/card/risk.ts'], graph, () => '')
    expect(run.kind === 'layers' ? run.tests : run.why).toEqual(['scripts/tests/morse/cli.test.ts', 'scripts/tests/morse/rules.test.ts'])
  })

  it('a change to the test infrastructure every test runs under takes the full run', () => {
    const graph: Graph = new Map([...GRAPH, ['scripts/scratch/vitest-bus.ts', []], ['scripts/ci/shard.ts', []]])
    for (const file of ['vitest.config.ts', 'vitest-workspace.ts', 'scripts/scratch/vitest-setup.ts', 'scripts/scratch/vitest-bus.ts', 'scripts/ci/shard.ts', 'scripts/ci/test-weights.json'])
      expect(selectRun([file, 'scripts/nodes/merge/merge-worker.ts'], graph, () => '').kind).toBe('full')
  })

  it('a test that spawns a changed script is selected though it imports nothing', () => {
    const run = layersRun(['scripts/notes/print.ts'], test => test === 'scripts/tests/notes/spawn.test.ts' ? 'tsx scripts/notes/print.ts' : '')
    expect(run.tests).toEqual(['scripts/tests/notes/spawn.test.ts'])
  })

  it('a file a module reads as text selects the tests of that module', () => {
    const page = 'scripts/cli/board-page/script.js'
    const reader = 'scripts/cli/board-page/page-scripts.ts'
    const graph: Graph = new Map([
      ...GRAPH,
      [page, []],
      [reader, []],
      ['scripts/tests/cli/board-live-filter.test.ts', [reader]],
      ['scripts/tests/cli/board-ui-v4.test.ts', [reader]],
    ])
    const text = (module: string): string => module === reader ? 'readFileSync(path.join(import.meta.dirname, \'script.js\'), \'utf8\')' : ''
    const run = selectRun([page], graph, text)
    expect(run).toMatchObject({ kind: 'layers', tests: ['scripts/tests/cli/board-live-filter.test.ts', 'scripts/tests/cli/board-ui-v4.test.ts'] })
  })

  it('the name of an imported module selects nothing: its importers already reach it', () => {
    const run = layersRun(['scripts/nodes/merge/merge-worker.ts'], module => module === 'scripts/notes/print.ts' ? 'merge-worker.ts' : '')
    expect(run.tests).toEqual(['scripts/tests/bus/merge-worker.test.ts'])
  })

  it('the CI selection holds every test of the registry tier', () => {
    const tier = ['scripts/tests/contract/seal.test.ts', 'scripts/tests/policy/rules.test.ts', 'tests/contract/surface.test.ts']
    const graph: Graph = new Map([...GRAPH, ...tier.map(test => [test, []] as const)])
    const changed = ['scripts/nodes/merge/merge-worker.ts']
    expect(registryTier(graph, () => '')).toEqual(tier)
    expect(selectRun(changed, graph, () => '')).toMatchObject({ tests: ['scripts/tests/bus/merge-worker.test.ts'] })
    expect(ciRun(changed, graph, () => '')).toEqual({ kind: 'layers', layers: ['bus:merge'], tests: ['scripts/tests/bus/merge-worker.test.ts', ...tier] })
    expect(ciRun(['vitest.config.ts'], graph, () => '').kind).toBe('full')
  })

  it('a test that walks the scripts or src tree is selected by a change it neither imports nor names', () => {
    const scan = '[\'scripts\', \'src\'].flatMap(root => readdirSync(path.join(REPO_ROOT, root), { recursive: true }))'
    const run = layersRun(['scripts/nodes/merge/merge-worker.ts'], test => test === 'scripts/tests/notes/spawn.test.ts' ? scan : '')
    expect(run.tests).toEqual(['scripts/tests/bus/merge-worker.test.ts', 'scripts/tests/notes/spawn.test.ts'])
  })

  it('a change in src/ui/lore/lore.ts selects tests/dependency-policy.test.ts, which scans src without importing it', () => {
    const graph: Graph = new Map([
      ['src/ui/lore/lore.ts', []],
      ['tests/dependency-policy.test.ts', []],
    ])
    const run = selectRun(['src/ui/lore/lore.ts'], graph, () => '')
    expect(run).toMatchObject({ kind: 'layers', tests: ['tests/dependency-policy.test.ts'] })
  })

  it('a change in src/failure.ts selects tests/cli-exit-codes.test.ts', () => {
    const graph: Graph = new Map([
      ['src/failure.ts', []],
      ['src/program.ts', ['src/failure.ts']],
      ['src/cli.ts', ['src/program.ts']],
      ['tests/cli-process.ts', []],
      ['tests/cli-exit-codes.test.ts', ['tests/cli-process.ts']],
      ['tests/unrelated.test.ts', []],
    ])
    const text = (file: string) => file === 'tests/cli-process.ts' ? 'spawn(node, [\'src/cli.ts\'])' : ''
    const run = selectRun(['src/failure.ts'], graph, text)
    expect(run).toMatchObject({ kind: 'layers', tests: ['tests/cli-exit-codes.test.ts'] })
  })

  it('a change in src/ui/lore/lore.ts selects tests/delivery-boundary.test.ts, which builds the bundle from the tsup config', () => {
    const graph: Graph = new Map([
      ['src/ui/lore/lore.ts', []],
      ['tests/delivery-boundary.test.ts', []],
    ])
    expect(selectRun(['src/ui/lore/lore.ts'], graph, () => '')).toMatchObject({ kind: 'layers', tests: ['tests/delivery-boundary.test.ts'] })
  })

  it('a change in scripts/ladder/launch.ts selects scripts/tests/shredder/owner-merges.test.ts, which lists the directory', () => {
    const graph: Graph = new Map([
      ['scripts/ladder/launch.ts', []],
      ['scripts/tests/shredder/owner-merges.test.ts', []],
    ])
    expect(selectRun(['scripts/ladder/launch.ts'], graph, () => '')).toMatchObject({ kind: 'layers', tests: ['scripts/tests/shredder/owner-merges.test.ts'] })
  })

  it('a test that names a changed script only by its file name is selected', () => {
    const run = layersRun(['scripts/notes/print.ts'], test => test === 'scripts/tests/notes/spawn.test.ts' ? 'tsx print.ts' : '')
    expect(run.tests).toEqual(['scripts/tests/notes/spawn.test.ts'])
  })

  it('a change to only a test file selects that test', () => {
    const run = layersRun(['scripts/tests/bus/merge-worker.test.ts'])
    expect(run.tests).toEqual(['scripts/tests/bus/merge-worker.test.ts'])
  })

  it('every tree walker and spawner of the open trace runs on a change it neither imports nor names', () => {
    const graph: Graph = new Map([
      ['scripts/notes/print.ts', []],
      ...EVERY_CHANGE_READERS.map(test => [test, []] as const),
    ])
    const run = selectRun(['scripts/notes/print.ts'], graph, () => '')
    expect(run).toMatchObject({ kind: 'layers', tests: [...EVERY_CHANGE_READERS].sort() })
    expect(TRACED_TREE_WALKERS).toHaveLength(26)
    expect(TRACED_TREE_SPAWNERS).toHaveLength(45)
  })

  it('every tree walker and spawner of the open trace runs on a change of only changeset notes', () => {
    const reader = 'tests/changesets-one-line.test.ts'
    const graph: Graph = new Map([[reader, []], ...EVERY_CHANGE_READERS.map(test => [test, []] as const)])
    expect(selectRun(['.changeset/hygiene.md'], graph, () => '')).toEqual({ kind: 'layers', layers: [], tests: [...new Set([reader, ...EVERY_CHANGE_READERS])].sort() })
  })

  it('every tree walker and spawner of the open trace is a test file of the repository', () => {
    const repository = path.resolve(import.meta.dirname, '..', '..', '..')
    expect(EVERY_CHANGE_READERS.filter(test => !existsSync(path.join(repository, test)))).toEqual([])
  })

  it('a template change runs its declared readers and the tests naming its path, not the whole bus layer', () => {
    const template = 'templates/base/AGENTS.md.eta'
    const graph: Graph = new Map([
      ['src/materialize/templates.ts', []],
      ['tests/init.test.ts', ['src/materialize/templates.ts']],
      ['tests/agents-template.test.ts', []],
      ['scripts/core/queue.ts', []],
      ['scripts/tests/bus/queue.test.ts', ['scripts/core/queue.ts']],
    ])
    const text = (file: string): string => ({ 'tests/agents-template.test.ts': `read('${template}')`, 'scripts/core/queue.ts': `path.join('templates', 'base')`, 'scripts/tests/bus/queue.test.ts': `'templates/'` })[file] ?? ''
    const run = selectRun([template], graph, text)
    if (run.kind !== 'layers')
      throw new Error(`expected a layer run, got: ${run.why}`)
    expect(run.tests).toEqual(['tests/agents-template.test.ts', 'tests/init.test.ts'])
  })

  it('a contract record runs its declared readers and the tests naming its path, not the whole bus layer', () => {
    const schema = 'contract/contours/ledger-row.schema.json'
    const graph: Graph = new Map([
      ['scripts/ladder/watch-ledger.ts', []],
      ['scripts/tests/ghosts/watch-ledger.test.ts', ['scripts/ladder/watch-ledger.ts']],
      ['scripts/core/queue.ts', []],
      ['scripts/tests/bus/queue.test.ts', ['scripts/core/queue.ts']],
    ])
    const text = (file: string): string => ({ 'scripts/core/queue.ts': `path.join('contract', 'contours')`, 'scripts/tests/bus/queue.test.ts': `'contract/'` })[file] ?? ''
    const run = selectRun([schema], graph, text)
    if (run.kind !== 'layers')
      throw new Error(`expected a layer run, got: ${run.why}`)
    expect(run.tests).toEqual(['scripts/tests/ghosts/watch-ledger.test.ts'])
  })

  it('every declared path reader is a module of the repository', () => {
    const repository = path.resolve(import.meta.dirname, '..', '..', '..')
    expect(Object.values(DECLARED_PATH_READERS).flat().filter(module => !existsSync(path.join(repository, module)))).toEqual([])
  })

  it('a path in no layer still takes the full run beside the tree walkers and spawners', () => {
    const graph: Graph = new Map(EVERY_CHANGE_READERS.map(test => [test, []] as const))
    expect(selectRun(['loose/unread.ts'], graph, () => '')).toMatchObject({ kind: 'full' })
  })

  it('a change outside every scanned tree does not add the scanning tests', () => {
    const graph: Graph = new Map([
      ['scripts/notes/print.ts', []],
      ['tests/dependency-policy.test.ts', []],
    ])
    const run = selectRun(['scripts/notes/print.ts'], graph, () => '')
    expect(run).toMatchObject({ kind: 'layers', tests: [] })
  })
})

describe('the window gate of D-194 takes the CI selection by layers', () => {
  const graph: Graph = new Map([
    ...GRAPH,
    ['tests/package-scripts.ts', []],
    ['tests/contributing-scripts.test.ts', ['tests/package-scripts.ts']],
    ['tests/harness-membership.test.ts', ['tests/package-scripts.ts']],
  ])

  it('the window gate for a change to a package.json script selects tests/contributing-scripts.test.ts and tests/harness-membership.test.ts', () => {
    expect(windowGate(['package.json'], graph, () => '')).toEqual({ kind: 'layers', layers: [], tests: ['tests/contributing-scripts.test.ts', 'tests/harness-membership.test.ts'] })
    expect(selectRun(['package.json'], graph, () => '').kind).toBe('full')
  })

  it('the window gate adds the package.json readers to the layers the rest of the change reaches', () => {
    expect(windowGate(['package.json', 'scripts/nodes/merge/merge-worker.ts'], graph, () => '')).toEqual({
      kind: 'layers',
      layers: ['bus:merge'],
      tests: ['scripts/tests/bus/merge-worker.test.ts', 'tests/contributing-scripts.test.ts', 'tests/harness-membership.test.ts'],
    })
  })

  it('the window gate takes the full run when the rest of a package.json change reaches no layer', () => {
    const run = windowGate(['package.json', 'CONTRIBUTING.md'], graph, () => '')
    expect(run).toEqual(selectRun(['CONTRIBUTING.md'], graph, () => ''))
    expect(run.kind).toBe('full')
  })

  it('the window gate is the CI selection for a change without package.json', () => {
    for (const changed of [['scripts/core/db.ts'], ['CONTRIBUTING.md'], []])
      expect(windowGate(changed, graph, () => '')).toEqual(selectRun(changed, graph, () => ''))
  })

  it('the window gate prints the vitest command of its tests, or says there is none', () => {
    const some = { kind: 'layers' as const, layers: ['bus:merge'], tests: ['a.test.ts', 'b.test.ts'] }
    const none = { kind: 'layers' as const, layers: [], tests: [] }
    expect(windowLines(some)).toBe(`${runSummary(some)}\nWindow gate (D-194): the card's witnesses, then pnpm exec vitest run a.test.ts b.test.ts, pnpm typecheck and pnpm lint, each as its own command.`)
    expect(windowLines(none)).toBe(`${runSummary(none)}\nWindow gate (D-194): the card's witnesses, then no test file, pnpm typecheck and pnpm lint, each as its own command.`)
  })

  it('the changed paths of a tree are the diff against the merge base and the untracked files, each once', () => {
    expect(changedPathsOf('a.ts\nb.ts\n', 'b.ts\nc.ts\n')).toEqual(['a.ts', 'b.ts', 'c.ts'])
    expect(changedPathsOf('', '')).toEqual([])
  })
})

describe('the lines written for the workflow are the contract with ci.yml', () => {
  it('gives the tests of a layer run separated by spaces', () => {
    expect(outputLines({ kind: 'layers', layers: ['src'], tests: ['a', 'b'] })).toBe('full=false\ntests=a b\n')
  })

  it('gives no tests for a full run', () => {
    expect(outputLines({ kind: 'full', why: 'no changed path was given' })).toBe('full=true\ntests=\n')
  })

  it('an empty selection is reported as a full run', () => {
    const run = reportedRun({ kind: 'layers', layers: ['notes'], tests: [] })
    expect(outputLines(run)).toBe('full=true\ntests=\n')
    expect(runSummary(run)).toMatch(/^Full run: /)
    const selected = { kind: 'layers' as const, layers: ['src'], tests: ['a'] }
    expect(reportedRun(selected)).toBe(selected)
  })
})

describe('the changed paths come from argv, or from NUL-separated stdin under --stdin', () => {
  it('keeps argv paths when --stdin is absent', async () => {
    expect(await pathsOf(['a.ts', 'b.ts'], () => Readable.from(['ignored']))).toEqual(['a.ts', 'b.ts'])
  })

  it('splits stdin on NUL and drops the empty tail', async () => {
    expect(await pathsOf(['--stdin'], () => Readable.from(['src/a.ts\0docs/b md\0']))).toEqual(['src/a.ts', 'docs/b md'])
  })

  it('reads no path from an empty stdin', async () => {
    expect(await pathsOf(['--stdin'], () => Readable.from([]))).toEqual([])
  })

  it('reads a list longer than a pipe holds to its end when it arrives in parts cut inside a path', async () => {
    const paths = Array.from({ length: 2000 }, (_, index) => `scripts/core/session/a-long-enough-path-${index}.ts`)
    const listed = paths.map(entry => `${entry}\0`).join('')
    expect(listed.length).toBeGreaterThan(65536)
    expect(await pathsOf(['--stdin'], () => Readable.from([listed.slice(0, 65536), listed.slice(65536)]))).toEqual(paths)
  })
})

const SELECT_ENTRY = path.resolve(import.meta.dirname, '..', '..', 'ci', 'select.ts')

function selectWithNoBaseInTheClone(args: readonly string[]): { status: number | null, stdout: string, stderr: string } {
  const bin = mkdtempSync(path.join(tmpdir(), 'select-base-bin-'))
  try {
    writeFileSync(path.join(bin, 'git'), '#!/bin/sh\nexit 1\n')
    chmodSync(path.join(bin, 'git'), 0o755)
    const env = { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH ?? ''}`, GITHUB_OUTPUT: '', GITHUB_STEP_SUMMARY: '' }
    return spawnSync(process.execPath, ['--import', import.meta.resolve('tsx'), SELECT_ENTRY, ...args], { encoding: 'utf8', env })
  }
  finally {
    rmSync(bin, { recursive: true, force: true })
  }
}

describe('the select entry refuses a base this clone does not have', () => {
  it.each([
    { base: CI_BASE, args: [] },
    { base: 'no-such-base', args: [BASE_FLAG, 'no-such-base'] },
  ])('exits red naming $base and selects nothing', ({ base, args }) => {
    const run = selectWithNoBaseInTheClone(args)
    expect(run.status).toBe(1)
    expect(run.stderr).toContain(`the base ${base} is not in this clone`)
    expect(run.stdout).toBe('')
  })
})

const CRUISER_CONFIG = readFileSync(path.resolve(import.meta.dirname, '..', '..', '..', '.dependency-cruiser.mjs'), 'utf8')

function configPattern(name: string): RegExp {
  const literal = new RegExp(`const ${name} = '(.*)'`).exec(CRUISER_CONFIG)?.[1]
  if (literal === undefined)
    throw new Error(`${name} is not declared in .dependency-cruiser.mjs`)
  return new RegExp(literal.replaceAll('\\\\', '\\'))
}

const BUS_CORE = configPattern('BUS_CORE')
const BUS_SERVICE = configPattern('BUS_SERVICE')

describe('the layer patterns of the selector are the ones of the dependency-cruiser config', () => {
  const samples = [
    'scripts/core/db.ts',
    'scripts/core/reducer.ts',
    'scripts/core/sqlite.ts',
    'scripts/core/stored.ts',
    'scripts/core/identifiers.ts',
    'scripts/nodes/merge/merge-worker.ts',
    'scripts/nodes/review/review-executor.ts',
    'scripts/ladder/ladder-starter.ts',
    'scripts/cli/check-catalog.ts',
    'scripts/supervisor/review-bg.ts',
    'scripts/ci/layers.ts',
  ]

  it('matches the same files as the config for the core and for the services', () => {
    for (const sample of samples) {
      expect(CORE_PATTERN.test(sample)).toBe(BUS_CORE.test(sample))
      expect(SERVICE_PATTERN.test(sample)).toBe(BUS_SERVICE.test(sample))
    }
  })

  it('names a layer for each sample', () => {
    expect(samples.map(layerOf)).toEqual(['bus-core', 'bus-core', 'bus-core', 'bus-core', 'bus-core', 'bus:merge', 'bus:review', 'bus:ladder', 'cli', 'supervisor', 'ci'])
  })
})
