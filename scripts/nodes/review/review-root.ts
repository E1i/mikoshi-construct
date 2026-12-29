import type { BusCardTransitions } from '../../core/ports/bus-contract.js'
import type { ReviewReadPort, ReviewRepository } from '../../core/repositories/review-repository.js'
import type { ClientAdapter, Refusal } from '../../ports/client/contract.js'
import type { CardSessionMeasure, DetectionMode } from '../../supervisor/composition.js'
import type { Lease, ReviewTask } from './depth-sources.js'
import type { ExecutorParts, Step } from './review-executor.js'
import type { CardBodyOf, DryRun, DryRunTarget, ReviewNodeParts, ReviewRun, ReviewScope, WorkerParts } from './review-worker.js'
import type { Review, Reviewer, SessionPulse, TreeTools } from './reviewer.js'
import { randomUUID } from 'node:crypto'
import { existsSync, realpathSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { closedWaitIds } from '../../core/card/card-reads.js'
import { pnpmCommand } from '../../core/command-registry/owner-commands.js'
import { defaultBusDir } from '../../core/layout/bus-path.js'
import { machineProcesses } from '../../core/quality/machine-sessions.js'
import { pullRequestRepositoryOf } from '../../core/repositories/pull-request-repository.js'
import { reviewReaderAt, reviewRepositoryOf, reviewStartRecordsAt } from '../../core/repositories/review-repository.js'
import { pushPolicyOf } from '../../core/rules/push-policy.js'
import { shadowReading } from '../../core/session/report.js'
import { bodiesOwnerAmendedFor, changesRoundsOf } from '../../policy/round-limit-decision.js'
import { activeDecisionsShard, decisionsInForceAt } from '../../policy/shards.js'
import { SWITCH_FLAG } from '../../ports/bus-process-flags.js'
import { CLIENT_REFUSED, clientReadAtEachUse, clientRefusalOf, openedClient } from '../../ports/client/index.js'
import { PROCESS_GH_PORT } from '../../ports/gh.js'
import { loadedCodeSha, readThroughPort } from '../../ports/git.js'
import { ghStatusPublisher } from '../../ports/github-status.js'
import { ghApi, ghApiPatch, ghApiPost } from '../../ports/github.js'
import { realIsolationReader } from '../../ports/isolation.js'
import { StoredProcessTable } from '../../ports/process-table.js'
import { promptsDirOf } from '../../ports/prompt-store.js'
import { sessionSpawner } from '../../ports/session.js'
import { busProjections, cardBodiesAt, cardSessionMeasure, cardSessionPulse, cardStatesOfTheBus, cardTransitions, cardTreesAt, clientAdapterOfTheBus, nodeLiveness, nodeSupply, pullRequests, requiredCheckAt, REVIEW_BUS, reviewCandidatesOfTheBus, rulesOf, withSlots } from '../../supervisor/composition.js'
import { stampLogOutput } from '../../supervisor/stamp.js'
import { REVIEW_NODE } from '../node-rows.js'
import { BusTailIntake } from './bus-tail-intake.js'
import { recordForeignDivergences } from './divergence-alarm.js'
import { keepDryRun } from './dry-run-record.js'
import { RoundLimitRecutter } from './pr-close.js'
import { planned, recordLeftovers, ReviewExecutor } from './review-executor.js'
import { PREFIX } from './review-session.js'
import { GIT_TREE_TOOLS, ReviewTrees } from './review-trees.js'
import { busReviewPlanner, childReviewPlanner, decisionsOnTheCard, DRY_RUN_FLAG, dryRunLines, dryRunTarget, ghNotePr, gitHubPrBody, inReviewScope, NO_CARD_BODY, releasedLines, REVIEW_READS, reviewBeatLine, reviewIsolationCommand, reviewMode, reviewScopeOf, reviewsDir, ShadowNotClean, stepLine } from './review-worker.js'
import { claudeReviewer, realReviewStart, REVIEW_BEAT_MS, ReviewFailed } from './reviewer.js'

const WORKER_SCRIPT = fileURLToPath(import.meta.url)
const BUS_DIR = defaultBusDir()

export { REVIEW_NODE }

type BusConnection = ReturnType<typeof REVIEW_BUS.openReadOnly>

const READ_PORT: ReviewReadPort = {
  ...REVIEW_BUS,
  rules: {
    changesRoundsOf: (db, pr, next) => changesRoundsOf(rulesOf(db), pr, next),
    bodiesOwnerAmendedFor: (db, pr) => bodiesOwnerAmendedFor(rulesOf(db), pr),
    decisionsShardActive: (db, now) => activeDecisionsShard(rulesOf(db), now) !== null,
    decisionsInForceAt: (db, now) => decisionsInForceAt(rulesOf(db).decisions, now),
  },
}

export function reviewsOf(db: BusConnection, cards: BusCardTransitions = cardTransitions()): ReviewRepository {
  return reviewRepositoryOf(db, { ...REVIEW_BUS, ...READ_PORT, cards })
}

function executorOf({ db, ...parts }: WorkerParts<BusConnection>, reviews: ReviewRepository): ReviewExecutor {
  const reviewer: ExecutorParts['reviewer'] = (lease, plan, card, proven) => parts.reviewer(lease, plan, reviews.bodyOfKey(lease, card ?? null), proven, decisionsOnTheCard(reviews, lease.cardId, parts.clock(), lease.pr))
  return new ReviewExecutor({ ...parts, reviewer, reviews, verdicts: pullRequestRepositoryOf(db, REVIEW_BUS), requiredCheck: () => requiredCheckAt() })
}

const { Node } = REVIEW_BUS

type NodeRepository = ConstructorParameters<typeof Node>[1]['repository']

export class ReviewNode extends Node<Step> {
  private readonly executor: ReviewExecutor
  private readonly reviews: ReviewRepository
  private readonly clearLeftovers: ReviewNodeParts<BusConnection>['clearLeftovers']
  private readonly shadow: () => ReturnType<typeof shadowReading>
  private readonly tasksAt: (ts: string) => ReviewTask[]

  constructor(parts: ReviewNodeParts<BusConnection>, repository: NodeRepository) {
    super('review', { repository, clock: parts.clock, session: parts.session, mode: parts.mode, env: parts.env, silentMs: parts.silentMs, supply: nodeSupply() })
    this.clearLeftovers = parts.clearLeftovers
    this.shadow = () => shadowReading(parts.db, busProjections(), REVIEW_READS)
    this.tasksAt = ts => reviewCandidatesOfTheBus(parts.db, ts)
    this.reviews = reviewsOf(parts.db, this.suppliedCards)
    this.executor = executorOf(parts, this.reviews)
    this.declare(REVIEW_NODE, reviewScopeOf)
  }

  protected override renewsByTimer(): boolean {
    return false
  }

  protected override before(): void {
    const { problems, foreign } = this.shadow()
    recordForeignDivergences(this.reviews, this.actor, this.ts(), foreign)
    if (problems.length > 0)
      throw new ShadowNotClean(problems)
    if (this.clearLeftovers !== undefined)
      recordLeftovers(this.reviews, this.actor, this.ts(), this.clearLeftovers())
  }

  protected candidates(scope: ReviewScope = {}): ReviewTask[] {
    return this.tasksAt(this.ts()).filter(task => inReviewScope(task, scope))
  }

  protected override derivedCandidates(ts: string): ReviewTask[] {
    return this.tasksAt(ts)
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

  constructor(private readonly parts: WorkerParts<BusConnection>) {
    this.actor = `worker:review:${parts.session}`
    this.executor = executorOf(parts, reviewsOf(parts.db, this.cards))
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

export function startReviewWorkers(parts: WorkerParts<BusConnection>, slots: number): ReviewWorker[] {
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

export function sparingLiveLeases(busPath: string, tools: TreeTools = GIT_TREE_TOOLS): TreeTools {
  return {
    ...tools,
    worktrees: (repo) => {
      const live = reviewReaderAt(REVIEW_BUS, busPath)(new Set<string>(), reviews => reviews.sessionsUnderLiveLeases())
      return tools.worktrees(repo).filter(tree => !live.has(path.basename(tree)))
    },
  }
}

function dryRunLease({ cardId, pr, head, prBody }: DryRunTarget, cardBodyOf: CardBodyOf): Lease {
  return { taskKey: REVIEW_BUS.taskKey({ queue: 'review', cardId, pr, head, input: REVIEW_BUS.reviewInputOf(prBody, cardBodyOf(cardId)) }), queue: 'review', cardId, pr, head, leaseGen: 0, actor: REVIEW_BUS.DRY_RUN_ACTOR }
}

export const dryRun: DryRun = async (gitHub, reviewer, planner, pr, cardBodyOf = NO_CARD_BODY, keep = () => {}) => {
  const target = dryRunTarget(gitHub, pr)
  const lease = dryRunLease(target, cardBodyOf)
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
  keep(review.session, { pr, head: target.head })
  return [...dryRunLines(lease, plan, review), ...(review.tree === undefined ? [] : releasedLines(review.tree))]
}

export interface ReviewRunOnTheBus extends ReviewRun<BusConnection>, Pick<ExecutorParts, 'clientRefusal'> {}

export async function runReview(argv: string[], run: ReviewRunOnTheBus): Promise<number> {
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
    const clientRefusal = run.clientRefusal?.() ?? null
    if (clientRefusal !== null) {
      console.error(`${PREFIX}${DRY_RUN_FLAG} ${mode.pr}: ${CLIENT_REFUSED}: ${clientRefusal}; nothing reviewed`)
      return 1
    }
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
  const build = (db: BusConnection, detection: DetectionMode, repository: NodeRepository): ReviewNode => new ReviewNode({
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
    clientRefusal: run.clientRefusal,
    recut: run.recut?.(db),
    tail: run.tail?.(db),
    prompts: promptsDirOf(run.busPath),
    mode: detection,
    env,
  }, repository)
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

const reviewClient = (): ClientAdapter | Refusal => clientAdapterOfTheBus('review')

export function reviewRunOfTheBus(busPath: string, cwd: string, argv: string[]): ReviewRunOnTheBus {
  const trees = new ReviewTrees(cwd, reviewsDir(BUS_DIR, reviewMode(argv)), sparingLiveLeases(busPath))
  const gaugesOf = clientReadAtEachUse(reviewClient)
  const start = realReviewStart(reviewStartRecordsAt(REVIEW_BUS, busPath), process.env, new StoredProcessTable(machineProcesses()), () => new Date(), gaugesOf)
  const pulse = busReviewPulse(busPath, () => new Date(), console.log, cardSessionMeasure(gaugesOf, process.env))
  const reviewerOn = (client: ClientAdapter): Reviewer => claudeReviewer(client, trees, start, sessionSpawner(client), pulse, REVIEW_BEAT_MS, gitHubPrBody(ghApi(cwd)))
  return {
    busPath,
    gitHub: ghApi(cwd),
    publish: ghStatusPublisher(cwd),
    reviewer: async (...asked) => reviewerOn(openedClient(reviewClient))(...asked),
    plan: busReviewPlanner({ catalog: REVIEW_BUS, read: reviewReaderAt(REVIEW_BUS, busPath), treeOf: cardTreesAt(busPath, process.env) }, cardBodiesAt(busPath), cwd),
    planLater: childReviewPlanner(cwd),
    session: randomUUID(),
    slots: nodeSupply().slotsOf('review', process.env),
    pause: sleep,
    clearLeftovers: () => trees.clearLeftovers(),
    notePr: ghNotePr(cwd, PROCESS_GH_PORT, () => pushPolicyOf(readThroughPort, cwd)),
    isolation: () => realIsolationReader(process.env, cwd, reviewIsolationCommand(openedClient(reviewClient)))(),
    clientRefusal: () => clientRefusalOf(reviewClient),
    keepDryRun: keepDryRun(trees.dir),
    recut: db => new RoundLimitRecutter({ repository: pullRequestRepositoryOf(db, REVIEW_BUS), gitHub: ghApi(cwd), post: ghApiPost(cwd), patch: ghApiPatch(cwd), clock: () => new Date(), cardStates: () => cardStatesOfTheBus(db), closedWaits: () => closedWaitIds(db), pushPolicy: () => pushPolicyOf(readThroughPort, cwd) }),
    tail: db => new BusTailIntake({ reviews: reviewsOf(db), gitHub: ghApi(cwd), clock: () => new Date(), cardStates: () => cardStatesOfTheBus(db) }),
  }
}

async function main(): Promise<number> {
  const argv = process.argv.slice(2)
  stampLogOutput(process.env, () => new Date())
  return runReview(argv, reviewRunOfTheBus(REVIEW_BUS.defaultPath(), process.cwd(), argv))
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === WORKER_SCRIPT) {
  process.exitCode = await main()
}
