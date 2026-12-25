import type { DatabaseSync } from 'node:sqlite'
import type { BusCandidateRules, BusContract, BusEventDraft } from '../../../core/bus-contract.js'
import type { bodyNotFoldedYet } from '../../../core/card-bodies.js'
import type { ContinuationReads } from '../../../core/card-decisions.js'
import type { CardBusEvent, OwnerWaitRow } from '../../../core/card-reads.js'
import type { EventType } from '../../../core/events.js'
import type { headOf } from '../../../core/pr-readings.js'
import type { AnswerCandidateBus, AnswerPort, AnswerReadPort, answerRepositoryOf } from '../../../core/repositories/answer-repository.js'
import type { SessionBeatBus } from '../../../core/repositories/session-beat-repository.js'
import type { AnswerBus, AnswererBus, HoldingCardTransitions } from '../../../nodes/answer/answer-bus.js'
import type { AnswerParts } from '../../../nodes/answer/answer-candidates.js'
import type { AnswerExecutor, AnswerParts as AnswerExecutorParts } from '../../../nodes/answer/answer-executor.js'
import type { answerSourceOf } from '../../../nodes/answer/answer-source.js'
import type { answerLeaseOrderAmong, AnswerNodeParts, AnswerRun, AnswerStep, answerStepLine, NotMineDenial, StaleHeadDenial } from '../../../nodes/answer/answer-worker.js'
import type { AnswerReadsOf } from '../../../owner/answer-process.js'
import type { LauncherWaits } from '../../../ports/bin-launcher.js'
import type { StalledBus } from '../../../supervisor/stalled-sessions.js'
import type { Lease, LeaseOrder, Queue } from './names.js'
import type { FakeNodeWiring } from './node-base.js'
import type { StoreDatabase } from './queue.js'
import type { MergeExecutorBus } from './readings.js'
import type { DetectionMode, EventData, EventRow, NodeStep, RejectionClass } from './store.js'
import { heartbeatBusOnFakeStore } from './cards.js'
import { slicesOnFakeStore } from './contract.js'
import { openBusWaitOnFakeStore } from './decisions.js'
import { answerCardBodyOf, keyOf, segmentsOfKey } from './keys.js'
import { FakeStaleLease, nodeProcess } from './lease.js'
import { CARD_STOPPED, DOWNGRADE_WAIT_OPEN, FAILURES_TO_STOP, LAUNCH_STOP_WITH_NO_PULL_REQUEST, LEASED, MERGE_REFUSED, POLICY, QUESTION_OWNER, QUEUED, RESTART_CUT, REVIEW_RECORDED, SUPERSEDED } from './names.js'
import { QueueNodeOnFakeStore } from './node-base.js'
import { FAKE_QUEUE_SQL } from './queue-reads.js'
import { busOnFakeStore, taskBusOn, TaskQueueFake } from './queue.js'
import { busWriteOn, CARD_RELEASED, cardBodyIn, childLogOn, closedWaitsIn, FAKE_OWNER_QUESTION_ANSWERED, FAKE_REVIEW_ROUNDS, lastPerCardIn, machineOverloadedLine, MERGED_CARDS_OF_THE_QUERY, OPEN_OWNER_WAIT, openCandidatesOn, ownerWaitOpenedOn, POLICY_DENIED, tasksOf, timeoutUnderLoadOutside } from './readings.js'
import { BusFakeStore, cardTreeOf, EITHER_JOURNAL, OWNER_WAITS_TABLE } from './store.js'

const FAKE_WAIT_ROW = `SELECT id, state, need, card_id, pr FROM ${OWNER_WAITS_TABLE}`

export function answerReadsOnFakeStore(rejection: RejectionClass): AnswerReadsOf {
  return db => ({
    ownerWaitOf: id => (db.prepare(`${FAKE_WAIT_ROW} WHERE id = ?`).get(id) ?? null) as OwnerWaitRow | null,
    openWaitsOfCard: cardId => db.prepare(`${FAKE_WAIT_ROW} WHERE card_id = ? AND state = '${OPEN_OWNER_WAIT}' ORDER BY event_id`).all(cardId) as unknown as OwnerWaitRow[],
    events: query => new BusFakeStore(db, rejection).events(query) as CardBusEvent[],
    optionSaid: (id, option, comment) => ({ line: `answer ${id}: ${option}`, record: { option: Number(option), comment } }),
  })
}

function rowsUnderMergedCards<Row>(db: DatabaseSync, query: string, mergedCards: readonly number[]): Row[] {
  MERGED_CARDS_OF_THE_QUERY.set(db, mergedCards)
  try {
    return db.prepare(query).all() as Row[]
  }
  finally {
    MERGED_CARDS_OF_THE_QUERY.delete(db)
  }
}

export function answerBusOnFakeStore(rejection: RejectionClass, cardsOf: AnswerCandidateBus['cardsOf']): AnswerCandidateBus {
  const storeOf = (db: DatabaseSync): BusFakeStore => new BusFakeStore(db, rejection)
  const { eventsWhere, latestEventIdWhere, anOpenQuestion, cardBodyShaOf, latestTurnOf, aRerunDue, heldByADependency } = FAKE_QUEUE_SQL
  return {
    cardsOf,
    slicesOf: slicesOnFakeStore(rejection) as unknown as AnswerCandidateBus['slicesOf'],
    unmergedDependenciesOf: (db, mergedCards, card) => new TaskQueueFake(storeOf(db), {}).unmergedDependenciesOf(mergedCards, card),
    cardJournal: db => ({ events: query => storeOf(db).events(query), lastPer: (_card, query) => lastPerCardIn(storeOf(db), query) }) as ReturnType<AnswerCandidateBus['cardJournal']>,
    eventsWhere,
    latestEventIdWhere,
    anOpenQuestion,
    cardBodyShaOf,
    cardBodyShaOfCard: (db, cardId) => cardBodyIn(storeOf(db), cardId),
    answerCardBodyOf,
    latestTurnOf,
    dependencyUpdateDueOn: (db, mergedCards, head) => new TaskQueueFake(storeOf(db), {}).dependencyUpdateDueOn(mergedCards, head),
    rowsOf: rowsUnderMergedCards,
    openAnswers: (db, ts, rows, rules) => openCandidatesOn(db, ts, 'answer', rows, rules as unknown as BusCandidateRules) as ReturnType<AnswerCandidateBus['openAnswers']>,
    tasksOfQueue: (db, queue) => tasksOf(storeOf(db), { queue }),
    keyOf,
    aRerunDue,
    heldByADependency,
    launchStopKey: LAUNCH_STOP_WITH_NO_PULL_REQUEST,
    mergeRefused: MERGE_REFUSED,
  }
}

export function continuationReadsOnFakeStore(rejection: RejectionClass, openPrOf: ContinuationReads['openPrOf']): ContinuationReads {
  const storeOf = (db: DatabaseSync): BusFakeStore => new BusFakeStore(db, rejection)
  return {
    events: (db, query) => storeOf(db).events(query),
    taskOf: (db, key) => tasksOf(storeOf(db), {}).find(task => task.task_key === key) ?? null,
    answersOfCard: (db, card) => tasksOf(storeOf(db), { queue: 'answer', card }),
    answers: db => tasksOf(storeOf(db), { queue: 'answer' }),
    openPrOf,
  }
}

const OPEN_PR = 'open'

export interface FakeAnswerParts extends Pick<AnswerParts, 'windowWho'>, Pick<AnswerPort, 'rules'> {
  reads: AnswerReadPort
  repositoryOf: typeof answerRepositoryOf
  cardsOf: (db: DatabaseSync) => ReturnType<AnswerCandidateBus['cardsOf']> & ReturnType<AnswerPort['nobodyHolds']>
  continued: (...planned: [...Parameters<AnswerPort['continuations']>, ContinuationReads]) => ReturnType<AnswerPort['continuations']>
  pullsOfCard: (db: DatabaseSync, card: number) => readonly (NonNullable<ReturnType<ContinuationReads['openPrOf']>> & { state: string | null })[]
}

export function answerPartsOnFakeStore(rejection: RejectionClass, { reads, repositoryOf, cardsOf, rules, continued, pullsOfCard, windowWho }: FakeAnswerParts): AnswerParts {
  const continuationReads = continuationReadsOnFakeStore(rejection, (db, card) => pullsOfCard(db, card).filter(row => row.state === OPEN_PR).at(-1) ?? null)
  const bus = answerBusOnFakeStore(rejection, cardsOf)
  const port: AnswerPort = { ...reads, ...bus, rules, nobodyHolds: cardsOf, continuations: (db, planned, how) => continued(db, planned, how, continuationReads) }
  return {
    bus,
    answers: db => repositoryOf(db, port),
    answered: stop => `(${FAKE_OWNER_QUESTION_ANSWERED}(${stop}.id) = 1)`,
    windowWho,
  }
}
const DECISION_SUFFIX = /:decision-([1-9]\d*)$/
const TREE_CARRIER_QUEUE: Queue = 'answer'

export function answerExecutorBusOnFakeStore(rejection: RejectionClass, contract: MergeExecutorBus, cardsOf: AnswerBus['cardsOf']): Omit<AnswerBus, 'answers'> & StalledBus {
  const storeOf = (db: DatabaseSync): BusFakeStore => new BusFakeStore(db, rejection)
  const tasks = taskBusOn(db => new TaskQueueFake(storeOf(db), {}))
  const lastOfCard = (db: DatabaseSync, type: EventType, card: number, admits: (data: EventData) => boolean = () => true): EventRow | undefined =>
    storeOf(db).events({ types: [type], card }).filter(event => admits(event.data ?? {})).at(-1)
  return {
    ...contract,
    ...tasks as unknown as Pick<AnswerBus, 'assertHeld' | 'completeTask' | 'waitTask' | 'failTask' | 'releaseTask' | 'supersedeLease' | 'cutByRestart' | 'liftHeldAtOpen'>,
    unmergedDependenciesOf: tasks.unmergedDependenciesOf,
    events: (db, query) => storeOf(db).events(query),
    latest: (db, query) => storeOf(db).events({ ...query, newestFirst: true, limit: 1 })[0] ?? null,
    cardsOf,
    decisionOfKey: (key) => {
      const decision = typeof key === 'string' ? DECISION_SUFFIX.exec(key)?.[1] : undefined
      return decision === undefined ? undefined : Number(decision)
    },
    restartCut: RESTART_CUT,
    leased: LEASED,
    heartbeats: { events: (db, query) => storeOf(db).events(query) },
    tasksOfQueue: (db, queue) => tasksOf(storeOf(db), { queue }) as ReturnType<StalledBus['tasksOfQueue']>,
    read: slicesOnFakeStore(rejection) as unknown as StalledBus['read'],
    inTransaction: (db, work) => storeOf(db).within(work),
    openOwnerWait: (db, closedWaits, ts, actor, ask) => ownerWaitOpenedOn(storeOf(db), closedWaits, ts, actor, ask),
    slicesOf: slicesOnFakeStore(rejection) as unknown as AnswerBus['slicesOf'],
    timeoutUnderLoadOutside,
    answerOnAnOldCardBody: (db, { taskKey: key, cardId }) => {
      const keyed = segmentsOfKey('answer', key).cardBody
      const current = answerCardBodyOf({ card_body: cardBodyIn(storeOf(db), cardId) })
      return keyed !== undefined && current !== undefined && keyed !== current
    },
    latestAnswerOf: (db, card) => tasksOf(storeOf(db), { queue: 'answer', card }).sort((a, b) => a.id - b.id).at(-1) as ReturnType<AnswerBus['latestAnswerOf']> | undefined ?? null,
    latestReleaseOf: (db, card) => {
      const released = lastOfCard(db, CARD_RELEASED, card)
      return released === undefined ? null : { id: released.id, request: typeof released.data?.request === 'number' ? released.data.request : null }
    },
    latestWidenStopOf: (db, card) => {
      const stop = lastOfCard(db, CARD_STOPPED, card, ({ reason, widen }) => reason === QUESTION_OWNER && Array.isArray(widen) && widen.length > 0)
      return stop === undefined ? null : { id: stop.id, detail: stop.data?.detail ?? null, widen: (stop.data?.widen as unknown[]).filter((each): each is string => typeof each === 'string') }
    },
    supersededAnswerWithinItsLease: (db, card, ts) => tasksOf(storeOf(db), { queue: 'answer', card, state: SUPERSEDED }).some(({ lease_until: until }) => typeof until === 'string' && until > ts),
    treeCarrierQueue: TREE_CARRIER_QUEUE,
    cardTree: cardTreeOf,
    downgradeWaitOpen: DOWNGRADE_WAIT_OPEN,
    reviewRounds: FAKE_REVIEW_ROUNDS,
    failuresToStop: FAILURES_TO_STOP,
  }
}

type AnswererSide = Pick<AnswererBus, 'open' | 'machineOverloadedLine' | 'childLog'> & { heartbeats: SessionBeatBus }

export function answererBusOnFakeStore<Bus extends AnswerBus>(Database: StoreDatabase, rejection: RejectionClass, bus: Bus): Omit<Bus, keyof AnswererSide> & AnswererSide {
  const { openBus, appendEvent: _appendEvent, ...tasks } = busOnFakeStore(Database, rejection)
  const ChildLog = childLogOn(tasks)
  return {
    ...bus,
    open: openBus,
    machineOverloadedLine,
    childLog: (busPath, identity, env) => new ChildLog(busWriteOn(openBus)(busPath), identity, undefined, env),
    heartbeats: heartbeatBusOnFakeStore(Database, rejection),
  }
}

export interface ExecutorPartsOnTheBus extends Omit<AnswerExecutorParts, 'answers' | 'trees'>, Partial<Pick<AnswerExecutorParts, 'trees'>> {
  db: DatabaseSync
  cards: HoldingCardTransitions
}

export interface AnswerNodePartsOnTheBus extends AnswerNodeParts {
  db: DatabaseSync
}

export interface FakeAnswerNodeWiring extends FakeNodeWiring {
  executor: new (parts: ExecutorPartsOnTheBus) => AnswerExecutor
  cards: HoldingCardTransitions
  contract: BusContract
  notMine: (db: DatabaseSync, cardId: number) => string | null
  headOf: typeof headOf
  bodyNotFoldedYet: typeof bodyNotFoldedYet
  sourceOf: typeof answerSourceOf
  leaseOrder: typeof answerLeaseOrderAmong
  lineOf: typeof answerStepLine
  reasons: { notMine: NotMineDenial['reason'], staleHead: StaleHeadDenial['reason'], verdictNotRecorded: string, amendNotFolded: string }
}

export function queuedAnswerCardsOnFakeStore(db: DatabaseSync): number[] {
  return (db.prepare(`SELECT DISTINCT card_id FROM tasks WHERE queue = 'answer' AND state = ?`).all(QUEUED) as { card_id: number }[]).map(row => row.card_id)
}

export class AnswerNodeOnFakeStore extends QueueNodeOnFakeStore {
  private readonly executor: AnswerExecutor

  constructor(private readonly wiring: FakeAnswerNodeWiring, private readonly answer: AnswerNodePartsOnTheBus) {
    super('answer', wiring, answer)
    const { executor: Executor, cards } = wiring
    this.executor = new Executor({ ...answer, cards })
  }

  protected override leaseOrder(): LeaseOrder {
    return this.wiring.leaseOrder(queuedAnswerCardsOnFakeStore(this.db), this.answer.cardText)
  }

  protected async handle(lease: Lease): Promise<AnswerStep> {
    try {
      return this.withdrawnIfNotMine(lease) ?? this.supersededOnAStaleHead(lease) ?? this.waitingForTheBus(lease) ?? await this.executor.answer(lease as Parameters<AnswerExecutor['answer']>[0])
    }
    catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      console.error(`[${nodeProcess('answer')}] ${this.actor}: the round on ${lease.taskKey} threw, its lease lapses and is expired as a failure; the other slots go on: ${detail}`)
      return { kind: 'faulted', taskKey: lease.taskKey, detail }
    }
  }

  protected override stepLine(step: NodeStep): string | null {
    return step.kind === 'faulted' ? null : this.wiring.lineOf(step as AnswerStep) ?? super.stepLine(step)
  }

  private withdrawnIfNotMine(lease: Lease): AnswerStep | null {
    try {
      this.tasks.assertHeld(lease)
      const detail = this.wiring.notMine(this.db, lease.cardId)
      if (detail === null)
        return null
      const { notMine: reason } = this.wiring.reasons
      const denial: NotMineDenial = { kind: 'technical', reason, detail }
      const next = this.tasks.failTask(this.wiring.supply.cards, this.ts(), lease, { reason, withdraw: true }, this.answer.silentMs, [this.deniedOn(lease, denial)])
      return { kind: 'denied', taskKey: lease.taskKey, denial, next }
    }
    catch (error) {
      if (error instanceof FakeStaleLease)
        return { kind: 'fenced', taskKey: lease.taskKey }
      throw error
    }
  }

  private supersededOnAStaleHead(lease: Lease): AnswerStep | null {
    const head = lease.pr === null || lease.head === null ? null : this.wiring.headOf(this.db, lease.pr)
    if (head === null || head === lease.head)
      return null
    const denial: StaleHeadDenial = { kind: 'technical', reason: this.wiring.reasons.staleHead, detail: `pull request #${lease.pr} moved from ${lease.head} to ${head} before this answer ran; no session runs on the old head and no review round is spent` }
    return { kind: 'denied', taskKey: lease.taskKey, denial, next: this.tasks.supersedeLease(this.wiring.supply.cards, this.ts(), lease, [this.deniedOn(lease, denial)]) }
  }

  private waitingForTheBus(lease: Lease): AnswerStep | null {
    const { amendNotFolded, verdictNotRecorded } = this.wiring.reasons
    const untilTheNextTick = new Date(this.answer.clock().getTime() + this.wiring.supply.cadence.tickMs).toISOString()
    if (this.wiring.bodyNotFoldedYet(this.wiring.contract, this.db, lease.cardId))
      return this.waitOn(lease, amendNotFolded, untilTheNextTick)
    return this.verdictNotRecordedYet(lease) ? this.waitOn(lease, verdictNotRecorded, untilTheNextTick) : null
  }

  private verdictNotRecordedYet(lease: Lease): boolean {
    const source = this.wiring.sourceOf(this.wiring.cards.bus.answers(this.db), lease as Parameters<typeof answerSourceOf>[1])
    const reviews = lease.head === null ? [] : new BusFakeStore(this.db, this.wiring.rejection).events({ types: [REVIEW_RECORDED], card: lease.cardId, head: lease.head, legacy: EITHER_JOURNAL })
    return source?.kind === 'changes' && !reviews.some(review => review.data?.verdict === 'changes')
  }

  private deniedOn(lease: Lease, denial: NotMineDenial | StaleHeadDenial): BusEventDraft {
    return { ts: this.ts(), type: POLICY_DENIED, actor: POLICY, cardId: lease.cardId, pr: lease.pr, head: lease.head, dedupeKey: `${POLICY_DENIED}:${lease.taskKey}:${lease.leaseGen}`, payload: { command: 'answer', ...denial }, legacy: false }
  }
}

export interface FakeAnswerRunWiring {
  node: FakeAnswerNodeWiring
  compose: (db: DatabaseSync) => DatabaseSync
  silentMs: number
  promptsDirOf: (busPath: string) => string
  allowances: (db: DatabaseSync) => NonNullable<AnswerNodeParts['allowances']>
  windowDecision: AnswerNodeParts['windowDecision']
}

export function answerNodeOfOnFakeStore({ node, compose, silentMs, promptsDirOf, allowances, windowDecision }: FakeAnswerRunWiring, env: NodeJS.ProcessEnv): (run: AnswerRun, bus: DatabaseSync, mode: DetectionMode) => AnswerNodeOnFakeStore {
  return ({ busPath, pause: _pause, publishing, ...run }, bus, mode) => {
    const db = compose(bus)
    const waits: LauncherWaits = ask => void openBusWaitOnFakeStore(node.rejection)(db, closedWaitsIn(db), new Date().toISOString(), `worker:answer:${run.session}`, { ...ask, lift: ask.lift })
    return new AnswerNodeOnFakeStore(node, { ...run, publishing: publishing?.(waits), silentMs, db, clock: () => new Date(), mode, env, prompts: promptsDirOf(busPath), allowances: allowances(db), windowDecision })
  }
}
