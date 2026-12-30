import type { EventPayload } from '../../core/events/events.js'
import type { BusAfterFailure, BusEventDraft, BusEventRow, BusLease } from '../../core/ports/bus-contract.js'
import type { VerdictRecords } from '../../core/pr/pull-request-records.js'
import type { ReviewReadings, ReviewRepository } from '../../core/repositories/review-repository.js'
import type { RoundReview } from '../../core/repositories/rule-repository.js'
import type { LimitRule } from '../../policy/round-limit-decision.js'
import type { StatusPublisher } from '../../ports/github-status.js'
import type { GitHub } from '../../ports/github.js'
import type { Isolation, IsolationReader } from '../../ports/isolation.js'
import type { SessionInput } from '../../ports/prompt-store.js'
import type { CardDiffSource, Carried } from './carried-verdict.js'
import type { Lease, TestSource } from './depth-sources.js'
import type { RecutOutcome, RoundLimitAt, RoundLimitRecut } from './pr-close.js'
import type { ReachSource } from './reachability.js'
import type { Denial, VerdictWord } from './record-verdict.js'
import type { EarlierVerdict, ReviewDepth, ReviewPlan, ReviewPlanner } from './review-depth.js'
import type { HeldTree, LeftoverTree, LimitedReview, Review, Reviewer } from './reviewer.js'
import type { LimitWait, TailIntake } from './tail-card.js'
import { createHash } from 'node:crypto'
import process from 'node:process'
import { pnpmCommand } from '../../core/command-registry/owner-commands.js'
import { ARTIFACT_REMOVED, BOARD_ALARM, POLICY_DENIED, REVIEW_DRIP, REVIEW_RECORDED, REVIEW_ROUNDS_SPENT, REVIEW_TREE_ORPHANED, ROUND_EXTENDED } from '../../core/events/events.js'
import { allFindingsRepeat } from '../../policy/repeat-finding.js'
import { cutOf, limitRuleOf, ownerAmendedSinceThePreviousReview, REPEAT_FINDINGS } from '../../policy/round-limit-decision.js'
import { NO_ISOLATION } from '../../ports/isolation.js'
import { storedInput } from '../../ports/prompt-store.js'
import { carriedVerdict, carriedVerdictLine, recordedVerdictOf, RULES_VERSION_KEY } from './carried-verdict.js'
import { gitCardDiff, gitChangedFiles, gitTestSource, provenWitnesses, widenedByTheReview } from './depth-sources.js'
import { gitReachSource, unreachedFinding, unreachedModules, withUnreached } from './reachability.js'
import { CLIENT_REFUSED, freshDenial, recordVerdict } from './record-verdict.js'
import { fullReview } from './review-depth.js'
import { REVIEW_BAR_LINE, withBusFindings } from './review-prompt.js'
import { PREFIX, REVIEW_CEILING_MINUTES } from './review-session.js'
import { REVIEW_CEILING, ReviewFailed } from './reviewer.js'
import { acceptedMarks, findingsThatCount, findingsThatKeepChanges, limitWaitOf, mutationOnlyFindings, notesNeverMakeChanges } from './tail-card.js'

const CI_NOT_READY = 'ci_not_ready'
export const REVIEW_FAILED = 'review_failed'

export const PRE_SESSION_LIMIT_MS = 5 * 60_000
export const PLAN_STEP = 'plan'

type VerdictReadings = Pick<ReviewReadings, 'verdictsOn'>

type KeyedReadings = Pick<ReviewReadings, 'verdictsOn' | 'inputOfKey'>

export type ReviewDenial = Denial | { kind: 'technical', reason: typeof REVIEW_CEILING, detail: string }

export type ReviewPlannerLater = (lease: Lease, earlier: EarlierVerdict | null, signal: AbortSignal) => Promise<ReviewPlan>

export function preSessionStartLine(lease: Lease): string {
  return `${PREFIX}${lease.taskKey}: pre-session work started (PR #${lease.pr} at ${lease.head})`
}

export function preSessionEndLine(lease: Lease, ms: number): string {
  return `${PREFIX}${lease.taskKey}: pre-session work ended in ${ms} ms`
}

export function plannerPastItsLimit(step: string, limitMs: number): string {
  return `the planner passed its limit: the pre-session step ${step} ran past its limit of ${Math.round(limitMs / 1000)} s and was stopped, so the review runs at the default depth`
}

class PastTheLimit {
  constructor(readonly step: string) {}
}

async function within<T>(step: string, limitMs: number, abort: AbortController, running: Promise<T>): Promise<T | PastTheLimit> {
  let timer: NodeJS.Timeout | undefined
  const limit = new Promise<PastTheLimit>((resolve) => {
    timer = setTimeout(() => {
      abort.abort()
      resolve(new PastTheLimit(step))
    }, limitMs)
  })
  try {
    return await Promise.race([running, limit])
  }
  finally {
    clearTimeout(timer)
  }
}

function unplannedBecause(error: unknown): ReviewPlan {
  return fullReview(`the depth could not be planned: ${error instanceof Error ? error.message : String(error)}`)
}

function startedPlan(planner: ReviewPlanner | ReviewPlannerLater, lease: Lease, earlier: EarlierVerdict | null, signal: AbortSignal): ReviewPlan | Promise<ReviewPlan> {
  try {
    const plan = planner(lease, earlier, signal)
    if (!(plan instanceof Promise))
      return plan
    return plan.catch(unplannedBecause)
  }
  catch (error) {
    return unplannedBecause(error)
  }
}

export function windowRouteLine({ cardId, pr, head }: Pick<Lease, 'cardId' | 'pr' | 'head'>): string {
  return `The review of PR #${pr} (card #${cardId}) at head ${head} reached its ${REVIEW_CEILING_MINUTES}-minute ceiling with no verdict, and the bus starts no second session on it. The window takes it: ${pnpmCommand('bus:review', '--dry-run', String(pr))}, then, when that run is clean, ${pnpmCommand('bus:request', 'allow-merge', '--pr', String(pr), '--head', String(head), '--dry-run', '<reviewer session>')}.`
}

const STALE_HEAD = 'stale_head'
export { REVIEW_ROUNDS_SPENT }
export const ROUND_LIMIT_REACHED = 'round_limit_reached'
export const SPAWNS_NO_SESSION = 'spawns-no-session'
export const REVIEW_RULES_VERSION = 5
export const REVIEW_RULES_FILE = '.claude/agents/review.md'
export const REVIEW_RULES_SHA = '3f98fcbfa472d0c6f729fc90e223597f245b79441fd46338985a3d7f27573c1c'

export function reviewRulesSha(rulesFileText: string): string {
  return createHash('sha256').update(`${rulesFileText}\n${REVIEW_BAR_LINE}`).digest('hex')
}

export type Step
  = | { kind: 'idle' }
    | { kind: 'recorded', taskKey: string, verdict: VerdictWord, depth: ReviewDepth, model?: string }
    | { kind: 'denied', taskKey: string, denial: ReviewDenial, next: BusAfterFailure }
    | { kind: 'fenced', taskKey: string }
    | { kind: 'waiting', taskKey: string, detail: string }

export interface ExecutorParts {
  reviews: ReviewRepository
  verdicts: VerdictRecords<Lease['queue']>
  gitHub: GitHub
  publish: StatusPublisher
  reviewer: Reviewer
  plan: ReviewPlanner | ReviewPlannerLater
  clock: () => Date
  silentMs: number
  preSessionLimitMs?: number
  say?: (line: string) => void
  prompts?: string
  clearLeftovers?: () => LeftoverTree[]
  notePr?: (pr: number, line: string) => void
  isolation: IsolationReader | typeof SPAWNS_NO_SESSION
  clientRefusal?: () => string | null
  requiredCheck: () => string
  recut?: RoundLimitRecut
  dripSources?: DripSources
  testSource?: TestSource
  cardDiff?: CardDiffSource
  tail?: TailIntake
  reach?: ReachSource
}

interface Reviewed {
  review: Review
  plan: ReviewPlan
  ms: number
  isolation: Held | null
  card: string | null
  unreached: string | null
}

type Held = Exclude<Isolation, { level: 'none' }>

function isolationFields(isolation: Held | null): EventPayload<typeof REVIEW_RECORDED> {
  return isolation === null ? {} : { isolation: isolation.level, isolationGaps: isolation.gaps }
}

const RELEASE_REASONS: ReadonlySet<string> = new Set([NO_ISOLATION, CLIENT_REFUSED])

interface Attempt {
  outcome: Reviewed | ReviewDenial | LimitedReview
  held: HeldTree | null
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((each): each is string => typeof each === 'string') : []
}

const CHANGES = 'changes'

function verdictsOn(reviews: VerdictReadings, pr: number | null, query?: Parameters<ReviewReadings['verdictsOn']>[1]): BusEventRow[] {
  return pr === null ? [] : reviews.verdictsOn(pr, query)
}

function ownVerdictKey(lease: BusLease): string {
  return `${REVIEW_RECORDED}:${lease.taskKey}:`
}

function earlierVerdictRow(reviews: VerdictReadings, lease: BusLease): BusEventRow | undefined {
  if (lease.pr === null || lease.head === null)
    return undefined
  return verdictsOn(reviews, lease.pr, { newestFirst: true }).find(verdict => !verdict.dedupe_key.startsWith(ownVerdictKey(lease)))
}

function verdictOfRow(row: BusEventRow | undefined): EarlierVerdict | null {
  if (row === undefined)
    return null
  const payload = row.data ?? {}
  return typeof payload.head === 'string' && typeof payload.verdict === 'string'
    ? { head: payload.head, verdict: payload.verdict, findings: strings(payload.findings) }
    : null
}

export function earlierVerdict(reviews: VerdictReadings, lease: BusLease): EarlierVerdict | null {
  return verdictOfRow(earlierVerdictRow(reviews, lease))
}

export function planned(planner: ReviewPlanner, lease: Lease, earlier: EarlierVerdict | null): ReviewPlan {
  try {
    return planner(lease, earlier)
  }
  catch (error) {
    return fullReview(`the depth could not be planned: ${error instanceof Error ? error.message : String(error)}`)
  }
}

export function recordLeftovers(reviews: Pick<ReviewReadings, 'append' | 'treeLeft'>, actor: string, ts: string, leftovers: LeftoverTree[]): void {
  for (const tree of leftovers) {
    const event: BusEventDraft = tree.left === null
      ? { ts, type: ARTIFACT_REMOVED, actor, cardId: null, pr: null, head: null, dedupeKey: `${ARTIFACT_REMOVED}:review:${tree.path}`, payload: { path: tree.path, by: actor }, legacy: false }
      : { ts, type: BOARD_ALARM, actor, cardId: null, pr: null, head: null, dedupeKey: `${BOARD_ALARM}:${reviews.treeLeft}:${tree.path}:${actor}`, payload: { reason: reviews.treeLeft, path: tree.path, detail: tree.left }, legacy: false }
    reviews.append(event)
  }
}

export const AMEND_KEEPS_CHANGES = 'A pass cannot lift a changes verdict on the same head and pull request body: the amend of the card changed no code. Push a new head.'

function changesUnderTheSameBodies(reviews: KeyedReadings, lease: Lease): boolean {
  const input = reviews.inputOfKey(lease.taskKey)
  if (input?.prBody === undefined || lease.pr === null || lease.head === null)
    return false
  return verdictsOn(reviews, lease.pr, { head: lease.head }).filter(row => row.data?.verdict === CHANGES).some((row) => {
    const earlier = reviews.inputOfKey(taskKeyOfVerdict(row.dedupe_key))
    return earlier?.prBody === input.prBody && earlier.cardBody === input.cardBody
  })
}

function keptChanges(reviews: KeyedReadings, lease: Lease, review: Review): Review {
  return review.verdict === 'pass' && changesUnderTheSameBodies(reviews, lease)
    ? { ...review, verdict: 'changes', findings: [AMEND_KEEPS_CHANGES] }
    : review
}

function closedOnTheHead(reviews: VerdictReadings, lease: Lease): Set<string> {
  const rounds = verdictsOn(reviews, lease.pr, { head: lease.head ?? undefined }).map(row => new Set(strings(row.data?.findings)))
  return new Set(rounds.slice(0, -1).flatMap((listed, at) => [...listed].filter(finding => !rounds[at + 1]!.has(finding))))
}

function notReopened(reviews: VerdictReadings, lease: Lease, review: Review): Review {
  if (review.verdict !== 'changes' || lease.pr === null || lease.head === null)
    return review
  const closed = closedOnTheHead(reviews, lease)
  const findings = review.findings.filter(finding => !closed.has(finding))
  if (findings.length === review.findings.length)
    return review
  return findings.length === 0 ? { ...review, verdict: 'pass', findings } : { ...review, findings }
}

function withAcceptedMarks({ review, plan, unreached }: Reviewed): Review {
  return notesNeverMakeChanges({ ...review, outsideTouches: acceptedMarks(review, plan.outside, unreached) })
}

function clearedByMarks(readings: readonly Review[]): boolean {
  return readings.some(review => (review.outsideTouches ?? []).length > 0 && (review.verdict === 'pass' || mutationOnlyFindings(review) !== null))
}

function pathsToWiden(review: Review, plan: ReviewPlan): string[] {
  const blocking = findingsThatKeepChanges(review)
  const held = (plan.outside?.held ?? []).filter(file => !blocking.some(finding => finding.includes(file)))
  return [...new Set([...(review.outsideTouches ?? []).map(mark => mark.path), ...held])]
}

interface Tailed {
  review: Review
  tailCard: number | null
}

interface RoundLimit {
  rule: LimitRule
  event: BusEventDraft
}

export interface ChangesRound {
  head: string | null
  key: string
  findings: string[]
}

export function earlierChangesRounds(reviews: VerdictReadings, lease: BusLease): ChangesRound[] {
  return verdictsOn(reviews, lease.pr, { newestFirst: true })
    .filter(row => row.head !== lease.head && row.data?.verdict === CHANGES)
    .map(row => ({ head: row.head, key: row.dedupe_key, findings: strings(row.data?.findings) }))
}

function earlierRoundsFindings(reviews: VerdictReadings, lease: Lease): string[][] {
  return earlierChangesRounds(reviews, lease).map(round => round.findings)
}

export interface DripSources {
  changed: (from: string, to: string) => string[]
  files: (head: string) => string[]
}

export const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904'

export function gitDripSources(repo: string): DripSources {
  const changed = gitChangedFiles(repo)
  return { changed, files: head => changed(EMPTY_TREE, head) }
}

export interface DripRound {
  changed: ReadonlySet<string>
  tracked: ReadonlyMap<string, readonly string[]>
  descriptionChanged: boolean
}

const DESCRIPTION_FINDING = /\b(?:description|pr body|pull request body)\b/i
const PATH_TOKEN = /[\w.@/-]+/g
const LEADING_DOT_SLASH = /^(?:\.\/)+/
const TRAILING_PUNCTUATION = /[./-]+$/
const PATH_MARK = /[./]/

export function trackedSuffixes(files: readonly string[]): Map<string, string[]> {
  const index = new Map<string, string[]>()
  for (const file of files) {
    const parts = file.split('/')
    parts.forEach((_, at) => {
      const suffix = parts.slice(at).join('/')
      index.set(suffix, [...index.get(suffix) ?? [], file])
    })
  }
  return index
}

export function namedPaths(finding: string, tracked: ReadonlyMap<string, readonly string[]>): string[] {
  const tokens = (finding.match(PATH_TOKEN) ?? []).map(token => token.replace(LEADING_DOT_SLASH, '').replace(TRAILING_PUNCTUATION, '')).filter(token => PATH_MARK.test(token))
  return [...new Set(tokens.flatMap(token => tracked.get(token) ?? []))]
}

export function isDrip(finding: string, round: DripRound): boolean {
  if (round.descriptionChanged && DESCRIPTION_FINDING.test(finding))
    return false
  const named = namedPaths(finding, round.tracked)
  return named.length > 0 && !named.some(file => round.changed.has(file))
}

interface Marked {
  review: Review
  drip: string[]
}

function taskKeyOfVerdict(dedupeKey: string): string {
  return dedupeKey.split(':').slice(1, -1).join(':')
}

function descriptionChangedSince(reviews: Pick<ReviewReadings, 'inputOfKey'>, lease: Lease, previous: ChangesRound): boolean {
  const now = reviews.inputOfKey(lease.taskKey)?.prBody
  const then = reviews.inputOfKey(taskKeyOfVerdict(previous.key))?.prBody
  return now === undefined || then === undefined || now !== then
}

export function roundLimitLine(pr: number, rounds: number): string {
  return `Review round limit reached (D-104): ${rounds} rounds of changes on PR #${pr}; the bus queues no further review or answer for it and does not merge it. The remaining findings are in the bus event ${REVIEW_ROUNDS_SPENT}.`
}

export function repeatStopLine(pr: number): string {
  return `Review stopped on a repeat: every finding of this round on PR #${pr} repeats an earlier round, so another answer would spend its tokens on what answers already did not close. The bus queues no further review or answer for it and does not merge it; it goes the way of the round limit (D-104), a re-cut or an owner decision. The findings are in the bus event ${REVIEW_ROUNDS_SPENT}.`
}

function treeFields({ tree }: Review): EventPayload<typeof REVIEW_RECORDED> {
  return tree === undefined ? {} : { tree_origin: tree.origin, treeBefore: tree.before, treeAfter: tree.after, treeMutated: tree.mutated }
}

function inputFields(prompts: string | undefined, plan: ReviewPlan, input: SessionInput | undefined): EventPayload<typeof REVIEW_RECORDED> {
  const stored = storedInput(prompts, input)
  return 'prompt_sha' in stored && plan.depth === 'diff' ? { ...stored, since: plan.since } : stored
}

function orphaned(ts: string, actor: string, lease: Lease, tree: string, detail: string): BusEventDraft {
  return { ts, type: REVIEW_TREE_ORPHANED, actor, cardId: lease.cardId, pr: lease.pr, head: lease.head, dedupeKey: `${REVIEW_TREE_ORPHANED}:${tree}`, payload: { path: tree, detail }, legacy: false }
}

export class ReviewExecutor {
  constructor(private readonly parts: ExecutorParts) {}

  private ts(): string {
    return this.parts.clock().toISOString()
  }

  async review(lease: Lease): Promise<Step> {
    if (this.parts.clearLeftovers !== undefined)
      recordLeftovers(this.parts.reviews, lease.actor, this.ts(), this.parts.clearLeftovers())
    const stale = freshDenial(this.parts.gitHub, lease, () => this.parts.clock().getTime(), this.parts.requiredCheck())
    if (stale?.kind === 'technical' && stale.reason === CI_NOT_READY)
      return this.waiting(lease, stale.detail)
    if (stale !== null)
      return this.denied(lease, stale)
    const clientRefusal = this.parts.clientRefusal?.() ?? null
    if (clientRefusal !== null)
      return this.denied(lease, { kind: 'technical', reason: CLIENT_REFUSED, detail: `PR #${lease.pr} is not reviewed: ${clientRefusal}` })
    const isolation = this.parts.isolation === SPAWNS_NO_SESSION ? null : this.parts.isolation()
    if (isolation?.level === 'none')
      return this.denied(lease, { kind: 'technical', reason: NO_ISOLATION, detail: `PR #${lease.pr} is not reviewed: ${isolation.why}` })
    let held: HeldTree | null = null
    try {
      const attempt = await this.reviewed(lease, isolation)
      held = attempt.held
      const { outcome } = attempt
      return 'kind' in outcome && outcome.kind === 'limited' ? this.waitingForTheUsageLimit(lease, outcome) : this.settle(lease, outcome)
    }
    catch (error) {
      if (this.parts.reviews.isStaleLease(error))
        return { kind: 'fenced', taskKey: lease.taskKey }
      throw error
    }
    finally {
      if (held !== null)
        this.released(lease, held)
    }
  }

  private preSession(lease: Lease): ReviewPlan | Promise<ReviewPlan> {
    const { reviews, clock } = this.parts
    const say = this.parts.say ?? console.log
    const started = clock().getTime()
    say(preSessionStartLine(lease))
    const abort = new AbortController()
    const plan = startedPlan(this.parts.plan, lease, earlierVerdict(reviews, lease), abort.signal)
    if (!(plan instanceof Promise)) {
      say(preSessionEndLine(lease, clock().getTime() - started))
      return plan
    }
    return this.plannedWithin(lease, plan, abort, started, say)
  }

  private async plannedWithin(lease: Lease, running: Promise<ReviewPlan>, abort: AbortController, started: number, say: (line: string) => void): Promise<ReviewPlan> {
    const { clock } = this.parts
    const limitMs = this.parts.preSessionLimitMs ?? PRE_SESSION_LIMIT_MS
    const plan = await within(PLAN_STEP, limitMs, abort, running)
    if (plan instanceof PastTheLimit) {
      say(`${preSessionEndLine(lease, clock().getTime() - started)}, past its limit at the step ${plan.step}`)
      return fullReview(plannerPastItsLimit(plan.step, limitMs))
    }
    say(preSessionEndLine(lease, clock().getTime() - started))
    return plan
  }

  private async reviewed(lease: Lease, isolation: Held | null): Promise<Attempt> {
    const { reviews, clock } = this.parts
    const prepared = this.preSession(lease)
    const plan = prepared instanceof Promise ? await prepared : prepared
    const unreached = this.unreachedOnTheHead(lease)
    try {
      const started = clock().getTime()
      const card = reviews.bodyOf(lease.cardId)
      const review = await this.parts.reviewer(lease, withBusFindings(plan, unreached === null ? [] : [unreached]), card, provenWitnesses(reviews, lease, card, this.parts.testSource ?? gitTestSource(process.cwd())))
      return { outcome: { review, plan, ms: clock().getTime() - started, isolation, card, unreached }, held: review.tree ?? null }
    }
    catch (error) {
      if (error instanceof ReviewFailed && error.limit !== null)
        return { outcome: { kind: 'limited', limit: error.limit }, held: error.held }
      const reason = error instanceof ReviewFailed && error.ceiling ? REVIEW_CEILING : REVIEW_FAILED
      return { outcome: { kind: 'technical', reason, detail: error instanceof Error ? error.message : String(error) }, held: error instanceof ReviewFailed ? error.held : null }
    }
  }

  private unreachedOnTheHead(lease: Lease): string | null {
    if (lease.head === null)
      return null
    try {
      const finding = unreachedFinding(unreachedModules((this.parts.reach ?? gitReachSource(process.cwd()))(lease.head)))
      if (finding !== null)
        (this.parts.say ?? console.log)(`${PREFIX}${lease.taskKey}: ${finding}`)
      return finding
    }
    catch (error) {
      console.error(`${PREFIX}PR #${lease.pr}: the reach of new code from the entry points at ${lease.head} could not be read, so the review records no reachability finding: ${error instanceof Error ? error.message : String(error)}`)
      return null
    }
  }

  private ceilingAlarm(lease: Lease, ts: string): BusEventDraft {
    return { ts, type: BOARD_ALARM, actor: lease.actor, cardId: lease.cardId, pr: lease.pr, head: lease.head, dedupeKey: `${BOARD_ALARM}:${REVIEW_CEILING}:${lease.taskKey}`, payload: { reason: REVIEW_CEILING, task_key: lease.taskKey, detail: windowRouteLine(lease) }, legacy: false }
  }

  private released(lease: Lease, held: HeldTree): void {
    const left = held.release()
    if (left !== null)
      this.parts.reviews.append(orphaned(this.ts(), lease.actor, lease, held.path, left))
  }

  private settle(lease: Lease, reviewed: Reviewed | ReviewDenial): Step {
    const { reviews, verdicts, gitHub, publish, clock, requiredCheck } = this.parts
    if ('kind' in reviewed)
      return this.denied(lease, reviewed)
    const read = withAcceptedMarks(reviewed)
    const marked = this.markedDrip(lease, read)
    const judged = withUnreached(notesNeverMakeChanges(notReopened(reviews, lease, marked.review)), reviewed.unreached)
    const earlier = this.carriedFrom(lease, [withUnreached(read, reviewed.unreached), judged])
    const mergedOnlySince = [read.verdict, judged.verdict, earlier?.verdict].includes(CHANGES) ? this.mergedOnlySince(lease) : null
    const unanswered = mergedOnlySince === null || earlier?.verdict === 'pass' ? null : this.unansweredRound(lease, read, judged, mergedOnlySince)
    const { review, tailCard } = this.settledReview(lease, judged, unanswered, earlier)
    const plan = earlier === null ? reviewed.plan : { ...reviewed.plan, why: carriedVerdictLine(earlier) }
    const outcome = recordVerdict(verdicts, gitHub, publish, { lease, verdict: review.verdict, reviewerSession: review.session }, () => clock().getTime(), requiredCheck())
    if (outcome.kind === 'denied')
      return this.denied(lease, outcome.denial)
    const counted = { ...review, findings: findingsThatCount(review) }
    const repeats = this.repeatsAnEarlierRound(lease, counted)
    const limit = mergedOnlySince === null ? this.roundLimit(lease, counted, repeats) : null
    const drip = earlier === null ? marked.drip : []
    reviews.completeTask(this.ts(), lease, [this.recorded(lease, { ...reviewed, review, plan }, drip, tailCard, mergedOnlySince?.head ?? null), ...this.dripEvents(lease, drip), ...widenedByTheReview(reviews, this.ts(), lease, pathsToWiden(read, plan)), ...(limit === null ? [] : [limit.event])])
    if (review.verdict === 'pass' && review.findings.length === 0)
      this.supersededTails(lease)
    if (limit !== null && limit.rule.kind !== 'extend' && lease.pr !== null && lease.head !== null) {
      const line = repeats ? repeatStopLine(lease.pr) : roundLimitLine(lease.pr, reviews.reviewRounds)
      if (limit.rule.kind !== 'park')
        this.noted(lease.pr, line)
      const outcome = this.recutAtTheLimit({ cardId: lease.cardId, pr: lease.pr, head: lease.head, findings: counted.findings, ...(limit.rule.kind === 'park' ? { mutations: limit.rule.mutations } : {}) })
      const wait = limitWaitOf({ cardId: lease.cardId, pr: lease.pr, head: lease.head, line, repeats, blocking: findingsThatKeepChanges(counted), offersACut: cutOf(reviewed.card ?? '', counted.findings) !== null }, outcome)
      if (wait !== null)
        this.choiceAtTheLimit(lease, wait)
    }
    return { kind: 'recorded', taskKey: lease.taskKey, verdict: review.verdict, depth: plan.depth, model: review.model }
  }

  private carriedFrom(lease: Lease, readings: readonly Review[]): Carried | null {
    const earlier = recordedVerdictOf(earlierVerdictRow(this.parts.reviews, lease)?.data)
    const now = { head: lease.head, cardBody: this.parts.reviews.inputOfKey(lease.taskKey)?.cardBody ?? null, rulesVersion: REVIEW_RULES_VERSION, readings: readings.map(review => review.findings) }
    const carried = carriedVerdict(earlier, now, this.parts.cardDiff ?? gitCardDiff(process.cwd()), (error) => {
      console.error(`${PREFIX}PR #${lease.pr}: the card diff at ${earlier?.head} and ${lease.head} could not be compared, so the review is judged afresh: ${error instanceof Error ? error.message : String(error)}`)
    })
    return carried?.verdict === CHANGES && clearedByMarks(readings) ? null : carried
  }

  private mergedOnlySince(lease: Lease): BusEventRow | null {
    const previous = verdictsOn(this.parts.reviews, lease.pr, { newestFirst: true }).find(row => row.head !== lease.head)
    if (previous === undefined || previous.head === null || lease.head === null)
      return null
    const cardDiff = this.parts.cardDiff ?? gitCardDiff(process.cwd())
    try {
      return cardDiff(previous.head) === cardDiff(lease.head) ? previous : null
    }
    catch (error) {
      console.error(`${PREFIX}PR #${lease.pr}: the card diff at ${previous.head} and ${lease.head} could not be compared, so this round counts: ${error instanceof Error ? error.message : String(error)}`)
      return null
    }
  }

  private unansweredRound(lease: Lease, read: Review, judged: Review, previous: BusEventRow): Review | null {
    const { reviews } = this.parts
    const asked = strings(previous.data?.findings)
    const sameCard = (previous.data?.card_body ?? null) === (reviews.inputOfKey(lease.taskKey)?.cardBody ?? null)
    const judgedOnThisHead = earlierVerdictRow(reviews, lease)?.head === lease.head
    if (previous.data?.verdict !== CHANGES || asked.length === 0 || !sameCard || judgedOnThisHead || mutationOnlyFindings(read) !== null || clearedByMarks([read, judged]))
      return null
    const fresh = judged.findings.filter(finding => !asked.includes(finding) && !allFindingsRepeat([finding], [asked]))
    return { ...judged, verdict: CHANGES, findings: [...asked, ...fresh] }
  }

  private settledReview(lease: Lease, judged: Review, unanswered: Review | null, earlier: Carried | null): Tailed {
    if (unanswered !== null)
      return { review: unanswered, tailCard: null }
    return earlier === null ? this.withTail(lease, judged) : { review: { ...judged, verdict: earlier.verdict, findings: earlier.findings }, tailCard: null }
  }

  private withTail(lease: Lease, review: Review): Tailed {
    const { reviews, tail } = this.parts
    const mutations = tail === undefined ? null : mutationOnlyFindings(review)
    const passed = keptChanges(reviews, lease, mutations === null ? review : { ...review, verdict: 'pass' })
    if (mutations === null || tail === undefined || passed.verdict !== 'pass')
      return { review: passed, tailCard: null }
    try {
      return { review: passed, tailCard: tail.file({ parent: lease.cardId, pr: lease.pr, head: lease.head, taskKey: lease.taskKey, findings: mutations }) }
    }
    catch (error) {
      console.error(`${PREFIX}PR #${lease.pr}: every finding is a surviving mutation, but the tail card was not filed, so the verdict is changes: ${error instanceof Error ? error.message : String(error)}`)
      return { review: { ...review, verdict: 'changes' }, tailCard: null }
    }
  }

  private supersededTails(lease: Lease): void {
    try {
      this.parts.tail?.supersede?.({ parent: lease.cardId, pr: lease.pr, head: lease.head, taskKey: lease.taskKey })
    }
    catch (error) {
      console.error(`${PREFIX}PR #${lease.pr}: the clean pass was recorded, but the earlier tail cards of card #${lease.cardId} were not dropped: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  private markedDrip(lease: Lease, review: Review): Marked {
    const unmarked: Marked = { review, drip: [] }
    if (review.verdict !== 'changes' || lease.pr === null || lease.head === null)
      return unmarked
    const rounds = earlierChangesRounds(this.parts.reviews, lease)
    const previous = rounds[0]
    if (previous === undefined || previous.head === null)
      return unmarked
    const earlier = rounds.map(round => round.findings)
    const fresh = review.findings.filter(finding => finding !== AMEND_KEEPS_CHANGES && !allFindingsRepeat([finding], earlier))
    const round = fresh.length === 0 ? null : this.dripRound(lease, previous.head, lease.head, previous)
    const drip = round === null ? [] : fresh.filter(finding => isDrip(finding, round))
    if (drip.length === 0)
      return unmarked
    const findings = review.findings.filter(finding => !drip.includes(finding))
    return { review: { ...review, findings, verdict: findings.length === 0 ? 'pass' : 'changes' }, drip }
  }

  private dripRound(lease: Lease, from: string, head: string, previous: ChangesRound): DripRound | null {
    const sources = this.parts.dripSources ?? gitDripSources(process.cwd())
    try {
      return { changed: new Set(sources.changed(from, head)), tracked: trackedSuffixes(sources.files(head)), descriptionChanged: descriptionChangedSince(this.parts.reviews, lease, previous) }
    }
    catch (error) {
      console.error(`${PREFIX}PR #${lease.pr}: the diff since the previous changes round at ${from} could not be read, so every finding of this round counts: ${error instanceof Error ? error.message : String(error)}`)
      return null
    }
  }

  private dripEvents(lease: Lease, drip: readonly string[]): BusEventDraft[] {
    return drip.map(finding => ({
      ts: this.ts(),
      type: REVIEW_DRIP,
      actor: lease.actor,
      cardId: lease.cardId,
      pr: lease.pr,
      head: lease.head,
      dedupeKey: `${REVIEW_DRIP}:${lease.pr}:${lease.head}:${createHash('sha256').update(finding).digest('hex').slice(0, 16)}`,
      payload: { card: lease.cardId, pr: lease.pr, head: lease.head, finding },
      legacy: false,
    }))
  }

  private repeatsAnEarlierRound(lease: Lease, review: Review): boolean {
    if (review.verdict !== 'changes' || lease.pr === null)
      return false
    return allFindingsRepeat(review.findings.filter(finding => finding !== AMEND_KEEPS_CHANGES), earlierRoundsFindings(this.parts.reviews, lease)) && !this.followsAnOwnerAmend(lease, lease.pr, review)
  }

  private followsAnOwnerAmend(lease: Lease, pr: number, review: Review): boolean {
    const { reviews } = this.parts
    const rounds = reviews.roundsOf(pr)
    return ownerAmendedSinceThePreviousReview([...rounds, this.roundReview(lease, review)], rounds.length, reviews.bodiesOwnerAmendedFor(pr))
  }

  private roundReview(lease: Lease, review: Review): RoundReview {
    return { head: lease.head, verdict: review.verdict, card_body: this.parts.reviews.inputOfKey(lease.taskKey)?.cardBody ?? null }
  }

  private roundLimit(lease: Lease, review: Review, repeats: boolean): RoundLimit | null {
    if (lease.pr === null)
      return null
    const { reviews } = this.parts
    const before = reviews.changesRoundsOf(lease.pr)
    const rounds = reviews.changesRoundsOf(lease.pr, this.roundReview(lease, review))
    if (before >= reviews.reviewRounds || (rounds < reviews.reviewRounds && !repeats))
      return null
    const rule = this.limitRule(lease, review, repeats)
    if (rule.kind === 'extend')
      return { rule, event: this.extended(lease, rule) }
    return { rule, event: repeats ? this.spentOnARepeat(lease, review, rounds) : this.spent(lease, review, rounds) }
  }

  private limitRule(lease: Lease, review: Review, repeats: boolean): LimitRule {
    const { reviews, clock } = this.parts
    const rule = limitRuleOf({
      decisionsShard: reviews.decisionsShardActive(clock()),
      findings: review.findings,
      survivingMutations: review.survivingMutations ?? [],
      previous: earlierRoundsFindings(reviews, lease)[0] ?? [],
      extendedBefore: reviews.roundExtendedOn(lease.cardId),
    })
    return repeats && rule.kind === 'extend' ? { kind: 'owner' } : rule
  }

  private extended(lease: Lease, { findings, previous }: Extract<LimitRule, { kind: 'extend' }>): BusEventDraft {
    return {
      ts: this.ts(),
      type: ROUND_EXTENDED,
      actor: lease.actor,
      cardId: lease.cardId,
      pr: lease.pr,
      head: lease.head,
      dedupeKey: `${ROUND_EXTENDED}:${lease.cardId}`,
      payload: { pr: lease.pr, findings, previous },
      legacy: false,
    }
  }

  private spent(lease: Lease, review: Review, rounds: number): BusEventDraft {
    return {
      ts: this.ts(),
      type: REVIEW_ROUNDS_SPENT,
      actor: lease.actor,
      cardId: lease.cardId,
      pr: lease.pr,
      head: lease.head,
      dedupeKey: `${REVIEW_ROUNDS_SPENT}:${lease.pr}`,
      payload: { state: ROUND_LIMIT_REACHED, pr: lease.pr, rounds, findings: review.findings },
      legacy: false,
    }
  }

  private spentOnARepeat(lease: Lease, review: Review, rounds: number): BusEventDraft {
    const spent = this.spent(lease, review, rounds)
    return { ...spent, dedupeKey: `${spent.dedupeKey}:${REPEAT_FINDINGS}:${lease.head}`, payload: { state: REPEAT_FINDINGS, pr: lease.pr, rounds, findings: review.findings } }
  }

  private noted(pr: number, line: string): void {
    try {
      this.parts.notePr?.(pr, line)
    }
    catch (error) {
      console.error(`${PREFIX}PR #${pr}: the round-limit line was not added to its body, the bus event holds the report: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  private recutAtTheLimit(at: RoundLimitAt): RecutOutcome | null {
    try {
      return this.parts.recut?.recut(at) ?? null
    }
    catch (error) {
      console.error(`${PREFIX}PR #${at.pr}: the re-cut at the round limit stopped before its outcome was recorded, so the bus opens the owner wait for it: ${error instanceof Error ? error.message : String(error)}`)
      return null
    }
  }

  private choiceAtTheLimit(lease: Lease, { lift, ...wait }: LimitWait): void {
    const { reviews } = this.parts
    try {
      reviews.inTransaction(() => reviews.openOwnerWait(this.ts(), lease.actor, { ...wait, lift }))
    }
    catch (error) {
      console.error(`${PREFIX}PR #${wait.pr}: the owner wait at the round limit was not opened, the bus event ${REVIEW_ROUNDS_SPENT} holds the stop: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  private recorded(lease: Lease, { review, plan, ms, isolation }: Reviewed, drip: readonly string[], tailCard: number | null, mergedOnlySince: string | null): BusEventDraft {
    return {
      ts: this.ts(),
      type: REVIEW_RECORDED,
      actor: lease.actor,
      cardId: lease.cardId,
      pr: lease.pr,
      head: lease.head,
      dedupeKey: `${REVIEW_RECORDED}:${lease.taskKey}:${lease.leaseGen}`,
      payload: { head: lease.head, card_body: this.parts.reviews.inputOfKey(lease.taskKey)?.cardBody ?? null, verdict: review.verdict, [RULES_VERSION_KEY]: REVIEW_RULES_VERSION, depth: plan.depth, depth_why: plan.why, review_ms: ms, reviewer_session: review.session, model: review.model, ...review.cache, findings: review.findings, ...(drip.length === 0 ? {} : { drip }), ...(tailCard === null ? {} : { tail_card: tailCard }), ...(mergedOnlySince === null ? {} : { merge_only_since: mergedOnlySince }), ...treeFields(review), ...isolationFields(isolation), ...inputFields(this.parts.prompts, plan, review.input) },
      legacy: false,
    }
  }

  private waiting(lease: Lease, detail: string): Step {
    this.parts.reviews.releaseTask(this.ts(), lease, CI_NOT_READY)
    return { kind: 'waiting', taskKey: lease.taskKey, detail }
  }

  private waitingForTheUsageLimit(lease: Lease, { limit }: LimitedReview): Step {
    const until = limit.waitUntil(this.parts.clock())
    this.parts.reviews.delayTask(this.ts(), lease, { reason: limit.message, until })
    return { kind: 'waiting', taskKey: lease.taskKey, detail: `${limit.message}; it waits until ${until}` }
  }

  private denied(lease: Lease, denial: ReviewDenial): Step {
    const { reviews, silentMs } = this.parts
    const ts = this.ts()
    const reason = denial.kind === 'technical' ? denial.reason : denial.rule
    const event: BusEventDraft = {
      ts,
      type: POLICY_DENIED,
      actor: 'policy',
      cardId: lease.cardId,
      pr: lease.pr,
      head: lease.head,
      dedupeKey: `${POLICY_DENIED}:${lease.taskKey}:${lease.leaseGen}`,
      payload: { command: 'record_verdict', ...denial },
      legacy: false,
    }
    if (RELEASE_REASONS.has(reason)) {
      reviews.releaseTask(ts, lease, reason, [event])
      return { kind: 'denied', taskKey: lease.taskKey, denial, next: 'queued' }
    }
    if (reason === STALE_HEAD)
      return { kind: 'denied', taskKey: lease.taskKey, denial, next: reviews.supersedeLease(ts, lease, [event]) }
    const atTheCeiling = reason === REVIEW_CEILING
    const next = reviews.failTask(ts, lease, { reason, withdraw: denial.kind === 'authority' || atTheCeiling }, silentMs, [event, ...(atTheCeiling ? [this.ceilingAlarm(lease, ts)] : [])])
    return { kind: 'denied', taskKey: lease.taskKey, denial, next }
  }
}
