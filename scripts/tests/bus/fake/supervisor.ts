import type { DatabaseSync } from 'node:sqlite'
import type { measureLines, Measures, measures, MeasureWindow } from '../../../conveyor/measures.js'
import type { BusContract, BusDerived, BusLeaseHolders, BusProjection, BusReadOnlyPort, BusSupervisorDb } from '../../../core/bus-contract.js'
import type { cardReadsOf } from '../../../core/card-reads.js'
import type { EventType, SHARD_EXPIRED as SHARD_EXPIRED_TYPE } from '../../../core/events.js'
import type { StatusBus } from '../../../core/pr-status.js'
import type { ReportBus } from '../../../core/report.js'
import type { MeasureRepository } from '../../../core/repositories/measure-repository.js'
import type { PreviousObservation, PullRequestObservationPort } from '../../../core/repositories/pull-request-observation-repository.js'
import type { RoundPort, roundRepositoryOf } from '../../../core/repositories/round-repository.js'
import type { BeatWrites, SessionBeatBus, sessionBeatsAt } from '../../../core/repositories/session-beat-repository.js'
import type { SupervisorPort } from '../../../core/repositories/supervisor-repository.js'
import type { WorkerBus } from '../../../core/repositories/worker-repository.js'
import type { RolePort } from '../../../core/roles.js'
import type { WaitLift } from '../../../core/stored-event.js'
import type { ChoiceWaitBus } from '../../../intake/bus-intake.js'
import type { windowShardEnded } from '../../../policy/shards.js'
import type * as ghReadings from '../../../ports/gh.js'
import type { GhCaller, PullRequestState } from '../../../ports/gh.js'
import type { GitHub } from '../../../ports/github.js'
import type { DetachedLaunch } from '../../../supervisor/bg.js'
import type { DeadEndEvents } from '../../../supervisor/dead-ends.js'
import type { SpoolPlaces } from '../../../supervisor/gate-run-spool.js'
import type { ReleaseWaits } from '../../../supervisor/release-waits.js'
import type { NetWatchReading, RunBus, TickParts, WindowRequestRun } from '../../../supervisor/run-process.js'
import type { namesNoticeOf, namesTermEndOf, ShardTerm, TermEndParts } from '../../../supervisor/shard-term.js'
import type { SupervisorProcessBus } from '../../../supervisor/supervisor-process.js'
import type { closeStandingWaits, MergeAsk, MergeReadingParts, MergeSeen, WaitLiftParts, WaitLifts } from '../../../supervisor/wait-lifts.js'
import type * as shardRules from '../rules-on.js'
import type { Lease, QueuedTask } from './names.js'
import type { EventsStampOnFakeStore } from './node-run.js'
import type { StoreDatabase } from './queue.js'
import type { ClosedPrOnTheBus, FakeCloseParts } from './readings.js'
import type { BusEvent, EventRow, EventsQuery, FakeStoreProjections, RejectionClass } from './store.js'
import { shardTermQuestion, unprovenHolderQuestion } from '../../../core/bus-questions.js'
import { heartbeatBusOnFakeStore } from './cards.js'
import { slicesOnFakeStore } from './contract.js'
import { openBusWaitOnFakeStore, openOwnerWaitOnFakeStore, shardReadsOnFakeStore } from './decisions.js'
import { FakeStaleLease, nodeProcess } from './lease.js'
import { BOARD_TIMER_PROCESS, CARD_STOPPED, FAKE_BOARD_PERIOD_MS, LEASE_MS, LEASED, LEASES_DRAINING, MAIN_ADVANCED, MERGE_DONE, POLICY, PR_CLOSED, PR_OBSERVED, PROCESS_HEARTBEAT, QUEUED, RENEW_MS, RESTART_CUT, RETIRED_FIELD, REVIEW_RECORDED, SESSION_HEARTBEAT, STOPPED, TASK_ENQUEUED, TASK_REQUEUED, WITNESS_RECORDED, WORKER_RETIRING } from './names.js'
import { busOnFakeStore, TaskQueueFake } from './queue.js'
import { beatsIn, cardStatesIn, cardTreeRootsOnFake, closedWaitsIn, DECISION_RECORDED, FAKE_DATABASE_LOCKED, lastPerCardIn, notOnTheFake, OWNER_WAIT_OPENED, ownerWaitClosedOn, ownerWaitOpenedOn, prClosedAfter, processBeatsIn, reopeningIn, staleReadingIn, taskFoldsOnFakeStore, tasksOf, unclosedOwnerWaitCardsIn, WINDOW_ACTOR } from './readings.js'
import { BusFakeStore, dataOf, EITHER_JOURNAL, FULL_SHA, HEARTBEATS, NODE_CURSORS, OWNER_WAITS_TABLE, PROJECTION_ORDER, storedOf } from './store.js'

function retiringPidsIn(store: BusFakeStore, tasks: TaskQueueFake): Set<number> {
  return new Set(store.journal([WORKER_RETIRING]).filter(event => tasks.holdsALease(String(event.data.worker))).flatMap(event => event.data.pids as number[]))
}

function workerBusOnFakeStore(Database: StoreDatabase, rejection: RejectionClass): WorkerBus {
  const storeOf = (db: DatabaseSync): BusFakeStore => new BusFakeStore(db, rejection)
  const queueOf = (db: DatabaseSync): TaskQueueFake => new TaskQueueFake(storeOf(db), {})
  const { openBus, appendEvent, recordWorkerIdentity, codeHandedSinceStart, workerRetiring, leasesHeldBy, expireLeasesHeldBy, judgeHolders } = busOnFakeStore(Database, rejection)
  return {
    openBus,
    appendEvent,
    executorModes: ['child', 'inline'],
    matchingEvents: (db, types, after, through) => storeOf(db).events({ types, since: after, legacy: EITHER_JOURNAL }).filter(event => event.id <= through).map(storedOf),
    recordWorkerIdentity: (db, ts, identity) => recordWorkerIdentity(db, ts, identity),
    codeHandedSinceStart,
    workerRetiring,
    leasesHeldBy,
    expireLeasesHeldBy,
    judgeHolders,
    cardsWithAState: cardStatesIn,
    lastStartOfEachCard: (db, types) => lastPerCardIn(storeOf(db), { types, legacy: EITHER_JOURNAL }).map(({ card_id: card, ts }) => ({ card, ts: ts ?? '' })),
    generationStartedAt: (db, generation) => queueOf(db).generationStartedAt(generation),
    leasedBy: (db, actor) => queueOf(db).holders().filter(each => each.holder === actor).map(each => each.taskKey),
    retireHolders: (db, ts, retirement) => queueOf(db).retireHolders(ts, retirement),
  }
}

export interface SupervisorProcessBusOnFakeStore extends Pick<SupervisorProcessBus, 'cards' | 'review' | 'startReviewWorker'> {
  supervisor: WorkerBus & Omit<SupervisorPort, 'lastIdOfEither' | 'openOwnerWait' | 'ownerAnswerLift' | 'reduceProjections' | 'shadowProblems'> & { heartbeats: SessionBeatBus, defaultBusPath: () => string }
}

export function supervisorProcessBusOnFakeStore(Database: StoreDatabase, rejection: RejectionClass, review: DetachedLaunch, defaultBusPath: () => string, cards: SupervisorProcessBus['cards'] = notOnTheFake('the card transitions')): SupervisorProcessBusOnFakeStore {
  const storeOf = (db: DatabaseSync): BusFakeStore => new BusFakeStore(db, rejection)
  const { queueHeldByGeneration } = busOnFakeStore(Database, rejection)
  const { openDrain, closeDrain } = drainsOnFakeStore(rejection)
  return {
    review,
    cards,
    startReviewWorker: notOnTheFake('the review worker'),
    supervisor: {
      ...workerBusOnFakeStore(Database, rejection),
      defaultBusPath,
      heartbeats: heartbeatBusOnFakeStore(Database, rejection),
      retiringPids: db => retiringPidsIn(storeOf(db), new TaskQueueFake(storeOf(db), {})),
      EITHER_JOURNAL,
      latest: (db, query) => storeOf(db).events({ ...query, newestFirst: true, limit: 1 })[0] ?? null,
      events: (db, query) => storeOf(db).events(query) as ReturnType<SupervisorPort['events']>,
      openDrain,
      closeDrain,
      queueHeldByGeneration,
    },
  }
}

export function choiceWaitBusOnFakeStore(rejection: RejectionClass): ChoiceWaitBus {
  return {
    slicesOf: slicesOnFakeStore(rejection) as unknown as ChoiceWaitBus['slicesOf'],
    inTransaction: (db, work) => new BusFakeStore(db, rejection).within(work),
    openOwnerWait: openOwnerWaitOnFakeStore(rejection),
    ownerAnswerLift: { on: ['owner-answer'] },
  }
}

export function releaseWaitsOnFakeStore(rejection: RejectionClass, db: DatabaseSync): ReleaseWaits {
  const { inTransaction, openOwnerWait, ownerAnswerLift } = choiceWaitBusOnFakeStore(rejection)
  return {
    slices: () => slicesOnFakeStore(rejection)(db) as unknown as ReturnType<ReleaseWaits['slices']>,
    inTransaction: work => inTransaction(db, work),
    openOwnerWait: (ts, actor, ask) => openOwnerWait(db, ts, actor, ask),
    ownerAnswerLift,
  }
}

export interface FakeReportParts {
  pullRequests: ReportBus['pullRequests']
  projections: FakeStoreProjections
}

export function reportBusOnFakeStore(Database: StoreDatabase, rejection: RejectionClass, { pullRequests, projections }: FakeReportParts): ReportBus {
  const storeOf = (db: DatabaseSync): BusFakeStore => new BusFakeStore(db, rejection)
  const { openBus, projectionDump, reduce } = busOnFakeStore(Database, rejection)
  const { [SESSION_HEARTBEAT]: heartbeat, ...taskFolds } = taskFoldsOnFakeStore(rejection)
  return {
    EITHER_JOURNAL,
    LEASE_FOLDS: { [SESSION_HEARTBEAT]: heartbeat },
    TASK_FOLDS: taskFolds,
    allTasks: db => tasksOf(storeOf(db), {}),
    archivedInState: () => [],
    eventLog: db => db.prepare('SELECT * FROM events ORDER BY id').all(),
    events: (db, query) => storeOf(db).events(query).map(storedOf),
    openBus,
    projectionDump,
    projectionKeys: () => PROJECTION_ORDER,
    pullRequests,
    reducedThrough: db => Number(db.prepare('PRAGMA user_version').get()!.user_version),
    reducePending: db => void reduce(db, 'pending', projections),
    watermarkOf: (db, table) => storeOf(db).watermarkOf(table),
  }
}

export interface NetWatchBusOnFakeStore extends PullRequestObservationPort {
  open: (busPath: string) => DatabaseSync
  appendEvent: (db: DatabaseSync, event: BusEvent) => boolean
  pathsOfTheLastObservation: (previous: PreviousObservation | null, head: string) => { paths: string[], pathsTruncated: boolean } | null
  prClosed: (ts: string, closed: ClosedPrOnTheBus, reopening?: number | null) => BusEvent
  heartbeats: BeatWrites
}

type PullRequestsOnTheBus = (db: DatabaseSync) => readonly { pr: number }[]

export function netWatchBusOnFakeStore(Database: StoreDatabase, rejection: RejectionClass, pullRequests: PullRequestsOnTheBus = notOnTheFake('the pull requests')): NetWatchBusOnFakeStore {
  const storeOf = (db: DatabaseSync): BusFakeStore => new BusFakeStore(db, rejection)
  const appendEvent = (db: DatabaseSync, event: BusEvent): boolean => storeOf(db).append(event)
  return {
    ...prHistoryOnFakeStore(rejection, pullRequests),
    open: busOnFakeStore(Database, rejection).openBus,
    byId: (db, id) => storeOf(db).events({ ids: [id], legacy: EITHER_JOURNAL })[0] ?? null,
    latest: (db, query) => storeOf(db).events({ ...query, newestFirst: true, limit: 1 })[0] ?? null,
    ofCard: (db, card, query) => storeOf(db).events({ ...query, card }),
    ofPr: (db, pr, query) => storeOf(db).events({ ...query, pr }),
    appendEvent,
    inTransaction: (db, work) => storeOf(db).within(work),
    heartbeats: { appendEvent, recordBeat: (db, beat) => storeOf(db).recordBeat(beat) },
    prClosed: (ts, closed, reopening = null) => prClosedAfter(reopening, ts, closed),
    reopeningOf: db => pr => reopeningIn(storeOf(db), pr),
    pathsOfTheLastObservation: (previous, head) => {
      const seen = previous?.event
      const { paths, pathsTruncated } = (seen?.type === PR_OBSERVED && seen.head === head ? dataOf(seen.payload) : null) ?? {}
      return Array.isArray(paths) && paths.every(each => typeof each === 'string') ? { paths, pathsTruncated: pathsTruncated === true } : null
    },
  }
}

function prHistoryOnFakeStore(rejection: RejectionClass, pullRequests: PullRequestsOnTheBus): Pick<PullRequestObservationPort, 'knownOpenPrs' | 'lastMainSha' | 'lastObservation' | 'unreleasedMainShas'> {
  const lifecycleIn = (db: DatabaseSync, query: EventsQuery = {}): EventRow[] => new BusFakeStore(db, rejection).events({ ...query, types: [PR_OBSERVED, PR_CLOSED], withPr: true, legacy: EITHER_JOURNAL })
  return {
    knownOpenPrs: (db) => {
      const last = new Map(lifecycleIn(db).map(event => [Number(event.pr), event.type]))
      const closedOnce = new Set(lifecycleIn(db).filter(event => event.type === PR_CLOSED).map(event => Number(event.pr)))
      const recorded = pullRequests(db).map(row => row.pr).filter(pr => !closedOnce.has(pr))
      return [...new Set([...recorded, ...[...last].flatMap(([pr, type]) => type === PR_OBSERVED ? [pr] : [])])].sort((a, b) => a - b)
    },
    lastMainSha: (db) => {
      const sha = new BusFakeStore(db, rejection).events({ types: [MAIN_ADVANCED], legacy: EITHER_JOURNAL }).at(-1)?.data?.sha
      return typeof sha === 'string' ? sha : null
    },
    unreleasedMainShas: () => [],
    lastObservation: (db, pr) => {
      const last = lifecycleIn(db, { pr }).at(-1)
      return last === undefined ? null : { id: last.id, dedupeKey: last.dedupe_key, payload: last.payload, event: storedOf(last) }
    },
  }
}

function currentHeadIn(store: BusFakeStore, pr: number): string | null {
  return store.events({ types: [PR_OBSERVED], pr, withHead: true }).at(-1)?.head ?? null
}

type CardsOnTheBus = (db: DatabaseSync) => Pick<ReturnType<typeof cardReadsOf>, 'closedWaitIds' | 'openOwnerWaits' | 'cardsWithAState' | 'openDecisionWaitsOfCard'>

interface BoundDecision {
  decisionId: number
  cards: readonly number[]
}

export interface FakeWaitLiftProduct {
  cardsOf: CardsOnTheBus
  holdsOf: (db: DatabaseSync) => WaitLiftParts['holds']
  mergedCards: (db: DatabaseSync) => readonly number[]
  decisionsAt: (db: DatabaseSync, at: Date) => readonly BoundDecision[]
  pathsOutsideTheBody: (db: DatabaseSync, card: number, named: string | readonly string[]) => string[]
  launchGenerationOf: (db: DatabaseSync, card: number) => string | null
  liftOfAnUnliftedWait?: WaitLiftParts['liftOfAnUnliftedWait']
}

const STATES_A_LIFTED_STOP_QUEUES: readonly (string | undefined)[] = ['stopped', QUEUED]

export function waitLiftPartsOnFakeStore(rejection: RejectionClass, db: DatabaseSync, clock: () => Date, product: FakeWaitLiftProduct): WaitLiftParts {
  const store = new BusFakeStore(db, rejection)
  const tasks = new TaskQueueFake(store, {})
  const latestVerdict = (type: EventType, pr: number, head: string): unknown => store.events({ types: [type], pr, head }).at(-1)?.data?.verdict
  const taskAfterALiftedStop = ({ card, pr, actor, event }: Parameters<WaitLiftParts['taskAfterALiftedStop']>[0]): ReturnType<WaitLiftParts['taskAfterALiftedStop']> => {
    if (!STATES_A_LIFTED_STOP_QUEUES.includes(product.cardsOf(db).cardsWithAState().get(card)))
      return null
    if (actor?.startsWith('worker:answer:') === true) {
      const head = pr === null ? null : currentHeadIn(store, pr)
      return { queue: 'answer', cardId: card, ...(pr === null ? {} : { pr }), ...(head === null ? {} : { head }), stop: event }
    }
    const generation = product.launchGenerationOf(db, card)
    return generation === null ? null : { queue: 'launch', cardId: card, generation }
  }
  return {
    waits: {
      events: query => store.events(query),
      clearAlarm: event => store.append(event as BusEvent),
      closedWaitIds: () => product.cardsOf(db).closedWaitIds(),
      cardsWithAState: () => product.cardsOf(db).cardsWithAState(),
      openDecisionWaitsOfCard: card => product.cardsOf(db).openDecisionWaitsOfCard(card),
      closeOwnerWait: (...closing) => ownerWaitClosedOn(store, ...closing),
      currentHeadOf: pr => currentHeadIn(store, pr),
      headPassed: (pr) => {
        const head = currentHeadIn(store, pr)
        return head !== null && latestVerdict(WITNESS_RECORDED, pr, head) === 'green' && latestVerdict(REVIEW_RECORDED, pr, head) === 'pass' ? head : null
      },
      mergeOfPr: pr => store.events({ types: [PR_CLOSED], pr }).find(closed => closed.data?.merged === true)?.id ?? null,
      inTransaction: work => store.within(work),
      queueTask: (ts, task) => tasks.queueTask(ts, task as QueuedTask),
    },
    decidedForTheCardSince: (card, eventId) => {
      const recorded = store.events({ types: [DECISION_RECORDED], since: eventId }).map(event => Number(event.data?.decision_id))
      return product.decisionsAt(db, clock()).some(each => each.cards.includes(card) && recorded.includes(each.decisionId))
    },
    unmergedDependencies: card => tasks.unmergedDependenciesOf(product.mergedCards(db), card),
    liftOfAnUnliftedWait: product.liftOfAnUnliftedWait ?? (() => null),
    cardMerged: card => product.mergedCards(db).includes(card) || store.events({ types: [MERGE_DONE], card }).length > 0,
    pathsOutsideTheTouches: (card, paths) => product.pathsOutsideTheBody(db, card, paths),
    taskAfterALiftedStop,
    holds: product.holdsOf(db),
  }
}

export interface FakeTick {
  step: () => string[]
}

export interface FakeSupervisorTicks {
  order: FakeTick
  sweep: typeof WaitLifts
  product: FakeWaitLiftProduct
}

export function orderAndShardTermTicksOnFakeStore(rejection: RejectionClass, db: DatabaseSync, { order, sweep: Sweep, product }: FakeSupervisorTicks): FakeTick {
  const now = (): Date => new Date()
  const lifts = new Sweep(now, waitLiftPartsOnFakeStore(rejection, db, now, product))
  return { step: () => [...order.step(), ...lifts.step()] }
}

const SHARD_EXPIRED: typeof SHARD_EXPIRED_TYPE = 'shard.expired'
const BEFORE_ANY_SHARD_MS = 0
const FAKE_OWNER_ANSWER_LIFT: WaitLift = { on: ['owner-answer'] }

export interface FakeShardTermProduct {
  term: typeof ShardTerm
  namesNoticeOf: typeof namesNoticeOf
  shards: Pick<typeof shardRules, 'activeWindowShards' | 'expiredWindowShards'> & { windowShardEnded: typeof windowShardEnded }
  actor: string
  noticeHours: number
  renewal: string
  prefix: string
  termEnd?: Pick<TermEndParts, 'ended' | 'ready'> & { namesTermEndOf: typeof namesTermEndOf, closeStandingWaits: typeof closeStandingWaits }
}

export function shardTermTickOnFakeStore(rejection: RejectionClass, db: DatabaseSync, { term: Term, shards, actor, prefix, termEnd, ...product }: FakeShardTermProduct): FakeTick {
  const store = new BusFakeStore(db, rejection)
  const standing: Parameters<typeof closeStandingWaits>[0] = { events: query => store.events(query), closedWaitIds: () => closedWaitsIn(db), closeOwnerWait: (...closing) => ownerWaitClosedOn(store, ...closing) }
  const askedTexts = (): string[] => store.events({ types: [OWNER_WAIT_OPENED], actorPrefix: actor }).map(opened => String(opened.data?.text ?? ''))
  const reads = shardReadsOnFakeStore(rejection)
  const retire = (id: string, now: Date): void => void store.append(shards.windowShardEnded(SHARD_EXPIRED, actor, id, now))
  return new Term({
    noticeHours: product.noticeHours,
    renewal: product.renewal,
    active: now => shards.activeWindowShards(db, reads, now),
    expired: (now) => {
      const ended = new Set(shards.expiredWindowShards(db, reads, now, actor).map(each => each.payload.id))
      return shards.activeWindowShards(db, reads, new Date(BEFORE_ANY_SHARD_MS)).filter(shard => ended.has(shard.id))
    },
    noticed: id => askedTexts().some(text => product.namesNoticeOf(text, id)),
    ...(termEnd === undefined ? {} : { termEnd: { ended: termEnd.ended, ready: termEnd.ready, asked: since => askedTexts().some(text => termEnd.namesTermEndOf(text, since)) } }),
    ask: (wait, now, expiring, closingOlder) => store.within(() => {
      termEnd?.closeStandingWaits(standing, now, actor, closingOlder)
      if (expiring !== null)
        retire(expiring, now)
      return ownerWaitOpenedOn(store, closedWaitsIn(db), now.toISOString(), actor, { need: 'command', question: shardTermQuestion(wait.text), command: wait.command, lift: FAKE_OWNER_ANSWER_LIFT })
    }),
    retire,
  }, () => new Date(), prefix)
}

const STATES_THAT_HAVE_NOT_ENDED: readonly string[] = [QUEUED, STOPPED]

export interface FakeMergesProduct {
  cardsOf: FakeWaitLiftProduct['cardsOf']
  branchOf: (db: DatabaseSync, card: number) => string | null
  gh: Pick<typeof ghReadings, 'isMerged' | 'mergedPullRequestsOfBranch' | 'mergeOfTheCard' | 'pullRequestState'>
}

function mergeSeenOn({ gh }: FakeMergesProduct, ask: MergeAsk, caller: GhCaller): MergeSeen | null {
  const seen = (pull: PullRequestState): MergeSeen => {
    const commit = pull.mergeCommit?.oid ?? null
    return { pr: pull.number, card: ask.card, branch: pull.headRefName, commit: commit !== null && FULL_SHA.test(commit) ? commit : null, mergedBy: pull.mergedBy?.login ?? null, mergedAt: pull.mergedAt }
  }
  if (ask.pr !== null) {
    const read = gh.pullRequestState(caller, ask.pr)
    return read.kind === 'read' && gh.isMerged(read.value) ? seen(read.value) : null
  }
  const read = ask.card === null || ask.branch === null ? null : gh.mergedPullRequestsOfBranch(caller, ask.branch)
  const pull = read?.kind === 'read' ? gh.mergeOfTheCard(read.value, ask.card!, ask.admittedAt) : null
  return pull === null ? null : seen(pull)
}

export function mergeReadingPartsOnFakeStore(rejection: RejectionClass, db: DatabaseSync, caller: GhCaller, product: FakeMergesProduct): MergeReadingParts {
  const store = new BusFakeStore(db, rejection)
  return {
    waits: { events: query => store.events(query), closedWaitIds: () => product.cardsOf(db).closedWaitIds(), inTransaction: work => store.within(work) },
    unendedCards: () => [...product.cardsOf(db).cardsWithAState()].flatMap(([card, state]) => STATES_THAT_HAVE_NOT_ENDED.includes(state) ? [card] : []),
    branchOf: card => product.branchOf(db, card),
    mergeOnGitHub: ask => mergeSeenOn(product, ask, caller),
    recordMerge: (ts, seen) => store.append(prClosedAfter(null, ts, { pr: seen.pr, cardId: seen.card, branch: seen.branch, merged: true, commit: seen.commit, mergedBy: seen.mergedBy, mergedAt: seen.mergedAt })),
  }
}

export function roleBusOnFakeStore(rejection: RejectionClass, roles: BusProjection): RolePort {
  const storeOf = (db: DatabaseSync): BusFakeStore => new BusFakeStore(db, rejection)
  return {
    appendEvent: (db, event) => storeOf(db).append(event),
    events: (db, query) => storeOf(db).events(query),
    inTransaction: (db, work) => storeOf(db).within(work),
    leaseMs: LEASE_MS,
    openOwnerWait: openBusWaitOnFakeStore(rejection),
    ownerAnswerLift: FAKE_OWNER_ANSWER_LIFT,
    processBeats: processBeatsIn,
    reduceRoles: db => storeOf(db).reduceProjection(roles),
    signStampsSince: (db, since, { types, actorPrefix }) => storeOf(db).events({ since, legacy: EITHER_JOURNAL }).filter(event => types.includes(event.type) || event.actor?.startsWith(actorPrefix) === true).map(({ id, ts }) => ({ id, ts })),
    windowActor: WINDOW_ACTOR,
  }
}

export interface FakeDeadEndProduct extends Pick<FakeWaitLiftProduct, 'holdsOf' | 'mergedCards' | 'decisionsAt'> {
  roundsOf: typeof roundRepositoryOf
  cardsOf: RoundPort['cards']
  openOwnerWait: RoundPort['openOwnerWait']
  nobodyHolds: (db: DatabaseSync, ...asked: Parameters<DeadEndEvents['cardsNobodyHolds']>) => ReturnType<DeadEndEvents['cardsNobodyHolds']>
}

export function deadEndEventsOnFakeStore(rejection: RejectionClass, db: DatabaseSync, product: FakeDeadEndProduct): DeadEndEvents {
  const storeOf = (at: DatabaseSync): BusFakeStore => new BusFakeStore(at, rejection)
  const store = storeOf(db)
  const tasks = new TaskQueueFake(store, {})
  return {
    rounds: product.roundsOf(db, {
      appendEvent: (at, event) => storeOf(at).append(event),
      inTransaction: (at, work) => storeOf(at).within(work),
      byId: (at, id) => storeOf(at).events({ ids: [id], legacy: EITHER_JOURNAL })[0] ?? null,
      events: (at, query) => storeOf(at).events(query),
      ofCard: (at, card, query) => storeOf(at).events({ ...query, card }),
      currentHeadOf: (at, pr) => currentHeadIn(storeOf(at), pr),
      liftHeldAtOpen: (at, ask) => new TaskQueueFake(storeOf(at), {}).liftHeldAtOpen(ask),
      openOwnerWait: product.openOwnerWait,
      tasksOfCard: (at, card) => tasksOf(storeOf(at), { card }) as unknown as ReturnType<RoundPort['tasksOfCard']>,
      cards: product.cardsOf,
      ownerWaitsReduced: (at, read) => ({ rows: read(), behind: staleReadingIn(storeOf(at), [OWNER_WAITS_TABLE]) }),
      leased: LEASED,
      read: slicesOnFakeStore(rejection) as unknown as RoundPort['read'],
    }),
    lastStopReason: (card) => {
      const reason = store.events({ types: [CARD_STOPPED], card }).filter(event => (event.data?.reason ?? null) !== null).at(-1)?.data?.reason
      return typeof reason === 'string' ? reason : null
    },
    cardsOfUnclosedOwnerWaits: () => unclosedOwnerWaitCardsIn(store),
    cardsNobodyHolds: (heldElsewhere, ignoredActor) => product.nobodyHolds(db, heldElsewhere, ignoredActor),
    latestTaskKey: (card) => {
      const key = store.events({ types: [TASK_ENQUEUED, TASK_REQUEUED], card, present: ['task_key'] }).at(-1)?.data?.task_key
      return typeof key === 'string' ? key : null
    },
    routedByADecision: card => product.decisionsAt(db, new Date()).some(decision => decision.cards.includes(card)),
    unmergedDependencies: card => tasks.unmergedDependenciesOf(product.mergedCards(db), card),
    holds: product.holdsOf(db),
  }
}

const PID_OF_A_PROCESS = /:([1-9]\d*)$/

export function retirePreviousGenerationOnFakeStore(db: DatabaseSync, generationStart: string, ts: string, pidGone: (pid: number) => boolean): string[] {
  const beats = beatsIn(db, PROCESS_HEARTBEAT).filter(beat => beat.ts < generationStart && (beat.data[RETIRED_FIELD] ?? null) === null)
  const gone = beats.filter(({ process }) => {
    const pid = PID_OF_A_PROCESS.exec(process)?.[1]
    return pid !== undefined && pidGone(Number(pid))
  })
  for (const { process, data } of gone)
    db.prepare(`UPDATE ${HEARTBEATS} SET payload = ? WHERE process = ? AND type = ?`).run(JSON.stringify({ ...data, [RETIRED_FIELD]: ts }), process, PROCESS_HEARTBEAT)
  return gone.map(beat => beat.process).sort()
}

export function leaseHolderReadsOnFakeStore(rejection: RejectionClass): Pick<BusLeaseHolders, 'appendEvent' | 'read'> {
  return {
    appendEvent: (db, event) => new BusFakeStore(db, rejection).append(event),
    read: slicesOnFakeStore(rejection) as unknown as BusLeaseHolders['read'],
  }
}

export interface LeaseHoldersOnFakeStore extends Omit<BusLeaseHolders, 'openReadOnly' | 'defaultBusPath'> {
  heartbeats: SessionBeatBus
}

export function leaseHoldersOnFakeStore(Database: StoreDatabase, rejection: RejectionClass): LeaseHoldersOnFakeStore {
  const { expireLeases, leaseWhileFree, renewLease, completeTask } = busOnFakeStore(Database, rejection)
  return {
    ...workerBusOnFakeStore(Database, rejection),
    ...leaseHolderReadsOnFakeStore(rejection),
    heartbeats: heartbeatBusOnFakeStore(Database, rejection),
    expireLeases,
    renewMs: RENEW_MS,
    leaseWhileFree: (db, ts, task, actor, slots) => leaseWhileFree(db, ts, task, actor, slots),
    renewLease: (db, ts, lease) => renewLease(db, ts, lease as Lease),
    completeTask: (db, cards, ts, lease, outcome) => completeTask(db, cards, ts, lease as Lease, outcome),
    isStaleLease: error => error instanceof FakeStaleLease,
  }
}

export interface DrainsOnFakeStore extends Pick<BusLeaseHolders, 'appendEvent'> {
  openDrain: (db: DatabaseSync, ts: string, sha: string, until: string, node: string, from?: string | null) => void
  closeDrain: (db: DatabaseSync, ts: string, sha: string, node: string) => void
}

export function drainsOnFakeStore(rejection: RejectionClass): DrainsOnFakeStore {
  const { appendEvent } = leaseHolderReadsOnFakeStore(rejection)
  const openDrain: DrainsOnFakeStore['openDrain'] = (db, ts, sha, until, node, from = null) => {
    appendEvent(db, { ts, type: LEASES_DRAINING, actor: POLICY, cardId: null, pr: null, head: null, dedupeKey: `${LEASES_DRAINING}:${node}:${sha}:${until}`, payload: { sha, until, node, ...(from === null ? {} : { from }) }, legacy: false })
  }
  return { appendEvent, openDrain, closeDrain: (db, ts, sha, node) => openDrain(db, ts, sha, ts, node) }
}

export function readOnlyPortOnFakeStore(exists: (file: string) => boolean, openReadOnly: BusContract['openReadOnly']): (busPath: string) => BusReadOnlyPort {
  return busPath => (absent, read) => {
    if (!exists(busPath))
      return absent
    const db = openReadOnly(busPath)
    try {
      return read(db)
    }
    finally {
      db.close()
    }
  }
}

const PR_STATUS_SET: EventType = 'pr.status.set'

export function statusBusOnFakeStore(rejection: RejectionClass): StatusBus {
  const storeOf = (db: DatabaseSync): BusFakeStore => new BusFakeStore(db, rejection)
  return {
    events: (db, { pr, ...query }) => storeOf(db).events({ ...query, pr: pr ?? undefined }),
    lastStatusSetOnHead: (db, pr, head) => {
      const last = storeOf(db).events({ types: [PR_STATUS_SET], pr, head }).at(-1)
      return last === undefined ? null : { step: last.data?.step ?? null, state: last.data?.state ?? null }
    },
    appendEvent: (db, event) => storeOf(db).append(event),
    openCursor: (db, kind) => {
      db.prepare(`INSERT INTO ${NODE_CURSORS} (kind, event_id) VALUES (?, ?) ON CONFLICT (kind) DO NOTHING`).run(kind, storeOf(db).lastEventId())
      return Number((db.prepare(`SELECT event_id FROM ${NODE_CURSORS} WHERE kind = ?`).get(kind) as { event_id: number }).event_id)
    },
    moveCursor: (db, kind, eventId) => void db.prepare(`UPDATE ${NODE_CURSORS} SET event_id = ? WHERE kind = ?`).run(eventId, kind),
  }
}

export function supervisorDbOnFakeStore(Database: StoreDatabase, rejection: RejectionClass, stamp: EventsStampOnFakeStore): BusSupervisorDb<FakeStoreProjections> {
  const storeOf = (db: DatabaseSync): BusFakeStore => new BusFakeStore(db, rejection)
  const { openBus, appendEvent, reduce } = busOnFakeStore(Database, rejection)
  return {
    openBus,
    appendEvent,
    reduce,
    openReadOnly: notOnTheFake('a read-only bus'),
    openExisting: notOnTheFake('an existing bus'),
    defaultBusPath: notOnTheFake('the default bus'),
    inTransaction: (db, work) => storeOf(db).within(work),
    openOwnerWait: openOwnerWaitOnFakeStore(rejection),
    ownerAnswerLift: FAKE_OWNER_ANSWER_LIFT,
    lastEventId: db => storeOf(db).lastEventId(),
    lastIdOfEither: (db, types) => storeOf(db).events({ types, legacy: EITHER_JOURNAL }).at(-1)?.id ?? 0,
    lastEventIdUnindexed: notOnTheFake('a check past the indexes'),
    eventRowsUnindexed: notOnTheFake('a check past the indexes'),
    duplicateKeyUnindexed: notOnTheFake('a check past the indexes'),
    watermarkRows: notOnTheFake('the watermarks of a snapshot'),
    eventsCountUnindexed: 'SELECT count(*) AS n FROM events',
    reducedThrough: db => Number(db.prepare('PRAGMA user_version').get()!.user_version),
    wakingEventsNotifier: stamp.wakingEventsNotifier,
    writeEventsStamp: stamp.writeEventsStamp,
    isLocked: error => error instanceof Error && error.message.includes(FAKE_DATABASE_LOCKED),
    lockedText: FAKE_DATABASE_LOCKED,
    reviewProcess: nodeProcess('review'),
  }
}

export interface FakeRunProduct extends Pick<RunBus, 'pollLine'> {
  client: () => TickParts['client']
  compose: (db: DatabaseSync) => DatabaseSync
  deadEndParts: (db: DatabaseSync) => TickParts['deadEnds']
  deriveQueues: (db: DatabaseSync, ts: string) => BusDerived
  netWatchOf: (db: DatabaseSync, gitHub: GitHub, clock: () => Date, name: string) => NetWatchReading
  projections: () => FakeStoreProjections
  sessionBeatsAt: typeof sessionBeatsAt
  stalledRounds: (db: DatabaseSync) => TickParts['stalledRounds']
  windowRequests: (db: DatabaseSync, busPath: string, clock: () => Date, home: string, repo: string, env: NodeJS.ProcessEnv, projections: FakeStoreProjections) => WindowRequestRun
}

export interface RunBusOnFakeStore extends RunBus, FakeRunProduct {
  supervisor: BusSupervisorDb<FakeStoreProjections>
  statusBus: StatusBus
}

export function runBusOnFakeStore(Database: StoreDatabase, rejection: RejectionClass, stamp: EventsStampOnFakeStore, product: FakeRunProduct): RunBusOnFakeStore {
  return {
    ...product,
    supervisor: supervisorDbOnFakeStore(Database, rejection, stamp),
    statusBus: statusBusOnFakeStore(rejection),
    openBeats: product.sessionBeatsAt(leaseHoldersOnFakeStore(Database, rejection).heartbeats),
    dirOf: notOnTheFake('the directory of a bus'),
    answersSignal: notOnTheFake('a signal to a process'),
    ownerWait: notOnTheFake('the wait on a run lock'),
    boardTimer: notOnTheFake('the board thread'),
    boardThread: BOARD_TIMER_PROCESS,
    boardPeriodMs: FAKE_BOARD_PERIOD_MS,
  }
}

export function runLockBusOnFakeStore(Database: StoreDatabase, rejection: RejectionClass, stamp: EventsStampOnFakeStore, product: Pick<RunBus, 'dirOf' | 'answersSignal'> & Pick<FakeRunProduct, 'sessionBeatsAt'>): RunBus {
  const starting = notOnTheFake('a tick while it takes the run lock')
  return {
    ...runBusOnFakeStore(Database, rejection, stamp, { client: starting, compose: starting, deadEndParts: starting, deriveQueues: starting, netWatchOf: starting, pollLine: starting, projections: starting, sessionBeatsAt: product.sessionBeatsAt, stalledRounds: starting, windowRequests: starting }),
    ...product,
    ownerWait: (busPath, ts, text, command) => {
      const db = busOnFakeStore(Database, rejection).openBus(busPath)
      try {
        return ownerWaitOpenedOn(new BusFakeStore(db, rejection), closedWaitsIn(db), ts, POLICY, { need: 'command', question: unprovenHolderQuestion(text), command, lift: FAKE_OWNER_ANSWER_LIFT })
      }
      finally {
        db.close()
      }
    },
  }
}

export function gateRunSpoolPlacesOnFake(worktreeHome: FakeCloseParts['worktreeHome'], spool: string): (env: NodeJS.ProcessEnv, busPath: string, repo: string) => SpoolPlaces {
  const rootsOf = cardTreeRootsOnFake(worktreeHome)
  return (env, busPath, repo) => ({ homes: rootsOf(env, busPath, repo).homes, spool })
}

export interface FakeMeasuresProduct {
  measures: typeof measures
  measureLines: typeof measureLines
  openReadOnly: BusContract['openReadOnly']
}

export const FAKE_MEASURES_USAGE = 'usage: conveyor:measures --from <ts> --to <ts> [--bus <bus.db>] [--json]'

export interface MeasuresOnFakeStore {
  measures: (db: DatabaseSync, window: MeasureWindow) => Measures
  runMeasures: (args: readonly string[], busPath: string, write: (line: string) => void) => number
}

export function measuresOnFakeStore(rejection: RejectionClass, product: FakeMeasuresProduct): MeasuresOnFakeStore {
  const slicesOf = slicesOnFakeStore(rejection)
  const taken = (db: DatabaseSync, window: MeasureWindow): Measures => product.measures({ slices: slicesOf(db) as unknown as MeasureRepository['slices'], restartCut: RESTART_CUT }, window)
  return {
    measures: taken,
    runMeasures: (args, busPath, write) => {
      const named = (flag: string): string | undefined => args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined
      const [from, to] = [named('--from'), named('--to')]
      if (from === undefined || to === undefined) {
        write(FAKE_MEASURES_USAGE)
        return 2
      }
      const db = product.openReadOnly(named('--bus') ?? busPath)
      try {
        const read = taken(db, { from, to })
        const lines = args.includes('--json') ? [JSON.stringify(read)] : product.measureLines(read)
        lines.forEach(write)
        return 0
      }
      finally {
        db.close()
      }
    },
  }
}
