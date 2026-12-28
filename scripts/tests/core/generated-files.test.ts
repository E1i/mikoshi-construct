import type { DatabaseSync as Database } from 'node:sqlite'
import type { ShiftTask } from '../../../src/card/task-file.js'
import type { Graph } from '../../ci/layers.js'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { isTest, selectRun } from '../../ci/layers.js'
import { cruise } from '../../ci/select.js'
import { catalogDocumentReads, catalogModules, catalogTests } from '../../cli/check-catalog.js'
import { CONCEPTS } from '../../contract/factory/concepts.js'
import { findSites } from '../../contract/factory/overlaps.js'
import { RATCHET_RECORD } from '../../contract/ratchet.js'
import { MAY_USE_KIND, MODULES_KIND } from '../../core/layout/declarations.js'
import { GENERATED_FILES as REEXPORTED } from '../../core/layout/factory-paths.js'
import { admittedBySource, APPEND_ONLY_LOGS, commandLine, FACTORY_CONCEPT_FOLDER, GENERATED_FILES, GENERATED_PATHS, generatorOf, GENERATORS_OF_FILES, isRebuiltOnUpdate, isRowRegistry, judgedBySource, pathCovers, pathsRebuiltBy, RATCHET_FILE, rebuildsOf, REBUILT_FOLDER_PATHS, REBUILT_ON_UPDATE, ROW_REGISTRIES, SHARED_APPEND_PATHS, sourceTouched, twinOf } from '../../core/layout/generated-files.js'
import { orderDeclarationsAt } from '../../core/order/overlap.js'
import { readLayerMap, recordsOf } from '../../core/quality/layer-map.js'
import { taskConflicts } from '../../nodes/launch/overlap.js'
import { sharedAppendFiles } from '../../nodes/launch/shared-files.js'
import { mainMergeInCardTree } from '../../ports/main-merge.js'
import { catalogIn } from '../ci/catalog-in.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const OWNER = 'scripts/core/layout/generated-files.ts'
const SLOW = 300_000
const FACTORY = GENERATED_FILES.factory.path
const OWN = 'scripts/own.ts'
const OUTSIDE = '.changeset/shared.md'
const REBUILT_TEXT = 'rebuilt\n'
const CONTRACT_LAYER_READER = 'tests/contract/ratchet.test.ts'

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function temporaryRoot(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'generated-files-'))
  roots.push(root)
  return root
}

function write(tree: string, file: string, text: string): void {
  mkdirSync(path.dirname(path.join(tree, file)), { recursive: true })
  writeFileSync(path.join(tree, file), text)
}

function git(cwd: string, args: string[]): string {
  return execFileSync('git', ['-C', cwd, '-c', 'user.name=bus', '-c', 'user.email=bus@example.invalid', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
}

function commitAll(tree: string, message: string): string {
  git(tree, ['add', '-A'])
  git(tree, ['commit', '-q', '-m', message])
  return git(tree, ['rev-parse', 'HEAD'])
}

interface Moved { file: string, card: string, main: string }

function bench(moves: readonly Moved[]) {
  const root = temporaryRoot()
  const origin = path.join(root, 'origin.git')
  const seed = path.join(root, 'seed')
  const tree = path.join(root, 'tree')
  const branch = 'feat/card-1'
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin])
  execFileSync('git', ['clone', '-q', origin, seed], { stdio: 'ignore' })
  git(seed, ['checkout', '-q', '-b', 'main'])
  write(seed, OWN, 'base\n')
  for (const { file } of moves)
    write(seed, file, 'base\n')
  commitAll(seed, 'base')
  git(seed, ['push', '-q', 'origin', 'main'])
  execFileSync('git', ['clone', '-q', '-b', 'main', origin, tree], { stdio: 'ignore' })
  git(tree, ['checkout', '-q', '-b', branch])
  write(tree, OWN, 'card version\n')
  for (const { file, card } of moves)
    write(tree, file, card)
  const head = commitAll(tree, 'card work')
  git(tree, ['push', '-q', 'origin', branch])
  for (const { file, main } of moves)
    write(seed, file, main)
  write(seed, 'scripts/main-moved.ts', 'main\n')
  commitAll(seed, 'main moves')
  git(seed, ['push', '-q', 'origin', 'main'])
  return { tree, origin, branch, head, card: { cardId: 1, branch, head, outsideTheCard: (files: string[]) => files } }
}

function task(id: number, touches: string[]): ShiftTask {
  return { id, file: `${id}.md`, branch: `feat/${id}`, touches, body: '' } as unknown as ShiftTask
}

interface Catalog { db: Database, graph: Graph, text: (test: string) => string }

const catalog = ((): (() => Catalog) => {
  let built: Catalog | undefined
  return () => {
    if (built === undefined) {
      const graph = cruise()
      const text = (test: string): string => readFileSync(path.join(REPO_ROOT, test), 'utf8')
      const tests = catalogTests({ graph, testText: text, cards: [], briefs: [], journal: '' })
      const db = new DatabaseSync(':memory:')
      catalogIn(db).write({ tests, mutations: [], modules: catalogModules(graph), documentReads: catalogDocumentReads(graph, text) })
      built = { db, graph, text }
    }
    return built
  }
})()

describe('the one list of generated files', () => {
  const concepts = CONCEPTS.filter(concept => concept.id === 'generated-files')

  it('a generated path literal outside the owner is red', () => {
    const fixture = temporaryRoot()
    write(fixture, 'scripts/stray.ts', `export const stray = '${FACTORY}'\n`)
    write(fixture, OWNER, `export const owned = '${FACTORY}'\n`)
    write(fixture, 'src/clean.ts', 'export const clean = 1\n')
    expect(findSites(fixture, concepts).map(site => site.file)).toEqual(['scripts/stray.ts'])
    expect(findSites(REPO_ROOT, concepts)).toEqual([])
  }, SLOW)

  it('names its owner, and the ratified record agrees', () => {
    const accepted = JSON.parse(readFileSync(path.join(REPO_ROOT, 'contract/accepted.json'), 'utf8')) as { concepts: Record<string, { owner: string }> }
    expect(concepts[0]).toMatchObject({ owner: OWNER, ownerExists: true })
    expect(accepted.concepts['generated-files']!.owner).toBe(OWNER)
    expect(REEXPORTED).toBe(GENERATED_FILES)
  })

  it('keeps the ratchet record apart from the detector and under the name its own module gives it', () => {
    expect(RATCHET_FILE.path).toBe(RATCHET_RECORD)
    expect(GENERATED_PATHS).not.toContain(RATCHET_RECORD)
  })

  it('renders a rebuild as the command line a brief states', () => {
    expect(commandLine(GENERATED_FILES.surface.rebuild)).toBe('pnpm contract:update')
    expect(rebuildsOf([GENERATED_FILES.surface.path, FACTORY])).toEqual([GENERATED_FILES.factory.rebuild])
    expect(rebuildsOf([RATCHET_RECORD, GENERATED_FILES.earlierCarriers.path])).toEqual([GENERATED_FILES.earlierCarriers.rebuild, RATCHET_FILE.rebuild])
  })

  it('the rebuild of the factory contract writes the command surface as well, and nothing else', () => {
    expect(pathsRebuiltBy(GENERATED_FILES.factory.rebuild).sort()).toEqual([FACTORY, `${FACTORY_CONCEPT_FOLDER}/`, GENERATED_FILES.surface.path].sort())
    expect(pathsRebuiltBy(RATCHET_FILE.rebuild)).toEqual([RATCHET_RECORD])
  })

  it('every path the owner rebuilds on an update or appends to is either shared in the manifest or derived at launch, and the manifest shares only such paths or generated rows', () => {
    const manifest = sharedAppendFiles(REPO_ROOT)
    const derived = orderDeclarationsAt(REPO_ROOT).derived
    expect(SHARED_APPEND_PATHS).toEqual([...REBUILT_ON_UPDATE.map(row => row.path), ...APPEND_ONLY_LOGS])
    expect(manifest).toEqual(expect.arrayContaining([...ROW_REGISTRIES]))
    expect([...SHARED_APPEND_PATHS, ...ROW_REGISTRIES, ...GENERATED_PATHS, GENERATED_FILES.knownViolations.path]).toEqual(expect.arrayContaining(manifest))
    expect(SHARED_APPEND_PATHS.filter(file => !manifest.includes(file)).filter(file => !derived.includes(file))).toEqual([])
    expect(derived.every(file => isRebuiltOnUpdate(file))).toBe(true)
  })

  it('an append-only log is shared by cards and never rebuilt on an update', () => {
    for (const log of APPEND_ONLY_LOGS) {
      expect(isRebuiltOnUpdate(log)).toBe(false)
      expect(rebuildsOf([log])).toEqual([])
    }
    expect(isRebuiltOnUpdate(GENERATED_FILES.factory.path)).toBe(true)
  })

  it('a row registry is one of the two folders of declarations the modules are read from, and is never rebuilt on an update', () => {
    expect(ROW_REGISTRIES).toEqual([MODULES_KIND, MAY_USE_KIND].map(kind => `declarations/${kind}/**`))
    expect(isRowRegistry('declarations/modules/ports.json')).toBe(true)
    expect(isRowRegistry('declarations/may-use/ui.json')).toBe(true)
    expect(isRowRegistry('declarations/modules-of-old/ports.json')).toBe(false)
    expect(isRowRegistry('declarations/generated/factory.json')).toBe(false)
    expect(isRebuiltOnUpdate('declarations/modules/ports.json')).toBe(false)
  })

  it('every file in the concept folder of the factory contract is rebuilt by contract:update, and a file beside the folder is not', () => {
    expect(FACTORY_CONCEPT_FOLDER).toBe('contract/factory')
    expect(isRebuiltOnUpdate(`${FACTORY_CONCEPT_FOLDER}/laws.json`)).toBe(true)
    expect(rebuildsOf([`${FACTORY_CONCEPT_FOLDER}/bus.events.jsonl`])).toEqual([GENERATED_FILES.factory.rebuild])
    expect(isRebuiltOnUpdate(`${FACTORY_CONCEPT_FOLDER}.md`)).toBe(false)
    expect(pathCovers(`${FACTORY_CONCEPT_FOLDER}/`, `${FACTORY_CONCEPT_FOLDER}/card.json`)).toBe(true)
    expect(pathCovers(FACTORY, `${FACTORY}x`)).toBe(false)
    expect(REBUILT_FOLDER_PATHS).toEqual([`${FACTORY_CONCEPT_FOLDER}/`])
  })

  it('a file in the concept folder answers to the factory contract as its twin, and any other file answers for itself', () => {
    expect(twinOf(`${FACTORY_CONCEPT_FOLDER}/card.json`)).toBe(FACTORY)
    expect(twinOf(`${FACTORY_CONCEPT_FOLDER}.md`)).toBe(`${FACTORY_CONCEPT_FOLDER}.md`)
    expect(twinOf(GENERATED_FILES.surface.path)).toBe(GENERATED_FILES.surface.path)
  })

  it('two cards sharing only a generated file do not overlap', () => {
    const shared = sharedAppendFiles(REPO_ROOT)
    for (const file of shared) {
      expect(taskConflicts([task(1, [file, 'scripts/a.ts']), task(2, [file, 'scripts/b.ts'])], shared)).toEqual([])
      expect(taskConflicts([task(1, [file]), task(2, [file])])).toHaveLength(1)
    }
    expect(taskConflicts([task(1, ['scripts/a.ts']), task(2, ['scripts/a.ts'])], shared)).toHaveLength(1)
  })
})

describe('an update on a card that carries a generated file', () => {
  function rebuilding(file: string, calls: (readonly string[])[]) {
    return (cwd: string, args: readonly string[]) => {
      calls.push(args)
      write(cwd, file, REBUILT_TEXT)
      return { status: 0, stderr: '' }
    }
  }

  it('an update rebuilds the generated files on a rebase', () => {
    const { tree, origin, branch, head, card } = bench([{ file: FACTORY, card: 'card version\n', main: 'main version\n' }])
    const calls: (readonly string[])[] = []
    const outcome = mainMergeInCardTree(git, () => tree, rebuilding(FACTORY, calls))(card)
    const merged = git(tree, ['rev-parse', 'HEAD'])
    expect(outcome).toEqual({ kind: 'merged', to: merged, tookMain: [], rebuilt: [FACTORY] })
    expect(calls).toEqual([GENERATED_FILES.factory.rebuild])
    expect(readFileSync(path.join(tree, FACTORY), 'utf8')).toBe(REBUILT_TEXT)
    expect(git(tree, ['status', '--porcelain'])).toBe('')
    expect(git(tree, ['rev-list', '--parents', '-n', '1', merged]).split(' ')).toEqual([merged, head, git(tree, ['rev-parse', 'origin/main'])])
    expect(git(origin, ['rev-parse', `refs/heads/${branch}`])).toBe(merged)
  })

  it('rebuilds a generated file the card changed even when the merge is clean, and takes main on the rest', () => {
    const { tree, card } = bench([
      { file: GENERATED_FILES.surface.path, card: 'card\nbase\n', main: 'base\nmain\n' },
      { file: OUTSIDE, card: 'card version\n', main: 'main version\n' },
    ])
    const calls: (readonly string[])[] = []
    const outcome = mainMergeInCardTree(git, () => tree, rebuilding(GENERATED_FILES.surface.path, calls))(card)
    expect(outcome).toMatchObject({ kind: 'merged', tookMain: [OUTSIDE], rebuilt: [GENERATED_FILES.surface.path] })
    expect(calls).toEqual([GENERATED_FILES.surface.rebuild])
    expect(readFileSync(path.join(tree, OUTSIDE), 'utf8')).toBe('main version\n')
    expect(readFileSync(path.join(tree, GENERATED_FILES.surface.path), 'utf8')).toBe(REBUILT_TEXT)
  })

  it('runs no rebuild for a card that carries no generated file', () => {
    const { tree, card } = bench([{ file: OUTSIDE, card: 'card\n', main: 'main\n' }])
    const calls: (readonly string[])[] = []
    expect(mainMergeInCardTree(git, () => tree, rebuilding(FACTORY, calls))(card)).toMatchObject({ kind: 'merged', rebuilt: [] })
    expect(calls).toEqual([])
  })

  it('a failed rebuild leaves the tree at the head and pushes nothing', () => {
    const { tree, origin, branch, head, card } = bench([{ file: FACTORY, card: 'card version\n', main: 'main version\n' }])
    const outcome = mainMergeInCardTree(git, () => tree, () => ({ status: 1, stderr: 'broken\n' }))(card)
    expect(outcome).toMatchObject({ kind: 'refused' })
    expect(outcome.kind === 'refused' && outcome.why).toContain('pnpm contract:update exited 1: broken')
    expect(git(tree, ['rev-parse', 'HEAD'])).toBe(head)
    expect(git(origin, ['rev-parse', `refs/heads/${branch}`])).toBe(head)
  })

  it('a generated file does not hide a conflict inside the card touches', () => {
    const { tree, head, card } = bench([
      { file: FACTORY, card: 'card version\n', main: 'main version\n' },
      { file: 'scripts/inside.ts', card: 'card version\n', main: 'main version\n' },
    ])
    const outcome = mainMergeInCardTree(git, () => tree, rebuilding(FACTORY, []))({ ...card, outsideTheCard: () => [] })
    expect(outcome).toEqual({ kind: 'inside', files: ['scripts/inside.ts'] })
    expect(git(tree, ['rev-parse', 'HEAD'])).toBe(head)
  })

  it('a conflict on a concept file of the factory contract is settled as a twin, rebuilt and re-added into the merge commit, and never counted as the card\'s own', () => {
    const concept = `${FACTORY_CONCEPT_FOLDER}/laws.json`
    const { tree, origin, branch, card } = bench([{ file: concept, card: 'card version\n', main: 'main version\n' }])
    const calls: (readonly string[])[] = []
    const outcome = mainMergeInCardTree(git, () => tree, rebuilding(concept, calls))({ ...card, outsideTheCard: () => [] })
    const merged = git(tree, ['rev-parse', 'HEAD'])
    expect(outcome).toEqual({ kind: 'merged', to: merged, tookMain: [], rebuilt: [concept] })
    expect(calls).toEqual([GENERATED_FILES.factory.rebuild])
    expect(git(tree, ['show', `HEAD:${concept}`])).toBe(REBUILT_TEXT.trim())
    expect(git(tree, ['status', '--porcelain'])).toBe('')
    expect(git(origin, ['rev-parse', `refs/heads/${branch}`])).toBe(merged)
  })
})

describe('the registry of generated files, their generators and inputs', () => {
  const REQUIRED = ['scripts/cli/board-page/ui-version.json', 'contract/factory/files.entries~+7e.jsonl', FACTORY, GENERATED_FILES.moduleFiles.path, GENERATED_FILES.surface.path, 'scripts/core/events/events.ts', 'scripts/core/layout/factory-paths.ts', 'scripts/core/quality/layer-map.json']

  it('names a generator with inputs for every twin the law admits by its source', () => {
    for (const file of REQUIRED) {
      expect(generatorOf(file), file).not.toBeNull()
      expect(generatorOf(file)!.inputs.length, file).toBeGreaterThan(0)
      expect(judgedBySource(file), file).toBe(true)
    }
    expect(generatorOf('scripts/core/layout/generated-files.ts')).toBeNull()
    expect(judgedBySource('architecture/composition/init.yaml')).toBe(false)
  })

  it('admits a twin when a touch reaches an input of its generator, in either direction', () => {
    expect(admittedBySource('scripts/core/events/events.ts', ['declarations/events/card.admitted.json'])).toBe(true)
    expect(admittedBySource(GENERATED_FILES.moduleFiles.path, ['declarations/**'])).toBe(true)
    expect(admittedBySource(GENERATED_FILES.surface.path, ['src/commands/doctor/'])).toBe(true)
    expect(admittedBySource(FACTORY, ['docs/cli.md'])).toBe(false)
    expect(sourceTouched(FACTORY, ['scripts/core/events/events.ts'])).toBe(false)
  })

  it('admits a twin whose head text is the one on main, and nothing that no generator writes', () => {
    expect(admittedBySource(FACTORY, ['docs/cli.md'], () => true)).toBe(true)
    expect(admittedBySource('docs/cli.md', ['docs/**'], () => true)).toBe(false)
    expect(admittedBySource(GENERATED_FILES.knownViolations.path, ['scripts/**'], () => true)).toBe(false)
    expect(GENERATORS_OF_FILES.map(entry => entry.twin)).toEqual(expect.arrayContaining([`${FACTORY_CONCEPT_FOLDER}/`]))
  })
})

describe('the layer of the contract records', () => {
  it('a change to contract/ratchet.json selects its readers, not the full run', () => {
    const { graph, text } = catalog()
    const run = selectRun([RATCHET_RECORD], graph, text)
    expect(run.kind).toBe('layers')
    const tests = run.kind === 'layers' ? run.tests : []
    expect(tests).toEqual(expect.arrayContaining([CONTRACT_LAYER_READER, 'tests/contract/factory.test.ts', 'scripts/tests/bus/ratchet-merge-policy.test.ts']))
    expect(tests).not.toContain('scripts/tests/bus/answer-ci-log.test.ts')
    const allTests = [...graph.keys()].filter(isTest)
    for (const record of recordsOf(readLayerMap())) {
      const recordRun = selectRun([record], graph, text)
      const readers = allTests.filter(test => text(test).includes(path.posix.basename(record)))
      expect(readers.length).toBeGreaterThan(0)
      expect(recordRun.kind === 'layers' ? recordRun.tests : []).toEqual(expect.arrayContaining(readers))
    }
  }, SLOW)
})
