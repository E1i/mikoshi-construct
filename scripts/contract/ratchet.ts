import type { LawCells } from '../nodes/laws.js'
import type { GitRunner } from '../ports/git.js'
import type { ModuleGraphSpec, ModulesSection } from './factory/modules.js'
import type { BoundarySide, MovedEdges } from './module-graph/boundary.js'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { repositoryRoot } from '../core/built-entry.js'
import { gapRows, LAW_CELLS } from '../nodes/laws.js'
import { processGit } from '../ports/git.js'
import { FACTORY_CONTRACT, graphOfSection, MODULE_GRAPH, SOURCE_TREES } from './factory/modules.js'
import { findSites, overlapsSection } from './factory/overlaps.js'
import { parsedFiles } from './factory/walk.js'
import { BOUNDARY_PREFIX, boundaryNumbers, boundaryReport, exportedNames, identifiedViolations, movedRows } from './module-graph/boundary.js'
import { buildImportGraph, isCodeFile } from './module-graph/imports.js'
import { ownerOf, sourceFiles } from './module-graph/ownership.js'

const REPO_ROOT = repositoryRoot(import.meta.dirname, '../..')
const THRESHOLD_KEY = 'threshold'
const LINE_SCOPE_KEY = 'lines-scope:non-test-code-in-scripts-and-src'
const MAIN_REFS = ['origin/main', 'main']
const DEPENDENCIES = 'node_modules'
const OUTPUT_LIMIT = 1 << 30
const GIT_TIMEOUT_MS = 60_000
const TIMED = { timeoutMs: GIT_TIMEOUT_MS }
const TIMED_LISTING = { maxBuffer: OUTPUT_LIMIT, timeoutMs: GIT_TIMEOUT_MS }
const RENAMED = /^R\d*$/
const CI_EVENT = 'GITHUB_EVENT_NAME'
const MERGE_COMMIT_EVENTS = new Set(['pull_request', 'merge_group'])
const FIRST_PARENT = 'HEAD^1'
const SECOND_PARENT = 'HEAD^2'
const GATED_MODULE = 'bus'
const GATE_TREES = [...SOURCE_TREES, 'tests']
const TEST_FILE = /\.test\.m?ts$/
const ADDED = 'A'

export type SpecReader = (tree: string) => ModuleGraphSpec

type PublishedModules = Omit<ModulesSection, 'composition_imports'> & Partial<Pick<ModulesSection, 'composition_imports'>>

export interface BaseSources {
  mainRefs?: readonly string[]
  git?: GitRunner
  env?: Readonly<Record<string, string | undefined>>
}

export interface MoveSources extends BaseSources {
  headSpec?: ModuleGraphSpec
  readSpec?: SpecReader
}

export const LAW_GAP_PREFIX = 'law-gaps:'

export const GATE_PREFIX = 'gate:'

export const RATCHET_RECORD = 'contract/ratchet.json'

export const GATE_BUS_KEY = `${GATE_PREFIX}${GATED_MODULE}`

export type RatchetNumbers = Record<string, number>

export function overlapNumbers(section: Record<string, Record<string, number>>): RatchetNumbers {
  return Object.fromEntries(Object.entries(section).map(([concept, files]) =>
    [`overlaps:${concept}`, Object.values(files).reduce((sum, count) => sum + count, 0)]))
}

export function bigFileNumbers(root: string, threshold: number): RatchetNumbers {
  return Object.fromEntries(parsedFiles(root)
    .map(({ file, source }) => [file, source.text.trimEnd().split('\n').length] as const)
    .filter(([, lines]) => lines > threshold)
    .map(([file, lines]) => [`lines:${file}`, lines]))
}

export function lawGapNumbers(cells: LawCells = LAW_CELLS): RatchetNumbers {
  return Object.fromEntries(gapRows(cells).map(({ law, node }) => [`${LAW_GAP_PREFIX}${law}:${node}`, 1]))
}

function importersOf(root: string, files: readonly string[], code: readonly string[]): Map<string, string[]> {
  const importers = new Map<string, string[]>()
  for (const { from, to } of buildImportGraph(root, files, code))
    importers.set(to, [...importers.get(to) ?? [], from])
  return importers
}

function reachedBackFrom(seeds: readonly string[], importers: ReadonlyMap<string, readonly string[]>): Set<string> {
  const reached = new Set(seeds)
  const frontier = [...seeds]
  for (let file = frontier.pop(); file !== undefined; file = frontier.pop()) {
    for (const importer of (importers.get(file) ?? []).filter(importer => !reached.has(importer))) {
      reached.add(importer)
      frontier.push(importer)
    }
  }
  return reached
}

function gatedTestFiles(root: string, spec: ModuleGraphSpec, module: string): string[] {
  const files = sourceFiles(root, GATE_TREES.filter(tree => existsSync(path.join(root, tree))))
  const code = files.filter(isCodeFile)
  const reached = reachedBackFrom(code.filter(file => ownerOf(spec, file).includes(module)), importersOf(root, files, code))
  return code.filter(file => TEST_FILE.test(file) && reached.has(file))
}

export function gateNumbers(root: string, spec: ModuleGraphSpec = MODULE_GRAPH, module: string = GATED_MODULE): RatchetNumbers {
  return { [`${GATE_PREFIX}${module}`]: gatedTestFiles(root, spec, module).length }
}

export function generateNumbers(root: string, threshold: number): RatchetNumbers {
  return { [THRESHOLD_KEY]: threshold, [LINE_SCOPE_KEY]: 1, ...overlapNumbers(overlapsSection(findSites(root))), ...bigFileNumbers(root, threshold), ...lawGapNumbers(), ...boundaryNumbers(boundaryReport(root).violations), ...gateNumbers(root) }
}

function beyondMoved(key: string, moved: number, growth: number): string {
  if (moved === 0)
    return ''
  return key === GATE_BUS_KEY ? `, ${growth - moved} beyond the ${moved} new bus witness files the merge raises it by` : `, ${growth - moved} beyond the ${moved} edges an ownership move carries`
}

export function ratchetBreaks(recorded: RatchetNumbers, generated: RatchetNumbers, movedByOwnership: ReadonlyMap<string, number> = new Map()): string[] {
  const keys = [...new Set([...Object.keys(recorded), ...Object.keys(generated)])].sort()
  return keys.flatMap((key) => {
    const [held, now] = [recorded[key] ?? 0, generated[key] ?? 0]
    const moved = movedByOwnership.get(key) ?? 0
    if (now > held && now - held <= moved)
      return []
    if (now > held)
      return [`${key} grew from ${held} to ${now}${beyondMoved(key, moved, now - held)}: raising it is a change of ${RATCHET_RECORD} that carries the owner's decision`]
    if (now < held)
      return [`${key} went down from ${held} to ${now}: lower it in ${RATCHET_RECORD} in this pull request`]
    return []
  })
}

export function grownBoundaryRows(recorded: RatchetNumbers, generated: RatchetNumbers): string[] {
  return Object.keys(generated).filter(key => key.startsWith(BOUNDARY_PREFIX) && generated[key]! > (recorded[key] ?? 0)).sort()
}

function commitOf(root: string, revision: string, git: GitRunner): string | undefined {
  const commit = git.readOrNull(root, ['rev-parse', '--verify', '--quiet', `${revision}^{commit}`], TIMED)?.trim()
  return commit === '' ? undefined : commit
}

function firstParentOfMergeCommit(root: string, git: GitRunner): string | undefined {
  return commitOf(root, SECOND_PARENT, git) === undefined ? undefined : commitOf(root, FIRST_PARENT, git)
}

function mergeBaseWith(root: string, mainRefs: readonly string[], git: GitRunner): string | undefined {
  return mainRefs.map(ref => git.readOrNull(root, ['merge-base', 'HEAD', ref], TIMED)?.trim()).find(base => base !== undefined && base !== '')
}

function unreachableBase(mainRefs: readonly string[], event: string | undefined): string {
  const where = event === undefined ? 'outside CI' : `on a ${event} run`
  return `the boundary ratchet finds no base for this branch ${where}: HEAD is not a pull request merge commit with both parents fetched, and it has no merge-base with ${mainRefs.join(' or ')}. A grown boundary row cannot be read as an ownership move without the commit the branch left from — fetch main locally, or check out with fetch-depth 2 in CI`
}

export function branchBase(root: string, sources: BaseSources = {}): string {
  const git = sources.git ?? processGit
  const mainRefs = sources.mainRefs ?? MAIN_REFS
  const event = (sources.env ?? process.env)[CI_EVENT]
  const firstParent = event !== undefined && MERGE_COMMIT_EVENTS.has(event) ? firstParentOfMergeCommit(root, git) : undefined
  const base = firstParent ?? mergeBaseWith(root, mainRefs, git)
  if (base === undefined)
    throw new Error(unreachableBase(mainRefs, event))
  return base
}

export function renamesSince(root: string, base: string, git: GitRunner = processGit): Map<string, string> {
  const rows = (git.readOrNull(root, ['diff', '--name-status', '-M', base], TIMED_LISTING) ?? '').split('\n').map(line => line.split('\t'))
  return new Map(rows.filter(([status, was, now]) => RENAMED.test(status ?? '') && was !== undefined && now !== undefined).map(([, was, now]) => [was!, now!]))
}

function treeAt(root: string, commit: string, git: GitRunner): string {
  const tree = mkdtempSync(path.join(tmpdir(), 'ratchet-base-'))
  execFileSync('tar', ['-x', '-C', tree], { timeout: GIT_TIMEOUT_MS, killSignal: 'SIGKILL', input: git.readBytes(root, ['archive', '--format=tar', commit], OUTPUT_LIMIT, TIMED) })
  if (existsSync(path.join(root, DEPENDENCIES)))
    symlinkSync(path.join(root, DEPENDENCIES), path.join(tree, DEPENDENCIES))
  return tree
}

export function specInTree(tree: string): ModuleGraphSpec {
  const { modules } = JSON.parse(readFileSync(path.join(tree, FACTORY_CONTRACT), 'utf8')) as { modules: PublishedModules }
  return graphOfSection({ ...modules, composition_imports: modules.composition_imports ?? {} })
}

function sideOf(root: string, spec: ModuleGraphSpec): BoundarySide {
  return { spec, violations: identifiedViolations(root, spec), exportsOf: exportedNames(root) }
}

export function ownershipMoves(root: string, grown: readonly string[], sources: MoveSources = {}): MovedEdges {
  if (grown.length === 0)
    return new Map()
  const git = sources.git ?? processGit
  const base = branchBase(root, sources)
  const readSpec = sources.readSpec ?? specInTree
  const tree = treeAt(root, base, git)
  try {
    return movedRows(sideOf(tree, readSpec(tree)), sideOf(root, sources.headSpec ?? MODULE_GRAPH), grown, renamesSince(root, base, git))
  }
  finally {
    rmSync(tree, { recursive: true, force: true })
  }
}

function recordAt(root: string, commit: string, git: GitRunner): RatchetNumbers {
  return JSON.parse(git.readOrNull(root, ['show', `${commit}:${RATCHET_RECORD}`], TIMED) ?? '{}') as RatchetNumbers
}

export function rowsGrownOverBase(root: string, head: RatchetNumbers, judged: (key: string) => boolean, sources: MoveSources = {}): string[] {
  const base = recordAt(root, branchBase(root, sources), sources.git ?? processGit)
  const grown = Object.keys(head).filter(key => judged(key) && head[key]! > (base[key] ?? 0)).sort()
  const moved = ownershipMoves(root, grown.filter(key => key.startsWith(BOUNDARY_PREFIX)), sources)
  return grown.filter(key => head[key]! - (base[key] ?? 0) > (moved.get(key) ?? 0))
}

function gateBase(root: string, sources: BaseSources): string {
  const git = sources.git ?? processGit
  const base = branchBase(root, sources)
  return base === commitOf(root, 'HEAD', git) ? commitOf(root, FIRST_PARENT, git) ?? base : base
}

function addedIn(root: string, range: readonly string[], git: GitRunner): string[] {
  const listed = git.readOrNull(root, ['diff', '--name-status', '-M', ...range], TIMED_LISTING)
  if (listed === null)
    throw new Error(`the bus gate cannot list the files added over ${range.join('..')} within ${GIT_TIMEOUT_MS / 1000}s: the base is not in this clone or git did not answer, so the new bus witness files are not counted — fetch the base, or check out with fetch-depth 2 in CI`)
  const rows = listed.split('\n').map(line => line.split('\t'))
  return rows.filter(([status, file]) => status === ADDED && file !== undefined).map(([, file]) => file!)
}

export function addedSince(root: string, base: string, git: GitRunner = processGit): Set<string> {
  const untracked = (git.readOrNull(root, ['ls-files', '--others', '--exclude-standard'], TIMED_LISTING) ?? '').split('\n')
  return new Set([...addedIn(root, [base], git), ...untracked.filter(file => file !== '')])
}

function busTestsAmong(gated: readonly string[], added: ReadonlySet<string>): string[] {
  return gated.filter(file => added.has(file))
}

export function newBusTestFiles(root: string, sources: MoveSources = {}): string[] {
  return busTestsAmong(gatedTestFiles(root, sources.headSpec ?? MODULE_GRAPH, GATED_MODULE), addedSince(root, gateBase(root, sources), sources.git ?? processGit))
}

export function newBusTestFilesAt(root: string, commit: string, sources: MoveSources = {}): string[] {
  const git = sources.git ?? processGit
  const tree = treeAt(root, commit, git)
  try {
    return busTestsAmong(gatedTestFiles(tree, (sources.readSpec ?? specInTree)(tree), GATED_MODULE), new Set(addedIn(root, [`${commit}^1`, commit], git)))
  }
  finally {
    rmSync(tree, { recursive: true, force: true })
  }
}

export function gateGrowthCarriedByMerge(root: string, recorded: RatchetNumbers, generated: RatchetNumbers, sources: MoveSources = {}): MovedEdges {
  if ((generated[GATE_BUS_KEY] ?? 0) <= (recorded[GATE_BUS_KEY] ?? 0))
    return new Map()
  return new Map([[GATE_BUS_KEY, newBusTestFiles(root, sources).length]])
}

export function checkRatchet(root: string, recorded: RatchetNumbers, generated: RatchetNumbers, sources: MoveSources = {}): string[] {
  return ratchetBreaks(recorded, generated, new Map([...ownershipMoves(root, grownBoundaryRows(recorded, generated), sources), ...gateGrowthCarriedByMerge(root, recorded, generated, sources)]))
}

export function readRatchet(root: string): RatchetNumbers {
  return JSON.parse(readFileSync(path.join(root, RATCHET_RECORD), 'utf8')) as RatchetNumbers
}

export function thresholdOf(recorded: RatchetNumbers): number {
  const threshold = recorded[THRESHOLD_KEY]
  if (threshold === undefined)
    throw new Error(`${RATCHET_RECORD} holds no ${THRESHOLD_KEY}`)
  return threshold
}

export function renderRatchet(numbers: RatchetNumbers): string {
  return `${JSON.stringify(Object.fromEntries(Object.keys(numbers).sort().map(key => [key, numbers[key]!])), null, 2)}\n`
}

const NEW_BUS_TEST_FILES_FLAG = '--new-bus-test-files'

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const measured = process.argv.indexOf(NEW_BUS_TEST_FILES_FLAG)
  if (measured !== -1)
    process.stdout.write(`${JSON.stringify(newBusTestFilesAt(REPO_ROOT, process.argv[measured + 1] ?? 'HEAD'))}\n`)
  else
    writeFileSync(path.join(REPO_ROOT, RATCHET_RECORD), renderRatchet(generateNumbers(REPO_ROOT, thresholdOf(readRatchet(REPO_ROOT)))))
}
