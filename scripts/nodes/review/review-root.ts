import type { DatabaseSync } from 'node:sqlite'
import type { BusCardTransitions } from '../../core/bus-contract.js'
import type { GitHub } from '../../ports/github.js'
import type { CardSessionMeasure, DetectionMode } from '../../supervisor/composition.js'
import type { Lease, ReviewTask } from './depth-sources.js'
import type { ReviewPlanner } from './review-depth.js'
import type { ExecutorParts, Step } from './review-executor.js'
import type { CardBodyOf, KeepDryRun, ReviewNodeParts, ReviewRun, ReviewScope, WorkerParts } from './review-worker.js'
import type { Review, Reviewer, SessionPulse, TreeTools } from './reviewer.js'
import { randomUUID } from 'node:crypto'
import { existsSync, realpathSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { textSha } from '../../../src/card/text-sha.js'
import { defaultBusDir } from '../../core/bus-path.js'
import { closedWaitIds } from '../../core/card-reads.js'
import { CARD_ADMITTED, SESSION_HEARTBEAT } from '../../core/events.js'
import { pnpmCommand } from '../../core/owner-commands.js'
import { pushPolicyOf } from '../../core/push-policy.js'
import { shadowReading } from '../../core/report.js'
import { pullRequestRepositoryOf } from '../../core/repositories/pull-request-repository.js'
import { SWITCH_FLAG } from '../../ports/bus-process-flags.js'
import { PROCESS_GH_PORT } from '../../ports/gh.js'
import { loadedCodeSha, readThroughPort } from '../../ports/git.js'
import { ghStatusPublisher } from '../../ports/github-status.js'
import { ghApi, ghApiPatch, ghApiPost } from '../../ports/github.js'
import { cardIdOfDescription, isFullSha, prBodySha } from '../../ports/identifier-shapes.js'
import { realIsolationReader } from '../../ports/isolation.js'
import { promptsDirOf } from '../../ports/prompt-store.js'
import { sessionSpawner } from '../../ports/session.js'
import { busProjections, cardBodiesAt, cardSessionMeasure, cardSessionPulse, cardStatesOfTheBus, cardTransitions, clientAdapterOfTheBus, nodeLiveness, nodeSupply, pullRequests, requiredCheckAt, REVIEW_BUS, reviewCandidatesOfTheBus, withSlots } from '../../supervisor/composition.js'
import { stampLogOutput } from '../../supervisor/stamp.js'
import { REVIEW_NODE } from '../node-rows.js'
import { BusTailIntake } from './bus-tail-intake.js'
import { busUnstartedTails } from './depth-sources.js'
import { recordForeignDivergences } from './divergence-alarm.js'
import { keepDryRun } from './dry-run-record.js'
import { RoundLimitRecutter } from './pr-close.js'
import { planned, recordLeftovers, ReviewExecutor } from './review-executor.js'
import { PREFIX } from './review-session.js'
import { GIT_TREE_TOOLS, ReviewTrees } from './review-trees.js'
import { busReviewPlanner, childReviewPlanner, decisionsOnTheCard, DRY_RUN_FLAG, dryRunLines, ghNotePr, gitHubPrBody, inReviewScope, NO_CARD_BODY, releasedLines, REVIEW_READS, reviewBeatLine, reviewIsolationCommand, reviewMode, reviewScopeOf, reviewsDir, ShadowNotClean, stepLine } from './review-worker.js'
import { claudeReviewer, realReviewStart, REVIEW_BEAT_MS, ReviewFailed } from './reviewer.js'
import { limitChoiceLine } from './tail-card.js'

const WORKER_SCRIPT = fileURLToPath(import.meta.url)
const BUS_DIR = defaultBusDir()

export { REVIEW_NODE }

export function cardBodyOfKey(db: DatabaseSync, lease: Lease, held: string | null): string | null {
  const named = REVIEW_BUS.reviewInputOfKey(lease.taskKey)?.cardBody ?? null
  if (named === null)
    return held
  const admitted = REVIEW_BUS.events(db, { types: [CARD_ADMITTED], card: lease.cardId, valid: true, newestFirst: true })
    .map(row => row.data ?? {})
    .find(payload => payload.bodySha === named && typeof payload.text === 'string')
  return admitted !== undefined && admitted.textSha === textSha(admitted.text as string) ? admitted.text as string : null
}

function readingTheKeyedBody<P extends ExecutorParts>(parts: P): P {
  return { ...parts, reviewer: (lease, plan, card, proven) => parts.reviewer(lease, plan, cardBodyOfKey(parts.db, lease, card ?? null), proven, decisionsOnTheCard(parts.db, lease.cardId, parts.clock(), lease.pr)) }
}

const { Node } = REVIEW_BUS

export class ReviewNode extends Node<Step> {
  private readonly executor: ReviewExecutor

  constructor(private readonly reviewParts: ReviewNodeParts) {
    super('review', { db: reviewParts.db, clock: reviewParts.clock, session: reviewParts.session, mode: reviewParts.mode, env: reviewParts.env, silentMs: reviewParts.silentMs, supply: nodeSupply() })
    this.executor = new ReviewExecutor(readingTheKeyedBody({ ...reviewParts, bus: REVIEW_BUS, verdicts: pullRequestRepositoryOf(reviewParts.db, REVIEW_BUS), cards: this.suppliedCards, requiredCheck: () => requiredCheckAt() }))
    this.declare(REVIEW_NODE, reviewScopeOf)
  }

  protected override renewsByTimer(): boolean {
    return false
  }

  protected override before(): void {
    const { db, clearLeftovers } = this.reviewParts
    const { problems, foreign } = shadowReading(db, busProjections(), REVIEW_READS)
    recordForeignDivergences(REVIEW_BUS, db, this.actor, this.ts(), foreign)
    if (problems.length > 0)
      throw new ShadowNotClean(problems)
    if (clearLeftovers !== undefined)
      recordLeftovers(REVIEW_BUS, db, this.actor, this.ts(), clearLeftovers())
  }

  protected candidates(scope: ReviewScope = {}): ReviewTask[] {
    return reviewCandidatesOfTheBus(this.db, this.ts()).filter(task => inReviewScope(task, scope))
  }

  protected override derivedCandidates(ts: string): ReviewTask[] {
    return reviewCandidatesOfTheBus(this.db, ts)
  }

  protected handle(lease: Lease): Promise<Step> {
    return this.executor.review(lease)
  }

  protected override pauseAfter(step: Step): number {
    return step.kind === 'recorded' ? 0 : super.pauseAfter(step)
  }

  protected override stepLine(step: Step): string | null {
    const line = stepLine(step)
    return line === null ? null : line.slice(PREFIX.length)
  }
}

export class ReviewWorker {
  readonly actor: string
  private readonly executor: ReviewExecutor
  private readonly cards: BusCardTransitions = cardTransitions()

  constructor(private readonly parts: WorkerParts) {
    this.actor = `worker:review:${parts.session}`
    this.executor = new ReviewExecutor(readingTheKeyedBody({ ...parts, bus: REVIEW_BUS, verdicts: pullRequestRepositoryOf(parts.db, REVIEW_BUS), cards: this.cards, requiredCheck: () => requiredCheckAt() }))
  }

  private ts(): string {
    return this.parts.clock().toISOString()
  }

  async step(): Promise<Step> {
    REVIEW_BUS.expireLeases(this.parts.db, this.cards, this.ts(), this.parts.silentMs)
    const lease = REVIEW_BUS.leaseNext(this.parts.db, pullRequests(this.parts.db), this.ts(), 'review', this.actor)
    return lease === null ? { kind: 'idle' } : this.executor.review(lease)
  }

  async stepOn(key: string): Promise<Step> {
    REVIEW_BUS.expireLeases(this.parts.db, this.cards, this.ts(), this.parts.silentMs)
    const lease = REVIEW_BUS.leaseQueued(this.parts.db, this.ts(), key, this.actor)
    return lease === null ? { kind: 'idle' } : this.executor.review(lease)
  }
}

export function startReviewWorkers(parts: WorkerParts, slots: number): ReviewWorker[] {
  const { problems } = shadowReading(parts.db, busProjections())
  if (problems.length > 0)
    throw new ShadowNotClean(problems)
  return Array.from({ length: slots }, (_, slot) => new ReviewWorker({ ...parts, session: `${parts.session}-${slot + 1}` }))
}

export function busCardBody(busPath: string): CardBodyOf {
  return (cardId) => {
    if (!existsSync(busPath))
      return null
    const db = REVIEW_BUS.openReadOnly(busPath)
    try {
      return REVIEW_BUS.cardBodyShaOfCard(db, cardId)
    }
    finally {
      db.close()
    }
  }
}

function heartbeatKeyPrefixOf(cardId: number): string {
  return `${SESSION_HEARTBEAT}:${cardId}:`
}

export function sessionsUnderLiveLeases(db: DatabaseSync): Set<string> {
  const leases = REVIEW_BUS.tasksOfQueue(db, 'review').filter(task => task.state === REVIEW_BUS.LEASED)
  const sessions = leases.flatMap(lease => REVIEW_BUS.events(db, { keyPrefix: heartbeatKeyPrefixOf(lease.card_id), task: lease.task_key })
    .filter(beat => beat.data?.lease_gen === lease.lease_gen)
    .map(beat => beat.data?.session))
  return new Set(sessions.flatMap(session => typeof session === 'string' ? [session] : []))
}

function busSessionsUnderLiveLeases(busPath: string): Set<string> {
  if (!existsSync(busPath))
    return new Set()
  const db = REVIEW_BUS.openReadOnly(busPath)
  try {
    return sessionsUnderLiveLeases(db)
  }
  finally {
    db.close()
  }
}

export function sparingLiveLeases(busPath: string, tools: TreeTools = GIT_TREE_TOOLS): TreeTools {
  return {
    ...tools,
    worktrees: (repo) => {
      const live = busSessionsUnderLiveLeases(busPath)
      return tools.worktrees(repo).filter(tree => !live.has(path.basename(tree)))
    },
  }
}

export function dryRunLease(gitHub: GitHub, pr: number, cardBodyOf: CardBodyOf = NO_CARD_BODY): Lease {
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
  return { taskKey: REVIEW_BUS.taskKey({ queue: 'review', cardId, pr, head, input: REVIEW_BUS.reviewInputOf(prBodySha(pull.body), cardBodyOf(cardId)) }), queue: 'review', cardId, pr, head, leaseGen: 0, actor: REVIEW_BUS.DRY_RUN_ACTOR }
}

export async function dryRun(gitHub: GitHub, reviewer: Reviewer, planner: ReviewPlanner, pr: number, cardBodyOf: CardBodyOf = NO_CARD_BODY, keep: KeepDryRun = () => {}): Promise<string[]> {
  const lease = dryRunLease(gitHub, pr, cardBodyOf)
  const plan = planned(planner, lease, null)
  let review: Review
  try {
    review = await reviewer(lease, plan)
  }
  catch (error) {
    if (error instanceof ReviewFailed) {
      for (const line of releasedLines(error.held))
        console.error(line)
    }
    throw error
  }
  keep(review.session, { pr, head: lease.head! })
  return [...dryRunLines(lease, plan, review), ...(review.tree === undefined ? [] : releasedLines(review.tree))]
}

export async function runReview(argv: string[], run: ReviewRun): Promise<number> {
  const mode = reviewMode(argv)
  if (mode.kind === 'refused') {
    console.error(`${PREFIX}${mode.reason}`)
    return 1
  }
  if (mode.kind === 'off') {
    console.log(`${PREFIX}switched off; start it with ${SWITCH_FLAG} once ${pnpmCommand('bus:report')} is clean`)
    return 0
  }
  if (mode.kind === 'dry-run') {
    const isolation = run.isolation()
    if (isolation.level === 'none') {
      console.error(`${PREFIX}${DRY_RUN_FLAG} ${mode.pr}: no runtime isolation: ${isolation.why}; nothing reviewed`)
      return 1
    }
    for (const line of await dryRun(run.gitHub, run.reviewer, run.plan, mode.pr, busCardBody(run.busPath), run.keepDryRun))
      console.log(line)
    return 0
  }
  const env = withSlots('review', process.env, run.slots)
  const build = (db: DatabaseSync, detection: DetectionMode): ReviewNode => new ReviewNode({
    ...nodeLiveness(),
    db,
    gitHub: run.gitHub,
    publish: run.publish,
    reviewer: run.reviewer,
    plan: run.planLater ?? run.plan,
    clock: () => new Date(),
    session: run.session,
    clearLeftovers: run.clearLeftovers,
    notePr: run.notePr,
    isolation: run.isolation,
    recut: run.recut?.(db),
    tail: run.tail?.(db),
    prompts: promptsDirOf(run.busPath),
    mode: detection,
    env,
  })
  try {
    return await REVIEW_BUS.runNode(argv, 'review', run.busPath, build, { pause: run.pause, codeSha: loadedCodeSha, supply: nodeSupply() })
  }
  catch (error) {
    if (!(error instanceof ShadowNotClean))
      throw error
    console.error(`${PREFIX}refused to start, the shadow report is not clean:\n${error.problems.map(problem => `  ${problem}`).join('\n')}`)
    return 1
  }
}

export function busReviewPulse(busPath: string, clock: () => Date, say: (line: string) => void, measure: CardSessionMeasure): SessionPulse {
  const pulse = cardSessionPulse(busPath, clock, measure)
  return (lease, session, stamp) => say(reviewBeatLine(lease, session, pulse(lease, session, stamp)))
}

async function main(): Promise<number> {
  const cwd = process.cwd()
  const argv = process.argv.slice(2)
  const busPath = REVIEW_BUS.defaultPath()
  const client = clientAdapterOfTheBus()
  stampLogOutput()
  const trees = new ReviewTrees(cwd, reviewsDir(BUS_DIR, reviewMode(argv)), sparingLiveLeases(busPath))
  return runReview(argv, {
    busPath,
    gitHub: ghApi(cwd),
    publish: ghStatusPublisher(cwd),
    reviewer: claudeReviewer(client, trees, realReviewStart(REVIEW_BUS, busPath, client), sessionSpawner(client), busReviewPulse(busPath, () => new Date(), console.log, cardSessionMeasure(client)), REVIEW_BEAT_MS, gitHubPrBody(ghApi(cwd))),
    plan: busReviewPlanner(REVIEW_BUS, cardBodiesAt(busPath), cwd, busPath),
    planLater: childReviewPlanner(cwd),
    session: randomUUID(),
    slots: nodeSupply().slotsOf('review', process.env),
    pause: sleep,
    clearLeftovers: () => trees.clearLeftovers(),
    notePr: ghNotePr(cwd, PROCESS_GH_PORT, () => pushPolicyOf(readThroughPort, cwd)),
    isolation: realIsolationReader(process.env, cwd, reviewIsolationCommand(client)),
    keepDryRun: keepDryRun(trees.dir),
    recut: db => new RoundLimitRecutter({ repository: pullRequestRepositoryOf(db, REVIEW_BUS), gitHub: ghApi(cwd), post: ghApiPost(cwd), patch: ghApiPatch(cwd), clock: () => new Date(), cardStates: () => cardStatesOfTheBus(db), closedWaits: () => closedWaitIds(db), pushPolicy: () => pushPolicyOf(readThroughPort, cwd), waitText: limitChoiceLine }),
    tail: db => new BusTailIntake({ bus: REVIEW_BUS, db, gitHub: ghApi(cwd), clock: () => new Date(), cardStates: () => cardStatesOfTheBus(db), unstartedTails: busUnstartedTails(REVIEW_BUS, db) }),
  })
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === WORKER_SCRIPT) {
  process.exitCode = await main()
}
