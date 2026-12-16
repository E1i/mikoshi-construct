import type { VisualAdapter } from '../../../src/card/visual-only.js'
import type { Prediction, RuleId } from '../../policy/morse/rules.js'
import type { CompositionRecord, FollowingReach } from '../../policy/touch-scope.js'
import type { GitCommand } from '../../ports/git.js'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { TestCoverage } from '../../../src/card/covering-tests.js'
import { visualOnly, visualPaths } from '../../../src/card/visual-only.js'
import { loadCompositionModels } from '../../composition/files.js'
import { COMPOSITION_ROOT, followsTouches, isTestOrGenerated, neverFollows, removesEntriesOnly, runsCover, withinTouches } from '../../policy/touch-scope.js'
import { visualRecordAtBase } from '../../ports/serve-record.js'
import { gitIn } from '../../ports/worktree.js'

export const REVIEW_DEPTHS = ['full', 'diff'] as const

export type ReviewDepth = typeof REVIEW_DEPTHS[number]

export const FULL_DEPTH_RULE: RuleId = 'instructions'

export interface ReviewedTask {
  taskKey: string
  queue: string
  cardId: number
  pr: number | null
  head: string | null
  leaseGen: number
  actor: string
}

export interface VisualReading {
  adapter: string
  shots: string
}

export type ReviewPlan
  = | { depth: 'full', why: string, prediction: Prediction | null }
    | { depth: 'diff', round: 'first', why: string, since: string, touchFindings: string[], touchNotes: string[], visual?: VisualReading }
    | { depth: 'diff', round: 'again', why: string, since: string, reviewed: string, findings: string[], visual?: VisualReading }

export interface EarlierVerdict {
  head: string
  verdict: string
  findings: string[]
}

export interface Predicted {
  prediction: Prediction
  files: string[]
  added: string[]
}

export interface DepthSources {
  base: (head: string) => string
  changed: (from: string, to: string) => string[]
  predict: (task: string, base: string, head: string) => Predicted
  scope: (cardId: number) => CardScope | null
  visual?: VisualSources
}

export interface VisualSources {
  adapter: (base: string) => VisualAdapter | null
  geometryGreen: (lease: ReviewedTask) => boolean
  lines: (base: string, head: string, file: string) => string[] | null
  shots: (cardId: number, head: string, files: readonly string[]) => string | null
}

export interface CardScope {
  touches: string[]
  creates: string[]
  runs: string[]
  fullReading?: string
}

function fullReadingLine(why: string): string {
  return `Runs read in full: ${why}, so only the paths the card names count as its runs`
}

export type ReviewPlanner = (lease: ReviewedTask, earlier: EarlierVerdict | null) => ReviewPlan

export function fullReview(why: string, prediction: Prediction | null = null): ReviewPlan {
  return { depth: 'full', why, prediction }
}

function namedByFindings(file: string, findings: readonly string[]): boolean {
  return findings.some(finding => finding.includes(file))
}

function reReview(head: string, earlier: EarlierVerdict, sources: DepthSources): ReviewPlan {
  const base = sources.base(head)
  const range = `${earlier.head}..${head}`
  const ofTheCard = new Set(sources.changed(base, head))
  const outside = sources.changed(earlier.head, head).filter(file => ofTheCard.has(file) && !namedByFindings(file, earlier.findings))
  const why = outside.length > 0
    ? `${range} also changes ${outside.join(', ')}, which no finding of the earlier ${earlier.verdict} verdict names`
    : `${range} changes only files the earlier ${earlier.verdict} verdict's findings name`
  return { depth: 'diff', round: 'again', why, since: base, reviewed: earlier.head, findings: earlier.findings }
}

function compositionRecords(): CompositionRecord[] {
  try {
    return loadCompositionModels(path.join(process.cwd(), COMPOSITION_ROOT)).map(loaded => loaded.model)
  }
  catch {
    return []
  }
}

function orNull<T>(read: () => T): T | null {
  try {
    return read()
  }
  catch {
    return null
  }
}

function coverageAt(head: string, changed: readonly string[]): TestCoverage {
  const repository = process.cwd()
  const listed = (): string => orNull(() => gitIn(repository, ['ls-tree', '-r', '--name-only', '-z', head])) ?? ''
  return new TestCoverage(
    () => listed().split('\0').filter(file => file !== ''),
    file => orNull(() => changed.includes(file) ? gitIn(repository, ['show', `${head}:${file}`]) : readFileSync(path.join(repository, file), 'utf8')),
  )
}

function entriesOnlyRemovedBetween(base: string, head: string): (file: string) => boolean {
  const repository = process.cwd()
  const at = (ref: string, file: string): string | null => orNull(() => gitIn(repository, ['show', `${ref}:${file}`]))
  return file => removesEntriesOnly(at(base, file), at(head, file))
}

function stillOutside(files: readonly string[], reach: FollowingReach, coverage: TestCoverage): string[] {
  if (files.length === 0)
    return []
  const covering = new Set(coverage.of(reach.touches))
  return files.filter(file => neverFollows(file, reach) || !(covering.has(file) || followsTouches(file, reach)))
}

type TouchReading = Pick<Extract<ReviewPlan, { round: 'first' }>, 'touchFindings' | 'touchNotes'>

function touchReading(cardId: number, base: string, head: string, { files, added }: Predicted, sources: DepthSources): TouchReading {
  const scope = sources.scope(cardId)
  if (scope === null)
    return { touchFindings: [`the touches of card #${cardId} could not be read, so no changed file is shown inside them`], touchNotes: [] }
  const { touches, creates, runs, fullReading } = scope
  const reach = { touches, added: new Set(added), compositionRecords: compositionRecords(), entriesOnlyRemoved: entriesOnlyRemovedBetween(base, head) }
  const readingNote = fullReading === undefined ? '' : `; ${fullReadingLine(fullReading)}`
  const named = files.filter(file => !withinTouches(file, touches) && !creates.includes(file) && !runsCover(file, runs))
  const outside = stillOutside(named, reach, coverageAt(head, files))
  const line = (file: string): string => `${file} is outside the touches of card #${cardId} (${touches.join(', ')})${readingNote}`
  return { touchFindings: outside.map(line), touchNotes: named.filter(file => !outside.includes(file) && isTestOrGenerated(file)).map(line) }
}

function firstReview(lease: ReviewedTask, head: string, sources: DepthSources): ReviewPlan {
  const base = sources.base(head)
  const predicted = sources.predict(lease.taskKey, base, head)
  const { prediction } = predicted
  const rule = `MORSE predicts ${prediction.verdict} by rule ${prediction.rule}`
  if (prediction.rule === FULL_DEPTH_RULE)
    return fullReview(rule, prediction)
  return { depth: 'diff', round: 'first', why: `${rule}, and only the ${FULL_DEPTH_RULE} rule takes the full review`, since: base, ...touchReading(lease.cardId, base, head, predicted, sources) }
}

const HUNK_START = '@@'

const PATCH_START = 'diff --git '

const REGULAR_FILE = /^(?:index \S+|(?:new|deleted) file mode) 100644$/

export function changedLinesOf(patch: string): string[] | null {
  const lines = patch.split('\n')
  const first = lines.findIndex(line => line.startsWith(HUNK_START))
  const patches = lines.filter(line => line.startsWith(PATCH_START)).length
  if (first === -1 || patches !== 1 || !lines.slice(0, first).some(line => REGULAR_FILE.test(line)))
    return null
  return lines.slice(first).filter(line => line.startsWith('+') || line.startsWith('-')).map(line => line.slice(1))
}

export const SHOTS_HOME = path.join('.construct', 'browser')

const BEFORE_SHOT = '-before.png'

const AFTER_SHOT = '-after.png'

function pairedShots(run: string): string[] {
  const names = readdirSync(run)
  const before = names.filter(name => name.endsWith(BEFORE_SHOT))
  const pairs = before.map(name => [name, `${name.slice(0, -BEFORE_SHOT.length)}${AFTER_SHOT}`])
  return pairs.every(([, after]) => names.includes(after!)) ? pairs.flat().map(name => path.join(run, name)) : []
}

export function shotsOfTheHead(tree: string, head: string, files: readonly string[], headOf: (tree: string) => string): string | null {
  const home = path.join(tree, SHOTS_HOME)
  if (!existsSync(home) || headOf(tree) !== head)
    return null
  const run = readdirSync(home).sort().map(name => path.join(home, name)).filter(each => statSync(each).isDirectory()).at(-1)
  const shots = run === undefined ? [] : pairedShots(run)
  if (run === undefined || shots.length === 0)
    return null
  const lastEdit = Math.max(...files.map(file => statSync(path.join(tree, file)).mtimeMs))
  return shots.every(shot => statSync(shot).mtimeMs >= lastEdit) ? run : null
}

export function gitVisualSources(repo: string, geometryGreen: VisualSources['geometryGreen'], treeOf: (cardId: number) => string, run: GitCommand): VisualSources {
  return {
    adapter: base => visualRecordAtBase(repo, base),
    geometryGreen,
    lines: (base, head, file) => changedLinesOf(run(repo, ['diff', '--no-renames', '--no-color', '--no-ext-diff', '--no-textconv', '--unified=0', base, head, '--', file])),
    shots: (cardId, head, files) => shotsOfTheHead(treeOf(cardId), head, files, tree => run(tree, ['rev-parse', 'HEAD']).trim()),
  }
}

function visualReading(lease: ReviewedTask, head: string, base: string, sources: DepthSources): VisualReading | null {
  const { visual } = sources
  const adapter = visual?.adapter(base) ?? null
  if (visual === undefined || adapter === null || !visual.geometryGreen(lease))
    return null
  const changed = sources.changed(base, head)
  if (visualPaths(adapter, changed).kind === 'ordinary')
    return null
  const verdict = visualOnly(adapter, changed.map(file => ({ path: file, lines: visual.lines(base, head, file) })))
  const shots = verdict.kind === 'visual' ? visual.shots(lease.cardId, head, verdict.paths) : null
  return shots === null ? null : { adapter: adapter.name, shots }
}

function withVisualReading(plan: ReviewPlan, lease: ReviewedTask, head: string, sources: DepthSources): ReviewPlan {
  if (plan.depth === 'full')
    return plan
  const visual = orNull(() => visualReading(lease, head, plan.since, sources))
  return visual === null ? plan : { ...plan, visual, why: `${plan.why}; the diff is visual-only by the ${visual.adapter} adapter and the geometry witness is green on this head, so the review reads the shots in ${visual.shots}` }
}

export function planReview(lease: ReviewedTask, earlier: EarlierVerdict | null, sources: DepthSources): ReviewPlan {
  if (lease.head === null)
    return fullReview('the lease names no head')
  const plan = earlier === null ? firstReview(lease, lease.head, sources) : reReview(lease.head, earlier, sources)
  return withVisualReading(plan, lease, lease.head, sources)
}
