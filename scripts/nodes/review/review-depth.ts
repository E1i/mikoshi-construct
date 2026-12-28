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
import { matchGlob } from '../../policy/shredder/glob.js'
import { COMPOSITION_ROOT, followsTouches, isTestOrGenerated, neverFollows, OWNER_MERGES, removesEntriesOnly, runsCover, withinTouches } from '../../policy/touch-scope.js'
import { ownerGlobs } from '../../policy/widening.js'
import { visualRecordAtBase } from '../../ports/serve-record.js'
import { gitIn } from '../../ports/worktree.js'
import { CONCEPT_RULES, conceptWidening } from '../launch/tree-pr-widening.js'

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

export interface OutsideTheTouches {
  markable: string[]
  held: string[]
  reserved: string[]
}

export type ReviewPlan
  = | { depth: 'full', why: string, prediction: Prediction | null, outside?: OutsideTheTouches }
    | { depth: 'diff', round: 'first', why: string, since: string, touchFindings: string[], touchNotes: string[], outside?: OutsideTheTouches, visual?: VisualReading }
    | { depth: 'diff', round: 'again', why: string, since: string, reviewed: string, findings: string[], outside?: OutsideTheTouches, visual?: VisualReading }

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

function reReview(cardId: number, head: string, earlier: EarlierVerdict, sources: DepthSources): ReviewPlan {
  const base = sources.base(head)
  const range = `${earlier.head}..${head}`
  const files = sources.changed(base, head)
  const ofTheCard = new Set(files)
  const outside = sources.changed(earlier.head, head).filter(file => ofTheCard.has(file) && !namedByFindings(file, earlier.findings))
  const why = outside.length > 0
    ? `${range} also changes ${outside.join(', ')}, which no finding of the earlier ${earlier.verdict} verdict names`
    : `${range} changes only files the earlier ${earlier.verdict} verdict's findings name`
  return { depth: 'diff', round: 'again', why, since: base, reviewed: earlier.head, findings: earlier.findings, ...outsideOfThePlan(cardId, base, head, { files, added: files }, sources) }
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

function ownerPathHere(): (file: string) => boolean {
  const globs = orNull(() => ownerGlobs(readFileSync(path.join(process.cwd(), OWNER_MERGES), 'utf8')))
  return file => globs === null || globs.some(glob => matchGlob(glob, file))
}

type ChangedByTheCard = Pick<Predicted, 'files' | 'added'>

interface ReadOutside {
  named: string[]
  outside: OutsideTheTouches
}

function outsideTheTouches({ touches, creates, runs }: CardScope, base: string, head: string, { files, added }: ChangedByTheCard): ReadOutside {
  const reach = { touches, added: new Set(added), compositionRecords: compositionRecords(), entriesOnlyRemoved: entriesOnlyRemovedBetween(base, head) }
  const named = files.filter(file => !withinTouches(file, touches) && !creates.includes(file) && !runsCover(file, runs))
  const stopping = stillOutside(named, reach, coverageAt(head, files))
  const { widened } = conceptWidening(named, { touches, creates, ownerPath: ownerPathHere() }, CONCEPT_RULES)
  const free = new Set(widened)
  return { named, outside: { markable: widened, held: stopping.filter(file => free.has(file)), reserved: stopping.filter(file => !free.has(file)) } }
}

function outsideOfThePlan(cardId: number, base: string, head: string, changed: ChangedByTheCard, sources: DepthSources): Pick<ReviewPlan, 'outside'> {
  const read = orNull(() => {
    const scope = sources.scope(cardId)
    return scope === null ? null : outsideTheTouches(scope, base, head, changed)
  })
  return read === null || read.named.length === 0 ? {} : { outside: read.outside }
}

type TouchReading = Pick<Extract<ReviewPlan, { round: 'first' }>, 'touchFindings' | 'touchNotes' | 'outside'>

function touchReading(cardId: number, base: string, head: string, changed: ChangedByTheCard, sources: DepthSources): TouchReading {
  const scope = sources.scope(cardId)
  if (scope === null)
    return { touchFindings: [`the touches of card #${cardId} could not be read, so no changed file is shown inside them`], touchNotes: [] }
  const { touches, fullReading } = scope
  const readingNote = fullReading === undefined ? '' : `; ${fullReadingLine(fullReading)}`
  const { named, outside } = outsideTheTouches(scope, base, head, changed)
  const line = (file: string): string => `${file} is outside the touches of card #${cardId} (${touches.join(', ')})${readingNote}`
  const isNote = (file: string): boolean => outside.held.includes(file) || (isTestOrGenerated(file) && !outside.reserved.includes(file))
  return { touchFindings: outside.reserved.map(line), touchNotes: named.filter(isNote).map(line), ...(named.length === 0 ? {} : { outside }) }
}

function firstReview(lease: ReviewedTask, head: string, sources: DepthSources): ReviewPlan {
  const base = sources.base(head)
  const predicted = sources.predict(lease.taskKey, base, head)
  const { prediction } = predicted
  const rule = `MORSE predicts ${prediction.verdict} by rule ${prediction.rule}`
  if (prediction.rule === FULL_DEPTH_RULE)
    return { ...fullReview(rule, prediction), ...outsideOfThePlan(lease.cardId, base, head, predicted, sources) }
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
  const plan = earlier === null ? firstReview(lease, lease.head, sources) : reReview(lease.cardId, lease.head, earlier, sources)
  return withVisualReading(plan, lease, lease.head, sources)
}
