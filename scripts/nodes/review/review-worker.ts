import type { PushPolicy } from '../../../src/commands/attach/record.js'
import type { StoredEvent } from '../../core/events/stored-event.js'
import type { ReviewReader, ReviewReadings } from '../../core/repositories/review-repository.js'
import type { ReadSet } from '../../core/session/report.js'
import type { ClientAdapter } from '../../ports/client/contract.js'
import type { GhCallOptions, GhPort } from '../../ports/gh.js'
import type { StatusPublisher } from '../../ports/github-status.js'
import type { GitHub } from '../../ports/github.js'
import type { IsolationReader } from '../../ports/isolation.js'
import type { CatalogBus, Lease, ReviewTask } from './depth-sources.js'
import type { DryRunRecord } from './dry-run-record.js'
import type { RoundLimitRecut } from './pr-close.js'
import type { EarlierVerdict, ReviewPlan, ReviewPlanner } from './review-depth.js'
import type { ExecutorParts, ReviewPlannerLater, Step } from './review-executor.js'
import type { CardDecision, HeldTree, LeftoverTree, PrBodyOf, Review, Reviewer } from './reviewer.js'
import type { TailIntake } from './tail-card.js'
import { Buffer } from 'node:buffer'
import path from 'node:path'
import process from 'node:process'
import { CARD_ADMITTED, REDUCED } from '../../core/events/events.js'
import { defaultBusDir } from '../../core/layout/bus-path.js'
import { namesCard } from '../../policy/decisions/decisions.js'
import { SWITCH_FLAG } from '../../ports/bus-process-flags.js'
import { GhFailed, PROCESS_GH_PORT } from '../../ports/gh.js'
import { cardIdOfDescription, isFullSha, prBodySha, prOf } from '../../ports/identifier-shapes.js'
import { plannerProcess, REVIEW_PLAN_FLAG } from '../../ports/review-planner.js'
import { busVisualSources, busWidenedPaths, catalogOfTheBus, gitReviewPlanner } from './depth-sources.js'
import { dryRunReviewsDir } from './dry-run-record.js'
import { PREFIX } from './review-session.js'

export { earlierVerdict, planned, recordLeftovers, REVIEW_ROUNDS_SPENT, ROUND_LIMIT_REACHED, roundLimitLine, SPAWNS_NO_SESSION } from './review-executor.js'
export type { Step }

export interface PlanRequest {
  lease: Lease
  earlier: EarlierVerdict | null
}

function planOfOutput(stdout: string): ReviewPlan {
  const last = stdout.split('\n').map(line => line.trim()).filter(line => line !== '').at(-1)
  if (last === undefined)
    throw new Error('the planning process printed no plan')
  return JSON.parse(last) as ReviewPlan
}

export function childReviewPlanner(cwd: string): ReviewPlannerLater {
  return async (lease, earlier, signal) => planOfOutput(await plannerProcess(cwd, JSON.stringify({ lease, earlier } satisfies PlanRequest), signal))
}

async function stdinText(): Promise<string> {
  const chunks: Buffer[] = []
  for await (const chunk of process.stdin)
    chunks.push(Buffer.from(chunk as Uint8Array))
  return Buffer.concat(chunks).toString('utf8')
}

export function planInThisProcess(planner: ReviewPlanner, request: string, write: (text: string) => void): number {
  const { lease, earlier } = JSON.parse(request) as PlanRequest
  write(`\n${JSON.stringify(planner(lease, earlier))}\n`)
  return 0
}

export const DRY_RUN_FLAG = '--dry-run'
const BUS_DIR = defaultBusDir()
const MORSE_JOURNAL = path.join(BUS_DIR, 'morse.jsonl')

export interface PlannerReads {
  catalog: CatalogBus
  read: ReviewReader
  treeOf: (cardId: number) => string
}

type CardBodyReader = Parameters<typeof gitReviewPlanner>[2]

export function busReviewPlanner({ catalog, read, treeOf }: PlannerReads, bodyOf: CardBodyReader, cwd: string): ReviewPlanner {
  return gitReviewPlanner(cwd, MORSE_JOURNAL, bodyOf, catalogOfTheBus(catalog), busWidenedPaths(read), undefined, undefined, busVisualSources(read, treeOf, cwd, bodyOf))
}

const PLANNER_REFUSED = 2

export async function planLeaseOnStdin(planner: () => ReviewPlanner, argv: readonly string[]): Promise<number> {
  if (!argv.includes(REVIEW_PLAN_FLAG))
    return PLANNER_REFUSED
  return planInThisProcess(planner(), await stdinText(), text => process.stdout.write(text))
}

const WHOLE_QUEUE_ON: ReadonlySet<string> = new Set([REDUCED])
const SCOPED_BY_CARD_ON: ReadonlySet<string> = new Set([CARD_ADMITTED])

export const REVIEW_READS: ReadSet = new Set(['prs', 'tasks', 'cards', 'card_bodies', 'mains', 'chains'])

export interface WorkerParts<Connection> extends Omit<ExecutorParts, 'reviews' | 'verdicts' | 'requiredCheck'> {
  db: Connection
  session: string
}

export class ShadowNotClean extends Error {
  constructor(readonly problems: string[]) {
    super(`the shadow report is not clean: ${problems.join('; ')}`)
  }
}

export interface ReviewScope {
  pr?: number
  cardId?: number
}

export function reviewScopeOf(event: StoredEvent): ReviewScope | undefined {
  if (WHOLE_QUEUE_ON.has(event.type))
    return undefined
  if (SCOPED_BY_CARD_ON.has(event.type))
    return { cardId: event.card_id ?? undefined }
  return { pr: event.pr ?? undefined }
}

export function inReviewScope(task: ReviewTask, scope: ReviewScope): boolean {
  return (scope.pr === undefined || task.pr === scope.pr) && (scope.cardId === undefined || task.cardId === scope.cardId)
}

export function decisionsOnTheCard(reviews: Pick<ReviewReadings, 'decisionsInForceAt'>, cardId: number, now: Date, pr: number | null = null): CardDecision[] {
  return reviews.decisionsInForceAt(now).filter(decision => namesCard(decision, cardId, pr)).map(({ decisionId, text }) => ({ decisionId, text }))
}

export interface ReviewNodeParts<Connection> extends WorkerParts<Connection> {
  mode: 'shadow' | 'live'
  env: NodeJS.ProcessEnv
}

export function stepLine(step: Step): string | null {
  if (step.kind === 'idle')
    return null
  if (step.kind === 'recorded')
    return `${PREFIX}${step.taskKey}: ${step.verdict} recorded, review depth ${step.depth}, model ${step.model ?? 'not reported by the session'}`
  if (step.kind === 'fenced')
    return `${PREFIX}${step.taskKey}: the lease moved on; nothing written`
  if (step.kind === 'waiting')
    return `${PREFIX}${step.taskKey}: not reviewed yet, ${step.detail}; the task is queued again with no failure counted`
  const reason = step.denial.kind === 'technical' ? step.denial.reason : step.denial.rule
  return `${PREFIX}${step.taskKey}: denied (${step.denial.kind}, ${reason}): ${step.denial.detail}; the task is ${step.next}`
}

export type ReviewMode
  = | { kind: 'off' }
    | { kind: 'on' }
    | { kind: 'dry-run', pr: number }
    | { kind: 'refused', reason: string }

const DECIMAL = /^\d+$/

export function reviewMode(argv: string[]): ReviewMode {
  const on = argv.includes(SWITCH_FLAG)
  const dry = argv.indexOf(DRY_RUN_FLAG)
  if (dry === -1)
    return on ? { kind: 'on' } : { kind: 'off' }
  if (on)
    return { kind: 'refused', reason: `${DRY_RUN_FLAG} records nothing and ${SWITCH_FLAG} records verdicts; give one of them, not both` }
  const given = argv[dry + 1] ?? ''
  const pr = DECIMAL.test(given) ? prOf(Number(given)) : null
  return pr === null ? { kind: 'refused', reason: `${DRY_RUN_FLAG} needs a pull request number: ${DRY_RUN_FLAG} <pr>` } : { kind: 'dry-run', pr }
}

export function reviewsDir(busDir: string, mode: ReviewMode): string {
  return mode.kind === 'dry-run' ? dryRunReviewsDir(busDir) : path.join(busDir, 'reviews')
}

export type CardBodyOf = (cardId: number) => string | null

export type KeepDryRun = (session: string, record: DryRunRecord) => void

export const NO_CARD_BODY: CardBodyOf = () => null

export function gitHubPrBody(gitHub: GitHub): PrBodyOf {
  return (pr) => {
    const response = gitHub(`repos/{owner}/{repo}/pulls/${pr}`)
    const body = response.status === 200 ? (response.body as { body?: unknown }).body : null
    return typeof body === 'string' ? body : null
  }
}

export function dryRunLines(lease: Lease, plan: ReviewPlan, review: Review): string[] {
  return [
    `${PREFIX}dry run of #${lease.pr} (card #${lease.cardId}) at ${lease.head}; nothing recorded`,
    `${PREFIX}review depth: ${plan.depth}, ${plan.why}`,
    `${PREFIX}verdict: ${review.verdict}`,
    `${PREFIX}reviewer session: ${review.session}`,
    ...(review.findings.length === 0 ? [`${PREFIX}findings: none`] : review.findings.map(finding => `${PREFIX}finding: ${finding}`)),
  ]
}

export function releasedLines(held: HeldTree): string[] {
  const left = held.release()
  return left === null ? [] : [`${PREFIX}the review tree ${held.path} was not removed: ${left}`]
}

export type DryRun = (gitHub: GitHub, reviewer: Reviewer, planner: ReviewPlanner, pr: number, cardBodyOf?: CardBodyOf, keep?: KeepDryRun) => Promise<string[]>

export interface DryRunTarget {
  cardId: number
  pr: number
  head: string
  prBody: string | null
}

export function dryRunTarget(gitHub: GitHub, pr: number): DryRunTarget {
  const response = gitHub(`repos/{owner}/{repo}/pulls/${pr}`)
  if (response.status !== 200)
    throw new Error(`GitHub answered ${response.status} for pull request #${pr}`)
  const pull = response.body as { head?: { sha?: unknown }, body?: string | null }
  const head = pull.head?.sha
  if (!isFullSha(head))
    throw new Error(`pull request #${pr} has no head sha on GitHub`)
  const cardId = cardIdOfDescription(pull.body)
  if (cardId === null)
    throw new Error(`the first line of pull request #${pr} names no card`)
  return { cardId, pr, head, prBody: prBodySha(pull.body) }
}

export interface ReviewRun<Connection> {
  busPath: string
  gitHub: GitHub
  publish: StatusPublisher
  reviewer: Reviewer
  plan: ReviewPlanner
  planLater?: ReviewPlannerLater
  session: string
  slots: number
  pause: (ms: number) => Promise<unknown>
  clearLeftovers: () => LeftoverTree[]
  notePr?: (pr: number, line: string) => void
  isolation: IsolationReader
  keepDryRun?: KeepDryRun
  recut?: (db: Connection) => RoundLimitRecut
  tail?: (db: Connection) => TailIntake
}

function ghOutput(port: GhPort, args: string[], call: GhCallOptions): string {
  const result = port.call(args, call)
  if (result.kind === 'failed')
    throw new GhFailed(result)
  return result.stdout
}

export function ghNotePr(cwd: string, port: GhPort = PROCESS_GH_PORT, pushPolicy?: () => PushPolicy): (pr: number, line: string) => void {
  return (pr, line) => {
    if (pushPolicy?.() === 'none')
      return
    const view = ghOutput(port, ['pr', 'view', String(pr), '--json', 'body', '-q', '.body'], { cwd })
    ghOutput(port, ['pr', 'edit', String(pr), '--body-file', '-'], { cwd, input: `${view.trimEnd()}\n\n${line}\n` })
  }
}

export function reviewBeatLine(lease: Lease, session: string, ts: string): string {
  return `${PREFIX}${lease.taskKey}: reviewer session ${session} is working, heartbeat at ${ts}`
}

export function reviewIsolationCommand(client: ClientAdapter): string[] {
  return client.processes.isolationCommand()
}
