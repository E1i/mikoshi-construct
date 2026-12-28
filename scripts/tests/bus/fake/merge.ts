import type { DatabaseSync } from 'node:sqlite'
import type { HoldReads } from '../../../core/card/card-hold.js'
import type { EventType } from '../../../core/events/events.js'
import type { BusCardTransitions, BusContract } from '../../../core/ports/bus-contract.js'
import type { MergeBusReads, MergeRules } from '../../../core/repositories/merge-repository.js'
import type { MergeExecutor, ExecutorParts as MergeExecutorParts } from '../../../nodes/merge/merge-executor.js'
import type { MergeNodeParts } from '../../../nodes/merge/merge-worker.js'
import type { VersionHeadWatch } from '../../../nodes/merge/version-smoke.js'
import type { driftLine } from '../../../nodes/merge/weights-drift.js'
import type { Lease, QueuedTask, TaskRow } from './names.js'
import type { FakeLiveVerdict, FakeNodeWiring } from './node-base.js'
import type { MergeExecutorBus } from './readings.js'
import type { NodeStep, RejectionClass } from './store.js'
import { shardReadsOnFakeStore } from './decisions.js'
import { BODY_SHA, keyOf } from './keys.js'
import { FakeStaleLease } from './lease.js'
import { BOARD_ALARM, LEASED, POLICY, QUEUED, WITHDRAWN } from './names.js'
import { QueueNodeOnFakeStore, refuseWithoutALiveVerdict } from './node-base.js'
import { taskBusOn, TaskQueueFake } from './queue.js'
import { mergeRowsIn, orderReadsOn, ownerWaitOpenedOn, tasksOf } from './readings.js'
import { BusFakeStore, EITHER_JOURNAL } from './store.js'

const QUESTION_OPEN = 'owner_question_open'

export interface FakeMergeRules extends Pick<MergeRules, 'prs' | 'mergeDecided' | 'mergedCards'> {
  mayRequeue: (db: DatabaseSync, ts: string, task: { queue: 'merge', pr: number | null, head: string | null }) => boolean
  decisionsAt: (db: DatabaseSync, ts: string) => readonly { decisionId: number, cards: readonly number[] }[]
}

export function mergeReadsOnFakeStore(rejection: RejectionClass, cardReads: MergeBusReads['cardReads'], rules: FakeMergeRules): MergeBusReads {
  const storeOf = (db: DatabaseSync): BusFakeStore => new BusFakeStore(db, rejection)
  const decisionOn = (db: DatabaseSync, ts: string, cardId: number): number | undefined =>
    rules.decisionsAt(db, ts).filter(decision => decision.cards.includes(cardId)).map(decision => decision.decisionId).sort((a, b) => a - b).at(-1)
  return {
    withdrawn: WITHDRAWN,
    questionOpen: QUESTION_OPEN,
    cardReads,
    byId: (db, id) => storeOf(db).events({ ids: [id], legacy: EITHER_JOURNAL })[0] ?? null,
    events: (db, query) => storeOf(db).events(query),
    tasksOfQueue: (db, queue) => db.prepare('SELECT * FROM tasks WHERE queue = ? ORDER BY id').all(queue) as unknown as TaskRow[],
    ...orderReadsOn(storeOf),
    rowsWithAPass: (db, pulls, mergedCards) => mergeRowsIn(storeOf(db), pulls, mergedCards, true),
    rowsWithoutAPass: (db, pulls, mergedCards) => mergeRowsIn(storeOf(db), pulls, mergedCards, false),
    decidedPastRoundLimit: (db, ts) => row => rules.mergeDecided(db, ts, row.pr, row.head) !== null,
    openMerges: (db, ts, rows) => rows
      .filter(row => rules.mayRequeue(db, ts, { queue: 'merge', pr: row.pr, head: row.head }))
      .map(row => ({ cardId: row.card_id, pr: row.pr ?? undefined, head: row.head ?? undefined, prBody: BODY_SHA.test(row.body_sha ?? '') ? row.body_sha! : undefined, decision: decisionOn(db, ts, row.card_id) })),
  }
}
const SCOPE_WIDENED: EventType = 'scope.widened'

export function mergeExecutorBusOnFakeStore(rejection: RejectionClass, contract: BusContract, product: Pick<MergeExecutorBus, 'openDecisionWaitsOfCard' | 'messageOf'>): MergeExecutorBus {
  const storeOf = (db: DatabaseSync): BusFakeStore => new BusFakeStore(db, rejection)
  const { assertHeld, completeTask, delayTask, failTask, releaseTask } = taskBusOn(db => new TaskQueueFake(storeOf(db), {}))
  return {
    ...contract,
    ...shardReadsOnFakeStore(rejection),
    ...product,
    assertHeld,
    completeTask,
    delayTask,
    failTask,
    releaseTask,
    isStaleLease: error => error instanceof FakeStaleLease,
    keyOf,
    openOwnerWait: (db, closedWaits, ts, actor, ask) => ownerWaitOpenedOn(storeOf(db), closedWaits, ts, actor, ask),
    reviewsInFlightOn: (db, pr, head) => tasksOf(storeOf(db), { queue: 'review' }).filter(task => [QUEUED, LEASED].includes(task.state) && task.pr === pr && task.head === head).sort((a, b) => a.id - b.id).map(task => task.task_key),
    widenedOnTheAdmission: (db, cardId, admission) => storeOf(db).events({ types: [SCOPE_WIDENED], card: cardId }).flatMap(({ data }) => data?.admission === admission && Array.isArray(data.paths) ? data.paths as string[] : []),
    queueActor: POLICY,
    needsUpdate: 'needs_update',
    questionOpen: QUESTION_OPEN,
  }
}

export interface FakeCatalogWatch {
  mainTip: string
  rebuildFailed: string
  isEmpty: (db: DatabaseSync) => boolean
  changedBy: (gitHub: MergeNodeParts['gitHub'], now: () => number, pr: number) => boolean
}

export interface FakeMergeCards extends BusCardTransitions {
  busOf: (db: DatabaseSync) => HoldReads
}

export interface FakeMergeExecutorParts extends Pick<MergeExecutorParts, 'gitHub' | 'put' | 'publish' | 'clock' | 'pushPolicy' | 'overlaps'>, Pick<MergeNodeParts, 'db' | 'run' | 'silentMs'> {
  cards: FakeMergeCards
}

export interface FakeMergeWiring extends FakeNodeWiring, Pick<MergeExecutorParts, 'overlaps'> {
  executorOf: (parts: FakeMergeExecutorParts) => MergeExecutor
  cards: FakeMergeCards
  verdict: FakeLiveVerdict
  catalog?: FakeCatalogWatch
  versionHeads?: { watch: typeof VersionHeadWatch, duty: string }
  driftLine?: typeof driftLine
}

export class MergeNodeOnFakeStore extends QueueNodeOnFakeStore {
  private readonly executor: MergeExecutor
  private readonly heads: VersionHeadWatch | null

  constructor(private readonly wiring: FakeMergeWiring, private readonly run_: MergeNodeParts) {
    super('merge', wiring, run_)
    this.heads = this.versionHeadWatch()
    if (run_.weights !== undefined && wiring.driftLine === undefined)
      throw new Error('a merge node handed the weights watch needs the drift line in its wiring')
    const { db, gitHub, put, publish, clock, run, silentMs, pushPolicy, overlaps = wiring.overlaps } = run_
    this.executor = wiring.executorOf({ cards: wiring.cards, db, gitHub, put, publish, clock, run, silentMs, pushPolicy, overlaps })
  }

  protected override before(): void {
    refuseWithoutALiveVerdict(this.wiring.rejection, this.db, this.wiring.verdict, 'merge')
    const { catalog } = this.wiring
    if (catalog?.isEmpty(this.db) === true)
      this.rebuilt(catalog, catalog.mainTip, () => true)
  }

  protected override derivedCandidates(ts: string): QueuedTask[] {
    this.smokeVersionHeads(ts)
    return super.derivedCandidates(ts)
  }

  protected handle(lease: Lease): NodeStep {
    const step = this.executor.merge(lease)
    const { catalog } = this.wiring
    if (step.kind === 'merged' && catalog !== undefined)
      this.rebuilt(catalog, step.commit, () => catalog.isEmpty(this.db) || catalog.changedBy(this.run_.gitHub, () => this.run_.clock().getTime(), lease.pr!))
    if (step.kind === 'merged')
      this.watchWeights()
    return step
  }

  private watchWeights(): void {
    const { weights } = this.run_
    if (weights === undefined)
      return
    try {
      this.log(this.wiring.driftLine!(weights.watch()))
    }
    catch (error) {
      this.log(`test weights: nothing admitted: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  private versionHeadWatch(): VersionHeadWatch | null {
    const { versionSmoke, gitHub, clock } = this.run_
    if (versionSmoke === undefined)
      return null
    if (this.wiring.versionHeads === undefined)
      throw new Error('a merge node handed a version smoke needs the version heads in its wiring')
    const { watch: Watch } = this.wiring.versionHeads
    return new Watch(versionSmoke, gitHub, () => clock().getTime())
  }

  private smokeVersionHeads(ts: string): void {
    const duty = this.wiring.versionHeads?.duty
    try {
      for (const { pr, head, cause, detail } of this.heads?.watch() ?? [])
        this.emit({ ts, type: BOARD_ALARM, actor: this.actor, cardId: null, pr, head, dedupeKey: `${BOARD_ALARM}:${duty}:${cause}`, payload: { reason: duty, detail }, legacy: false })
    }
    catch (error) {
      this.log(`version heads: not read: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  private rebuilt({ rebuildFailed }: FakeCatalogWatch, ref: string, due: () => boolean): void {
    const { rebuildCatalog } = this.run_
    if (rebuildCatalog === undefined)
      return
    try {
      const rebuilt = due() ? rebuildCatalog(ref) : undefined
      if (rebuilt?.kind === 'skipped')
        this.log(`the check catalog is not rebuilt at ${ref}: ${rebuilt.reason}`)
    }
    catch (error) {
      const ts = this.ts()
      this.emit({ ts, type: BOARD_ALARM, actor: this.actor, cardId: null, pr: null, head: null, dedupeKey: `${BOARD_ALARM}:${rebuildFailed}:${ref}:${ts}`, payload: { reason: rebuildFailed, ref, detail: error instanceof Error ? error.message : String(error) }, legacy: false })
    }
  }
}
