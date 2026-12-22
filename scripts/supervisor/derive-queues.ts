import type { DatabaseSync } from 'node:sqlite'
import type { BusBoundDecision, BusContract, BusEventsOf, BusEventsWhere, BusInTransaction, BusOpenOwnerWait, BusQueueName, BusReviewInput, BusCandidate as Candidate, BusCandidatePr as CandidatePr, BusCandidateRules as CandidateRules, BusDerived as Derived, BusEventRow as EventRow, BusMayRequeue as MayRequeue, BusQueuedTask as QueuedTask, BusQueueSource as QueueSource, BusRequeueRow as RequeueRow, BusReviewTaskRow as ReviewTaskRow, BusStoredTask as StoredTask, BusQueueRow as TaskRow } from '../core/bus-contract.js'
import type { HoldBus } from '../core/card-hold.js'
import type { CardBus, CardOfStop, CardReads } from '../core/card-reads.js'
import { isBackfill } from '../core/backfill-source.js'
import { EITHER_JOURNAL } from '../core/bus-contract.js'
import { endsSinceTheLastRevive } from '../core/card-automaton.js'
import { withdrawLaunchTasksOfHeldCardsOn } from '../core/card-hold.js'
import { BOARD_ALARM, CARD_ADMITTED, CARD_CLOSED, CARD_STARTED, CARD_STOPPED, CARD_VERIFIED, CARD_WAITING, declaredPart, MERGE_DONE, OWNER_WAIT_OPENED, POLICY_DENIED, PR_CLOSED, PR_OPENED, QUESTION_AGENT, QUESTION_OWNER, REVIEW_ROUNDS_SPENT, ROUND_MUTATIONS_PARKED, TASK_FAILED, TASK_REQUEUED, TASK_WITHDRAWN, WITNESS_DOWNGRADE } from '../core/events.js'
import { ADMIT_COMMAND } from '../core/owner-commands.js'
import { OPEN_WAIT, QUEUE_ACTOR, QUEUED, WITHDRAWN } from '../core/stored-event.js'
import { CARD_TURNS, standingStopOn, windowDecisionOfTheCard } from './card-waits.js'

export type QuestionAnswered = (stop: string) => string

export interface QueueStates {
  leased: string
  completed: string
  stopped: string
  superseded: string
  fault: string
}

export interface QueueBus {
  events: BusEventsOf
  byId: (db: DatabaseSync, id: number) => EventRow | null
  latest: (db: DatabaseSync, query: BusEventsWhere) => EventRow | null
  appendEvent: BusContract['appendEvent']
  inTransaction: BusInTransaction
  openOwnerWait: BusOpenOwnerWait
  allTasks: (db: DatabaseSync) => StoredTask[]
  tasksOfQueue: (db: DatabaseSync, queue: string) => StoredTask[]
  cards: (db: DatabaseSync) => Pick<CardReads, 'openWaitEventsByCard' | 'cardsAmong' | 'waitStatesAmong'>
  reviewTasks: (db: DatabaseSync) => ReviewTaskRow[]
  withTheCardBody: <Row extends { card_id: number }>(db: DatabaseSync, row: Row) => Row & { card_body: string | null }
  openCandidates: (db: DatabaseSync, ts: string, queue: BusQueueName, rows: Candidate[], rules: CandidateRules) => QueuedTask[]
  mergeCandidateRows: (db: DatabaseSync, prs: readonly CandidatePr[], mergedCards: readonly number[]) => Candidate[]
  closeCandidateRows: (db: DatabaseSync, prs: readonly CandidatePr[]) => Candidate[]
  answersOfAnOldCardBody: (db: DatabaseSync) => TaskRow[]
  deriveQueues: (db: DatabaseSync, ts: string, sources: readonly QueueSource[], mayRequeue: MayRequeue) => Derived
  supersedeTask: (db: DatabaseSync, ts: string, task: QueuedTask) => boolean
  withdrawTask: (db: DatabaseSync, ts: string, task: QueuedTask, reason?: string) => boolean
  identityOfRow: (row: TaskRow) => QueuedTask
  keyOf: (task: QueuedTask) => string
  inPrOrder: <Pr extends { pr: number }>(prs: readonly Pr[]) => Pr[]
  onTheHead: (task: { pr: number | null, head: string | null }, pr: { pr: number, head: string | null }) => boolean
  reviewInputOf: (prBody: string | null, cardBody: unknown) => BusReviewInput | undefined
  supersededByTheHeadOrTheCardDecision: <Row extends { head_moved: unknown }>(rows: readonly Row[], decisions: readonly BusBoundDecision[], identityOf: (row: Row) => { queue: BusQueueName, cardId: number, decision?: number }) => Row[]
  states: QueueStates
  liveStates: readonly string[]
  underAPrBody: string
  failuresToStop: number
  downgradeWaitOpen: string
  launchStopKey: string
}

export interface QueueRules extends CandidateRules {
  queues: QueueBus
}

export const LIFTED_ADMISSION = 'lifted'
export const RECUT_GRACE_MS = 10 * 60 * 1000
const NO_CARD_TREE = 'no_card_tree'
const LEGACY_START = 'path'
const OPEN = 'open'
const CLOSED = 'closed'
const MERGED = 'merged'
const ENDED_CARD_STATES = new Set([CLOSED, 'dropped'])
const KEYED_ON_THE_HEAD = new Set(['merge', 'update'])
const STILL_NEEDED_AFTER_A_MERGE = new Set(['merge', 'close', 'witness'])
const JSON_TRUE: readonly unknown[] = [1, true]

function unfinished(bus: QueueBus): Set<string> {
  return new Set([QUEUED, bus.states.leased, bus.states.stopped])
}

function live(bus: QueueBus): Set<string> {
  return new Set([QUEUED, bus.states.leased])
}

interface ReviewRow extends TaskRow {
  body_sha: string
  card_body: unknown
}

type SupersededReviewRow = ReviewRow & RequeueRow

type ReviewedPr = Pick<CandidatePr, 'pr' | 'head' | 'state' | 'ci' | 'verdict_on_head' | 'body_sha'>

export type SkipsReview = (db: DatabaseSync, row: Candidate) => boolean

export interface ReviewRules extends QueueRules {
  fastLane?: SkipsReview
}

const REVIEWS_EVERY_ROW: SkipsReview = () => false

function inTheFastLane(db: DatabaseSync, pr: CandidatePr, fastLane: SkipsReview): boolean {
  return pr.verdict_on_head !== 'changes' && fastLane(db, { pr: pr.pr, card_id: pr.card_id!, head: pr.head })
}

function reviewCandidateRows(bus: QueueBus, db: DatabaseSync, prs: readonly CandidatePr[], fastLane: SkipsReview): Candidate[] {
  const reviews = bus.reviewTasks(db)
  return bus.inPrOrder(prs).flatMap((pr) => {
    const onIt = reviews.filter(task => bus.onTheHead(task, pr))
    const reviewedUnderAnInput = pr.body_sha !== null && onIt.some(task => task.task_key.includes(bus.underAPrBody))
    const due = pr.verdict_on_head === null || ((pr.verdict_on_head === 'changes' || pr.verdict_on_head === 'pass') && reviewedUnderAnInput)
    const plainReview = onIt.some(task => task.state !== bus.states.superseded && !task.task_key.includes(bus.underAPrBody))
    return pr.state === 'open' && pr.ci === 'green' && pr.card_id !== null && pr.head !== null && due && !plainReview && !inTheFastLane(db, pr, fastLane) ? [bus.withTheCardBody(db, { pr: pr.pr, card_id: pr.card_id, head: pr.head, body_sha: pr.body_sha })] : []
  })
}

function reviewsOnTheHeadUnderABody(bus: QueueBus, db: DatabaseSync, prs: readonly ReviewedPr[], admits: (task: ReviewTaskRow, pr: ReviewedPr) => boolean): (ReviewRow & { event_id: number })[] {
  const known = new Map(prs.map(pr => [pr.pr, pr]))
  return bus.reviewTasks(db).flatMap((task) => {
    const pr = task.pr === null ? undefined : known.get(task.pr)
    if (pr === undefined || pr.body_sha === null || !bus.onTheHead(task, pr) || !task.task_key.includes(bus.underAPrBody) || !admits(task, pr))
      return []
    return [bus.withTheCardBody(db, { task_key: task.task_key, queue: task.queue, card_id: task.card_id, pr: task.pr, head: task.head, event_id: task.event_id, body_sha: pr.body_sha })]
  })
}

function supersededReviewsOnTheCurrentHead(bus: QueueBus, db: DatabaseSync, prs: readonly ReviewedPr[]): SupersededReviewRow[] {
  const liveReviews = new Set(bus.reviewTasks(db).filter(task => bus.liveStates.includes(task.state)).map(task => task.pr))
  const due = (task: ReviewTaskRow, pr: ReviewedPr): boolean => task.state === bus.states.superseded && pr.state === 'open' && pr.ci === 'green' && (pr.verdict_on_head === null || pr.verdict_on_head === 'changes') && !liveReviews.has(task.pr)
  return reviewsOnTheHeadUnderABody(bus, db, prs, due).map(({ event_id, ...row }) => ({ ...row, failure: Number(event_id) }))
}

function liveReviewsUnderABody(bus: QueueBus, db: DatabaseSync, prs: readonly ReviewedPr[]): ReviewRow[] {
  return reviewsOnTheHeadUnderABody(bus, db, prs, task => bus.liveStates.includes(task.state)).map(({ event_id: _event, ...row }) => row)
}

export function reviewCandidates(db: DatabaseSync, ts: string, rules: ReviewRules): QueuedTask[] {
  const bus = rules.queues
  const reviewed = rules.reviewedUnderTheCardDecision(db, ts)
  const prs = rules.prs(db)
  return [...bus.openCandidates(db, ts, 'review', reviewCandidateRows(bus, db, prs, rules.fastLane ?? REVIEWS_EVERY_ROW), rules), ...bus.openCandidates(db, ts, 'review', bus.mergeCandidateRows(db, prs, rules.mergedCards(db)).filter(row => !reviewed(row)), rules)]
}

export function closeCandidates(db: DatabaseSync, ts: string, rules: QueueRules): QueuedTask[] {
  return rules.queues.openCandidates(db, ts, 'close', rules.queues.closeCandidateRows(db, rules.prs(db)), rules)
}

function underCurrentInput(bus: QueueBus, row: ReviewRow): boolean {
  const current: QueuedTask = { queue: 'review', cardId: row.card_id, pr: row.pr ?? undefined, head: row.head ?? undefined, input: bus.reviewInputOf(row.body_sha, row.card_body) }
  return current.input === undefined || bus.keyOf(current) === row.task_key
}

export function reviewsOfAnOldInput(bus: QueueBus, db: DatabaseSync, prs: readonly ReviewedPr[]): TaskRow[] {
  return liveReviewsUnderABody(bus, db, prs).filter(row => !underCurrentInput(bus, row))
}

export function reviewKeysOfAnOldInput(bus: QueueBus, db: DatabaseSync, prs: readonly ReviewedPr[]): string[] {
  return reviewsOfAnOldInput(bus, db, prs).map(row => row.task_key)
}

export function reviewsOfTheCurrentInputAgain(bus: QueueBus, db: DatabaseSync, prs: readonly ReviewedPr[]): RequeueRow[] {
  return supersededReviewsOnTheCurrentHead(bus, db, prs).filter(row => underCurrentInput(bus, row))
}

export function reviewKeysOfTheCurrentInputAgain(bus: QueueBus, db: DatabaseSync, prs: readonly ReviewedPr[]): string[] {
  return reviewsOfTheCurrentInputAgain(bus, db, prs).map(row => row.task_key)
}

export interface QueuePr {
  pr: number
  card_id: number | null
  head: string | null
  state: string | null
  ci: string | null
  verdict_on_head: string | null
  body_sha: string | null
}

export interface QueuePrs {
  all: (db: DatabaseSync) => QueuePr[]
  ofPr: (db: DatabaseSync, pr: number) => QueuePr | null
  mainsSinceLastMechanics: (db: DatabaseSync) => { mechanics: string, shas: ReadonlySet<string> } | null
}

export interface QueuePass {
  queues: QueueBus
  prs: QueuePrs
  sources: readonly QueueSource[]
  mayRequeue: MayRequeue
  decisionsAt: (db: DatabaseSync, ts: string) => readonly BusBoundDecision[]
  held: <T>(db: DatabaseSync, ts: string, work: () => T) => T
  cardBus: CardBusOf
}

export type DeriveBus = HoldBus & Pick<CardBus, 'standingStopOf'>

export type CardBusOf = (db: DatabaseSync) => DeriveBus

interface Readings {
  bus: QueueBus
  tasks: StoredTask[]
  prs: Map<number, QueuePr>
  reads: QueuePrs
}

function readingsOf(bus: QueueBus, db: DatabaseSync, prs: QueuePrs): Readings {
  return { bus, tasks: bus.allTasks(db), prs: new Map(prs.all(db).map(pr => [pr.pr, pr])), reads: prs }
}

function prOf(readings: Readings, task: { pr: number | null }): QueuePr | undefined {
  return task.pr === null ? undefined : readings.prs.get(task.pr)
}

function onTheHead(pr: QueuePr | undefined, task: StoredTask): boolean {
  return pr !== undefined && pr.head !== null && pr.head === task.head
}

function onTheOpenHead(pr: QueuePr | undefined, task: StoredTask): boolean {
  return pr?.state === OPEN && onTheHead(pr, task)
}

function rowOfTask(task: StoredTask): TaskRow {
  return { task_key: task.task_key, queue: task.queue as TaskRow['queue'], card_id: task.card_id, pr: task.pr, head: task.head }
}

function byTaskKey<Row extends TaskRow>(rows: Row[]): Row[] {
  return rows.sort((a, b) => a.task_key < b.task_key ? -1 : a.task_key > b.task_key ? 1 : 0)
}

function sqlValue(value: unknown): unknown {
  if (value === undefined)
    return null
  if (typeof value === 'boolean')
    return value ? 1 : 0
  return typeof value === 'object' && value !== null ? JSON.stringify(value) : value
}

function jsonEachValues(value: unknown): unknown[] {
  if (value === undefined)
    return []
  if (Array.isArray(value))
    return value
  return typeof value === 'object' && value !== null ? Object.values(value) : [value]
}

const CHAINS = 'SELECT card_id, sha, state FROM chains ORDER BY dir'

interface RestartTarget {
  card_id: number
  head: string
}

function restartTargets(bus: QueueBus, db: DatabaseSync, prs: QueuePrs): RestartTarget[] {
  const mains = prs.mainsSinceLastMechanics(db)
  return (db.prepare(CHAINS).all() as { card_id: number, sha: string, state: string }[]).flatMap((chain) => {
    const mechanics = mains !== null && !mains.shas.has(chain.sha) ? mains.mechanics : null
    return chain.state !== 'stopped' && (mechanics !== null || chain.state === bus.states.fault) ? [{ card_id: Number(chain.card_id), head: mechanics ?? String(chain.sha) }] : []
  })
}

type OldHeadRow = TaskRow & { head_moved: number }

function tasksOfAnOldHead(db: DatabaseSync, readings: Readings): OldHeadRow[] {
  const { bus } = readings
  const rows = new Map<string, OldHeadRow>()
  const add = (row: OldHeadRow): void => {
    rows.set(JSON.stringify(row), row)
  }
  for (const task of readings.tasks) {
    const pr = prOf(readings, task)
    if (pr === undefined || !unfinished(bus).has(task.state) || task.head === null || (task.queue === 'answer' && task.state === bus.states.leased))
      continue
    const moved = pr.head !== null && task.head !== pr.head
    if (moved || KEYED_ON_THE_HEAD.has(task.queue))
      add({ ...rowOfTask(task), head_moved: moved ? 1 : 0 })
  }
  const restarts = readings.tasks.filter(task => task.queue === 'restart' && live(bus).has(task.state))
  const targets = restarts.length === 0 ? [] : restartTargets(bus, db, readings.reads)
  for (const task of restarts) {
    const heads = targets.filter(target => target.card_id === task.card_id).map(target => target.head)
    if (heads.length === 0 || (task.head !== null && !heads.includes(task.head)))
      add({ ...rowOfTask(task), head_moved: 1 })
  }
  return byTaskKey([...rows.values()])
}

function mergesOfAnOldBody(readings: Readings): TaskRow[] {
  return byTaskKey(readings.tasks.filter((task) => {
    const bodySha = prOf(readings, task)?.body_sha ?? null
    return task.queue === 'merge' && live(readings.bus).has(task.state) && onTheHead(prOf(readings, task), task) && bodySha !== null
      && !`${task.task_key}:`.includes(`:pr-body-${bodySha}:`)
  }).map(rowOfTask))
}

function closeDenialsOnAWitness(bus: QueueBus, db: DatabaseSync): EventRow[] {
  return bus.events(db, { types: [POLICY_DENIED] }).filter(denied => denied.data?.reason === 'witness' && denied.data.command === 'close')
}

function deniedOnThisWitness(denials: readonly EventRow[], task: StoredTask): boolean {
  return denials.some((denied) => {
    const base = denied.data?.base
    return denied.card_id === task.card_id && task.head !== null && denied.head === task.head && base !== undefined && base !== null
      && task.task_key.includes(`:base-${String(base)}`)
  })
}

export const LAUNCH_OF_A_MERGED_CARD = 'the pull request of the card is merged, so its work is on main and is not launched again'

function launchesOfAMergedCard(readings: Readings): TaskRow[] {
  const merged = new Set([...readings.prs.values()].flatMap(pr => pr.state === MERGED && pr.card_id !== null ? [pr.card_id] : []))
  return byTaskKey(readings.tasks.filter(task => task.queue === 'launch' && unfinished(readings.bus).has(task.state) && merged.has(task.card_id)).map(rowOfTask))
}

function tasksOfAClosedPullRequest(db: DatabaseSync, readings: Readings, ts: string): TaskRow[] {
  const { bus } = readings
  const ofClosedPrs = readings.tasks.filter(task => unfinished(bus).has(task.state) && [CLOSED, MERGED].includes(prOf(readings, task)?.state ?? ''))
  if (ofClosedPrs.length === 0)
    return []
  const closedCards = new Set(endsSinceTheLastRevive(bus.events(db, { types: [CARD_CLOSED], legacy: EITHER_JOURNAL }), bus.events(db, { types: [CARD_ADMITTED] })).map(closed => closed.card_id))
  const denials = closeDenialsOnAWitness(bus, db)
  const stillNeeded = (task: StoredTask): boolean =>
    (STILL_NEEDED_AFTER_A_MERGE.has(task.queue) && task.state === bus.states.leased && (task.lease_until === null || task.lease_until >= ts))
    || (!closedCards.has(task.card_id) && (task.queue === 'close' || (task.queue === 'witness' && deniedOnThisWitness(denials, task))))
  return byTaskKey(ofClosedPrs.filter(task => prOf(readings, task)?.state === CLOSED || !stillNeeded(task)).map(rowOfTask))
}

function supersededMergesAndUpdatesOnTheCurrentHead(readings: Readings): RequeueRow[] {
  const { bus } = readings
  const liveKeys = new Set(readings.tasks.filter(task => live(bus).has(task.state) && task.pr !== null).map(task => `${task.queue}:${task.pr}`))
  return byTaskKey(readings.tasks.filter(task => KEYED_ON_THE_HEAD.has(task.queue) && task.state === bus.states.superseded && onTheOpenHead(prOf(readings, task), task)
    && !liveKeys.has(`${task.queue}:${task.pr}`)).map(task => ({ ...rowOfTask(task), failure: task.event_id })))
}

const CAUSE_GONE_ON: Record<string, (gone: EventRow) => boolean> = {
  no_verification: gone => gone.type === CARD_VERIFIED && !gone.legacy,
  no_merge_commit: gone => gone.type === MERGE_DONE || (gone.type === PR_CLOSED && JSON_TRUE.includes(gone.data?.merged)),
}

function alarmsWhoseCauseIsGone(db: DatabaseSync, readings: Readings): RequeueRow[] {
  const { bus } = readings
  const stopped = readings.tasks.filter(task => task.state === bus.states.stopped)
  if (stopped.length === 0)
    return []
  const alarmed = new Set(bus.events(db, { types: [BOARD_ALARM], legacy: EITHER_JOURNAL }).map(alarm => alarm.data?.task_key))
  return byTaskKey(stopped.flatMap((task): RequeueRow[] => {
    const pr = prOf(readings, task)
    if (!alarmed.has(task.task_key) || (task.pr !== null && (pr?.state === CLOSED || !onTheHead(pr, task))))
      return []
    const stop = bus.byId(db, task.event_id)
    const cause = stop?.data?.reason
    const gone = typeof cause === 'string' && Object.hasOwn(CAUSE_GONE_ON, cause) ? CAUSE_GONE_ON[cause]! : undefined
    if (stop === null || gone === undefined)
      return []
    const attempts = bus.events(db, { types: [TASK_REQUEUED], task: task.task_key, legacy: EITHER_JOURNAL }).filter(again => again.data?.cause === cause).length
    const after = bus.events(db, { card: task.card_id, since: stop.id, legacy: EITHER_JOURNAL }).filter(event => event.pr === task.pr && gone(event))
    return attempts < bus.failuresToStop && after.length > 0 ? [{ ...rowOfTask(task), failure: after[0]!.id, cause: cause as string }] : []
  }))
}

function cardTreeCanBeBroughtUp(db: DatabaseSync, readings: Readings, cardId: number): boolean {
  if ([...readings.prs.values()].some(pr => pr.card_id === cardId && pr.state === OPEN))
    return true
  return readings.bus.events(db, { card: cardId, types: [CARD_STARTED, LEGACY_START], legacy: EITHER_JOURNAL }).some(start =>
    ((start.type === CARD_STARTED && !start.legacy) || (start.type === LEGACY_START && start.legacy))
    && typeof start.data?.worktree === 'string' && typeof start.data.branch === 'string')
}

function stoppedOnNoCardTree(bus: QueueBus, db: DatabaseSync, prs: QueuePrs): RequeueRow[] {
  const readings = readingsOf(bus, db, prs)
  return byTaskKey(readings.tasks.filter(task => task.queue === 'answer' && task.state === bus.states.stopped && (task.pr === null || onTheOpenHead(prOf(readings, task), task)))
    .filter(task => bus.byId(db, task.event_id)?.data?.reason === NO_CARD_TREE && cardTreeCanBeBroughtUp(db, readings, task.card_id))
    .map(task => ({ ...rowOfTask(task), failure: task.event_id })))
}

interface StoppedAnswerRow extends RequeueRow {
  failures: number
}

function answeredAt(db: DatabaseSync, answered: QuestionAnswered): (stop: number) => boolean {
  const query = db.prepare(`SELECT ${answered('stop')} AS answered FROM (SELECT ? AS id) AS stop`)
  return stop => (query.get(stop) as { answered: number | null }).answered === 1
}

function answersWhoseStopNoLongerHold(bus: QueueBus, db: DatabaseSync, prs: QueuePrs, answered: QuestionAnswered, cards: DeriveBus): StoppedAnswerRow[] {
  const readings = readingsOf(bus, db, prs)
  const isAnswered = answeredAt(db, answered)
  return byTaskKey(readings.tasks.flatMap((task): StoppedAnswerRow[] => {
    if (task.queue !== 'answer' || task.state !== bus.states.completed || task.task_key.toLowerCase().includes(':stop-') || !onTheOpenHead(prOf(readings, task), task))
      return []
    return bus.events(db, { keys: [`${CARD_STOPPED}:${task.task_key}:${task.lease_gen}`], legacy: EITHER_JOURNAL }).flatMap((stop): StoppedAnswerRow[] => {
      const reason = stop.data?.reason
      const holds = reason === bus.states.fault || (reason === QUESTION_OWNER && isAnswered(stop.id))
      return holds && standingStopOn(cards, task.card_id)?.id === stop.id ? [{ ...rowOfTask(task), failures: task.failures, failure: stop.id, fault: reason === bus.states.fault }] : []
    })
  }))
}

function cardsUnderADowngradeWait(bus: QueueBus, db: DatabaseSync): Set<number> {
  const waits = bus.cards(db).openWaitEventsByCard()
  const asked = new Set(bus.events(db, { ids: [...waits.values()].flat(), types: [CARD_WAITING], legacy: EITHER_JOURNAL })
    .filter(wait => wait.data?.reason === WITNESS_DOWNGRADE)
    .map(wait => wait.id))
  return new Set([...waits].filter(([, opened]) => opened.some(id => asked.has(id))).map(([card]) => card))
}

function queuedAnswersUnderADowngradeWait(bus: QueueBus, db: DatabaseSync): TaskRow[] {
  const queued = bus.tasksOfQueue(db, 'answer').filter(task => task.state === QUEUED)
  const waiting = queued.length === 0 ? new Set<number>() : cardsUnderADowngradeWait(bus, db)
  return byTaskKey(queued.filter(task => waiting.has(task.card_id)).map(rowOfTask))
}

function answersParkedOnADowngradeWaitNowClosed(bus: QueueBus, db: DatabaseSync, prs: QueuePrs): RequeueRow[] {
  const readings = readingsOf(bus, db, prs)
  const parked = readings.tasks.filter(task => task.queue === 'answer' && task.state === WITHDRAWN && (task.pr === null || onTheOpenHead(prOf(readings, task), task)))
    .filter((task) => {
      const event = bus.byId(db, task.event_id)
      return event !== null && [TASK_FAILED, TASK_WITHDRAWN].includes(event.type) && event.data?.reason === bus.downgradeWaitOpen
    })
  const waiting = parked.length === 0 ? new Set<number>() : cardsUnderADowngradeWait(bus, db)
  return byTaskKey(parked.filter(task => !waiting.has(task.card_id)).map(task => ({ ...rowOfTask(task), failure: task.event_id })))
}

interface QuestionStop {
  stop: EventRow
  card: number
  cardRow: CardOfStop | undefined
}

function latestQuestionStops(bus: QueueBus, db: DatabaseSync, prs: QueuePrs, cards: DeriveBus): QuestionStop[] {
  const latestOfCard = new Map<number, EventRow>()
  for (const stop of bus.events(db, { types: [CARD_STOPPED] })) {
    if (stop.card_id !== null && stop.data?.reason === QUESTION_AGENT)
      latestOfCard.set(stop.card_id, stop)
  }
  const standing = [...latestOfCard].filter(([card, stop]) => standingStopOn(cards, card)?.id === stop.id).sort(([a], [b]) => a - b)
  const cardRows = bus.cards(db).cardsAmong(standing.map(([card]) => card))
  return standing.flatMap(([card, stop]) => {
    const cardRow = cardRows.get(card)
    const pr = stop.pr ?? cardRow?.pr ?? null
    const state = pr === null ? undefined : prs.ofPr(db, pr)?.state
    return state === undefined || state === OPEN ? [{ stop, card, cardRow }] : []
  })
}

function widenOf(stop: EventRow): string[] {
  return jsonEachValues(stop.data?.widen).filter((widen): widen is string => typeof widen === 'string' && widen !== '')
}

function asksToWidenTheTouches(stop: EventRow): boolean {
  return widenOf(stop).length > 0
}

function admittedAfterTheStop(bus: QueueBus, db: DatabaseSync, question: QuestionStop): boolean {
  return bus.events(db, { card: question.card, types: [CARD_ADMITTED], since: question.stop.id, limit: 1 }).length > 0
}

function askedTheSameQuestionJustBefore(bus: QueueBus, db: DatabaseSync, question: QuestionStop): boolean {
  const before = bus.latest(db, { card: question.card, types: CARD_TURNS, before: question.stop.id })
  return before?.type === CARD_STOPPED && before.data?.reason === QUESTION_AGENT
    && JSON.stringify(sqlValue(before.data.detail)) === JSON.stringify(sqlValue(question.stop.data?.detail))
}

function aQuestionOfTheStopStillOpen(bus: QueueBus, db: DatabaseSync, question: QuestionStop): boolean {
  const opened = bus.events(db, { card: question.card, types: [OWNER_WAIT_OPENED], since: question.stop.id })
  const ids = opened.map(wait => wait.data?.id).filter(id => id !== undefined && id !== null).map(String)
  const states = bus.cards(db).waitStatesAmong(ids)
  return opened.some((wait) => {
    const id = wait.data?.id
    const state = id === undefined || id === null ? undefined : states.get(String(id))
    return state === undefined || state === OPEN_WAIT
  })
}

function latestAdmission(bus: QueueBus, db: DatabaseSync, cardId: number): EventRow | undefined {
  return bus.events(db, { card: cardId, types: [CARD_ADMITTED], newestFirst: true }).find(admitted => admitted.data === null || !isBackfill(admitted.data))
}

function launchStopsLifted(bus: QueueBus, db: DatabaseSync, prs: QueuePrs, cards: DeriveBus): { card_id: number, stop: number, admission: string | null }[] {
  return latestQuestionStops(bus, db, prs, cards).filter(question =>
    question.stop.pr === null && question.stop.dedupe_key.startsWith(bus.launchStopKey)
    && !asksToWidenTheTouches(question.stop) && !admittedAfterTheStop(bus, db, question) && !aQuestionOfTheStopStillOpen(bus, db, question)
    && !ENDED_CARD_STATES.has(question.cardRow?.state ?? ''),
  ).map(question => ({ card_id: question.card, stop: question.stop.id, admission: latestAdmission(bus, db, question.card)?.payload ?? null }))
}

interface WindowQuestionRow {
  card_id: number
  pr: number | null
  widen: number
  paths: string[]
  detail: unknown
  lane: unknown
}

function questionsWithNoWindowWaitYet(bus: QueueBus, db: DatabaseSync, prs: QueuePrs, cards: DeriveBus): WindowQuestionRow[] {
  return latestQuestionStops(bus, db, prs, cards).filter((question) => {
    const amendsFirst = (asksToWidenTheTouches(question.stop) || askedTheSameQuestionJustBefore(bus, db, question)) && !admittedAfterTheStop(bus, db, question)
    return amendsFirst && bus.events(db, { card: question.card, types: [OWNER_WAIT_OPENED], since: question.stop.id, legacy: EITHER_JOURNAL, limit: 1 }).length === 0
  }).map(question => ({
    card_id: question.card,
    pr: question.stop.pr ?? question.cardRow?.pr ?? null,
    widen: asksToWidenTheTouches(question.stop) ? 1 : 0,
    paths: widenOf(question.stop),
    detail: sqlValue(question.stop.data?.detail),
    lane: sqlValue(bus.latest(db, { card: question.card, types: [CARD_ADMITTED] })?.data?.lane),
  }))
}

function roundLimitsWithNoOutcome(bus: QueueBus, db: DatabaseSync, prs: QueuePrs, settled: string): { card_id: number | null, pr: number }[] {
  const spent = bus.events(db, { types: [REVIEW_ROUNDS_SPENT] }).filter(event => event.ts <= settled && event.pr !== null && prs.ofPr(db, event.pr)?.state === OPEN)
  if (spent.length === 0)
    return []
  const recut = new Set(bus.events(db, { types: [PR_OPENED], mentions: 'recut_of', legacy: EITHER_JOURNAL }).map(opened => opened.data?.recut_of))
  return spent.filter((event) => {
    const pr = event.pr!
    return !recut.has(pr)
      && bus.events(db, { pr, types: [OWNER_WAIT_OPENED], since: event.id, legacy: EITHER_JOURNAL, limit: 1 }).length === 0
      && bus.events(db, { pr, types: [ROUND_MUTATIONS_PARKED], limit: 1 }).length === 0
  }).map(event => ({ card_id: event.card_id, pr: event.pr! })).sort((a, b) => a.pr - b.pr)
}

export function admitCommandOf(cardId: number, lane: unknown): string {
  return `${ADMIT_COMMAND} <parking>${typeof lane === 'string' && lane !== '' ? `/${lane}` : ''}/${cardId}.md`
}

function windowWaitText(row: WindowQuestionRow): string {
  const question = typeof row.detail === 'string' && row.detail !== '' ? row.detail : 'no detail'
  const why = row.widen === 1 ? 'asks to widen its touches' : 'asked the same question twice in a row'
  return `card #${row.card_id} ${why}: ${question}; the window amends the card, and the answer goes on after its card.admitted`
}

export function lostRecutWaitText(cardId: number, pr: number): string {
  return `card #${cardId}: PR #${pr} reached the review round limit (D-104), and the bus holds neither its re-cut nor an owner wait for it; check whether it was re-cut before deciding it`
}

function openLostRecutWaits(bus: QueueBus, db: DatabaseSync, ts: string, prs: QueuePrs): void {
  const settled = new Date(Date.parse(ts) - RECUT_GRACE_MS).toISOString()
  for (const row of roundLimitsWithNoOutcome(bus, db, prs, settled))
    bus.inTransaction(db, () => bus.openOwnerWait(db, ts, QUEUE_ACTOR, { need: 'decision', text: lostRecutWaitText(row.card_id as number, row.pr), card: row.card_id as number, pr: row.pr, lift: { on: ['decision', 'amend', 'pr-merged'] } }))
}

function decisionOfTheRow(row: WindowQuestionRow): { decision?: string } {
  const decision = row.widen === 1 ? windowDecisionOfTheCard({ kind: 'widen', paths: row.paths }) : null
  return decision === null ? {} : { decision }
}

function openWindowWaits(bus: QueueBus, db: DatabaseSync, ts: string, prs: QueuePrs, cards: DeriveBus): void {
  for (const row of questionsWithNoWindowWaitYet(bus, db, prs, cards))
    bus.inTransaction(db, () => bus.openOwnerWait(db, ts, QUEUE_ACTOR, { need: 'command', text: windowWaitText(row), command: admitCommandOf(row.card_id, row.lane), card: row.card_id, ...(row.pr === null ? {} : { pr: row.pr }), ...decisionOfTheRow(row), lift: { on: ['amend', 'decision'] } }))
}

function readmitLiftedLaunchStops(bus: QueueBus, db: DatabaseSync, ts: string, prs: QueuePrs, cards: DeriveBus): void {
  for (const row of launchStopsLifted(bus, db, prs, cards)) {
    if (row.admission === null)
      continue
    const admission = `${LIFTED_ADMISSION}:${row.stop}`
    const payload = { ...declaredPart(CARD_ADMITTED, JSON.parse(row.admission) as object), admission }
    bus.inTransaction(db, () => bus.appendEvent(db, { ts, type: CARD_ADMITTED, actor: QUEUE_ACTOR, cardId: row.card_id, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${admission}`, payload, legacy: false }))
  }
}

function alarmed(bus: QueueBus, db: DatabaseSync, ts: string, row: StoppedAnswerRow): void {
  const failures = row.failures + 1
  const detail = `${failures} failures in a row on ${row.task_key}, the last a ${bus.states.fault} stop`
  bus.appendEvent(db, { ts, type: BOARD_ALARM, actor: QUEUE_ACTOR, cardId: row.card_id, pr: row.pr, head: row.head, dedupeKey: `${BOARD_ALARM}:${row.task_key}`, payload: { task_key: row.task_key, reason: bus.states.fault, failures, detail }, legacy: false })
}

export function noCardTreeSource(bus: QueueBus, prs: QueuePrs): QueueSource {
  return { queue: 'answer', requeue: db => stoppedOnNoCardTree(bus, db, prs) }
}

export function downgradeParkedSource(bus: QueueBus, prs: QueuePrs): QueueSource {
  return { queue: 'answer', requeue: db => answersParkedOnADowngradeWaitNowClosed(bus, db, prs) }
}

export function dueAgainSource(bus: QueueBus, prs: QueuePrs, candidates: (db: DatabaseSync, ts: string) => QueuedTask[]): QueueSource {
  return {
    requeue: (db, ts) => {
      const due = new Set(candidates(db, ts).map(bus.keyOf))
      return [...reviewsOfTheCurrentInputAgain(bus, db, prs.all(db)), ...supersededMergesAndUpdatesOnTheCurrentHead(readingsOf(bus, db, prs)).filter(row => due.has(row.task_key))]
    },
  }
}

export function causeGoneSource(bus: QueueBus, prs: QueuePrs, reopened: (db: DatabaseSync, ts: string) => RequeueRow[]): QueueSource {
  return { requeue: (db, ts) => [...alarmsWhoseCauseIsGone(db, readingsOf(bus, db, prs)), ...reopened(db, ts)] }
}

export function stopNoLongerHoldsSource(bus: QueueBus, prs: QueuePrs, answered: QuestionAnswered, cardBus: CardBusOf): QueueSource {
  return {
    queue: 'answer',
    requeue: (db, ts) => answersWhoseStopNoLongerHold(bus, db, prs, answered, cardBus(db)).flatMap((row): RequeueRow[] => {
      if (row.fault === true && row.failures + 1 >= bus.failuresToStop) {
        alarmed(bus, db, ts, row)
        return []
      }
      return [row]
    }),
  }
}

export function settleSource(bus: QueueBus, prs: QueuePrs, cardBus: CardBusOf): QueueSource {
  return {
    settle: (db, ts) => {
      for (const row of queuedAnswersUnderADowngradeWait(bus, db))
        bus.withdrawTask(db, ts, bus.identityOfRow(row), bus.downgradeWaitOpen)
      const cards = cardBus(db)
      openWindowWaits(bus, db, ts, prs, cards)
      readmitLiftedLaunchStops(bus, db, ts, prs, cards)
      openLostRecutWaits(bus, db, ts, prs)
    },
  }
}

export function restartSource(prs: QueuePrs, rules: QueueRules): QueueSource {
  const bus = rules.queues
  return { queue: 'restart', enqueue: (db, ts) => bus.openCandidates(db, ts, 'restart', restartTargets(bus, db, prs).map(target => ({ pr: null, card_id: target.card_id, head: target.head })), rules) }
}

function supersededAndWithdrawn(db: DatabaseSync, ts: string, pass: QueuePass): string[] {
  const bus = pass.queues
  const superseded: string[] = []
  for (const row of bus.supersededByTheHeadOrTheCardDecision(tasksOfAnOldHead(db, readingsOf(bus, db, pass.prs)), pass.decisionsAt(db, ts), bus.identityOfRow)) {
    if (bus.supersedeTask(db, ts, bus.identityOfRow(row)))
      superseded.push(row.task_key)
  }
  const readings = readingsOf(bus, db, pass.prs)
  for (const row of tasksOfAClosedPullRequest(db, readings, ts))
    bus.withdrawTask(db, ts, bus.identityOfRow(row))
  for (const row of launchesOfAMergedCard(readings))
    bus.withdrawTask(db, ts, bus.identityOfRow(row), LAUNCH_OF_A_MERGED_CARD)
  withdrawLaunchTasksOfHeldCardsOn(pass.cardBus(db), ts)
  for (const row of [...reviewsOfAnOldInput(bus, db, pass.prs.all(db)), ...bus.answersOfAnOldCardBody(db), ...mergesOfAnOldBody(readingsOf(bus, db, pass.prs))]) {
    if (bus.supersedeTask(db, ts, bus.identityOfRow(row)))
      superseded.push(row.task_key)
  }
  return superseded
}

export function derivedQueues(db: DatabaseSync, ts: string, pass: QueuePass): Derived {
  return pass.held(db, ts, () => {
    const superseded = supersededAndWithdrawn(db, ts, pass)
    const derived = pass.queues.deriveQueues(db, ts, pass.sources, pass.mayRequeue)
    return { queued: derived.queued, superseded: [...superseded, ...derived.superseded] }
  })
}
