import type { DatabaseSync } from 'node:sqlite'
import type { BusCardTransitions, BusLease, BusQueueName, ReadOnlyBusAccess } from '../../../core/ports/bus-contract.js'
import type { PullRequestRecordsPort, VerdictPort, verdictRecordsOf } from '../../../core/repositories/pull-request-repository.js'
import type { ReviewReadPort, ReviewRepository, reviewRepositoryOf, ReviewRules, ReviewStartPort, ReviewTaskBus } from '../../../core/repositories/review-repository.js'
import type { SessionBeatBus } from '../../../core/repositories/session-beat-repository.js'
import type { recordLeftovers, ReviewExecutor, Step as ReviewStep } from '../../../nodes/review/review-executor.js'
import type * as reviewWorkerModule from '../../../nodes/review/review-worker.js'
import type { CardBodyOf, decisionsOnTheCard, KeepDryRun, reviewBeatLine, ReviewNodeParts, ReviewRun, stepLine as reviewStepLine, WorkerParts } from '../../../nodes/review/review-worker.js'
import type { ReviewFailed, TreeTools } from '../../../nodes/review/reviewer.js'
import type { RoleStamp } from '../../../ports/client/contract.js'
import type * as identifierShapes from '../../../ports/identifier-shapes.js'
import type { busSessionPulseOn } from '../bound-supervisor.js'
import type { Lease, PullHead } from './names.js'
import type { FakeNodeWiring } from './node-base.js'
import type { EventsStampOnFakeStore } from './node-run.js'
import type { StoreDatabase } from './queue.js'
import type { MergeExecutorBus } from './readings.js'
import type { DetectionMode, EventsQuery, NodeStep, RejectionClass } from './store.js'
import { slicesOnFakeStore } from './contract.js'
import { openBusWaitOnFakeStore } from './decisions.js'
import { segmentsOfKey, taskKey } from './keys.js'
import { FakeStaleLease, nodeProcess } from './lease.js'
import { CARD_ADMITTED, LEASED, RENEW_MS, SESSION_HEARTBEAT } from './names.js'
import { FAKE_LIVE_REVIEWER, QueueNodeOnFakeStore } from './node-base.js'
import { runSwitchedNodeOnFakeStore } from './node-run.js'
import { busOnFakeStore, taskBusOn, TaskQueueFake } from './queue.js'
import { busWriteOn, cardBodyIn, childLogOn, closedKeyOf, FAKE_SLOTS_VARIABLE_PREFIX, FAKE_TREE_LEFT, reopeningIn, reviewInputOf, roundReadsOnFakeStore, tasksOf } from './readings.js'
import { BusFakeStore, EITHER_JOURNAL } from './store.js'

type ReviewBusOnFakeStore = PullRequestRecordsPort & ReviewStartPort & { EITHER_JOURNAL: 'either', defaultPath: () => string }

interface RepositoryBinding {
  verdictRecordsOf: typeof verdictRecordsOf
  reviewRepositoryOf: typeof reviewRepositoryOf
}

interface ReviewBinding extends RepositoryBinding {
  reviewRulesOn: (reads: ReturnType<typeof roundReadsOnFakeStore> & Pick<MergeExecutorBus, 'unendedWindowShardRows'>) => ReviewRules
}

export type VerdictBusOnFakeStore = ReviewReadPort & ReviewTaskBus & VerdictPort<Lease['queue']> & RepositoryBinding

export interface FakeReviewParts {
  cardsOf: PullRequestRecordsPort['cardsOf']
  defaultPath: () => string
}

export function reviewBusOnFakeStore(Database: StoreDatabase, rejection: RejectionClass, { cardsOf, defaultPath }: FakeReviewParts): ReviewBusOnFakeStore {
  const storeOf = (db: DatabaseSync): BusFakeStore => new BusFakeStore(db, rejection)
  const { openBus, appendEvent, renewLease, ...tasks } = busOnFakeStore(Database, rejection)
  return {
    EITHER_JOURNAL,
    RENEW_MS,
    ChildLog: childLogOn({ ...tasks, renewLease }),
    appendEvent,
    busWriteAt: busWriteOn(openBus),
    cardsOf,
    closedKey: closedKeyOf,
    defaultPath,
    events: (db: DatabaseSync, query?: EventsQuery) => storeOf(db).events(query),
    isStaleLease: error => error instanceof FakeStaleLease,
    leasedOn: (db, queue, pr) => tasksOf(storeOf(db), { queue, state: LEASED }).some(task => task.pr === pr),
    open: openBus,
    renewLease,
    reopeningOf: db => pr => reopeningIn(storeOf(db), pr),
  }
}

export function reviewPulseOnFakeStore(bus: SessionBeatBus, product: { pulseOn: typeof busSessionPulseOn, lineOf: typeof reviewBeatLine }): (busPath: string, clock: () => Date, say: (line: string) => void, measure: Parameters<typeof busSessionPulseOn>[3]) => (lease: BusLease, session: string, stamp: RoleStamp) => void {
  return (busPath, clock, say, measure) => {
    const pulse = product.pulseOn(bus, busPath, clock, measure)
    return (lease, session, stamp) => say(product.lineOf(lease as Lease, session, pulse(lease, session, stamp)))
  }
}

export function reviewExecutorBusOnFakeStore(rejection: RejectionClass, contract: MergeExecutorBus & ReviewBinding): VerdictBusOnFakeStore {
  const storeOf = (db: DatabaseSync): BusFakeStore => new BusFakeStore(db, rejection)
  const { supersedeLease } = taskBusOn(db => new TaskQueueFake(storeOf(db), {}))
  const rounds = roundReadsOnFakeStore(rejection)
  return {
    ...rounds,
    ...contract,
    EITHER_JOURNAL,
    LEASED,
    TREE_LEFT: FAKE_TREE_LEFT,
    rules: contract.reviewRulesOn({ ...contract, ...rounds }),
    tasksOfQueue: (db, queue) => tasksOf(storeOf(db), { queue }),
    slicesOf: slicesOnFakeStore(rejection) as unknown as ReviewReadPort['slicesOf'],
    reviewInputOfKey: key => segmentsOfKey('review', key).input,
    events: (db, query) => storeOf(db).events(query),
    latest: (db, query) => storeOf(db).events({ ...query, newestFirst: true, limit: 1 })[0] ?? null,
    inTransaction: (db, work) => storeOf(db).within(work),
    openOwnerWait: openBusWaitOnFakeStore(rejection),
    supersedeLease,
  }
}

export function sessionsUnderLiveLeasesOnFakeStore(rejection: RejectionClass): (db: DatabaseSync) => Set<string> {
  return (db) => {
    const store = new BusFakeStore(db, rejection)
    const leases = tasksOf(store, { queue: 'review', state: LEASED })
    return new Set(store.events({ types: [SESSION_HEARTBEAT] }).flatMap(({ card_id, data }) => {
      const underALease = leases.some(lease => lease.card_id === card_id && lease.task_key === data?.task_key && lease.lease_gen === data.lease_gen)
      return underALease && typeof data?.session === 'string' ? [data.session] : []
    }))
  }
}

export interface FakeReviewWiring {
  rejection: RejectionClass
  bus: VerdictBusOnFakeStore
  executor: typeof ReviewExecutor
  cards: BusCardTransitions
  pullRequests: (db: DatabaseSync) => readonly PullHead[]
  requiredCheck: () => string
  decisionsOnTheCard: typeof decisionsOnTheCard
  textSha: (text: string) => string
}

function keyedBodyOnFakeStore({ bus, rejection, textSha }: FakeReviewWiring, db: DatabaseSync, lease: BusLease<BusQueueName>, held: string | null): string | null {
  const named = bus.reviewInputOfKey(lease.taskKey)?.cardBody ?? null
  if (named === null)
    return held
  const admitted = new BusFakeStore(db, rejection).events({ types: [CARD_ADMITTED], card: lease.cardId, valid: true, newestFirst: true }).map(event => event.data ?? {}).find(({ bodySha, text }) => bodySha === named && typeof text === 'string')
  return admitted !== undefined && admitted.textSha === textSha(admitted.text as string) ? admitted.text as string : null
}

export type WorkerPartsOnFakeStore = WorkerParts<DatabaseSync>
export type ReviewNodePartsOnFakeStore = ReviewNodeParts<DatabaseSync>
export type ReviewRunOnFakeStore = ReviewRun<DatabaseSync>

function reviewsOnFakeStore({ bus, cards }: Pick<FakeReviewWiring, 'bus' | 'cards'>, db: DatabaseSync): ReviewRepository {
  return bus.reviewRepositoryOf(db, { ...bus, cards })
}

function reviewExecutorOnFakeStore(wiring: FakeReviewWiring, { db, ...parts }: Omit<WorkerPartsOnFakeStore, 'session'>): ReviewExecutor {
  const { bus, requiredCheck, executor: Executor } = wiring
  const reviews = reviewsOnFakeStore(wiring, db)
  return new Executor({
    ...parts,
    reviews,
    verdicts: bus.verdictRecordsOf(db, bus),
    requiredCheck,
    reviewer: (lease, plan, card, proven) => parts.reviewer(lease, plan, keyedBodyOnFakeStore(wiring, db, lease, card ?? null), proven, wiring.decisionsOnTheCard(reviews, lease.cardId, parts.clock(), lease.pr)),
  })
}

export interface FakeReviewNodeWiring extends FakeNodeWiring {
  review: FakeReviewWiring
  lineOf: typeof reviewStepLine
  gate?: (db: DatabaseSync, actor: string, ts: string) => void
  recordLeftovers?: typeof recordLeftovers
}

export class ReviewNodeOnFakeStore extends QueueNodeOnFakeStore {
  private readonly executor: ReviewExecutor

  constructor(private readonly wiring: FakeReviewNodeWiring, private readonly reviewParts: ReviewNodePartsOnFakeStore) {
    super('review', wiring, reviewParts)
    this.executor = reviewExecutorOnFakeStore(wiring.review, reviewParts)
  }

  protected override before(): void {
    this.wiring.gate?.(this.db, this.actor, this.ts())
    const leftovers = this.reviewParts.clearLeftovers?.()
    if (leftovers !== undefined)
      this.wiring.recordLeftovers?.(reviewsOnFakeStore(this.wiring.review, this.db), this.actor, this.ts(), leftovers)
  }

  protected handle(lease: Lease): Promise<NodeStep> {
    return this.executor.review(lease)
  }

  protected override renewsByTimer(): boolean {
    return false
  }

  protected override pauseAfter(step: NodeStep): number {
    return step.kind === 'recorded' ? 0 : super.pauseAfter(step)
  }

  protected override stepLine(step: NodeStep): string | null {
    return this.wiring.lineOf(step as ReviewStep)?.slice(`[${nodeProcess('review')}] `.length) ?? null
  }
}

export interface FakeReviewRunWiring {
  node: FakeReviewNodeWiring
  open: (file: string) => DatabaseSync
  stamp: EventsStampOnFakeStore
  silentMs: number
  portAt: (busPath: string) => ReadOnlyBusAccess
  failed: typeof ReviewFailed
  worker: Pick<typeof reviewWorkerModule, 'dryRunLines' | 'planned' | 'releasedLines' | 'reviewMode' | 'ShadowNotClean'>
  shapes: Pick<typeof identifierShapes, 'cardIdOfDescription' | 'prBodySha'>
}

export const FAKE_DRY_RUN_ACTOR = `${FAKE_LIVE_REVIEWER}dry-run`

export interface FakeDryRun extends Pick<ReviewRunOnFakeStore, 'gitHub' | 'reviewer' | 'plan'> {
  pr: number
  cardBodyOf?: CardBodyOf
  keep?: KeepDryRun
}

export function busCardBodyOnFakeStore(rejection: RejectionClass, portAt: (busPath: string) => ReadOnlyBusAccess, busPath: string): CardBodyOf {
  return cardId => portAt(busPath)<string | null>(null, db => cardBodyIn(new BusFakeStore(db, rejection), cardId))
}

export function sparingLiveLeasesOnFakeStore(rejection: RejectionClass, portAt: (busPath: string) => ReadOnlyBusAccess, busPath: string, tools: TreeTools): TreeTools {
  return {
    ...tools,
    worktrees: (repo) => {
      const live = portAt(busPath)(new Set<string>(), sessionsUnderLiveLeasesOnFakeStore(rejection))
      return tools.worktrees(repo).filter(tree => !live.has(tree.slice(tree.lastIndexOf('/') + 1)))
    },
  }
}

function dryRunLeaseOnFakeStore({ shapes }: Pick<FakeReviewRunWiring, 'shapes'>, { gitHub, pr, cardBodyOf }: FakeDryRun): Lease {
  const { head, body } = gitHub(`repos/{owner}/{repo}/pulls/${pr}`).body as { head: { sha: string }, body: string }
  const cardId = shapes.cardIdOfDescription(body)
  if (cardId === null)
    throw new Error(`the first line of pull request #${pr} names no card`)
  const input = reviewInputOf(shapes.prBodySha(body), cardBodyOf?.(cardId) ?? null)
  return { taskKey: taskKey({ queue: 'review', cardId, pr, head: head.sha, input }), queue: 'review', cardId, pr, head: head.sha, leaseGen: 0, actor: FAKE_DRY_RUN_ACTOR }
}

export async function dryRunOnFakeStore(wiring: Pick<FakeReviewRunWiring, 'shapes' | 'worker' | 'failed'>, run: FakeDryRun): Promise<string[]> {
  const { dryRunLines, planned, releasedLines } = wiring.worker
  const lease = dryRunLeaseOnFakeStore(wiring, run)
  const plan = planned(run.plan, lease, null)
  const review = await run.reviewer(lease, plan).catch((error: unknown) => {
    if (error instanceof wiring.failed)
      releasedLines(error.held).forEach(line => console.error(line))
    throw error
  })
  run.keep?.(review.session, { pr: run.pr, head: lease.head! })
  return [...dryRunLines(lease, plan, review), ...(review.tree === undefined ? [] : releasedLines(review.tree))]
}

export async function runReviewOnFakeStore(wiring: FakeReviewRunWiring, argv: string[], run: ReviewRunOnFakeStore): Promise<number> {
  const prefix = `[${nodeProcess('review')}] `
  const { reviewMode, ShadowNotClean } = wiring.worker
  const mode = reviewMode(argv)
  if (mode.kind === 'refused') {
    console.error(`${prefix}${mode.reason}`)
    return 1
  }
  if (mode.kind === 'dry-run') {
    const isolated = run.isolation()
    if (isolated.level === 'none') {
      console.error(`${prefix}--dry-run ${mode.pr}: no runtime isolation: ${isolated.why}; nothing reviewed`)
      return 1
    }
    for (const line of await dryRunOnFakeStore(wiring, { ...run, pr: mode.pr, cardBodyOf: busCardBodyOnFakeStore(wiring.node.rejection, wiring.portAt, run.busPath), keep: run.keepDryRun }))
      console.log(line)
    return 0
  }
  const { busPath, gitHub, publish, reviewer, plan, session, isolation, pause, clearLeftovers } = run
  const env = { [`${FAKE_SLOTS_VARIABLE_PREFIX}REVIEW`]: String(run.slots) }
  const build = (db: DatabaseSync, detection: DetectionMode): ReviewNodeOnFakeStore => new ReviewNodeOnFakeStore(wiring.node, { silentMs: wiring.silentMs, db, gitHub, publish, reviewer, plan, clock: () => new Date(), session, clearLeftovers, isolation, mode: detection, env })
  try {
    return await runSwitchedNodeOnFakeStore(wiring.open, wiring.stamp, { argv, kind: 'review', busPath, build }, { pause })
  }
  catch (error) {
    if (!(error instanceof ShadowNotClean))
      throw error
    console.error(`${prefix}refused to start, the shadow report is not clean:\n${error.problems.map(problem => `  ${problem}`).join('\n')}`)
    return 1
  }
}

export class ReviewWorkerOnFakeStore {
  readonly actor: string
  private readonly executor: ReviewExecutor
  private readonly tasks: TaskQueueFake

  constructor(private readonly wiring: FakeReviewWiring, private readonly parts: WorkerPartsOnFakeStore) {
    this.actor = `worker:review:${parts.session}`
    this.tasks = new TaskQueueFake(new BusFakeStore(parts.db, wiring.rejection), {})
    this.executor = reviewExecutorOnFakeStore(wiring, parts)
  }

  async step(): Promise<ReviewStep> {
    const lease = this.leased(() => this.tasks.leaseNext(this.wiring.pullRequests(this.parts.db), this.ts(), 'review', this.actor))
    return lease === null ? { kind: 'idle' } : this.executor.review(lease)
  }

  async stepOn(key: string): Promise<ReviewStep> {
    const lease = this.leased(() => this.tasks.leaseQueued(this.ts(), key, this.actor))
    return lease === null ? { kind: 'idle' } : this.executor.review(lease)
  }

  private ts(): string {
    return this.parts.clock().toISOString()
  }

  private leased(take: () => Lease | null): Lease | null {
    this.tasks.expireLeases(this.wiring.cards, this.ts(), this.parts.silentMs)
    return take()
  }
}

export function startReviewWorkersOnFakeStore(wiring: FakeReviewWiring, gate: (db: DatabaseSync) => void, parts: WorkerPartsOnFakeStore, slots: number): ReviewWorkerOnFakeStore[] {
  gate(parts.db)
  return Array.from({ length: slots }, (_, slot) => new ReviewWorkerOnFakeStore(wiring, { ...parts, session: `${parts.session}-${slot + 1}` }))
}
