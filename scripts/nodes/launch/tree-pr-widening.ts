import type { AdmittedReach } from '../../../src/commands/intake/check.js'
import type { BusCatalog } from '../../ci/card-runs.js'
import type { CompositionRecord, FollowingReach, GrownDerived, RefusedDerived } from '../../policy/touch-scope.js'
import type { GhRunner } from '../../ports/gh.js'
import type { GitCommand, TreeRun } from '../../ports/git.js'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { importersOf, TestCoverage } from '../../../src/card/covering-tests.js'
import { COVERING_REASON, layerMasksOf } from '../../../src/card/grammar.js'
import { admittedReachOf, FOLLOWING_REASON } from '../../../src/commands/intake/check.js'
import { cardReadingOf } from '../../ci/card-runs.js'
import { SANDBOX_FAILING_LIST } from '../../ci/sandbox-failing.js'
import { WEIGHTS_PATH } from '../../ci/weights-law.js'
import { parseCompositionModel } from '../../composition/model.js'
import { repositoryRoot } from '../../core/layout/built-entry.js'
import { FACTORY_ROOT } from '../../core/layout/factory-paths.js'
import { twinOf } from '../../core/layout/generated-files.js'
import { growthToAsk } from '../../policy/derived-files.js'
import { COMPOSITION_ROOT, DERIVED_REGISTRY, derivedVerdictOf, followsTouches, isRegisteredDerived, neverFollows, pathsOutside, runsCover, TEST_ROOTS } from '../../policy/touch-scope.js'
import { pnpmRerun, treeReading } from '../../ports/git.js'

export const PR_BASE = 'origin/main'
const COMPOSITION_MODEL_SUFFIX = '.yaml'

export function readOrNull(file: string): string | null {
  try {
    return readFileSync(file, 'utf8')
  }
  catch {
    return null
  }
}

export const MERGE_HEAD = 'MERGE_HEAD'

export function mergeInProgress(git: GitCommand, worktree: string): boolean {
  try {
    git(worktree, ['rev-parse', '-q', '--verify', MERGE_HEAD])
    return true
  }
  catch {
    return false
  }
}

function mainInTheBranch(git: GitCommand, worktree: string): string | null {
  if (mergeInProgress(git, worktree))
    return MERGE_HEAD
  try {
    return git(worktree, ['merge-base', PR_BASE, 'HEAD']).trim() || null
  }
  catch {
    return null
  }
}

export function namesTheWeightsTable(touches: readonly string[]): boolean {
  return touches.includes(WEIGHTS_PATH)
}

export function weightsTableAsOnMain(git: GitCommand, worktree: string, touches: readonly string[]): boolean {
  const main = namesTheWeightsTable(touches) ? null : mainInTheBranch(git, worktree)
  if (main === null || git(worktree, ['diff', '--name-only', main, '--', WEIGHTS_PATH]).trim() === '')
    return false
  if (git(worktree, ['ls-tree', '--name-only', main, '--', WEIGHTS_PATH]).trim() === '')
    return false
  git(worktree, ['checkout', main, '--', WEIGHTS_PATH])
  return true
}

export function weightsTableLine(card: string): string {
  return `${card}: its touches do not name ${WEIGHTS_PATH}, so the node put the file back to what main holds; only the recompute card of the bus carries the table (D-600)`
}

export interface TouchesFollowed {
  followed: string[]
  outside: string[]
}

function worktreeFiles(git: GitCommand, worktree: string): string[] {
  return listedOrNone(() => git(worktree, ['ls-files', '--cached', '--others', '--exclude-standard']))
}

export function worktreeCoverage(git: GitCommand, worktree: string): TestCoverage {
  return new TestCoverage(() => worktreeFiles(git, worktree), file => readOrNull(path.join(worktree, file)))
}

export interface CardConcept {
  touches: readonly string[]
  creates: readonly string[]
  ownerPath: (file: string) => boolean
}

export interface ConceptRules {
  reaches: (file: string, concept: CardConcept) => boolean
  neverFollows: (file: string, concept: CardConcept) => boolean
  testRoots: readonly string[]
}

export interface ConceptWidening {
  widened: string[]
  outside: string[]
}

export type Importers = ReadonlyMap<string, readonly string[]>

export interface WidenedPath {
  path: string
  reason: string
}

export const CONCEPT_RULES: ConceptRules = {
  reaches: (file, concept) => pathsOutside(concept.touches, concept.creates, [file]).length === 0,
  neverFollows: (file, concept) => isRegisteredDerived(file) || neverFollows(file, { touches: [...concept.touches], added: new Set(), compositionRecords: [] }),
  testRoots: TEST_ROOTS,
}

export const CONCEPT_WIDENING_REASON = 'outside the touches, and neither R1, nor reserved to the owner, nor a registered derived file: the node adds such a path itself and goes on, with no window shard and no owner wait (law 1 of 0.52)'

const NEW_FILE = /^[^/*#]+(?:\/[^/*#]+)*\/[^/*#]+\.[a-z]\w*$/i
export const isNewFile = (worktree: string, file: string): boolean => NEW_FILE.test(file) && !file.split('/').includes('..') && existsSync(path.join(worktree, file.split('/')[0]!)) && !existsSync(path.join(worktree, file))
export const NO_IMPORT_LINK = 'no import link to a touch: the tie is data, a source scan or none'

const TEST_KEYED_RECORDS: ReadonlySet<string> = new Set([path.relative(repositoryRoot(import.meta.dirname, '../../..'), SANDBOX_FAILING_LIST)])
const MODULE_GRAPH_SOURCE = `${FACTORY_ROOT}/contract/factory/modules.ts`

function isModuleRegistry(file: string): boolean {
  const { moduleDeclarations, declarationSuffix } = DERIVED_REGISTRY
  return file === MODULE_GRAPH_SOURCE || (path.posix.dirname(file) === moduleDeclarations && file.endsWith(declarationSuffix))
}

function guarded(file: string, concept: CardConcept, rules: ConceptRules): boolean {
  return file === WEIGHTS_PATH || concept.ownerPath(file) || rules.neverFollows(file, concept)
}

export function conceptWidening(outside: readonly string[], concept: CardConcept, rules: ConceptRules): ConceptWidening {
  return { widened: outside.filter(file => !guarded(file, concept, rules)), outside: outside.filter(file => guarded(file, concept, rules)) }
}

function wideningReason(file: string, concept: CardConcept, rules: ConceptRules, importers: Importers): string {
  if (rules.testRoots.some(root => file.startsWith(`${root}/`)))
    return 'a file under a test root'
  if (TEST_KEYED_RECORDS.has(file))
    return 'a record keyed by test'
  if (isModuleRegistry(file))
    return 'the module registry'
  const touched = (candidate: string): boolean => rules.reaches(candidate, concept)
  const imported = [...importers].find(([target, files]) => touched(target) && files.includes(file))?.[0]
  if (imported !== undefined)
    return `imports the touched ${imported}`
  const importing = importers.get(file) ?? []
  const importer = importing.find(touched) ?? importing[0]
  return importer === undefined ? NO_IMPORT_LINK : `imported by the ${touched(importer) ? 'touched' : 'untouched'} ${importer}`
}

export function widenedPaths(widened: readonly string[], concept: CardConcept, rules: ConceptRules, importers: () => Importers): WidenedPath[] {
  const read = widened.length === 0 ? new Map<string, string[]>() : importers()
  return widened.map(file => ({ path: file, reason: wideningReason(file, concept, rules, read) }))
}

function widenedEntry(file: string): string {
  return `- widened \`${file}\` — `
}

export function unlistedWidened(body: string, widened: readonly WidenedPath[]): WidenedPath[] {
  const lines = body.split('\n').map(line => line.trim())
  return widened.filter(each => !lines.some(line => line.startsWith(widenedEntry(each.path))))
}

export function bodyListing(body: string, widened: readonly WidenedPath[]): string {
  const unlisted = unlistedWidened(body, widened)
  return unlisted.length === 0 ? body : `${body}\n\nWidened by the node outside the card's touches:\n\n${unlisted.map(each => `${widenedEntry(each.path)}${each.reason}`).join('\n')}`
}

export function refuseUnlisted(body: string, widened: readonly WidenedPath[]): void {
  const unlisted = unlistedWidened(body, widened)
  if (unlisted.length > 0)
    throw new Error(`the pull request body does not list the widened ${unlisted.map(each => each.path).join(', ')} with a reason, so nothing is published`)
}

export function listWidenedOnPr(gh: GhRunner, pr: string, widened: readonly WidenedPath[]): void {
  const bodyOnGitHub = (): string => gh(['pr', 'view', pr, '--json', 'body', '-q', '.body']).trimEnd()
  const body = bodyOnGitHub()
  if (unlistedWidened(body, widened).length === 0)
    return
  gh(['pr', 'edit', pr, '--body', bodyListing(body, widened)])
  refuseUnlisted(bodyOnGitHub(), widened)
}

export function worktreeImporters(git: GitCommand, worktree: string): Map<string, string[]> {
  return importersOf(worktreeFiles(git, worktree), file => readOrNull(path.join(worktree, file)))
}

function listedOrNone(list: () => string): string[] {
  try {
    return list().split('\n').filter(file => file !== '')
  }
  catch {
    return []
  }
}

function addedSinceBase(git: GitCommand, worktree: string, files: readonly string[]): Set<string> {
  const atBase = new Set(listedOrNone(() => git(worktree, ['ls-tree', '-r', '--name-only', PR_BASE])))
  return new Set(atBase.size === 0 ? [] : files.filter(file => !atBase.has(file)))
}

function recordAtBase(git: GitCommand, worktree: string, file: string): CompositionRecord[] {
  try {
    return [parseCompositionModel(git(worktree, ['show', `${PR_BASE}:${file}`]), file)]
  }
  catch {
    return []
  }
}

export function compositionRecordsAtBase(git: GitCommand, worktree: string): CompositionRecord[] {
  return listedOrNone(() => git(worktree, ['ls-tree', '-r', '--name-only', PR_BASE, `${COMPOSITION_ROOT}/`]))
    .filter(file => file.endsWith(COMPOSITION_MODEL_SUFFIX))
    .flatMap(file => recordAtBase(git, worktree, file))
}

export interface DerivedSplit {
  followed: string[]
  refused: RefusedDerived[]
  grown: GrownDerived[]
  rest: string[]
}

export function derivedSplit(git: GitCommand, worktree: string, outside: readonly string[], run: TreeRun, allowances: readonly string[] = [], closedWaitTexts: readonly string[] = []): DerivedSplit {
  const derived = outside.filter(isRegisteredDerived)
  const rest = outside.filter(file => !isRegisteredDerived(file))
  if (derived.length === 0)
    return { followed: [], refused: [], grown: [], rest }
  const verdict = derivedVerdictOf(derived, treeReading(git, worktree, PR_BASE, run))
  const grown = growthToAsk(verdict.grown, allowances, closedWaitTexts)
  const stillGrown = new Set(grown.map(each => each.file))
  const allowed = verdict.grown.map(each => each.file).filter(file => !stillGrown.has(file))
  return { followed: inOrderOf(derived, verdict.followed, allowed), refused: verdict.refused, grown, rest }
}

function heldBack(split: DerivedSplit): string[] {
  return [...split.refused.map(each => each.file), ...split.grown.map(each => each.file)]
}

export function inOrderOf(outside: readonly string[], ...lists: (readonly string[])[]): string[] {
  const kept = new Set(lists.flat())
  return outside.filter(file => kept.has(file))
}

export function touchesFollowed(outside: readonly string[], reach: FollowingReach, coverage: TestCoverage): TouchesFollowed {
  if (outside.length === 0)
    return { followed: [], outside: [] }
  const covering = new Set(coverage.of(reach.touches))
  const followsAsItself = (file: string): boolean => file !== WEIGHTS_PATH && !neverFollows(file, reach) && (covering.has(file) || followsTouches(file, reach))
  const follows = (file: string): boolean => followsAsItself(twinOf(file))
  return { followed: outside.filter(follows), outside: outside.filter(file => !follows(file)) }
}

function admittedMasksOf(cardBody: string | null, reach: AdmittedReach): string[] {
  return reach.touches.length === 0 && reach.runs.length === 0 ? [] : layerMasksOf(cardBody ?? '')
}

export function answerFollowed(git: GitCommand, worktree: string, outside: readonly string[], cardId: number, cardBody: string | null, coverage: TestCoverage, catalog: BusCatalog, run: TreeRun = pnpmRerun, allowances: readonly string[] = []): TouchesFollowed {
  const reach = admittedReachOf(cardId, cardBody)
  const { runs } = cardReadingOf(reach.touches, reach.runs, admittedMasksOf(cardBody, reach), catalog)
  const unrun = outside.filter(file => !runsCover(file, runs))
  if (unrun.length === 0)
    return { followed: [], outside: [] }
  const derived = derivedSplit(git, worktree, unrun, run, allowances)
  const touched = touchesFollowed(derived.rest, { touches: reach.touches, added: addedSinceBase(git, worktree, derived.rest), compositionRecords: compositionRecordsAtBase(git, worktree) }, coverage)
  return { followed: inOrderOf(unrun, touched.followed, derived.followed), outside: inOrderOf(unrun, touched.outside, heldBack(derived)) }
}

export function followedLine(followed: readonly string[]): string {
  return `Touches followed: ${followed.join(', ')} (${COVERING_REASON}; ${FOLLOWING_REASON})`
}

export interface OwnerHearing {
  allowances?: (cardId: number) => readonly string[]
  closedWaitTexts?: (cardId: number) => readonly string[]
}

export interface OwnerHeard {
  allowances: readonly string[]
  closedWaitTexts: readonly string[]
}

export function ownerHeardOn(ports: OwnerHearing, cardId: number | undefined): OwnerHeard {
  if (cardId === undefined)
    return { allowances: [], closedWaitTexts: [] }
  return { allowances: ports.allowances?.(cardId) ?? [], closedWaitTexts: ports.closedWaitTexts?.(cardId) ?? [] }
}
