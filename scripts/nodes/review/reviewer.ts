import type { DatabaseSync } from 'node:sqlite'
import type { MachineGate } from '../../core/machine-sessions.js'
import type { ClientAdapter, ReportedGauges, SessionReading } from '../../ports/client/contract.js'
import type { GitCommand } from '../../ports/git.js'
import type { ProcessRow, ProcessTable } from '../../ports/process-table.js'
import type { SessionInput } from '../../ports/prompt-store.js'
import type { SpawnSessionParams } from '../../ports/session.js'
import type { TreeOrigin } from '../../ports/worktree.js'
import type { AppendBus, Lease, ReviewChildLog, ReviewStartBus } from './depth-sources.js'
import type { VerdictWord } from './record-verdict.js'
import type { ReviewPlan, VisualReading } from './review-depth.js'
import type { OutsideTouchMark } from './tail-card.js'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { setTimeout as sleep } from 'node:timers/promises'
import { BOARD_ALARM, SESSION_HEARTBEAT, SESSION_STALLED } from '../../core/events.js'
import { busNameOf, machineGate, machineProcesses, machineSessions } from '../../core/machine-sessions.js'
import { policyOf } from '../../policy/role-contract.js'
import { readGauges, reportedGauges, UNREAD_GAUGES } from '../../ports/client/contract.js'
import { processGit, syncThroughPort } from '../../ports/git.js'
import { failureOf, prepareTree } from '../../ports/prepare-tree.js'
import { spawnedIdentity, StoredProcessTable } from '../../ports/process-table.js'
import { reviewModelOf, sessionSpawner, streamReading, withoutCard } from '../../ports/session.js'
import { FREE_TREE_CAPACITY, FREE_TREES, gitIn, parkTree, takeFreeTree } from '../../ports/worktree.js'
import { isAlive, joinReviewTree, leaveReviewTree, WORKER_LIMIT_VARIABLE } from '../../quality/lock.js'
import { outsideTouchMarksOf } from './tail-card.js'

export interface TreeState {
  head: string
  status: string[]
}

export interface HeldTree {
  path: string
  release: () => string | null
}

export interface ReviewedTree extends HeldTree {
  origin: TreeOrigin
  before: TreeState
  after: TreeState
  mutated: string[]
}

export interface Review {
  verdict: VerdictWord
  findings: string[]
  survivingMutations?: string[]
  prBodyNotes?: string[]
  outsideTouches?: OutsideTouchMark[]
  advice?: string[]
  session: string
  model?: string
  cache?: CacheTokens
  tree?: ReviewedTree
  input?: SessionInput
}

export interface CacheTokens {
  cache_w: number | null
  cache_r: number | null
}

export class ReviewFailed extends Error {
  constructor(message: string, readonly held: HeldTree, readonly ceiling = false) {
    super(message)
  }
}

export const REVIEW_CEILING = 'review_ceiling'

export interface ProvenWitness {
  id: string
  run: string
  test: string
}

export interface CardDecision {
  decisionId: number
  text: string
}

export type Reviewer = (lease: Lease, plan: ReviewPlan, card?: string | null, proven?: readonly ProvenWitness[], decisions?: readonly CardDecision[]) => Promise<Review>

export interface TreeTools {
  git: (cwd: string, args: string[]) => void
  worktrees: (repo: string) => string[]
  prepare: (tree: string) => void
  state: (tree: string) => TreeState
  freeTrees?: number
}

export interface LeftoverTree {
  path: string
  left: string | null
}

export const PREFIX = '[bus:review] '

const VERDICTS = new Set<string>(['pass', 'changes'])

export const REVIEW_CEILING_MINUTES = 20

export const REVIEW_CEILING_MS = REVIEW_CEILING_MINUTES * 60_000

export const REVIEW_BEAT_MS = 60_000

export type SessionPulse = (lease: Lease, session: string) => void

export const HEAD_MOVED = 'HEAD'

export const PREPARED_TREE_LINE = 'The worker prepared this tree before the session: its dependencies are in place, so run the harness there as it is. Read and run; leave the tree as the worker left it, because the worker compares it before and after the review and a moved HEAD or a changed or new file git does not ignore makes the verdict changes.'

function optionalStrings(value: unknown, field: string, session: string): string[] | undefined {
  if (value !== undefined && !(Array.isArray(value) && value.every(finding => typeof finding === 'string')))
    throw new Error(`the review of session ${session} has a ${field} that is no list of strings`)
  return value as string[] | undefined
}

function verdictWithoutAdvice(verdict: VerdictWord, findings: readonly string[], advice: readonly string[] | undefined): VerdictWord {
  if (verdict !== 'changes' || advice === undefined || findings.length === 0)
    return verdict
  const marked = new Set(advice.map(entry => entry.trim()))
  return findings.every(finding => marked.has(finding.trim())) ? 'pass' : verdict
}

const MARK_LISTS = ['survivingMutations', 'prBodyNotes', 'advice'] as const

export function reviewOf(text: string, session: string): Review {
  const parsed = JSON.parse(text) as Partial<Record<keyof Review, unknown>>
  if (typeof parsed.verdict !== 'string' || !VERDICTS.has(parsed.verdict))
    throw new Error(`the review of session ${session} names no verdict pass | changes`)
  if (!Array.isArray(parsed.findings) || !parsed.findings.every(finding => typeof finding === 'string'))
    throw new Error(`the review of session ${session} has no findings list of strings`)
  const findings = parsed.findings as string[]
  const marks: Pick<Review, typeof MARK_LISTS[number]> = Object.fromEntries(MARK_LISTS.flatMap((field) => {
    const listed = optionalStrings(parsed[field], field, session)
    return listed === undefined ? [] : [[field, listed]]
  }))
  return { verdict: verdictWithoutAdvice(parsed.verdict as VerdictWord, findings, marks.advice), findings, ...marks, ...outsideTouchMarksOf(parsed.outsideTouches, session), session }
}

const ONE_PASS = 'Walk every mutation over the changed lines and report every finding of this pass in one verdict, not in portions.'

const UNCHANGED_HEAD = 'The head is the one the earlier verdict read: the code has not changed since. Report no new finding against the code; check each earlier finding, and judge only what a changed card body or pull request description names.'

function reReviewLines(since: string, reviewed: string, head: string | null, findings: readonly string[]): string[] {
  return [
    ...(reviewed === head ? [UNCHANGED_HEAD] : []),
    `This is a re-review: check that each finding of the earlier verdict is closed, one still open stays a finding, and explore the diff ${since}..${head}.`,
    `${since} is the merge-base of main and the head, so that diff is the card's change alone; the earlier verdict read ${reviewed}, and a file that ${reviewed}..${head} shows only because the head merged main is not the card's change.`,
    `A new finding is allowed on the changed lines and on code the change affects: its callers, the modules that depend on it, its tests, and a regression outside the diff that the change causes. Do not re-read the whole pull request without a reason; a new finding on code the change neither touches nor affects, which the first pass already read, is not allowed.`,
    ...findings.map(finding => `Earlier finding: ${finding}`),
  ]
}

function firstDiffLines(since: string, head: string | null, touchFindings: readonly string[], touchNotes: readonly string[]): string[] {
  return [
    `Read only the diff ${since}..${head} against the card, its witnesses, its touches, its creates and its runs (the tests the card's Runs: line names); do not walk the modules it touches.`,
    ...touchFindings.map(finding => `Report as a finding of this review: ${finding}`),
    ...touchNotes.map(note => `Note in the report, not as a finding and no reason for changes; the pull request names it: ${note}`),
  ]
}

export const VISUAL_RUNS_LINE = 'Run no witness, no mutation, no test and no harness in this review: the witness node ran the witnesses on this head, and CI runs the full quality.'

function shotsOf(plan: ReviewPlan): string[] {
  return plan.depth === 'diff' && plan.visual !== undefined ? [plan.visual.shots] : []
}

function visualLines(head: string | null, plan: Extract<ReviewPlan, { depth: 'diff' }>, { shots }: VisualReading): string[] {
  return [
    `This change is visual-only. Read every before and after shot in ${shots} (the files ending in -before.png and -after.png pair by name) and the diff ${plan.since}..${head}, against the card: judge whether the after shots show what the card asks for and nothing it does not.`,
    'An expression, a condition or a handler in the diff, or a pair of shots that does not show the pages the card changes, is a finding and makes the verdict changes.',
    ...(plan.round === 'first' ? plan.touchFindings.map(finding => `Report as a finding of this review: ${finding}`) : reReviewLines(plan.since, plan.reviewed, head, plan.findings)),
  ]
}

function depthLines(lease: Lease, plan: ReviewPlan): string[] {
  const depth = `Review depth ${plan.depth}: ${plan.why}.`
  if (plan.depth === 'diff' && plan.visual !== undefined)
    return [depth, ...visualLines(lease.head, plan, plan.visual)]
  if (plan.depth === 'diff' && plan.round === 'first')
    return [depth, ...firstDiffLines(plan.since, lease.head, plan.touchFindings, plan.touchNotes), ONE_PASS]
  if (plan.depth === 'diff')
    return [depth, ...reReviewLines(plan.since, plan.reviewed, lease.head, plan.findings), ONE_PASS]
  const ladder = plan.prediction?.verdict === 'ladder'
    ? [`MORSE predicts the ladder by rule ${plan.prediction.rule} (${plan.prediction.why.join(', ')}): cheap is the default path (D-224), so a card or pull request that names no D-76 reason is not a finding.`]
    : []
  return [depth, `Review the whole pull request and walk every module it touches.`, ...ladder, ONE_PASS]
}

const SURVIVING_MUTATIONS_LINE = 'survivingMutations is optional: list only the findings that are a surviving mutation with no behaviour defect. A finding outside it counts as a defect.'

export const ESCAPED_MUTATIONS_LINE = 'Before the push the card session ran the mutations its gate generated on the lines it changed. A survivor there never holds the push; the body of the pull request lists the survived: lines of that gate. Repeat each of those lines word for word in findings and in survivingMutations: they go to the tail card and are no reason for changes. Report another surviving mutation only when it escaped that run, because the gate has no operator for it or printed it under mutations unchecked; do not re-run or re-report a mutation the session already killed.'

export const PR_BODY_NOTES_LINE = 'prBodyNotes is optional: list only the findings about the body of the pull request itself, such as a missing measurement or count line, repeated exactly. When every finding is in survivingMutations, prBodyNotes or outsideTouches, the bus records the verdict as pass and files the surviving mutations as one tail card at p1; a behaviour defect keeps changes and files nothing.'

export const ADVICE_LINE = 'Only a defect of code, tests or the contract makes the verdict changes. A finding only on the description of the pull request, the changeset or the prose of the card is advice: keep it in findings and repeat it exactly in advice; when every finding is advice the bus records the verdict as pass with the findings kept.'

export const REVIEW_BAR_LINE = 'A file outside the touches that nothing reserves, a test and a generated file among them, is a note, not a finding, and no reason for changes: the review node adds it to the card itself. On a .claude, owner-merges, security or other R1 path, and on a registered derived file that does not follow the touches, it stays a finding. A finding whose only complaint is that such an unreserved file lies outside the touches goes into outsideTouches with its path: a mark the bus accepts never makes the verdict changes, alone or beside other findings, and files nothing. A surviving mutation with no behaviour defect is a finding listed in survivingMutations: when every finding is listed there or in outsideTouches, the bus records the verdict as pass on a card of any risk, with the findings kept, and files the mutations word for word as one tail card at p1; a finding outside both lists keeps changes and files nothing.'

const HANDS_OFF = 'Change nothing, commit nothing, push nothing, and post nothing to GitHub.'

export const WITNESS_RUNS_LINE = 'Run the card\'s witnesses and its mutations, each by the command the card names, and nothing wider: never run vitest over a whole test directory, never move a run to the background, and never wait on a run in a polling loop (until or while with sleep); run each command in the foreground and read its result in the same step.'

export const ISOLATION_GAP = 'isolation gap proven by the witness node'

export function provenWitnessLine({ id, run, test }: ProvenWitness, head: string | null): string {
  return `Witness ${id} (${run}, test "${test}") declares [needs ps], which the review sandbox refuses, and the witness node recorded it green on ${head}: do not run it or its mutations. Name it in findings as "${id}: ${ISOLATION_GAP}" and repeat that string exactly in advice; it is no reason for changes on its own.`
}

function witnessLines(lease: Lease, proven: readonly ProvenWitness[]): string[] {
  return [WITNESS_RUNS_LINE, ...proven.map(witness => provenWitnessLine(witness, lease.head))]
}

export const VERDICT_ENDS_LINE = 'The verdict file ends the review: the bus reads it as soon as it is written and ends this session and every process it started, so write it last, once, complete.'

function cardLines(card: string | null): string[] {
  if (card === null)
    return [`Review it against its card (the first line of the pull request description) and the repository's rules. ${HANDS_OFF}`]
  return [
    `Review it against its card, which the bus holds and which follows between the card markers, and the repository's rules; do not read the card from GitHub. ${HANDS_OFF}`,
    ...marked('card', [card.trimEnd()]),
  ]
}

function marked(tag: string, lines: readonly string[]): string[] {
  return [`<${tag}>`, ...lines, `</${tag}>`]
}

export const DECISIONS_BAR_LINE = 'A decision in force on this card is the owner\'s answer and stands over the card\'s text: a finding of the form "the card promises X" is not given when a decision in force on this card allows otherwise.'

export function decisionLines(decisions: readonly CardDecision[]): string[] {
  if (decisions.length === 0)
    return []
  const inForce = decisions.map(decision => `D-${decision.decisionId}: ${decision.text.trimEnd()}`)
  return ['The owner\'s decisions in force on this card follow between the decision markers.', ...marked('decisions', inForce), DECISIONS_BAR_LINE]
}

function prBodyLines(prBody: string | null): string[] {
  return prBody === null ? [] : ['The pull request description, as GitHub held it when the review started, follows between the pull request markers; read it here, not from GitHub.', ...marked('pull-request', [prBody.trimEnd()])]
}

const WIDENED_ENTRY = /^- widened `([^`]+)` — (.+)$/gm

export const WIDENED_CHECK_LINE = 'The node added the paths between the widened markers to the card itself, outside its touches. They are a check of its own: read the change to each one in the diff and say whether the card\'s task needs it. A path the task does not need, such as a leftover mutation or a stray edit, is a finding that names the path, stays out of survivingMutations, prBodyNotes and advice, and makes the verdict changes. For these paths this check stands in place of the rule on files outside the touches.'

function widenedLines(prBody: string | null): string[] {
  const widened = [...(prBody ?? '').matchAll(WIDENED_ENTRY)].map(([, file, reason]) => `${file}: ${reason}`)
  return widened.length === 0 ? [] : [WIDENED_CHECK_LINE, ...marked('widened', widened)]
}

export const BUS_FINDINGS_LINE = 'The bus checked the head before this session and recorded the findings between the bus-finding markers. Each stands as a finding of this review whatever you find: the bus adds it to the verdict itself, and no opinion clears it. Read it, and do not repeat it in your findings.'

export type BusCheckedPlan = ReviewPlan & { busFindings?: readonly string[] }

export function withBusFindings(plan: ReviewPlan, busFindings: readonly string[]): BusCheckedPlan {
  return busFindings.length === 0 ? plan : { ...plan, busFindings }
}

function busFindingLines(plan: BusCheckedPlan): string[] {
  const busFindings = plan.busFindings ?? []
  if (busFindings.length === 0)
    return []
  return [BUS_FINDINGS_LINE, ...marked('bus-findings', busFindings)]
}

export function reviewPrompt(lease: Lease, plan: ReviewPlan, tree: string, verdictPath: string, card: string | null = null, prBody: string | null = null, proven: readonly ProvenWitness[] = [], decisions: readonly CardDecision[] = []): string {
  return [
    `[review:${lease.taskKey}]`,
    `Act as the review role defined in .claude/agents/review.md. Pull request #${lease.pr} of card #${lease.cardId} is checked out at ${tree}, at its head ${lease.head}; read it there.`,
    PREPARED_TREE_LINE,
    ...cardLines(card),
    ...decisionLines(decisions),
    ...prBodyLines(prBody),
    ...depthLines(lease, plan),
    ...(shotsOf(plan).length === 0 ? witnessLines(lease, proven) : [VISUAL_RUNS_LINE]),
    ...widenedLines(prBody),
    ...busFindingLines(plan),
    VERDICT_ENDS_LINE,
    `Finish by writing ${verdictPath} as JSON: {"verdict": "pass" | "changes", "findings": ["one finding per string"], "survivingMutations": ["a finding string, repeated exactly"], "prBodyNotes": ["a finding string, repeated exactly"], "advice": ["a finding string, repeated exactly"], "outsideTouches": [{"finding": "a finding string, repeated exactly", "path": "the changed file outside the touches that the finding is about"}]}. outsideTouches is optional.`,
    SURVIVING_MUTATIONS_LINE,
    ESCAPED_MUTATIONS_LINE,
    PR_BODY_NOTES_LINE,
    REVIEW_BAR_LINE,
    ADVICE_LINE,
  ].join('\n')
}

function git(cwd: string, args: string[]): void {
  processGit.read(cwd, args)
}

function answeringNothing(run: TreeTools['git']): GitCommand {
  return (cwd, args) => {
    run(cwd, args)
    return ''
  }
}

function worktrees(repo: string): string[] {
  return processGit.read(repo, ['worktree', 'list', '--porcelain'])
    .split('\n')
    .filter(line => line.startsWith('worktree '))
    .map(line => line.slice('worktree '.length))
}

export function statusLines(porcelainZ: string): string[] {
  const fields = porcelainZ.split('\0').filter(field => field !== '')
  const lines: string[] = []
  for (let at = 0; at < fields.length; at += 1) {
    const field = fields[at]!
    lines.push(field)
    if (field[0] === 'R' && fields[at + 1] !== undefined) {
      lines.push(`${field.slice(0, 3)}${fields[at + 1]}`)
      at += 1
    }
    else if (field[0] === 'C') {
      at += 1
    }
  }
  return lines
}

function state(tree: string): TreeState {
  const read = (args: string[]): string => processGit.read(tree, args)
  return { head: read(['rev-parse', 'HEAD']).trim(), status: statusLines(read(['status', '--porcelain', '-z'])) }
}

export const GIT_TREE_TOOLS: TreeTools = { git, worktrees, prepare: prepareTree, state, freeTrees: FREE_TREE_CAPACITY }

function pathOfStatus(line: string): string {
  return line.slice(3)
}

export function mutatedPaths(before: TreeState, after: TreeState): string[] {
  return [...(after.head === before.head ? [] : [HEAD_MOVED]), ...after.status.map(pathOfStatus)]
}

function canonical(where: string): string {
  const resolved = path.resolve(where)
  if (existsSync(resolved))
    return realpathSync(resolved)
  const parent = path.dirname(resolved)
  return parent === resolved ? resolved : path.join(canonical(parent), path.basename(resolved))
}

export class ReviewTrees {
  private readonly held = new Set<string>()

  constructor(readonly repo: string, readonly dir: string, private readonly tools: TreeTools = GIT_TREE_TOOLS) {}

  add(tree: string, head: string): TreeOrigin {
    const reused = this.reuses() && takeFreeTree(gitIn, this.repo, tree, taken => gitIn(taken, ['checkout', '-q', '-f', '--detach', head]))
    if (!reused)
      this.tools.git(this.repo, ['worktree', 'add', '--detach', tree, head])
    this.held.add(canonical(tree))
    this.tools.prepare(tree)
    return reused ? 'reused' : 'cut'
  }

  state(tree: string): TreeState {
    return this.tools.state(tree)
  }

  holds(tree: string): boolean {
    return this.held.has(canonical(tree))
  }

  fetch(ref: string): void {
    syncThroughPort(answeringNothing(this.tools.git), this.repo, ['fetch', '--quiet', 'origin', ref])
  }

  release(tree: string): string | null {
    this.held.delete(canonical(tree))
    if (this.parked(tree))
      return null
    return this.remove(tree) ?? this.prune()
  }

  clearLeftovers(): LeftoverTree[] {
    const inside = canonical(this.dir) + path.sep
    const free = canonical(path.join(this.dir, FREE_TREES)) + path.sep
    const leftovers = this.tools.worktrees(this.repo).filter(tree => canonical(tree).startsWith(inside) && !canonical(tree).startsWith(free) && !this.held.has(canonical(tree)))
    const cleared = leftovers.map(tree => ({ path: tree, left: this.remove(tree) }))
    this.tools.git(this.repo, ['worktree', 'prune'])
    return cleared
  }

  private reuses(): boolean {
    return (this.tools.freeTrees ?? 0) > 0
  }

  private parked(tree: string): boolean {
    if (!this.reuses())
      return false
    try {
      return parkTree(gitIn, this.repo, tree, this.tools.freeTrees!) !== null
    }
    catch {
      return false
    }
  }

  private prune(): string | null {
    try {
      this.tools.git(this.repo, ['worktree', 'prune'])
      return null
    }
    catch (error) {
      return failureOf(error)
    }
  }

  private remove(tree: string): string | null {
    try {
      this.tools.git(this.repo, ['worktree', 'remove', '--force', tree])
      return null
    }
    catch (error) {
      return failureOf(error)
    }
  }
}

export function reviewSession(repo: string, dir: string, session: string, lease: Lease, plan: ReviewPlan, env: NodeJS.ProcessEnv = process.env, card: string | null = null, prBody: string | null = null, proven: readonly ProvenWitness[] = [], decisions: readonly CardDecision[] = []): SpawnSessionParams & { tree: string, verdictPath: string } {
  const tree = path.join(dir, session)
  const verdictPath = path.join(dir, `${session}.verdict.json`)
  return {
    role: 'review',
    policy: policyOf('review'),
    cwd: repo,
    addDirs: [dir, ...shotsOf(plan)],
    sessionId: session,
    prompt: reviewPrompt(lease, plan, tree, verdictPath, card, prBody, proven, decisions),
    stdoutPath: path.join(dir, `${session}.out.jsonl`),
    stderrPath: path.join(dir, `${session}.err.log`),
    model: reviewModelOf(env),
    env: withoutCard(env),
    tree,
    verdictPath,
  }
}

function sizeOf(file: string): number {
  return existsSync(file) ? statSync(file).size : 0
}

export function missedBeatLine(session: string, error: unknown): string {
  return `${PREFIX}the heartbeat of review session ${session} was not recorded, the review goes on: ${error instanceof Error ? error.message : String(error)}`
}

async function beatingWhileGrowing<T>(run: Promise<T>, transcript: string, beat: () => void, beatMs: number, missed: (error: unknown) => void): Promise<T> {
  let seen = 0
  const ticker = setInterval(() => {
    try {
      const size = sizeOf(transcript)
      const grew = size > seen
      seen = size
      if (grew)
        beat()
    }
    catch (error) {
      missed(error)
    }
  }, beatMs)
  try {
    return await run
  }
  finally {
    clearInterval(ticker)
  }
}

export type PrBodyOf = (pr: number) => string | null

const NO_PR_BODY: PrBodyOf = () => null

export interface SessionDescendants {
  table: ProcessTable
  end: (pid: number, signal: NodeJS.Signals) => void
  pause: (ms: number) => Promise<unknown>
  every: (tick: () => void, ms: number) => () => void
  sampleMs: number
  graceMs: number
}

export interface ReviewStart {
  gate: MachineGate
  keep: (lease: Lease) => boolean
  joinWorkers: (tree: string) => number
  leaveWorkers: (tree: string) => void
  descendants?: SessionDescendants
  verdictPollMs?: number
  children?: ReviewChildLog
  atCeiling?: (lease: Lease, session: string) => void
  began?: (lease: Lease, session: string) => void
  ceilingMs?: number
}

export const REVIEW_AT_CEILING = 'review-at-ceiling'
export const REVIEW_SESSION_BEGAN = 'review-session-began'

export function missedBeganLine(session: string, error: unknown): string {
  return `${PREFIX}the start of review session ${session} was not recorded on its lease, the review goes on: ${error instanceof Error ? error.message : String(error)}`
}

export function recordReviewSessionBegan(bus: AppendBus, db: DatabaseSync, ts: string, lease: Lease, session: string, gauges: ReportedGauges): boolean {
  return bus.appendEvent(db, { ts, type: SESSION_HEARTBEAT, actor: `worker:session:${session}`, cardId: lease.cardId, pr: lease.pr, head: lease.head, dedupeKey: `${SESSION_HEARTBEAT}:${REVIEW_SESSION_BEGAN}:${lease.taskKey}:${lease.leaseGen}:${session}`, payload: { step: lease.queue, session, task_key: lease.taskKey, lease_gen: lease.leaseGen, ...reportedGauges(gauges) }, legacy: false })
}

export function reviewSessionGauges(client: Pick<ClientAdapter, 'readBudget'> | null, cwd: string, session: string): ReportedGauges {
  return client === null ? { ...UNREAD_GAUGES } : readGauges(() => client.readBudget({ session, cwd, stdoutPath: null }))
}

function announceBegan(start: ReviewStart, lease: Lease, session: string): void {
  try {
    start.began?.(lease, session)
  }
  catch (error) {
    console.error(missedBeganLine(session, error))
  }
}

export function missedCeilingAlarmLine(session: string, error: unknown): string {
  return `${PREFIX}the ceiling alarm of review session ${session} was not recorded, the review goes on: ${error instanceof Error ? error.message : String(error)}`
}

export function raiseCeilingAlarm(bus: AppendBus, db: DatabaseSync, ts: string, lease: Lease, session: string): boolean {
  const mark = `${REVIEW_AT_CEILING}:${lease.taskKey}:${lease.leaseGen}`
  const detail = `the review session ${session} of card #${lease.cardId} on PR #${lease.pr ?? '-'} at head ${lease.head ?? '-'} reached its ${REVIEW_CEILING_MINUTES}-minute ceiling with no verdict; the session runs on and is not stopped: the ceiling ends no review session, it runs until it exits`
  const stalled = bus.appendEvent(db, { ts, type: SESSION_STALLED, actor: lease.actor, cardId: lease.cardId, pr: lease.pr, head: lease.head, dedupeKey: `${SESSION_STALLED}:${mark}`, payload: { task_key: lease.taskKey, lease_gen: lease.leaseGen, queue: 'review', session, life: 'live', since: ts, reason: detail }, legacy: false })
  if (stalled)
    bus.appendEvent(db, { ts, type: BOARD_ALARM, actor: lease.actor, cardId: lease.cardId, pr: lease.pr, head: lease.head, dedupeKey: `${BOARD_ALARM}:${mark}`, payload: { task_key: lease.taskKey, lease_gen: lease.leaseGen, reason: REVIEW_AT_CEILING, detail }, legacy: false })
  return stalled
}

export const VERDICT_POLL_MS = 1_000
export const REVIEW_CHILD = 'review'

function writtenVerdict(verdictPath: string, session: string): Review | null {
  try {
    return reviewOf(readFileSync(verdictPath, 'utf8'), session)
  }
  catch {
    return null
  }
}

type SessionEnd = { code: number } | { error: unknown } | { review: Review }

async function verdictOfTheSession(run: () => Promise<number>, verdictPath: string, session: string, pollMs: number): Promise<Review> {
  let poll: ReturnType<typeof setInterval> | undefined
  const written = new Promise<SessionEnd>((resolve) => {
    poll = setInterval(() => {
      const review = writtenVerdict(verdictPath, session)
      if (review !== null)
        resolve({ review })
    }, pollMs)
  })
  const settled: Promise<SessionEnd> = run().then(code => ({ code }), (error: unknown) => ({ error }))
  let end: SessionEnd
  try {
    end = await Promise.race([settled, written])
  }
  finally {
    clearInterval(poll)
  }
  if ('review' in end) {
    await settled
    return end.review
  }
  if ('error' in end)
    throw end.error
  if (end.code !== 0)
    throw new Error(`the review session ${session} exited ${end.code}`)
  return reviewOf(readFileSync(verdictPath, 'utf8'), session)
}

export const DESCENDANT_SAMPLE_MS = 1_000

export const DESCENDANT_GRACE_MS = 10_000

function everyInterval(tick: () => void, ms: number): () => void {
  const ticker = setInterval(tick, ms)
  return () => clearInterval(ticker)
}

function endProcess(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(pid, signal)
  }
  catch {}
}

export function osDescendants(table: ProcessTable = new StoredProcessTable(machineProcesses())): SessionDescendants {
  return { table, end: endProcess, pause: ms => sleep(ms), every: everyInterval, sampleMs: DESCENDANT_SAMPLE_MS, graceMs: DESCENDANT_GRACE_MS }
}

function identityOf(row: Pick<ProcessRow, 'pid' | 'started'>): string {
  return `${row.pid}@${row.started}`
}

export function leftDescendantsLine(session: string, pids: readonly number[]): string {
  return `${PREFIX}review session ${session} ended with descendants still running after the wait for them; ended them before the review tree is removed: ${pids.join(', ')}`
}

export function unreadableDescendantsLine(session: string, reason: string): string {
  return `${PREFIX}the descendants of review session ${session} could not be read before its tree is removed: ${reason}`
}

export class DescendantWatch {
  private readonly known = new Set<string>()

  constructor(private readonly session: string, private readonly parts: SessionDescendants) {}

  sample(): void {
    const snapshot = this.parts.table.snapshot()
    if (snapshot.readable)
      this.closure(snapshot.rows, snapshot.rows.filter(row => row.command.split(/\s+/).includes(this.session)))
  }

  async settle(): Promise<number[]> {
    const polls = Math.max(1, Math.ceil(this.parts.graceMs / this.parts.sampleMs))
    for (let poll = 0; poll < polls; poll++) {
      const running = this.running()
      if (running === null || running.length === 0)
        return []
      await this.parts.pause(this.parts.sampleMs)
    }
    const left = this.running() ?? []
    for (const pid of left)
      this.parts.end(pid, 'SIGTERM')
    if (left.length > 0)
      await this.parts.pause(this.parts.sampleMs)
    for (const pid of this.running() ?? [])
      this.parts.end(pid, 'SIGKILL')
    return left
  }

  private running(): number[] | null {
    const snapshot = this.parts.table.snapshot()
    if (!snapshot.readable) {
      console.error(unreadableDescendantsLine(this.session, snapshot.reason))
      return null
    }
    return this.closure(snapshot.rows, snapshot.rows.filter(row => this.known.has(identityOf(row))))
  }

  private closure(rows: readonly ProcessRow[], roots: readonly ProcessRow[]): number[] {
    const found = new Map(roots.map(row => [row.pid, row]))
    let grew = true
    while (grew) {
      grew = false
      for (const row of rows) {
        if (!found.has(row.pid) && found.has(row.ppid)) {
          found.set(row.pid, row)
          grew = true
        }
      }
    }
    for (const row of found.values())
      this.known.add(identityOf(row))
    return [...found.keys()].sort((left, right) => left - right)
  }
}

async function watchingDescendants<T>(run: () => Promise<T>, session: string, parts: SessionDescendants | undefined): Promise<T> {
  if (parts === undefined)
    return run()
  const watch = new DescendantWatch(session, parts)
  const stop = parts.every(() => watch.sample(), parts.sampleMs)
  try {
    return await run()
  }
  finally {
    stop()
    const ended = await watch.settle()
    if (ended.length > 0)
      console.error(leftDescendantsLine(session, ended))
  }
}

function renewedWhileHeld(bus: ReviewStartBus, busPath: string, now: () => number = Date.now): (lease: Lease) => boolean {
  const renewedAt = new Map<string, number>()
  return (lease) => {
    const at = now()
    const key = `${lease.taskKey}:${lease.leaseGen}`
    if (at - (renewedAt.get(key) ?? 0) < bus.RENEW_MS)
      return true
    renewedAt.set(key, at)
    const db = bus.open(busPath)
    try {
      bus.renewLease(db, new Date(at).toISOString(), lease)
      return true
    }
    catch (error) {
      if (bus.isStaleLease(error))
        return false
      throw error
    }
    finally {
      db.close()
    }
  }
}

export function realReviewStart(bus: ReviewStartBus, busPath: string = bus.defaultPath(), client: Pick<ClientAdapter, 'readBudget'> | null = null): ReviewStart {
  const write = bus.busWriteAt(busPath)
  return { gate: machineGate(busNameOf(busPath), 'review', { machine: machineSessions(isAlive) }), keep: renewedWhileHeld(bus, busPath), joinWorkers: joinReviewTree, leaveWorkers: leaveReviewTree, descendants: osDescendants(), children: new bus.ChildLog(write, spawnedIdentity(new StoredProcessTable(machineProcesses()), 'joins-the-spawner'), () => new Date(), process.env), atCeiling: (lease, session) => write(db => raiseCeilingAlarm(bus, db, new Date().toISOString(), lease, session)), began: (lease, session) => {
    const gauges = reviewSessionGauges(client, process.cwd(), session)
    write(db => recordReviewSessionBegan(bus, db, new Date().toISOString(), lease, session, gauges))
  } }
}

export function claudeReviewer(client: ClientAdapter, trees: ReviewTrees, start: ReviewStart, spawn: (params: SpawnSessionParams) => Promise<number> = sessionSpawner(client), pulse: SessionPulse = () => {}, beatMs = REVIEW_BEAT_MS, prBodyOf: PrBodyOf = NO_PR_BODY): Reviewer {
  const review = reviewerOfTree(client, trees, spawn, pulse, beatMs, prBodyOf, start)
  return async (lease, plan, card = null, proven = [], decisions = []) => {
    if (!await start.gate.start(lease.cardId, () => start.keep(lease)))
      throw new Error(`the review task ${lease.taskKey} was superseded or withdrawn while it waited for a session on this machine`)
    try {
      return await review(lease, plan, card, proven, decisions)
    }
    finally {
      start.gate.release(lease.cardId)
    }
  }
}

function reviewerOfTree(client: ClientAdapter, trees: ReviewTrees, spawn: (params: SpawnSessionParams) => Promise<number>, pulse: SessionPulse, beatMs: number, prBodyOf: PrBodyOf, start: ReviewStart): Reviewer {
  return async (lease, plan, card = null, proven = [], decisions = []) => {
    const session = randomUUID()
    const { tree, verdictPath, ...params } = reviewSession(trees.repo, trees.dir, session, lease, plan, process.env, card, lease.pr === null ? null : prBodyOf(lease.pr), proven, decisions)
    mkdirSync(trees.dir, { recursive: true })
    trees.fetch(`pull/${lease.pr}/head`)
    const held: HeldTree = { path: tree, release: () => trees.release(tree) }
    const underTheBudget = async (): Promise<number> => {
      const workers = start.joinWorkers(tree)
      try {
        const spawned = async (started?: (pid: number) => void): Promise<number> => spawn({ ...params, env: { ...params.env, [WORKER_LIMIT_VARIABLE]: String(workers) }, ...(started === undefined ? {} : { started }) })
        return await watchingDescendants(async () => start.children?.around({ actor: lease.actor, taskKey: lease.taskKey, kind: REVIEW_CHILD, tree }, spawned) ?? spawned(), session, start.descendants)
      }
      finally {
        start.leaveWorkers(tree)
      }
    }
    const ceiling = setTimeout(() => {
      try {
        start.atCeiling?.(lease, session)
      }
      catch (error) {
        console.error(missedCeilingAlarmLine(session, error))
      }
    }, start.ceilingMs ?? REVIEW_CEILING_MS)
    try {
      const origin = trees.add(tree, lease.head!)
      const before = trees.state(tree)
      if (before.status.length > 0)
        throw new Error(`the review tree ${tree} is not clean before the review: ${before.status.join('; ')}`)
      announceBegan(start, lease, session)
      const review = await beatingWhileGrowing(verdictOfTheSession(underTheBudget, verdictPath, session, start.verdictPollMs ?? VERDICT_POLL_MS), params.stdoutPath, () => pulse(lease, session), beatMs, error => console.error(missedBeatLine(session, error)))
      const after = trees.state(tree)
      const mutated = mutatedPaths(before, after)
      const reading = streamReading(client, params.stdoutPath)
      if (mutated.length > 0 && !readingExplainsMutation(reading))
        throw new Error(`the review tree ${tree} changed outside the review session ${session}, whose transcript has no command that writes: ${mutated.slice(0, 5).join(', ')}${mutated.length > 5 ? `, and ${mutated.length - 5} more` : ''}; a node fault, not a changes verdict`)
      const model = reading.model ?? undefined
      const cache: CacheTokens = { cache_w: reading.usage?.cacheWrite ?? null, cache_r: reading.usage?.cached ?? null }
      return { ...review, ...withoutPassOnMutation(review, mutated), model, cache, tree: { ...held, origin, before, after, mutated }, input: { prompt: params.prompt } }
    }
    catch (error) {
      if (!trees.holds(tree))
        throw error
      throw new ReviewFailed(error instanceof Error ? error.message : String(error), held)
    }
    finally {
      clearTimeout(ceiling)
    }
  }
}

const WRITING_PROGRAM = /(?:^|[\s;&|(])(?:rm|mv|cp|touch|mkdir|rmdir|tee|truncate|chmod|ln|patch|git\s+(?:checkout|reset|clean|restore|stash|apply|commit|add|rm|mv|switch|merge|rebase|cherry-pick|pull)|sed\s+-i|(?:pnpm|npm|yarn)\s+(?:i|install|add|remove)|(?:construct|miko|mikoshi-construct)\s+mutate|(?:pnpm|npm|yarn)\s+(?:run\s+)?[\w:-]*(?:render|fix|format)|(?:node|tsx|python3?)\s+-[ec]|perl\s+-[pi]?i)\b|\s--(?:fix|write)\b/
const REDIRECTION_TO_A_FILE = /(?:^|[^=!<>-])[&\d]?>{1,2}\|?\s*(?![>&]|\/dev\/null(?:$|[\s;&|)]))\S/

export function commandMayWrite(command: string): boolean {
  return WRITING_PROGRAM.test(command) || REDIRECTION_TO_A_FILE.test(command)
}

function readingExplainsMutation(reading: SessionReading): boolean {
  return reading.toolUses.some(use => use.kind === 'write' || (use.kind === 'exec' && commandMayWrite(use.command ?? '')))
}

function withoutPassOnMutation(review: Review, mutated: string[]): Pick<Review, 'verdict' | 'findings'> {
  if (mutated.length === 0)
    return review
  return { verdict: 'changes', findings: [...review.findings, `the review session changed its tree, so its verdict does not count as pass: ${mutated.join(', ')}`] }
}
