import type { Contour } from '../../../src/card/grammar.js'
import type { ShiftTask } from '../../../src/card/task-file.js'
import type { PushPolicy } from '../../../src/commands/attach/record.js'
import type { CompanionRow } from '../../../src/commands/intake/check.js'
import type { BusCatalog } from '../../ci/card-runs.js'
import type { Prediction } from '../../policy/morse/rules.js'
import type { GrownDerived, RefusedDerived } from '../../policy/touch-scope.js'
import type { GhRunner } from '../../ports/gh.js'
import type { TreeRun } from '../../ports/git.js'
import type { CardConcept, OwnerHeard, OwnerHearing, TouchesFollowed, WidenedPath } from './tree-pr-widening.js'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { CARD_PATH_REASON, layerMasksOf, runsOf } from '../../../src/card/grammar.js'
import { COMPANION_TABLE, PACKAGE_MANIFEST, publishedRootsOf } from '../../../src/commands/intake/check.js'
import { readShiftGate } from '../../../src/manifest.js'
import { cardReadingOf } from '../../ci/card-runs.js'
import { commandLine, FACTORY_CONCEPT_FOLDER, GENERATED_FILES, pathCovers, pathsRebuiltBy } from '../../core/layout/generated-files.js'
import { classify, MorseRefusal } from '../../policy/morse/rules.js'
import { pathWithoutMatrix } from '../../policy/policy.js'
import { matchGlob } from '../../policy/shredder/glob.js'
import { derivedGrowthLine, derivedRefusalLine, isRegisteredDerived, OWNER_MERGES, pathsOutside, runsCover } from '../../policy/touch-scope.js'
import { ownerGlobs } from '../../policy/widening.js'
import { changedFilesFrom } from '../../ports/diff.js'
import { pnpmRerun, throughGitPort } from '../../ports/git.js'
import { unselectedWitnessesOf } from '../../ports/witnesses.js'
import { matrixCountLineOf, unselectedGap } from './tree-pr-format.js'
import { bodyListing, compositionRecordsAtBase, CONCEPT_RULES, conceptWidening, derivedSplit, followedLine, inOrderOf, listWidenedOnPr, MERGE_HEAD, mergeInProgress, ownerHeardOn, PR_BASE, readOrNull, refuseUnlisted, touchesFollowed, weightsTableAsOnMain, weightsTableLine, widenedPaths, worktreeCoverage, worktreeImporters } from './tree-pr-widening.js'

export const REFUSAL_REASONS = {
  'stale-base': 'a',
  'no-changeset': 'a',
  'no-matrix-line': 'a',
  'twin-unbuilt': 'a',
  'derived-unreproduced': 'a',
  'witness-unselected': 'a',
  'outside-touches': 'b',
  'no-card-body': 'c',
  'card-unparsed': 'c',
  'commit-push-failed': 'c',
  'no-pr-url': 'c',
} as const

export type RefusalReason = keyof typeof REFUSAL_REASONS
export type RefusalClass = typeof REFUSAL_REASONS[RefusalReason]

export interface Gap {
  reason: RefusalReason
  task: string
  paths: string[]
}

export type TreePr = { kind: 'pr', number: string, followed: string[], widened?: string[] } | { kind: 'clean' } | { kind: 'kept' } | { kind: 'problem', why: string, gaps: Gap[] }

export interface Refusal {
  code: string
  class: RefusalClass
  tasks: string[]
  paths: string[]
}

const CLASS_WEIGHT: Record<RefusalClass, number> = { a: 0, b: 1, c: 2 }

export function refusalOf(gaps: readonly Gap[]): Refusal {
  const worst = gaps.map(gap => REFUSAL_REASONS[gap.reason]).reduce((left, right) => CLASS_WEIGHT[right] > CLASS_WEIGHT[left] ? right : left)
  const decisive = gaps.filter(gap => REFUSAL_REASONS[gap.reason] === worst)
  return {
    code: `${worst}:${[...new Set(decisive.map(gap => gap.reason))].sort().join('+')}`,
    class: worst,
    tasks: decisive.map(gap => gap.task).filter(task => task !== ''),
    paths: decisive.flatMap(gap => gap.paths),
  }
}

export function faultGaps(reason: RefusalReason): Gap[] {
  return [{ reason, task: '', paths: [] }]
}

export type TwinRebuild = (cwd: string, args: readonly string[]) => { status: number | null, stderr: string }

export interface TreePrPorts extends OwnerHearing {
  git: (cwd: string, args: string[]) => string
  gh: GhRunner
  pushPolicy?: (worktree: string) => PushPolicy
  rebuild?: TwinRebuild
  ownerWait?: OwnerWaitOpener
}

export type OwnerWaitOpener = (cardId: number | null, text: string) => string

const PR_URL_NUMBER = /\/pull\/(\d+)\s*$/

function firstLine(text: string): string {
  return text.split('\n').find(line => line.trim() !== '')?.trim() ?? ''
}

export interface TreeCard {
  branch: string
  title: string
  commitMessage: string
  cardLine: string
  contour: Contour
  touches: string[]
  creates?: readonly string[]
  runs: string[]
  namedPathReason: string | null
  fullReading?: string
  cardId?: number
  cardBody?: string
}

export type PathCard = Pick<TreeCard, 'contour' | 'namedPathReason'>

export function pathCardOf(task: Pick<ShiftTask, 'card' | 'body'>): PathCard {
  return { contour: task.card.contour, namedPathReason: CARD_PATH_REASON.exec(task.body)?.[1]?.trim() ?? null }
}

export function shiftTreeCard(task: ShiftTask, catalog: BusCatalog, creates: readonly string[] = []): TreeCard {
  const { runs, fullReading } = cardReadingOf(task.touches, runsOf(task.body), layerMasksOf(task.body), catalog)
  return {
    branch: task.branch,
    title: `${task.card.name} (#${task.id})`,
    commitMessage: `${task.card.name} (#${task.id})\n\nCommitted by the shift from the card's worktree after its session ended.`,
    cardLine: task.card.line,
    ...pathCardOf(task),
    touches: task.touches,
    runs,
    cardBody: task.body,
    ...(creates.length === 0 ? {} : { creates }),
    ...(Number.isInteger(Number(task.id)) ? { cardId: Number(task.id) } : {}),
    ...(fullReading === undefined ? {} : { fullReading }),
  }
}

const SHIFTED_RANGE = `${PR_BASE}...HEAD`
const PUBLISHED_CODE = COMPANION_TABLE.find(row => row.kind === 'published code') as CompanionRow
const CHANGESET_FILE = /^\.changeset\/(?!readme\.md$)[^/]+\.md$/i
const REPORTED_REASON = `cheap holds by the session report's D-76 reason: `
const PATH_LINE = /^Path: (?:cheap|ladder) · [^\r\n]*/m
const CHEAP_DEFAULT_REASON = 'cheap holds as the default path of D-224'
const REMOVED_LINE = /^-(?!--)(.*)$/gm
const IMPORT_OR_BLANK = /^\s*(?:import\s.*)?$/

interface DiffEntry {
  path: string
  status: string
}

function nameStatusOf(git: TreePrPorts['git'], worktree: string): string {
  return git(worktree, ['diff', '--no-renames', '-z', '--name-status', SHIFTED_RANGE])
}

function diffEntriesOf(nameStatus: string): DiffEntry[] {
  const records = nameStatus.split('\0').filter(record => record !== '')
  return Array.from({ length: Math.floor(records.length / 2) }, (_, index) => ({ status: records[2 * index]!, path: records[2 * index + 1]! }))
}

function removesOnlyImportsOrBlanks(git: TreePrPorts['git'], worktree: string, files: string[]): boolean {
  const patch = git(worktree, ['diff', '--no-renames', '-U0', SHIFTED_RANGE, '--', ...files])
  return [...patch.matchAll(REMOVED_LINE)].every(([, line]) => IMPORT_OR_BLANK.test(line!))
}

function reportPathReason(report: string | null): string | null {
  return report === null ? null : CARD_PATH_REASON.exec(report)?.[1]?.trim() ?? null
}

function pathReason(git: TreePrPorts['git'], worktree: string, card: PathCard, prediction: Prediction, reported: string | null): string {
  if (prediction.verdict === card.contour)
    return `the card's contour and MORSE agree`
  if (card.contour === 'ladder')
    return 'the card takes the ladder by its contour where MORSE predicts cheap'
  if (card.namedPathReason !== null)
    return `cheap holds by the card's D-76 reason: ${card.namedPathReason}`
  if (reported !== null)
    return `${REPORTED_REASON}${reported}`
  if (prediction.rule === 'tests-shrunk' && removesOnlyImportsOrBlanks(git, worktree, prediction.why))
    return `cheap holds: the shrunk test files are ${prediction.why.join(', ')}, and every line the diff removes from them is an import or blank`
  return CHEAP_DEFAULT_REASON
}

interface ShiftedPath {
  line: string
  files: DiffEntry[]
}

function predictedLine(git: TreePrPorts['git'], worktree: string, card: PathCard, reported: string | null, nameStatus: string): string {
  try {
    const prediction = classify(changedFilesFrom(nameStatus, git(worktree, ['diff', '--no-renames', '-z', '--numstat', SHIFTED_RANGE])))
    return `Path: ${card.contour} · MORSE predicts ${prediction.verdict} by rule ${prediction.rule} (${prediction.why.join(', ')}) · ${pathReason(git, worktree, card, prediction, reported)}`
  }
  catch (error) {
    if (!(error instanceof MorseRefusal))
      throw error
    return `Path: ${card.contour} · MORSE gave no prediction: ${error.message} · the ${card.contour} path is held without a named reason`
  }
}

function shiftedPath(git: TreePrPorts['git'], worktree: string, card: TreeCard, report: string | null): ShiftedPath {
  const nameStatus = nameStatusOf(git, worktree)
  return { line: predictedLine(git, worktree, card, reportPathReason(report), nameStatus), files: diffEntriesOf(nameStatus) }
}

function reasonReportedOn(line: string): string | null {
  const at = line.indexOf(REPORTED_REASON)
  return at === -1 ? null : line.slice(at + REPORTED_REASON.length)
}

export function pushedHead(git: TreePrPorts['git'], worktree: string, branch: string): string | null {
  try {
    return git(worktree, ['rev-parse', '-q', '--verify', `refs/remotes/origin/${branch}`]).trim() || null
  }
  catch {
    return null
  }
}

export function refreshPathLine(ports: Pick<TreePrPorts, 'git' | 'gh'>, worktree: string, card: PathCard, pr: string, report: string | null): void {
  try {
    const body = ports.gh(['pr', 'view', pr, '--json', 'body', '-q', '.body']).replace(/\n$/, '')
    const written = PATH_LINE.exec(body)?.[0]
    if (written === undefined)
      return
    const line = predictedLine(ports.git, worktree, card, reportPathReason(report) ?? reasonReportedOn(written), nameStatusOf(ports.git, worktree))
    if (line !== written)
      ports.gh(['pr', 'edit', pr, '--body', body.replace(PATH_LINE, () => line)])
  }
  catch (error) {
    console.error(`the Path line of PR #${pr} was not refreshed after the push, and the push stands: ${failureOf(error)}`)
  }
}

function publishedRootsAt(git: TreePrPorts['git'], worktree: string): string[] {
  let manifest: string
  try {
    manifest = git(worktree, ['show', `HEAD:${PACKAGE_MANIFEST}`])
  }
  catch {
    return []
  }
  return publishedRootsOf(manifest) ?? []
}

export function createPr(gh: GhRunner, card: Pick<TreeCard, 'branch' | 'title'>, body: string, widened: readonly WidenedPath[]): string {
  refuseUnlisted(body, widened)
  return gh(['pr', 'create', '--head', card.branch, '--base', 'main', '--title', card.title, '--body', body])
}

interface FollowedAndWidened extends TouchesFollowed {
  widened: WidenedPath[]
}

interface ChangedOutside extends FollowedAndWidened {
  refused: RefusedDerived[]
  grown: GrownDerived[]
}

function launchConcept(git: TreePrPorts['git'], worktree: string, card: TreeCard): CardConcept {
  const ownerPaths = ownerGlobsOfMain(git, worktree)
  return {
    touches: card.touches,
    creates: card.creates ?? [],
    ownerPath: file => ownerPaths.some(glob => matchGlob(glob, file)),
  }
}

function outsideTheCard(card: TreeCard, files: readonly DiffEntry[]): string[] {
  return pathsOutside(card.touches, card.creates ?? [], files.map(file => file.path)).filter(file => !runsCover(file, card.runs))
}

function followedAndWidened(git: TreePrPorts['git'], worktree: string, files: readonly DiffEntry[], card: TreeCard, rest: readonly string[]): FollowedAndWidened {
  if (rest.length === 0)
    return { followed: [], outside: [], widened: [] }
  const added = new Set(files.filter(file => file.status === 'A').map(file => file.path))
  const touched = touchesFollowed(rest, { touches: card.touches, added, compositionRecords: compositionRecordsAtBase(git, worktree) }, worktreeCoverage(git, worktree))
  const concept = launchConcept(git, worktree, card)
  const { widened, outside } = conceptWidening(touched.outside, concept, CONCEPT_RULES)
  return { followed: touched.followed, widened: widenedPaths(widened, concept, CONCEPT_RULES, () => worktreeImporters(git, worktree)), outside }
}

function listedOnTheOpenPr(ports: TreePrPorts, worktree: string, card: TreeCard): string[] {
  const files = diffEntriesOf(nameStatusOf(ports.git, worktree))
  const { widened } = followedAndWidened(ports.git, worktree, files, card, outsideTheCard(card, files).filter(file => !isRegisteredDerived(file)))
  const open = widened.length === 0 ? null : openPrOf(ports, card.branch)
  if (open !== null)
    listWidenedOnPr(ports.gh, open, widened)
  return widened.map(each => each.path)
}

function changedOutsideTouches(git: TreePrPorts['git'], worktree: string, files: readonly DiffEntry[], card: TreeCard, run: TreeRun, heard: OwnerHeard): ChangedOutside {
  const outside = outsideTheCard(card, files)
  const derived = derivedSplit(git, worktree, outside, run, heard.allowances, heard.closedWaitTexts)
  const touched = followedAndWidened(git, worktree, files, card, derived.rest)
  return { ...touched, followed: inOrderOf(outside, touched.followed, derived.followed, derived.grown.map(each => each.file)), refused: derived.refused, grown: derived.grown }
}

function derivedGaps(worktree: string, refused: readonly RefusedDerived[]): FormatGap[] {
  return refused.length === 0 ? [] : [{ reason: 'derived-unreproduced', lacks: `derived files its generators reproduce: ${derivedRefusalLine(refused)}`, task: `rerun the registered generator of ${refused.map(each => each.file).join(', ')} in ${worktree} and keep exactly what it writes, or undo the change; never edit a derived file by hand (D-592)`, paths: refused.map(each => each.file) }]
}

function grownLine(grown: readonly GrownDerived[]): string {
  return grown.length === 0 ? '' : `\n\nDerived growth waits for the owner: ${derivedGrowthLine(grown)}`
}

function openGrowthWait(ports: TreePrPorts, card: TreeCard, pr: string, grown: readonly GrownDerived[]): void {
  if (grown.length > 0)
    ports.ownerWait?.(card.cardId ?? null, `${card.cardLine} · pull request #${pr}: ${derivedGrowthLine(grown)}`)
}

function unwaitedGrowth(ports: TreePrPorts, grown: readonly GrownDerived[]): RefusedDerived[] {
  return ports.ownerWait === undefined ? grown.map(each => ({ file: each.file, why: `${derivedGrowthLine([each])}, and this shift has no owner wait to open for it` })) : []
}

interface FormatGap extends Gap {
  lacks: string
}

function fullReadingNote(why: string | undefined): string {
  return why === undefined ? '' : `; Runs read in full: ${why}, so only the paths the card names count as its runs`
}

function matrixGap(unmatrixed: string, codeMatrix: string): FormatGap {
  return { reason: 'no-matrix-line', lacks: `the code matrix count line ■ n □ n · n its change to ${unmatrixed} requires (${codeMatrix})`, task: `write the code matrix of ${codeMatrix} and its count line ■ n □ n · n into the shift report`, paths: [] }
}

function formatGaps(body: string, shifted: ShiftedPath, publishedRoots: readonly string[], outsideTouches: readonly string[], codeMatrix: string | null, fullReading: string | undefined): FormatGap[] {
  const paths = shifted.files.map(file => file.path)
  const unmatrixed = codeMatrix === null ? undefined : pathWithoutMatrix(body, paths)
  const published = paths.find(file => PUBLISHED_CODE.touched(file, publishedRoots))
  const changeset = shifted.files.some(file => file.status !== 'D' && CHANGESET_FILE.test(file.path))
  const gaps: FormatGap[] = []
  if (codeMatrix !== null && unmatrixed !== undefined)
    gaps.push(matrixGap(unmatrixed, codeMatrix))
  if (published !== undefined && !changeset)
    gaps.push({ reason: 'no-changeset', lacks: `the changeset its change to the published ${published} requires`, task: `add a .changeset/*.md file for the change to ${published}`, paths: [] })
  if (outsideTouches.length > 0)
    gaps.push({ reason: 'outside-touches', lacks: `the card's touches for ${outsideTouches.join(', ')}, which it changes outside them (the node widens any other path itself; it never adds a .claude, owner-merges, security or other R1 path, nor a registered derived file, which only its generator writes)${fullReadingNote(fullReading)}`, task: '', paths: [...outsideTouches] })
  return gaps
}

function prBodyOf(card: TreeCard, path: string, touched: ChangedOutside, countLine: string | undefined): string {
  const followedLines = touched.followed.length === 0 ? '' : `\n\n${followedLine(touched.followed)}`
  const body = bodyListing(`${card.cardLine}\n\n${path}${followedLines}${grownLine(touched.grown)}\n\nOpened by the shift from the card's worktree and branch after its session ended.`, touched.widened)
  return countLine === undefined ? body : `${body}\n\n${countLine}`
}

function openPrOf(ports: TreePrPorts, branch: string): string | null {
  const open = JSON.parse(ports.gh(['pr', 'list', '--head', branch, '--state', 'open', '--json', 'number'])) as { number: number }[]
  return open.length === 0 ? null : String(open[0]!.number)
}

function openPrMatrixGap(ports: TreePrPorts, worktree: string, pr: string, report: string | null): FormatGap | null {
  const codeMatrix = readShiftGate(worktree).codeMatrix
  if (codeMatrix === null)
    return null
  const body = ports.gh(['pr', 'view', pr, '--json', 'body', '-q', '.body']).trimEnd()
  const unmatrixed = pathWithoutMatrix(body, diffEntriesOf(nameStatusOf(ports.git, worktree)).map(file => file.path))
  if (unmatrixed === undefined)
    return null
  const countLine = matrixCountLineOf(report)
  if (countLine === undefined)
    return matrixGap(unmatrixed, codeMatrix)
  ports.gh(['pr', 'edit', pr, '--body', `${body}\n\n${countLine}`])
  return null
}

function unselectedOnTheTree(card: TreeCard, worktree: string): FormatGap | null {
  const unselected = unselectedWitnessesOf(card.cardBody ?? '', file => readOrNull(path.join(worktree, file)))
  return unselected.length === 0 ? null : unselectedGap(unselected)
}

function lacking(branch: string, gaps: readonly FormatGap[]): TreePr {
  return { kind: 'problem', why: `the shift opened no pull request for ${branch}: it lacks ${gaps.map(gap => gap.lacks).join('; ')}`, gaps: gaps.map(({ reason, task, paths }) => ({ reason, task, paths })) }
}

export interface FreshBaseGap {
  files: string[]
  failure: string | null
}

export type Pushed = { kind: 'pushed' } | { kind: 'clean' } | ({ kind: 'conflict' } & FreshBaseGap)

const FACTORY_TWIN = GENERATED_FILES.factory
const FACTORY_TWIN_PATHS = pathsRebuiltBy(FACTORY_TWIN.rebuild)
const FACTORY_ROOT_CONCEPT = `${FACTORY_CONCEPT_FOLDER}/index.json`

class TwinUnbuilt extends Error {}

function carriesFactoryContract(worktree: string): boolean {
  return existsSync(path.join(worktree, FACTORY_ROOT_CONCEPT)) || existsSync(path.join(worktree, FACTORY_TWIN.path))
}

function rebuildFactoryTwin(git: TreePrPorts['git'], worktree: string, rebuild: TwinRebuild | undefined): boolean {
  if (rebuild === undefined || !carriesFactoryContract(worktree))
    return false
  const result = rebuild(worktree, FACTORY_TWIN.rebuild)
  if (result.status !== 0)
    throw new TwinUnbuilt(`${commandLine(FACTORY_TWIN.rebuild)} exited ${result.status ?? 'without a status'}: ${result.stderr.trim()}`)
  git(worktree, ['add', '--', ...FACTORY_TWIN_PATHS.filter(file => existsSync(path.join(worktree, file)))])
  return true
}

function hasChanges(git: TreePrPorts['git'], worktree: string): boolean {
  return git(worktree, ['status', '--porcelain']).trim() !== ''
}

function takeTwinsFromMain(git: TreePrPorts['git'], worktree: string, rebuild: TwinRebuild | undefined): void {
  if (rebuild === undefined)
    return
  const twins = conflictedFiles(git, worktree).filter(file => FACTORY_TWIN_PATHS.some(twin => pathCovers(twin, file)))
  if (twins.length > 0)
    git(worktree, ['checkout', MERGE_HEAD, '--', ...twins])
}

function conflictedFiles(git: TreePrPorts['git'], worktree: string): string[] {
  return git(worktree, ['diff', '--name-only', '--diff-filter=U']).split('\n').filter(file => file !== '')
}

function ownerGlobsOfMain(git: TreePrPorts['git'], worktree: string): string[] {
  try {
    return ownerGlobs(git(worktree, ['show', `${PR_BASE}:${OWNER_MERGES}`]))
  }
  catch {
    return []
  }
}

function namesIn(listing: string): string[] {
  return listing.split('\0').filter(file => file !== '')
}

function takeOwnerPathsFromMain(git: TreePrPorts['git'], worktree: string): string[] {
  const globs = ownerGlobsOfMain(git, worktree)
  const base = git(worktree, ['merge-base', 'HEAD', MERGE_HEAD]).trim()
  const movedOnMain = namesIn(git(worktree, ['diff', '--no-renames', '--name-only', '-z', base, MERGE_HEAD]))
  const taken = [...new Set([...movedOnMain, ...conflictedFiles(git, worktree)])].filter(file => globs.some(glob => matchGlob(glob, file)))
  if (taken.length === 0)
    return []
  const onMain = new Set(namesIn(git(worktree, ['ls-tree', '-r', '--name-only', '-z', MERGE_HEAD, '--', ...taken])))
  const kept = taken.filter(file => onMain.has(file))
  const removed = taken.filter(file => !onMain.has(file))
  const changedOnBranch = new Set(namesIn(git(worktree, ['diff', '--no-renames', '--name-only', '-z', base, 'HEAD'])))
  if (kept.length > 0)
    git(worktree, ['checkout', MERGE_HEAD, '--', ...kept])
  if (removed.length > 0)
    git(worktree, ['rm', '-q', '-f', '--ignore-unmatch', '--', ...removed])
  return taken.filter(file => changedOnBranch.has(file))
}

function startFreshMerge(git: TreePrPorts['git'], worktree: string): FreshBaseGap | null {
  try {
    git(worktree, ['merge', '-q', '--no-edit', '--no-commit', PR_BASE])
    return null
  }
  catch (error) {
    if (conflictedFiles(git, worktree).length > 0)
      return null
    if (mergeInProgress(git, worktree))
      git(worktree, ['merge', '--abort'])
    return { files: [], failure: failureOf(error) }
  }
}

function mergeFreshBase(git: TreePrPorts['git'], worktree: string, rebuild: TwinRebuild | undefined): FreshBaseGap | null {
  const refused = startFreshMerge(git, worktree)
  if (refused !== null || !mergeInProgress(git, worktree))
    return refused
  const replaced = takeOwnerPathsFromMain(git, worktree)
  takeTwinsFromMain(git, worktree, rebuild)
  const left = conflictedFiles(git, worktree)
  if (left.length > 0)
    return { files: left, failure: null }
  try {
    rebuildFactoryTwin(git, worktree, rebuild)
  }
  catch (error) {
    if (!(error instanceof TwinUnbuilt))
      throw error
    git(worktree, ['merge', '--abort'])
    return { files: [], failure: `the bus could not rebuild ${FACTORY_TWIN.path} after the merge: ${error.message}` }
  }
  throughGitPort(git)(worktree, ['commit', '-q', '--no-edit', ...(replaced.length === 0 ? [] : ['-m', `Merge ${PR_BASE}: owner paths at main's version over the branch's ${replaced.join(', ')}`])])
  return null
}

export function commitAndPush(run: TreePrPorts['git'], worktree: string, branch: string, commitMessage: string, rebuild?: TwinRebuild, beforePush: () => void = () => {}, afterFetch: () => void = () => {}): Pushed {
  const git = throughGitPort(run)
  git(worktree, ['fetch', '-q', 'origin', 'main'])
  afterFetch()
  if (mergeInProgress(git, worktree))
    takeOwnerPathsFromMain(git, worktree)
  const leftUnmerged = conflictedFiles(git, worktree)
  if (leftUnmerged.length > 0)
    return { kind: 'conflict', files: leftUnmerged, failure: null }
  const uncommitted = hasChanges(git, worktree)
  const ahead = Number(git(worktree, ['rev-list', '--count', `${PR_BASE}..HEAD`]).trim())
  if (!uncommitted && ahead === 0)
    return { kind: 'clean' }
  const rebuilt = rebuildFactoryTwin(git, worktree, rebuild)
  if (uncommitted || (rebuilt && hasChanges(git, worktree))) {
    git(worktree, ['add', '-A'])
    git(worktree, ['commit', '-q', '-m', commitMessage])
  }
  const gap = mergeFreshBase(git, worktree, rebuild)
  if (gap !== null)
    return { kind: 'conflict', ...gap }
  beforePush()
  git(worktree, ['push', '-q', '-u', 'origin', `HEAD:refs/heads/${branch}`])
  return { kind: 'pushed' }
}

export function freshBaseProblem(gap: FreshBaseGap): string {
  return gap.failure === null ? `conflicts in ${gap.files.join(', ')}` : `fails without a conflict: ${gap.failure}`
}

export function freshBaseTask(worktree: string, gap: FreshBaseGap): string {
  if (gap.failure !== null)
    return `clear what stopped the merge of a fresh ${PR_BASE} (${gap.failure}) without dropping the card's work, and leave the merge itself to the bus, which merges again when the session ends`
  return `the bus started merging a fresh ${PR_BASE} into the branch and that merge stands in progress in ${worktree}, with every owner path of ${OWNER_MERGES} already at main's version: resolve every conflict in ${gap.files.join(', ')} keeping what the card asks for, stage each with git -C ${worktree} add, and conclude the merge with git -C ${worktree} commit --no-edit; start no new merge, abort nothing and write no owner path`
}

function staleBase(branch: string, worktree: string, gap: FreshBaseGap): TreePr {
  return { kind: 'problem', why: `the shift opened no pull request for ${branch}: merging a fresh ${PR_BASE} into it ${freshBaseProblem(gap)}`, gaps: [{ reason: 'stale-base', task: freshBaseTask(worktree, gap), paths: gap.files }] }
}

export function treePr(ports: TreePrPorts, card: TreeCard, worktree: string, report: string | null): TreePr {
  try {
    if (ports.pushPolicy?.(worktree) === 'none')
      return { kind: 'kept' }
    const unselected = unselectedOnTheTree(card, worktree)
    if (unselected !== null)
      return lacking(card.branch, [unselected])
    const onTheBranch: string[] = []
    let headBefore: string | null = null
    const afterFetch = (): void => {
      headBefore = pushedHead(ports.git, worktree, card.branch)
      if (weightsTableAsOnMain(ports.git, worktree, card.touches))
        console.log(weightsTableLine(card.title))
    }
    const pushed = commitAndPush(ports.git, worktree, card.branch, card.commitMessage, ports.rebuild, () => onTheBranch.push(...listedOnTheOpenPr(ports, worktree, card)), afterFetch)
    if (pushed.kind === 'clean')
      return { kind: 'clean' }
    if (pushed.kind === 'conflict')
      return staleBase(card.branch, worktree, pushed)
    const open = openPrOf(ports, card.branch)
    if (open !== null) {
      if (pushedHead(ports.git, worktree, card.branch) !== headBefore)
        refreshPathLine(ports, worktree, card, open, report)
      const gap = openPrMatrixGap(ports, worktree, open, report)
      return gap === null ? { kind: 'pr', number: open, followed: [], ...(onTheBranch.length === 0 ? {} : { widened: onTheBranch }) } : lacking(card.branch, [gap])
    }
    const shifted = shiftedPath(ports.git, worktree, card, report)
    const touched = changedOutsideTouches(ports.git, worktree, shifted.files, card, ports.rebuild ?? pnpmRerun, ownerHeardOn(ports, card.cardId))
    const body = prBodyOf(card, shifted.line, touched, matrixCountLineOf(report))
    const gaps = [...formatGaps(body, shifted, publishedRootsAt(ports.git, worktree), touched.outside, readShiftGate(worktree).codeMatrix, card.fullReading), ...derivedGaps(worktree, [...touched.refused, ...unwaitedGrowth(ports, touched.grown)])]
    if (gaps.length > 0)
      return lacking(card.branch, gaps)
    const created = createPr(ports.gh, card, body, touched.widened)
    const number = PR_URL_NUMBER.exec(created.trim())?.[1]
    if (number === undefined)
      return { kind: 'problem', why: `gh pr create printed no pull request URL: ${firstLine(created)}`, gaps: faultGaps('no-pr-url') }
    openGrowthWait(ports, card, number, touched.grown)
    return { kind: 'pr', number, followed: touched.followed, ...(touched.widened.length === 0 ? {} : { widened: touched.widened.map(each => each.path) }) }
  }
  catch (error) {
    if (error instanceof TwinUnbuilt)
      return { kind: 'problem', why: `the shift opened no pull request for ${card.branch}: the bus could not rebuild ${FACTORY_TWIN.path} from the card's sources: ${error.message}`, gaps: [{ reason: 'twin-unbuilt', task: `make ${commandLine(FACTORY_TWIN.rebuild)} pass in ${worktree} by fixing the sources it reads, never by editing ${FACTORY_TWIN.path}, which the bus rebuilds and commits itself`, paths: [] }] }
    return { kind: 'problem', why: `the shift could not commit, push or open the pull request of ${card.branch}: ${failureOf(error)}`, gaps: faultGaps('commit-push-failed') }
  }
}

function failureOf(error: unknown): string {
  const command = firstLine(error instanceof Error ? error.message : String(error))
  const stderr = error instanceof Error && 'stderr' in error ? String(error.stderr).trim().split('\n').map(line => line.trim()).filter(line => line !== '').join(' · ') : ''
  return stderr === '' ? command : `${command}: ${stderr}`
}
