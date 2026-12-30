import type { CardOfStop } from '../core/card/card-reads.js'
import type { BusWaitAsk, BusCandidate as Candidate, BusCandidatePr as CandidatePr, BusDerived as Derived, BusEventRow as EventRow, BusQueuedTask as QueuedTask, BusQueueSource as QueueSource, BusRequeueRow as RequeueRow, BusReviewTaskRow as ReviewTaskRow, BusStoredTask as StoredTask, BusQueueRow as TaskRow } from '../core/ports/bus-contract.js'
import type { CandidateRepository, CandidatesOf, QuestionAnswered, QueuePassRepository, QueuePr, QueueRepository, QueuesOf, ReviewReadings } from '../core/repositories/queue-repository.js'
import { isBackfill } from '../core/card/backfill-source.js'
import { endsSinceTheLastRevive } from '../core/card/card-automaton.js'
import { withdrawLaunchTasksOfHeldCardsOn } from '../core/card/card-hold.js'
import { ADMIT_COMMAND } from '../core/command-registry/owner-commands.js'
import { BOARD_ALARM, CARD_ADMITTED, CARD_CLOSED, CARD_STARTED, CARD_STOPPED, CARD_VERIFIED, CARD_WAITING, declaredPart, MERGE_DONE, OWNER_WAIT_OPENED, POLICY_DENIED, PR_CLOSED, PR_OPENED, QUESTION_AGENT, QUESTION_OWNER, REVIEW_ROUNDS_SPENT, ROUND_MUTATIONS_PARKED, TASK_FAILED, TASK_REQUEUED, TASK_WITHDRAWN, WITNESS_DOWNGRADE } from '../core/events/events.js'
import { OPEN_WAIT, QUEUE_ACTOR, QUEUED, WITHDRAWN } from '../core/events/stored-event.js'
import { EITHER_JOURNAL } from '../core/ports/bus-contract.js'
import { amendOwedQuestion, lostRecutQuestion } from '../core/ports/bus-questions.js'
import { ABSORBED_CLOSE, WITNESS_REASON } from '../policy/witness-denial.js'
import { CARD_TURNS, standingStopOn, windowDecisionOfTheCard } from './card-waits.js'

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

function unfinished(queues: QueueRepository): Set<string> {
  return new Set([QUEUED, queues.states.leased, queues.states.stopped])
}

function live(queues: QueueRepository): Set<string> {
  return new Set([QUEUED, queues.states.leased])
}

interface ReviewRow extends TaskRow {
  body_sha: string
  card_body: unknown
}

type SupersededReviewRow = ReviewRow & RequeueRow

type ReviewedPr = Pick<CandidatePr, 'pr' | 'head' | 'state' | 'ci' | 'verdict_on_head' | 'body_sha'>

function inTheFastLane(candidates: CandidateRepository, pr: CandidatePr): boolean {
  return pr.verdict_on_head !== 'changes' && candidates.skipsReview({ pr: pr.pr, card_id: pr.card_id!, head: pr.head })
}

function reviewCandidateRows(candidates: CandidateRepository, prs: readonly CandidatePr[]): Candidate[] {
  const reviews = candidates.reviewTasks()
  return candidates.inPrOrder(prs).flatMap((pr) => {
    const onIt = reviews.filter(task => candidates.onTheHead(task, pr))
    const reviewedUnderAnInput = pr.body_sha !== null && onIt.some(task => task.task_key.includes(candidates.underAPrBody))
    const due = pr.verdict_on_head === null || ((pr.verdict_on_head === 'changes' || pr.verdict_on_head === 'pass') && reviewedUnderAnInput)
    const plainReview = onIt.some(task => task.state !== candidates.states.superseded && !task.task_key.includes(candidates.underAPrBody))
    return pr.state === 'open' && pr.ci === 'green' && pr.card_id !== null && pr.head !== null && due && !plainReview && !inTheFastLane(candidates, pr) ? [candidates.withTheCardBody({ pr: pr.pr, card_id: pr.card_id, head: pr.head, body_sha: pr.body_sha })] : []
  })
}

function reviewsOnTheHeadUnderABody(reviews: ReviewReadings, prs: readonly ReviewedPr[], admits: (task: ReviewTaskRow, pr: ReviewedPr) => boolean): (ReviewRow & { event_id: number })[] {
  const known = new Map(prs.map(pr => [pr.pr, pr]))
  return reviews.reviewTasks().flatMap((task) => {
    const pr = task.pr === null ? undefined : known.get(task.pr)
    if (pr === undefined || pr.body_sha === null || !reviews.onTheHead(task, pr) || !task.task_key.includes(reviews.underAPrBody) || !admits(task, pr))
      return []
    return [reviews.withTheCardBody({ task_key: task.task_key, queue: task.queue, card_id: task.card_id, pr: task.pr, head: task.head, event_id: task.event_id, body_sha: pr.body_sha })]
  })
}

function supersededReviewsOnTheCurrentHead(reviews: ReviewReadings, prs: readonly ReviewedPr[]): SupersededReviewRow[] {
  const liveReviews = new Set(reviews.reviewTasks().filter(task => reviews.liveStates.includes(task.state)).map(task => task.pr))
  const due = (task: ReviewTaskRow, pr: ReviewedPr): boolean => task.state === reviews.states.superseded && pr.state === 'open' && pr.ci === 'green' && (pr.verdict_on_head === null || pr.verdict_on_head === 'changes') && !liveReviews.has(task.pr)
  return reviewsOnTheHeadUnderABody(reviews, prs, due).map(({ event_id, ...row }) => ({ ...row, failure: Number(event_id) }))
}

function liveReviewsUnderABody(reviews: ReviewReadings, prs: readonly ReviewedPr[]): ReviewRow[] {
  return reviewsOnTheHeadUnderABody(reviews, prs, task => reviews.liveStates.includes(task.state)).map(({ event_id: _event, ...row }) => row)
}

export function reviewCandidates(candidates: CandidateRepository, ts: string): QueuedTask[] {
  const reviewed = candidates.reviewedUnderTheCardDecision(ts)
  const prs = candidates.prs()
  return [...candidates.openCandidates(ts, 'review', reviewCandidateRows(candidates, prs)), ...candidates.openCandidates(ts, 'review', candidates.mergeCandidateRows(prs).filter(row => !reviewed(row)))].filter(task => !candidates.cardEnded(task.cardId))
}

export function closeCandidates(candidates: CandidateRepository, ts: string): QueuedTask[] {
  return candidates.openCandidates(ts, 'close', candidates.closeCandidateRows(candidates.prs()))
}

function underCurrentInput(reviews: ReviewReadings, row: ReviewRow): boolean {
  const current: QueuedTask = { queue: 'review', cardId: row.card_id, pr: row.pr ?? undefined, head: row.head ?? undefined, input: reviews.reviewInputOf(row.body_sha, row.card_body) }
  return current.input === undefined || reviews.keyOf(current) === row.task_key
}

export function reviewsOfAnOldInput(reviews: ReviewReadings, prs: readonly ReviewedPr[]): TaskRow[] {
  return liveReviewsUnderABody(reviews, prs).filter(row => !underCurrentInput(reviews, row))
}

export function reviewKeysOfAnOldInput(reviews: ReviewReadings, prs: readonly ReviewedPr[]): string[] {
  return reviewsOfAnOldInput(reviews, prs).map(row => row.task_key)
}

export function reviewsOfTheCurrentInputAgain(reviews: ReviewReadings, prs: readonly ReviewedPr[]): RequeueRow[] {
  return supersededReviewsOnTheCurrentHead(reviews, prs).filter(row => underCurrentInput(reviews, row))
}

export function reviewKeysOfTheCurrentInputAgain(reviews: ReviewReadings, prs: readonly ReviewedPr[]): string[] {
  return reviewsOfTheCurrentInputAgain(reviews, prs).map(row => row.task_key)
}

interface Readings {
  queues: QueueRepository
  tasks: StoredTask[]
  prs: Map<number, QueuePr>
}

function readingsOf(queues: QueueRepository): Readings {
  return { queues, tasks: queues.allTasks(), prs: new Map(queues.prs().map(pr => [pr.pr, pr])) }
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

interface RestartTarget {
  card_id: number
  head: string
}

function restartTargets(queues: Pick<QueueRepository, 'mainsSinceLastMechanics' | 'chains' | 'states'>): RestartTarget[] {
  const mains = queues.mainsSinceLastMechanics()
  return queues.chains().flatMap((chain) => {
    const mechanics = mains !== null && !mains.shas.has(chain.sha) ? mains.mechanics : null
    return chain.state !== 'stopped' && (mechanics !== null || chain.state === queues.states.fault) ? [{ card_id: chain.card_id, head: mechanics ?? chain.sha }] : []
  })
}

type OldHeadRow = TaskRow & { head_moved: number }

function tasksOfAnOldHead(readings: Readings): OldHeadRow[] {
  const { queues } = readings
  const rows = new Map<string, OldHeadRow>()
  const add = (row: OldHeadRow): void => {
    rows.set(JSON.stringify(row), row)
  }
  for (const task of readings.tasks) {
    const pr = prOf(readings, task)
    if (pr === undefined || !unfinished(queues).has(task.state) || task.head === null || (task.queue === 'answer' && task.state === queues.states.leased))
      continue
    const moved = pr.head !== null && task.head !== pr.head
    if (moved || KEYED_ON_THE_HEAD.has(task.queue))
      add({ ...rowOfTask(task), head_moved: moved ? 1 : 0 })
  }
  const restarts = readings.tasks.filter(task => task.queue === 'restart' && live(queues).has(task.state))
  const targets = restarts.length === 0 ? [] : restartTargets(queues)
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
    return task.queue === 'merge' && live(readings.queues).has(task.state) && onTheHead(prOf(readings, task), task) && bodySha !== null
      && !`${task.task_key}:`.includes(`:pr-body-${bodySha}:`)
  }).map(rowOfTask))
}

function closeDenialsOnAWitness(queues: QueueRepository): EventRow[] {
  return queues.events({ types: [POLICY_DENIED] }).filter(denied => denied.data?.reason === WITNESS_REASON && (denied.data.command === 'close' || denied.data.command === ABSORBED_CLOSE))
}

function deniedOnThisWitness(denials: readonly EventRow[], task: StoredTask): boolean {
  return denials.some((denied) => {
    const base = denied.data?.base ?? null
    const askedOnThisBase = base === null ? denied.data?.command === ABSORBED_CLOSE : task.task_key.includes(`:base-${String(base)}`)
    return denied.card_id === task.card_id && task.head !== null && denied.head === task.head && askedOnThisBase
  })
}

export const LAUNCH_OF_A_MERGED_CARD = 'the pull request of the card is merged, so its work is on main and is not launched again'

function launchesOfAMergedCard(readings: Readings): TaskRow[] {
  const merged = new Set([...readings.prs.values()].flatMap(pr => pr.state === MERGED && pr.card_id !== null ? [pr.card_id] : []))
  return byTaskKey(readings.tasks.filter(task => task.queue === 'launch' && unfinished(readings.queues).has(task.state) && merged.has(task.card_id)).map(rowOfTask))
}

function tasksOfAClosedPullRequest(readings: Readings, ts: string): TaskRow[] {
  const { queues } = readings
  const ofClosedPrs = readings.tasks.filter(task => unfinished(queues).has(task.state) && [CLOSED, MERGED].includes(prOf(readings, task)?.state ?? ''))
  if (ofClosedPrs.length === 0)
    return []
  const closedCards = new Set(endsSinceTheLastRevive(queues.events({ types: [CARD_CLOSED], legacy: EITHER_JOURNAL }), queues.events({ types: [CARD_ADMITTED] })).map(closed => closed.card_id))
  const denials = closeDenialsOnAWitness(queues)
  const stillNeeded = (task: StoredTask): boolean =>
    (STILL_NEEDED_AFTER_A_MERGE.has(task.queue) && task.state === queues.states.leased && (task.lease_until === null || task.lease_until >= ts))
    || (!closedCards.has(task.card_id) && (task.queue === 'close' || (task.queue === 'witness' && deniedOnThisWitness(denials, task))))
  return byTaskKey(ofClosedPrs.filter(task => prOf(readings, task)?.state === CLOSED || !stillNeeded(task)).map(rowOfTask))
}

function supersededMergesAndUpdatesOnTheCurrentHead(readings: Readings): RequeueRow[] {
  const { queues } = readings
  const liveKeys = new Set(readings.tasks.filter(task => live(queues).has(task.state) && task.pr !== null).map(task => `${task.queue}:${task.pr}`))
  return byTaskKey(readings.tasks.filter(task => KEYED_ON_THE_HEAD.has(task.queue) && task.state === queues.states.superseded && onTheOpenHead(prOf(readings, task), task)
    && !liveKeys.has(`${task.queue}:${task.pr}`)).map(task => ({ ...rowOfTask(task), failure: task.event_id })))
}

const CAUSE_GONE_ON: Record<string, (gone: EventRow) => boolean> = {
  no_verification: gone => gone.type === CARD_VERIFIED && !gone.legacy,
  no_merge_commit: gone => gone.type === MERGE_DONE || (gone.type === PR_CLOSED && JSON_TRUE.includes(gone.data?.merged)),
}

function alarmsWhoseCauseIsGone(readings: Readings): RequeueRow[] {
  const { queues } = readings
  const stopped = readings.tasks.filter(task => task.state === queues.states.stopped)
  if (stopped.length === 0)
    return []
  const alarmed = new Set(queues.events({ types: [BOARD_ALARM], legacy: EITHER_JOURNAL }).map(alarm => alarm.data?.task_key))
  return byTaskKey(stopped.flatMap((task): RequeueRow[] => {
    const pr = prOf(readings, task)
    if (!alarmed.has(task.task_key) || (task.pr !== null && (pr?.state === CLOSED || !onTheHead(pr, task))))
      return []
    const stop = queues.byId(task.event_id)
    const cause = stop?.data?.reason
    const gone = typeof cause === 'string' && Object.hasOwn(CAUSE_GONE_ON, cause) ? CAUSE_GONE_ON[cause]! : undefined
    if (stop === null || gone === undefined)
      return []
    const attempts = queues.events({ types: [TASK_REQUEUED], task: task.task_key, legacy: EITHER_JOURNAL }).filter(again => again.data?.cause === cause).length
    const after = queues.events({ card: task.card_id, since: stop.id, legacy: EITHER_JOURNAL }).filter(event => event.pr === task.pr && gone(event))
    return attempts < queues.failuresToStop && after.length > 0 ? [{ ...rowOfTask(task), failure: after[0]!.id, cause: cause as string }] : []
  }))
}

function cardTreeCanBeBroughtUp(readings: Readings, cardId: number): boolean {
  if ([...readings.prs.values()].some(pr => pr.card_id === cardId && pr.state === OPEN))
    return true
  return readings.queues.events({ card: cardId, types: [CARD_STARTED, LEGACY_START], legacy: EITHER_JOURNAL }).some(start =>
    ((start.type === CARD_STARTED && !start.legacy) || (start.type === LEGACY_START && start.legacy))
    && typeof start.data?.worktree === 'string' && typeof start.data.branch === 'string')
}

function stoppedOnNoCardTree(queues: QueueRepository): RequeueRow[] {
  const readings = readingsOf(queues)
  return byTaskKey(readings.tasks.filter(task => task.queue === 'answer' && task.state === queues.states.stopped && (task.pr === null || onTheOpenHead(prOf(readings, task), task)))
    .filter(task => queues.byId(task.event_id)?.data?.reason === NO_CARD_TREE && cardTreeCanBeBroughtUp(readings, task.card_id))
    .map(task => ({ ...rowOfTask(task), failure: task.event_id })))
}

interface StoppedAnswerRow extends RequeueRow {
  failures: number
}

function answersWhoseStopNoLongerHold(queues: QueueRepository, answered: QuestionAnswered): StoppedAnswerRow[] {
  const cards = queues.cardBus()
  const readings = readingsOf(queues)
  const isAnswered = queues.questionsUnder(answered)
  return byTaskKey(readings.tasks.flatMap((task): StoppedAnswerRow[] => {
    if (task.queue !== 'answer' || task.state !== queues.states.completed || task.task_key.toLowerCase().includes(':stop-') || !onTheOpenHead(prOf(readings, task), task))
      return []
    return queues.events({ keys: [`${CARD_STOPPED}:${task.task_key}:${task.lease_gen}`], legacy: EITHER_JOURNAL }).flatMap((stop): StoppedAnswerRow[] => {
      const reason = stop.data?.reason
      const holds = reason === queues.states.fault || (reason === QUESTION_OWNER && isAnswered(stop.id))
      return holds && standingStopOn(cards, task.card_id)?.id === stop.id ? [{ ...rowOfTask(task), failures: task.failures, failure: stop.id, fault: reason === queues.states.fault }] : []
    })
  }))
}

function cardsUnderADowngradeWait(queues: QueueRepository): Set<number> {
  const waits = queues.cards().openWaitEventsByCard()
  const asked = new Set(queues.events({ ids: [...waits.values()].flat(), types: [CARD_WAITING], legacy: EITHER_JOURNAL })
    .filter(wait => wait.data?.reason === WITNESS_DOWNGRADE)
    .map(wait => wait.id))
  return new Set([...waits].filter(([, opened]) => opened.some(id => asked.has(id))).map(([card]) => card))
}

function queuedAnswersUnderADowngradeWait(queues: QueueRepository): TaskRow[] {
  const queued = queues.tasksOfQueue('answer').filter(task => task.state === QUEUED)
  const waiting = queued.length === 0 ? new Set<number>() : cardsUnderADowngradeWait(queues)
  return byTaskKey(queued.filter(task => waiting.has(task.card_id)).map(rowOfTask))
}

function answersParkedOnADowngradeWaitNowClosed(queues: QueueRepository): RequeueRow[] {
  const readings = readingsOf(queues)
  const parked = readings.tasks.filter(task => task.queue === 'answer' && task.state === WITHDRAWN && (task.pr === null || onTheOpenHead(prOf(readings, task), task)))
    .filter((task) => {
      const event = queues.byId(task.event_id)
      return event !== null && [TASK_FAILED, TASK_WITHDRAWN].includes(event.type) && event.data?.reason === queues.downgradeWaitOpen
    })
  const waiting = parked.length === 0 ? new Set<number>() : cardsUnderADowngradeWait(queues)
  return byTaskKey(parked.filter(task => !waiting.has(task.card_id)).map(task => ({ ...rowOfTask(task), failure: task.event_id })))
}

interface QuestionStop {
  stop: EventRow
  card: number
  cardRow: CardOfStop | undefined
}

function latestQuestionStops(queues: QueueRepository): QuestionStop[] {
  const cards = queues.cardBus()
  const latestOfCard = new Map<number, EventRow>()
  for (const stop of queues.events({ types: [CARD_STOPPED] })) {
    if (stop.card_id !== null && stop.data?.reason === QUESTION_AGENT)
      latestOfCard.set(stop.card_id, stop)
  }
  const standing = [...latestOfCard].filter(([card, stop]) => standingStopOn(cards, card)?.id === stop.id).sort(([a], [b]) => a - b)
  const cardRows = queues.cards().cardsAmong(standing.map(([card]) => card))
  return standing.flatMap(([card, stop]) => {
    const cardRow = cardRows.get(card)
    const pr = stop.pr ?? cardRow?.pr ?? null
    const state = pr === null ? undefined : queues.prOf(pr)?.state
    return state === undefined || state === OPEN ? [{ stop, card, cardRow }] : []
  })
}

function widenOf(stop: EventRow): string[] {
  return jsonEachValues(stop.data?.widen).filter((widen): widen is string => typeof widen === 'string' && widen !== '')
}

function asksToWidenTheTouches(stop: EventRow): boolean {
  return widenOf(stop).length > 0
}

function admittedAfterTheStop(queues: QueueRepository, question: QuestionStop): boolean {
  return queues.events({ card: question.card, types: [CARD_ADMITTED], since: question.stop.id, limit: 1 }).length > 0
}

function askedTheSameQuestionJustBefore(queues: QueueRepository, question: QuestionStop): boolean {
  const before = queues.latest({ card: question.card, types: CARD_TURNS, before: question.stop.id })
  return before?.type === CARD_STOPPED && before.data?.reason === QUESTION_AGENT
    && JSON.stringify(sqlValue(before.data.detail)) === JSON.stringify(sqlValue(question.stop.data?.detail))
}

function aQuestionOfTheStopStillOpen(queues: QueueRepository, question: QuestionStop): boolean {
  const opened = queues.events({ card: question.card, types: [OWNER_WAIT_OPENED], since: question.stop.id })
  const ids = opened.map(wait => wait.data?.id).filter(id => id !== undefined && id !== null).map(String)
  const states = queues.cards().waitStatesAmong(ids)
  return opened.some((wait) => {
    const id = wait.data?.id
    const state = id === undefined || id === null ? undefined : states.get(String(id))
    return state === undefined || state === OPEN_WAIT
  })
}

function latestAdmission(queues: QueueRepository, cardId: number): EventRow | undefined {
  return queues.events({ card: cardId, types: [CARD_ADMITTED], newestFirst: true }).find(admitted => admitted.data === null || !isBackfill(admitted.data))
}

function launchStopsLifted(queues: QueueRepository): { card_id: number, stop: number, admission: string | null }[] {
  return latestQuestionStops(queues).filter(question =>
    question.stop.pr === null && question.stop.dedupe_key.startsWith(queues.launchStopKey)
    && !asksToWidenTheTouches(question.stop) && !admittedAfterTheStop(queues, question) && !aQuestionOfTheStopStillOpen(queues, question)
    && !ENDED_CARD_STATES.has(question.cardRow?.state ?? ''),
  ).map(question => ({ card_id: question.card, stop: question.stop.id, admission: latestAdmission(queues, question.card)?.payload ?? null }))
}

interface WindowQuestionRow {
  card_id: number
  pr: number | null
  widen: number
  paths: string[]
  detail: unknown
  lane: unknown
}

function questionsWithNoWindowWaitYet(queues: QueueRepository): WindowQuestionRow[] {
  return latestQuestionStops(queues).filter((question) => {
    const amendsFirst = (asksToWidenTheTouches(question.stop) || askedTheSameQuestionJustBefore(queues, question)) && !admittedAfterTheStop(queues, question)
    return amendsFirst && queues.events({ card: question.card, types: [OWNER_WAIT_OPENED], since: question.stop.id, legacy: EITHER_JOURNAL, limit: 1 }).length === 0
  }).map(question => ({
    card_id: question.card,
    pr: question.stop.pr ?? question.cardRow?.pr ?? null,
    widen: asksToWidenTheTouches(question.stop) ? 1 : 0,
    paths: widenOf(question.stop),
    detail: sqlValue(question.stop.data?.detail),
    lane: sqlValue(queues.latest({ card: question.card, types: [CARD_ADMITTED] })?.data?.lane),
  }))
}

function roundLimitsWithNoOutcome(queues: QueueRepository, settled: string): { card_id: number | null, pr: number }[] {
  const spent = queues.events({ types: [REVIEW_ROUNDS_SPENT] }).filter(event => event.ts <= settled && event.pr !== null && queues.prOf(event.pr)?.state === OPEN)
  if (spent.length === 0)
    return []
  const recut = new Set(queues.events({ types: [PR_OPENED], mentions: 'recut_of', legacy: EITHER_JOURNAL }).map(opened => opened.data?.recut_of))
  return spent.filter((event) => {
    const pr = event.pr!
    return !recut.has(pr)
      && queues.events({ pr, types: [OWNER_WAIT_OPENED], since: event.id, legacy: EITHER_JOURNAL, limit: 1 }).length === 0
      && queues.events({ pr, types: [ROUND_MUTATIONS_PARKED], limit: 1 }).length === 0
  }).map(event => ({ card_id: event.card_id, pr: event.pr! })).sort((a, b) => a.pr - b.pr)
}

export function admitCommandOf(cardId: number, lane: unknown): string {
  return `${ADMIT_COMMAND} <parking>${typeof lane === 'string' && lane !== '' ? `/${lane}` : ''}/${cardId}.md`
}

function windowWaitText(row: WindowQuestionRow): string {
  const question = typeof row.detail === 'string' && row.detail !== '' ? row.detail : 'no detail'
  return `card #${row.card_id} ${row.widen === 1 ? 'asks to widen its touches' : 'asked the same question twice in a row'}: ${question}; the window amends the card, and the answer goes on after its card.admitted`
}

export function lostRecutWaitText(cardId: number, pr: number): string {
  return `card #${cardId}: PR #${pr} reached the review round limit (D-104), and the bus holds neither its re-cut nor an owner wait for it; check whether it was re-cut before deciding it`
}

function openLostRecutWaits(queues: QueueRepository, ts: string): void {
  const settled = new Date(Date.parse(ts) - RECUT_GRACE_MS).toISOString()
  for (const row of roundLimitsWithNoOutcome(queues, settled))
    queues.inTransaction(() => queues.openOwnerWait(ts, QUEUE_ACTOR, { need: 'decision', question: lostRecutQuestion(row.card_id as number, row.pr, lostRecutWaitText(row.card_id as number, row.pr)), card: row.card_id as number, pr: row.pr, lift: { on: ['decision', 'amend', 'pr-merged'] } }))
}

function askOfTheRow(row: WindowQuestionRow): Pick<BusWaitAsk, 'question' | 'decision'> {
  const decision = row.widen === 1 ? windowDecisionOfTheCard({ kind: 'widen', paths: row.paths }) : null
  return { question: amendOwedQuestion(row.card_id, row.pr, windowWaitText(row), row.widen === 1 ? row.paths : null, decision), ...(decision === null ? {} : { decision }) }
}

function openWindowWaits(queues: QueueRepository, ts: string): void {
  for (const row of questionsWithNoWindowWaitYet(queues))
    queues.inTransaction(() => queues.openOwnerWait(ts, QUEUE_ACTOR, { need: 'command', command: admitCommandOf(row.card_id, row.lane), card: row.card_id, ...(row.pr === null ? {} : { pr: row.pr }), ...askOfTheRow(row), lift: { on: ['amend', 'decision'] } }))
}

function readmitLiftedLaunchStops(queues: QueueRepository, ts: string): void {
  for (const row of launchStopsLifted(queues)) {
    if (row.admission === null)
      continue
    const admission = `${LIFTED_ADMISSION}:${row.stop}`
    const payload = { ...declaredPart(CARD_ADMITTED, JSON.parse(row.admission) as object), admission }
    queues.inTransaction(() => queues.append({ ts, type: CARD_ADMITTED, actor: QUEUE_ACTOR, cardId: row.card_id, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${admission}`, payload, legacy: false }))
  }
}

function alarmed(queues: QueueRepository, ts: string, row: StoppedAnswerRow): void {
  const failures = row.failures + 1
  const detail = `${failures} failures in a row on ${row.task_key}, the last a ${queues.states.fault} stop`
  queues.append({ ts, type: BOARD_ALARM, actor: QUEUE_ACTOR, cardId: row.card_id, pr: row.pr, head: row.head, dedupeKey: `${BOARD_ALARM}:${row.task_key}`, payload: { task_key: row.task_key, reason: queues.states.fault, failures, detail }, legacy: false })
}

function answersToRequeue(queues: QueueRepository, ts: string, answered: QuestionAnswered): RequeueRow[] {
  return answersWhoseStopNoLongerHold(queues, answered).flatMap((row): RequeueRow[] => {
    if (row.fault === true && row.failures + 1 >= queues.failuresToStop) {
      alarmed(queues, ts, row)
      return []
    }
    return [row]
  })
}

function settle(queues: QueueRepository, ts: string): void {
  for (const row of queuedAnswersUnderADowngradeWait(queues))
    queues.withdrawTask(ts, queues.identityOfRow(row), queues.downgradeWaitOpen)
  openWindowWaits(queues, ts)
  readmitLiftedLaunchStops(queues, ts)
  openLostRecutWaits(queues, ts)
}

function dueAgain(queues: QueueRepository, candidates: readonly QueuedTask[]): RequeueRow[] {
  const due = new Set(candidates.map(queues.keyOf))
  return [...reviewsOfTheCurrentInputAgain(queues, queues.prs()), ...supersededMergesAndUpdatesOnTheCurrentHead(readingsOf(queues)).filter(row => due.has(row.task_key))]
}

function restartCandidates(queues: QueueRepository, candidates: CandidateRepository, ts: string): QueuedTask[] {
  return candidates.openCandidates(ts, 'restart', restartTargets(queues).map(target => ({ pr: null, card_id: target.card_id, head: target.head })))
}

export function noCardTreeSource(queuesOf: QueuesOf): QueueSource {
  return { queue: 'answer', requeue: connection => stoppedOnNoCardTree(queuesOf(connection)) }
}

export function downgradeParkedSource(queuesOf: QueuesOf): QueueSource {
  return { queue: 'answer', requeue: connection => answersParkedOnADowngradeWaitNowClosed(queuesOf(connection)) }
}

export function dueAgainSource(queuesOf: QueuesOf, candidates: Required<QueueSource>['enqueue']): QueueSource {
  return { requeue: (connection, ts) => dueAgain(queuesOf(connection), candidates(connection, ts)) }
}

export function causeGoneSource(queuesOf: QueuesOf, reopened: Required<QueueSource>['requeue']): QueueSource {
  return { requeue: (connection, ts) => [...alarmsWhoseCauseIsGone(readingsOf(queuesOf(connection))), ...reopened(connection, ts)] }
}

export function stopNoLongerHoldsSource(queuesOf: QueuesOf, answered: QuestionAnswered): QueueSource {
  return { queue: 'answer', requeue: (connection, ts) => answersToRequeue(queuesOf(connection), ts, answered) }
}

export function settleSource(queuesOf: QueuesOf): QueueSource {
  return { settle: (connection, ts) => settle(queuesOf(connection), ts) }
}

export function restartSource(queuesOf: QueuesOf, candidatesOf: CandidatesOf): QueueSource {
  return { queue: 'restart', enqueue: (connection, ts) => restartCandidates(queuesOf(connection), candidatesOf(connection), ts) }
}

function supersededAndWithdrawn(queues: QueuePassRepository, ts: string): string[] {
  const superseded: string[] = []
  for (const row of queues.supersededByTheHeadOrTheCardDecision(tasksOfAnOldHead(readingsOf(queues)), queues.decisionsAt(ts), queues.identityOfRow)) {
    if (queues.supersedeTask(ts, queues.identityOfRow(row)))
      superseded.push(row.task_key)
  }
  const readings = readingsOf(queues)
  for (const row of tasksOfAClosedPullRequest(readings, ts))
    queues.withdrawTask(ts, queues.identityOfRow(row))
  for (const row of launchesOfAMergedCard(readings))
    queues.withdrawTask(ts, queues.identityOfRow(row), LAUNCH_OF_A_MERGED_CARD)
  withdrawLaunchTasksOfHeldCardsOn(queues.cardBus(), ts)
  for (const row of [...reviewsOfAnOldInput(queues, queues.prs()), ...queues.answersOfAnOldCardBody(), ...mergesOfAnOldBody(readingsOf(queues))]) {
    if (queues.supersedeTask(ts, queues.identityOfRow(row)))
      superseded.push(row.task_key)
  }
  return superseded
}

export function derivedQueues(queues: QueuePassRepository, ts: string): Derived {
  return queues.held(ts, () => {
    const superseded = supersededAndWithdrawn(queues, ts)
    const derived = queues.deriveQueues(ts)
    return { queued: derived.queued, superseded: [...superseded, ...derived.superseded] }
  })
}
