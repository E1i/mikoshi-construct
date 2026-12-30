import type { DatabaseSync } from 'node:sqlite'
import type { CardBusTask, CardBusTaskFilter, CardEventReads } from '../../../core/card/card-reads.js'
import type { EventType } from '../../../core/events/events.js'
import type { Fold, StoredEvent, WaitLift, WaitLiftKind } from '../../../core/events/stored-event.js'
import type { BusBoundDecision, BusCandidate, BusCandidateRules, BusContract, BusProcessIdentity, BusQueuedTask, BusQueueName, BusQueueRow, BusReviewInput, BusTaskContract, BusWaitAsk } from '../../../core/ports/bus-contract.js'
import type { WordedAsk } from '../../../core/ports/bus-questions.js'
import type { Question } from '../../../core/ports/question.js'
import type { BodyAdmission } from '../../../core/repositories/brief-repository.js'
import type { CloseBus as CardCloseBus } from '../../../core/repositories/close-repository.js'
import type { MergeBusReads, MergeOrder, MergePr, MergeRow } from '../../../core/repositories/merge-repository.js'
import type { RoundRulePort, ShardPort } from '../../../core/repositories/rule-repository.js'
import type { DetachedLaunch } from '../../../supervisor/bg.js'
import type { WindowRequestBus } from '../../../window/window-requests.js'
import type { ExecutorStart, HolderStart, Queue, QueuedTask, TaskRow, WorkerStart } from './names.js'
import type { TaskBusOnFakeStore } from './queue.js'
import type { BusEvent, EventData, EventRow, EventsQuery, RejectionClass } from './store.js'
import { wordedAsk } from '../../../core/ports/bus-questions.js'
import { answerCardBodyOf, BODY_SHA, generationOf, keyOf, segmentsOfKey } from './keys.js'
import { CARD_ADMITTED, CARD_ANSWERED, CARD_CLOSED, CARD_DROPPED, CARD_STARTED, CARD_STOPPED, CI_RERUN_REQUESTED, INTAKE_EVENT, INTAKE_MOVE_EVENT, LANE_ASSIGNED, LEASED, MERGE_DONE, NODE_DETECTED, PR_CLOSED, PR_OBSERVED, PROCESS_HEARTBEAT, QUEUED, QUEUES_OF_A_CARD_BODY, QUEUES_OF_AN_ACTION, REVIEW_RECORDED, SESSION_HEARTBEAT, TASK_COMPLETED, TASK_ENQUEUED, TASK_EXPIRED, TASK_FAILED, TASK_LEASED, TASK_RELEASED, TASK_RENEWED, TASK_REQUEUED, TASK_SUPERSEDED, TASK_WITHDRAWN, UPDATE_DONE } from './names.js'
import { TaskQueueFake } from './queue.js'
import { BusFakeStore, busWorktreeHomeOf, dataOf, EITHER_JOURNAL, HEARTBEATS, IN_ORDER_MARK, latestStoredEvent, OWNER_WAITS_TABLE, REJECTED } from './store.js'

const DETECTING_SESSION = 'detect'

export function detectedOnFakeStore(rejection: RejectionClass, kind: Exclude<Queue, 'restart'>, db: DatabaseSync, ts: string, found: readonly BusQueuedTask[]): void {
  const store = new BusFakeStore(db, rejection)
  const tasks = new TaskQueueFake(store, {})
  const eventId = latestStoredEvent(db).id
  for (const task of found as readonly QueuedTask[]) {
    const key = keyOf(task)
    const outcome = tasks.queueTaskWithin(ts, task) ? 'queued' : 'already'
    store.append({ ts, type: NODE_DETECTED, actor: `worker:${kind}:${DETECTING_SESSION}`, cardId: task.cardId, pr: task.pr ?? null, head: task.head ?? null, dedupeKey: `${NODE_DETECTED}:${kind}:${key}`, payload: { key, via: 'event', event_id: eventId, outcome }, legacy: false })
  }
}

const TASK_EVENTS: readonly EventType[] = [TASK_ENQUEUED, TASK_SUPERSEDED, TASK_WITHDRAWN, TASK_REQUEUED, TASK_LEASED, TASK_RENEWED, TASK_COMPLETED, TASK_RELEASED, TASK_FAILED, TASK_EXPIRED, SESSION_HEARTBEAT]

export function taskFoldsOnFakeStore(rejection: RejectionClass): Record<string, Fold> {
  return Object.fromEntries(TASK_EVENTS.map(type => [type, (db: DatabaseSync, event: StoredEvent) => new TaskQueueFake(new BusFakeStore(db, rejection), {}).folds[type]!(db, event)]))
}

export function closeOpenWaitsOfCardOnFakeStore(db: DatabaseSync, cardId: number, answer: string, eventId: number): void {
  db.prepare(`UPDATE ${OWNER_WAITS_TABLE} SET state = 'closed', answer = ?, event_id = ? WHERE state = 'open' AND card_id = ?`).run(answer, eventId, cardId)
}

const PR_GROUPS: EventType = 'pr.groups'
export const POLICY_DENIED: EventType = 'policy.denied'
const MAIN = 'main'

function orderRecordedIn(store: BusFakeStore): MergeOrder {
  const order = store.journal([PR_GROUPS]).filter(event => !event.legacy).at(-1)?.data
  return {
    groups: Array.isArray(order?.groups) ? order.groups as MergeOrder['groups'] : [],
    needUpdate: new Set(Array.isArray(order?.needUpdate) ? order.needUpdate as number[] : []),
  }
}

export function orderReadsOn(storeOf: (db: DatabaseSync) => BusFakeStore): Pick<MergeBusReads, 'recordedOrder' | 'holdsTheTurn' | 'noTurnHeldBeside'> {
  return {
    recordedOrder: db => orderRecordedIn(storeOf(db)),
    holdsTheTurn: (order, pr) => pr !== null && order.groups.some(group => group.turn === pr),
    noTurnHeldBeside: (order, pr) => pr !== null && (order.groups.find(group => group.prs.includes(pr))?.turn ?? null) === null,
  }
}

export function mergeRowsIn(store: BusFakeStore, pulls: readonly MergePr[], mergedCards: readonly number[], passed: boolean): MergeRow[] {
  const tasks = new TaskQueueFake(store, {})
  const liveReviews = (store.db.prepare(`SELECT pr, head, state FROM tasks WHERE queue = 'review'`).all() as unknown as TaskRow[]).filter(task => [QUEUED, LEASED].includes(task.state))
  const sentToUpdate = store.journal([POLICY_DENIED]).filter(event => !event.legacy && event.data.command === 'merge' && event.data.reason === 'needs_update')
  const mergeable = passed ? ['clean', 'behind'] : ['clean', 'blocked', 'behind']
  return [...pulls].sort((a, b) => a.pr - b.pr).flatMap(({ pr, card_id, head, body_sha, ...pull }) => {
    const gated = pull.state === 'open' && pull.base === MAIN && pull.ci === 'green' && pull.draft === 0 && (pull.verdict_on_head === 'pass') === passed && mergeable.includes(pull.mergeable ?? '')
    const onTheHead = (row: { pr: number | null, head: string | null }): boolean => row.pr === pr && row.head === head
    if (!gated || card_id === null || head === null || liveReviews.some(onTheHead) || sentToUpdate.some(onTheHead) || tasks.unmergedDependenciesOf(mergedCards, card_id).length > 0)
      return []
    return [{ pr, card_id, head, body_sha }]
  })
}

export const FAKE_REVIEW_ROUNDS = 3
export const FAKE_OWNER_QUESTION_ANSWERED = 'owner_question_answered'
export const FAKE_REVIEWS_OF_A_PR = `
  SELECT id, head, json_extract(payload, '$.verdict') AS verdict, json_extract(payload, '$.card_body') AS card_body FROM events
  WHERE type = 'review.recorded' AND legacy = 0 AND pr = ? ORDER BY id
`
export const OWNER_WAIT_OPENED: EventType = 'owner.wait.opened'
export const OWNER_WAIT_CLOSED: EventType = 'owner.wait.closed'
export const CARD_MOVED: EventType = 'card.moved'

export interface FakeRecordedReview {
  id: number
  head: string | null
  verdict: unknown
  card_body: unknown
}

export function roundReadsOnFakeStore(rejection: RejectionClass): RoundRulePort & { reviewsOfPr: (db: DatabaseSync, pr: number) => FakeRecordedReview[] } {
  const storeOf = (db: DatabaseSync): BusFakeStore => new BusFakeStore(db, rejection)
  return {
    all: (db, types, query) => storeOf(db).events({ ...query, types }),
    ofCard: (db, card, query) => storeOf(db).events({ ...query, card }),
    ofPr: (db, pr, query) => storeOf(db).events({ ...query, pr }),
    reviewsOfPr: (db, pr) => storeOf(db).events({ types: [REVIEW_RECORDED], pr }).map(({ id, head, data }) => ({ id, head, verdict: data?.verdict ?? null, card_body: data?.card_body ?? null })),
    bodiesAdmittedBySourceForAPr: source => source,
    bodiesAdmittedBySource: (db, source, pr) => {
      const store = storeOf(db)
      const reviewed = new Set(store.events({ types: [REVIEW_RECORDED], pr, withCard: true }).map(event => event.card_id))
      return new Set(store.events({ types: [CARD_ADMITTED] }).filter(event => reviewed.has(event.card_id) && event.data?.source === source).flatMap(({ data }) => typeof data?.bodySha === 'string' ? [data.bodySha] : []))
    },
    reviewRounds: FAKE_REVIEW_ROUNDS,
  }
}

const TRUE_IN_JSON: readonly unknown[] = [1, true]

export function mergeRecordOnFakeStore(rejection: RejectionClass): CardCloseBus['mergeRecordOf'] {
  return (db, pr) => {
    const ofThePr = new BusFakeStore(db, rejection).events({ types: [MERGE_DONE, PR_CLOSED], pr, legacy: EITHER_JOURNAL })
    const record = ofThePr.find(event => event.type === MERGE_DONE) ?? ofThePr.find(event => event.type === PR_CLOSED && TRUE_IN_JSON.includes(event.data?.merged))
    return record === undefined ? null : record.data ?? {}
  }
}

export const READ_PROJECTIONS: Readonly<Record<string, { inOrder: readonly EventType[], onAppend?: readonly EventType[] }>> = {
  cards: {
    inOrder: ['card.admitted', 'card.answered', 'card.closed', 'card.deferred', 'card.dropped', 'card.fell', 'card.moved', 'card.started', 'card.stopped', 'decision.recorded', 'decisions.imported', 'merge.done', 'pr.closed', 'pr.observed', 'pr.opened', 'review.recorded'],
    onAppend: ['card.stopped', 'merge.done', 'review.recorded'],
  },
  decisions: { inOrder: ['decision.expired', 'decision.recorded', 'decisions.imported'] },
  [OWNER_WAITS_TABLE]: { inOrder: ['card.admitted', 'card.closed', 'card.dropped', 'card.moved', 'card.waiting', 'decision.recorded', 'decisions.imported', 'merge.done', 'owner.wait.closed', 'owner.wait.opened', 'pr.closed'] },
}

export interface StaleReading {
  projection: string
  type: EventType
  latest: number
  through: number
}

export function staleReadingIn(store: BusFakeStore, projections: readonly string[]): StaleReading | null {
  const markOf = (mark: string): number => Number((store.db.prepare('SELECT through_event_id AS through FROM projection_watermarks WHERE projection = ?').get(mark) as { through: number } | undefined)?.through ?? 0)
  for (const projection of projections) {
    const { inOrder, onAppend = inOrder } = READ_PROJECTIONS[projection]!
    const through = (type: EventType): number => Math.max(markOf(IN_ORDER_MARK), onAppend.includes(type) ? markOf(projection) : 0)
    const lastOfEachType = new Map(store.events({ types: inOrder }).map(event => [event.type as EventType, event.id]))
    const behind = [...lastOfEachType].sort((a, b) => b[1] - a[1]).find(([type, latest]) => latest > through(type))
    if (behind !== undefined)
      return { projection, type: behind[0], latest: behind[1], through: through(behind[0]) }
  }
  return null
}

export function copyEventIn(store: BusFakeStore, projections: readonly string[]): number {
  return store.events({ types: projections.flatMap(projection => READ_PROJECTIONS[projection]!.inOrder) }).at(-1)?.id ?? 0
}

function staleLine({ projection, type, latest, through }: StaleReading): string {
  return `${projection} is stale: reduced through event ${through}, behind ${type} ${latest}`
}

export function staleLineIn(store: BusFakeStore, projections: readonly string[]): string | null {
  const stale = staleReadingIn(store, projections)
  return stale === null ? null : staleLine(stale)
}

export function lastPerCardIn(store: BusFakeStore, query: EventsQuery): EventRow[] {
  return [...new Map(store.events(query).map(event => [event.card_id, event])).values()].sort((a, b) => a.id - b.id)
}

export type StoredCardTask = CardBusTask & { id: number }

export function tasksOf(store: BusFakeStore, filter: CardBusTaskFilter & { card?: number }): StoredCardTask[] {
  return (store.db.prepare('SELECT * FROM tasks ORDER BY event_id, id').all() as unknown as StoredCardTask[]).filter(task =>
    (filter.card === undefined || task.card_id === filter.card)
    && (filter.queue === undefined || task.queue === filter.queue)
    && (filter.state === undefined || task.state === filter.state)
    && (filter.after === undefined || task.event_id > filter.after))
}

export function cardJournalIn(store: BusFakeStore): CardEventReads {
  return {
    eitherJournal: EITHER_JOURNAL,
    events: query => store.events(query),
    latest: query => store.events({ ...query, newestFirst: true, limit: 1 })[0] ?? null,
    lastLaneTurns: () => new Map(store.events({ types: [CARD_ADMITTED, CARD_MOVED], withCard: true }).flatMap(({ card_id, data }) => typeof data?.lane === 'string' ? [[card_id!, data.lane]] : [])),
    waitIdsClosedByAnEvent: () => new Set(store.events({ types: [OWNER_WAIT_CLOSED] }).map(closed => closed.data?.id)),
    decisionsOfWaitOpenings: ids => new Map(store.events({ types: [OWNER_WAIT_OPENED], keys: ids.map(id => `${OWNER_WAIT_OPENED}:${id}`), legacy: EITHER_JOURNAL }).map(event => [event.dedupe_key.slice(OWNER_WAIT_OPENED.length + 1), (event.data?.decision ?? null) as string | null])),
    latestSessionHeartbeat: card => store.events({ types: [SESSION_HEARTBEAT], card, legacy: EITHER_JOURNAL, newestFirst: true, limit: 1 }).map(beat => ({ ...beat, ts: beat.ts! }))[0] ?? null,
  }
}

export const WINDOW_ACTOR = 'worker:window:'

export function cardStatesIn(db: DatabaseSync): Map<number, string> {
  const rows = db.prepare('SELECT card_id, state FROM cards WHERE state IS NOT NULL ORDER BY card_id').all() as { card_id: number, state: string }[]
  return new Map(rows.map(row => [row.card_id, row.state]))
}
export const DECISION_RECORDED: EventType = 'decision.recorded'
export const OWNER_ACTOR = 'owner'
export const NETWATCH_ACTOR = 'netwatch'

export function notOnTheFake(duty: string): () => never {
  return () => {
    throw new Error(`the start on the fake store never reaches ${duty}`)
  }
}

export function lastPerKeyIn(store: BusFakeStore, key: string, query: EventsQuery): EventRow[] {
  if (key === 'pr')
    return [...new Map(store.events(query).map(event => [event.pr, event])).values()].sort((a, b) => a.id - b.id)
  return key === 'card_id' ? lastPerCardIn(store, query) : [...new Map(store.events(query).map(event => [event.data?.[key.slice('$.'.length)], event])).values()].sort((a, b) => a.id - b.id)
}

export const REVIEW_INSTANCE_FILE = 'bus-review.pid'

export function fakeReviewLaunch(worker: string, switchFlag: string, preflight: () => string[] = () => []): DetachedLaunch {
  return { prefix: '[bus:review:bg] ', script: 'bus:review', args: [switchFlag], markers: [`${worker} ${switchFlag}`, `--silent bus:review ${switchFlag}`], instanceFile: REVIEW_INSTANCE_FILE, startLock: 'bus-review-bg.lock', log: 'review.log', preflight }
}

export const OPEN_OWNER_WAIT = 'open'
const OWNER_WAIT_ID = /^Q(\d+)$/

export const GHOST_LINE: EventType = 'ghost.line'

export interface FileReadsOnFakeStore {
  open: (file: string) => DatabaseSync
  events: (db: DatabaseSync, query?: EventsQuery) => EventRow[]
  latest: (db: DatabaseSync, query: EventsQuery) => EventRow | null
  ghostLinesText: (busPath: string) => string
}

export type SeededWaitAsk = BusWaitAsk | (Omit<BusWaitAsk, 'question'> & { text: string, question?: Question })

export function wordedOnFake(ask: SeededWaitAsk): WordedAsk {
  return 'text' in ask ? ask : wordedAsk(ask)
}

export function ownerWaitOpenedOn(store: BusFakeStore, closedWaits: readonly string[], ts: string, actor: string, asked: SeededWaitAsk): string {
  const ask = wordedOnFake(asked)
  const opened = store.events({ types: [OWNER_WAIT_OPENED] })
  const closedByEvent = new Set(store.events({ types: [OWNER_WAIT_CLOSED], legacy: EITHER_JOURNAL }).map(event => event.data?.id))
  const refused = (id: string): boolean => store.byKey(`${REJECTED}:${OWNER_WAIT_OPENED}:${id}`) !== null
  const standing = opened.filter(({ data }) => data?.need === ask.need && (data.command ?? null) === (ask.command ?? null)).filter(({ data }) => {
    const id = String(data?.id)
    return !closedWaits.includes(id) && !closedByEvent.has(id) && !refused(id)
  })
  const same = standing.find(({ data }) => (data?.pr ?? null) === (ask.pr ?? null))
    ?? standing.find(({ card_id, data }) => ask.card !== undefined && card_id === ask.card && data?.text === ask.text)
  return same === undefined ? newOwnerWaitOn(store, ts, actor, ask) : String(same.data?.id)
}

const FAKE_LIFT_KINDS: Readonly<Record<WaitLiftKind, true>> = { 'new-head': true, 'amend': true, 'passed-on-head': true, 'decision': true, 'pr-merged': true, 'dependency-merged': true, 'card-merged': true, 'touches-cover': true, 'owner-answer': true }

function refuseALiftThatNamesNoCondition(lift: WaitLift | undefined): void {
  if (lift !== undefined && (lift.on.length === 0 || lift.on.some(kind => !Object.hasOwn(FAKE_LIFT_KINDS, kind))))
    throw new Error(`an owner wait names a lift that is not one of ${Object.keys(FAKE_LIFT_KINDS).join(' | ')}: ${JSON.stringify(lift)}; nothing written`)
}

export function newOwnerWaitOn(store: BusFakeStore, ts: string, actor: string, asked: SeededWaitAsk): string {
  const ask = wordedOnFake(asked)
  refuseALiftThatNamesNoCondition(ask.lift)
  const numbers = store.events({ types: [OWNER_WAIT_OPENED], legacy: EITHER_JOURNAL }).map(({ data }) => Number(OWNER_WAIT_ID.exec(String(data?.id))?.[1] ?? 0))
  const id = `Q${Math.max(0, ...numbers) + 1}`
  const { need, text, ...named } = ask
  store.append({ ts, type: OWNER_WAIT_OPENED, actor, cardId: ask.card ?? null, pr: ask.pr ?? null, head: null, dedupeKey: `${OWNER_WAIT_OPENED}:${id}`, payload: { id, need, text, ...named }, legacy: false })
  return id
}

export type MergeExecutorBus = BusContract & ShardPort & BusTaskContract<Queue, QueuedTask>

export function cardBodyAdmissionIn(store: BusFakeStore, card: number): BodyAdmission | null {
  const admitted = store.events({ types: [CARD_ADMITTED, INTAKE_EVENT, INTAKE_MOVE_EVENT], card, legacy: EITHER_JOURNAL })
    .filter(event => typeof event.data?.bodySha === 'string' && event.legacy === (event.type !== CARD_ADMITTED))
    .at(-1)
  return admitted === undefined ? null : { bodySha: admitted.data!.bodySha as string, event: admitted.dedupe_key }
}

export function cardBodyIn(store: BusFakeStore, card: number): string | null {
  return cardBodyAdmissionIn(store, card)?.bodySha ?? null
}

export function latestTurnIn(store: BusFakeStore, card: number): number | null {
  return store.events({ types: [CARD_STOPPED, CARD_ANSWERED, CARD_STARTED, UPDATE_DONE], card })
    .filter(({ type, data }) => type !== UPDATE_DONE || (data?.clean === true && data.to != null))
    .at(-1)
    ?.id ?? null
}

export function rerunDueIn(store: BusFakeStore, pr: number, head: string): boolean {
  const seen = store.events({ types: [PR_OBSERVED], pr, head, legacy: EITHER_JOURNAL }).at(-1)?.data
  const sizeOf = (checks: unknown): number => Array.isArray(checks) ? checks.length : 0
  const cancelledOnly = seen?.ci === 'red' && sizeOf(seen.failed_checks) > 0 && sizeOf(seen.cancelled_checks) === sizeOf(seen.failed_checks)
  return cancelledOnly && store.events({ types: [CI_RERUN_REQUESTED], pr, head }).length === 0
}

export const MERGED_CARDS_OF_THE_QUERY = new WeakMap<DatabaseSync, readonly number[]>()

export const fakeEventsWhere = (alias: string, columns: string, condition: string): string => `SELECT ${columns} FROM events AS ${alias} WHERE ${condition} ORDER BY ${alias}.id`

export function identityOfRow(row: BusQueueRow): QueuedTask {
  const queue = row.queue as Queue
  return { queue, cardId: row.card_id, pr: row.pr ?? undefined, head: row.head ?? undefined, ...generationOf({ ...row, queue }), ...segmentsOfKey(queue, row.task_key) }
}

export function admissionsIn(store: BusFakeStore, card: number): string[] {
  return store.events({ types: [CARD_ADMITTED], card }).map(({ data, dedupe_key }) => typeof data?.admission === 'string' && data.admission !== '' ? data.admission : dedupe_key)
}

export function replacesTheAdmission(admissions: readonly string[], generation: string): boolean {
  const of = (admission: string): boolean => generation === admission || generation.startsWith(`${admission}:`)
  return admissions.length > 0 && !of(admissions.at(-1)!) && admissions.some(of)
}

export const latestDecisionOf = (decisions: readonly BusBoundDecision[], card: number): number | undefined => decisions.filter(each => each.cards.includes(card)).map(each => each.decisionId).sort((a, b) => a - b).at(-1)
export const KEYED_ON_THE_CARD_DECISION = ['merge', 'update']
export const reviewInputOf = (prBody: string | null, cardBody: unknown): BusReviewInput | undefined => prBody !== null && BODY_SHA.test(prBody) ? { prBody, cardBody: answerCardBodyOf({ card_body: cardBody }) ?? null } : undefined

export function openCandidatesOn(db: DatabaseSync, ts: string, queue: BusQueueName, rows: BusCandidate[], rules: BusCandidateRules): BusQueuedTask[] {
  return rows.filter(row => rules.mayRequeue(db, ts, { queue, pr: row.pr, head: row.head })).map((row) => {
    const cardBody = QUEUES_OF_A_CARD_BODY.includes(queue as Queue) ? answerCardBodyOf(row) : undefined
    return {
      queue,
      cardId: row.card_id,
      pr: row.pr ?? undefined,
      head: row.head ?? undefined,
      stop: row.stop ?? undefined,
      cardBody,
      input: queue === 'review' && row.body_sha !== undefined ? reviewInputOf(row.body_sha, row.card_body) : undefined,
      base: queue === 'witness' && cardBody !== undefined ? row.witness_base ?? undefined : undefined,
      prBody: queue === 'merge' && BODY_SHA.test(row.body_sha ?? '') ? row.body_sha! : undefined,
      action: QUEUES_OF_AN_ACTION.includes(queue as Queue) ? row.action : undefined,
      decision: KEYED_ON_THE_CARD_DECISION.includes(queue) ? latestDecisionOf(rules.decisionsAt(db, ts), row.card_id) : undefined,
    }
  })
}

export function closedWaitsIn(db: DatabaseSync): string[] {
  return (db.prepare(`SELECT id FROM ${OWNER_WAITS_TABLE} WHERE state = 'closed'`).all() as { id: string }[]).map(wait => wait.id)
}

export function admittedRows<Row>(db: DatabaseSync, query: string, admits: (row: Row) => boolean): Row[] {
  return (db.prepare(query).all() as Row[]).filter(admits)
}

export function currentLaneIn(store: BusFakeStore, card: number): string | null {
  const assigned = store.events({ types: [LANE_ASSIGNED], card }).at(-1)
  const ended = assigned !== undefined && store.events({ types: [CARD_DROPPED, CARD_CLOSED, MERGE_DONE], card, since: assigned.id }).length > 0
  return typeof assigned?.data?.lane === 'string' && !ended ? assigned.data.lane : null
}

export const CARD_RELEASED: EventType = 'card.released'
const RED_OUTSIDE_THE_CHANGE = /^[\s>*`-]*(outside the change: (\S+) > .+ — .+; CI judges)/gm
const RED_OF_THE_CARD = /^[\s>*`-]*failed: /m
const BESIDE_THE_QUESTION = /^[\s>*`-]*(?:no PR|PR #\d+|verification: (?:measurement|code-reading|run|review|mutation|browser|human-gate))[\s.*`]*$/
const MESSAGE_OF_A_RED = / — (?:Error: )?(.+); CI judges$/
const TEST_SUFFIX = /(?:\.(?:test|spec))?\.\w+$/
const SAID_AS_A_RED = /^\s*(?::|,|(?:and|is|are|was|were|timed)\b)/
const GATE_PHRASES = [
  /\b(?:may|can|could|should) the bus push(?: it| the tree)?(?: anyway)?\b/gi,
  /\boutside the (?:touches|change)(?: of (?:the|this) card)?\b/gi,
  /\b(?:all )?(?:the )?witness(?:es)? (?:is|are|stay|stayed) green\b/gi,
  /\bCI judges\b/gi,
  /\b\d+ ?m?s\b/gi,
  /свидетели зел[её]ные/gi,
]
const GATE_WORDS = new Set('a an the is are was were and both in on at of by with under test tests file files red reds time timed out timeout timeouts time-out time-outs sandbox machine load loaded overload overloaded refusal refusals gate prepush pre-push в на и из-за под тест тесты гейт красный красная красные песочница песочнице песочницы таймаут таймауты нагрузка нагрузки нагрузкой'.split(' '))

const isGateWord = (word: string): boolean => GATE_WORDS.has(word.toLowerCase())
const stemOfFile = (file: string): string => file.slice(file.lastIndexOf('/') + 1).replace(TEST_SUFFIX, '')
const redsOutsideTheChange = (gate: string): { line: string, file: string }[] => [...gate.matchAll(RED_OUTSIDE_THE_CHANGE)].map(([, line, file]) => ({ line, file }))

export function timeoutUnderLoadOutside(question: string, outsideTouches: (paths: readonly string[]) => readonly string[], gate: string): boolean {
  const reds = redsOutsideTheChange(gate)
  const files = [...new Set(reds.map(red => red.file))]
  if (files.length === 0 || RED_OF_THE_CARD.test(gate) || outsideTouches(files).length !== files.length)
    return false
  const [first = '', ...rest] = question.trim().split('\n')
  let asked = [first, ...rest.filter(line => !BESIDE_THE_QUESTION.test(line))].join('\n')
  if (asked === '')
    return true
  for (const { file, line } of reds)
    asked = asked.split(line).join(file).split(MESSAGE_OF_A_RED.exec(line)?.[1] ?? line).join(' ')
  let named = false
  let left = asked.replace(/[\w@./-]*\w/g, (word, at: number) => {
    const isARed = files.some(file => file === word || file.endsWith(`/${word}`) || (stemOfFile(file) === word && !isGateWord(word) && (word.includes('-') || SAID_AS_A_RED.test(asked.slice(at + word.length)))))
    named ||= isARed
    return isARed ? ' ' : word
  })
  for (const phrase of GATE_PHRASES)
    left = left.replace(phrase, ' ')
  return named && (left.match(/[\p{L}\p{N}_@#./-]*[\p{L}\p{N}_]/gu) ?? []).every(isGateWord)
}

const FAKE_INSTANCE_VARIABLE = 'BUS_INSTANCE'
const FAKE_GENERATION_VARIABLE = 'BUS_GENERATION'
export const FAKE_UNHANDED = 'unhanded'

export function handedInstance(env: NodeJS.ProcessEnv): Pick<ExecutorStart, 'instance' | 'generation'> {
  return { instance: env[FAKE_INSTANCE_VARIABLE] || FAKE_UNHANDED, generation: env[FAKE_GENERATION_VARIABLE] || FAKE_UNHANDED }
}

type FakeBusWrite = <T>(write: (db: DatabaseSync) => T) => T
type FakeIdentity = (pid: number) => Pick<ExecutorStart, 'pid' | 'pgid' | 'lstart'> | null

interface FakeChildRun extends Pick<ExecutorStart, 'taskKey' | 'kind' | 'tree'> {
  actor: string
}

export class FakeChildLog {
  constructor(private readonly write: FakeBusWrite, private readonly tasks: TaskBusOnFakeStore, private readonly identity: FakeIdentity, private readonly clock: () => Date = () => new Date(), private readonly env: NodeJS.ProcessEnv = {}) {}

  started({ actor, kind, taskKey: key, tree }: FakeChildRun, pid: number): boolean {
    return this.recorded((db) => {
      const identity = this.identity(pid)
      return identity !== null && this.tasks.recordChildStarted(db, this.clock().toISOString(), actor, { mode: 'child', ...handedInstance(this.env), ...identity, kind, taskKey: key, tree })
    })
  }

  ended({ actor, taskKey: key }: FakeChildRun, pid: number, exit: number | null, signal: string | null): boolean {
    return this.recorded(db => this.tasks.recordChildEnded(db, this.clock().toISOString(), actor, { instance: handedInstance(this.env).instance, pid, taskKey: key, exit, signal }))
  }

  async around(run: FakeChildRun, spawn: (started: (pid: number) => (signal: NodeJS.Signals) => void) => Promise<number>): Promise<number> {
    const child: { pid: number | null, exit: number | null, signal: NodeJS.Signals | null } = { pid: null, exit: null, signal: null }
    try {
      child.exit = await spawn((pid) => {
        child.pid = this.started(run, pid) ? pid : null
        return (signal) => {
          child.signal = signal
        }
      })
      return child.exit
    }
    finally {
      if (child.pid !== null)
        this.ended(run, child.pid, child.signal === null ? child.exit : null, child.signal)
    }
  }

  private recorded(record: (db: DatabaseSync) => boolean): boolean {
    try {
      return this.write(record)
    }
    catch {
      return false
    }
  }
}

export function childLogOn(tasks: TaskBusOnFakeStore): new (write: FakeBusWrite, identity: FakeIdentity, clock?: () => Date, env?: NodeJS.ProcessEnv) => FakeChildLog {
  return class extends FakeChildLog {
    constructor(write: FakeBusWrite, identity: FakeIdentity, clock?: () => Date, env?: NodeJS.ProcessEnv) {
      super(write, tasks, identity, clock, env)
    }
  }
}

export function machineOverloadedLine(cardId: number, question: string, gate: string): string {
  const said = [question, ...redsOutsideTheChange(gate).map(red => red.line)].filter(part => part !== '')
  return `машина перегружена: the gate of card #${cardId} named every red as outside the change, a sandbox refusal or a timeout under load; that is not a card failure and not a question for the owner — the bus pushes the tree and CI judges: ${said.join('; ')}`
}

export function busWriteOn(openBus: (file: string) => DatabaseSync): (busPath: string) => FakeBusWrite {
  return busPath => (write) => {
    const db = openBus(busPath)
    try {
      return write(db)
    }
    finally {
      db.close()
    }
  }
}
export const FAKE_SLOTS_VARIABLE_PREFIX = 'CONSTRUCT_BUS_SLOTS_'
export const FAKE_NODE_PID = 1
export const NODE_EQUIVALENCE: EventType = 'node.equivalence'

export function workerStartOf(worker: string, { pid, started }: HolderStart, env: NodeJS.ProcessEnv, own: BusProcessIdentity | null): WorkerStart {
  const ofThisPid = own?.pid === pid ? own : null
  return { worker, pid, started, ...handedInstance(env), pgid: ofThisPid?.pgid ?? null, lstart: ofThisPid?.lstart ?? started }
}

export function beatsIn(db: DatabaseSync, type: string): { process: string, ts: string, data: EventData }[] {
  return (db.prepare(`SELECT process, ts, payload FROM ${HEARTBEATS} WHERE type = ?`).all(type) as { process: string, ts: string, payload: string }[]).map(({ process, ts, payload }) => ({ process, ts, data: dataOf(payload) ?? {} }))
}

export function processBeatsIn(db: DatabaseSync, prefix = ''): { process: string, ts: string, completed_pass: string | null }[] {
  return beatsIn(db, PROCESS_HEARTBEAT).filter(beat => beat.process.startsWith(prefix)).map(({ process, ts, data }) => ({ process, ts, completed_pass: (data.completed_pass ?? null) as string | null }))
}

export type ClosedPrOnTheBus = Parameters<WindowRequestBus['closedPrEvent']>[2]

export function cardIdsIn(store: BusFakeStore): number[] {
  return [...new Set(store.events({ withCard: true, legacy: EITHER_JOURNAL }).map(event => event.card_id!))]
}

export function ownerWaitClosedOn(store: BusFakeStore, ts: string, actor: string, id: string, answer: string, request: number): boolean {
  const { user_version: reducedThrough } = store.db.prepare('PRAGMA user_version').get() as { user_version: number }
  if (store.events({ types: [OWNER_WAIT_CLOSED], since: reducedThrough }).some(closed => closed.data?.id === id))
    return false
  return store.append({ ts, type: OWNER_WAIT_CLOSED, actor, cardId: null, pr: null, head: null, dedupeKey: `${OWNER_WAIT_CLOSED}:${id}:${request}`, payload: { id, answer, request }, legacy: false })
}

export function reopeningIn(store: BusFakeStore, pr: number): number | null {
  const closedAt = store.events({ types: [PR_CLOSED], pr, legacy: EITHER_JOURNAL }).at(-1)?.id
  return closedAt === undefined ? null : store.events({ types: [PR_OBSERVED], pr, since: closedAt, legacy: EITHER_JOURNAL })[0]?.id ?? null
}

export function closedKeyOf(pr: number, reopening: number | null): string {
  return `pr:${pr}:closed${reopening === null ? '' : `:after-${reopening}`}`
}

export function prClosedAfter(reopening: number | null, ts: string, { pr, cardId, merged, branch, commit, mergedBy, mergedAt }: ClosedPrOnTheBus): BusEvent {
  const named = Object.entries({ branch, commit, merged_by: mergedBy, merged_at: mergedAt }).filter(([, value]) => value !== null && value !== undefined)
  return { ts, type: PR_CLOSED, actor: NETWATCH_ACTOR, cardId, pr, head: null, dedupeKey: closedKeyOf(pr, reopening), payload: { merged, ...Object.fromEntries(named) }, legacy: false }
}

export const FAKE_DATABASE_LOCKED = 'database is locked'

export const FAKE_SWITCH_FLAG = '--on'

export const FAKE_TREE_LEFT = 'tree_left'

export interface FakeCloseParts {
  contract: MergeExecutorBus & Pick<FileReadsOnFakeStore, 'open'>
  readOnlyPortAt: CardCloseBus['readOnlyPortAt']
  worktreeHome: (env: NodeJS.ProcessEnv) => string
  writtenBeforeHistoryEnds: (payload: Record<string, unknown>) => boolean
}

export function cardTreeRootsOnFake(worktreeHome: FakeCloseParts['worktreeHome']): CardCloseBus['cardTreeRoots'] {
  return (env, busPath, repo) => {
    const perBus = busWorktreeHomeOf(busPath)
    return { homes: [worktreeHome(env), worktreeHome({}), perBus, repo.slice(0, repo.lastIndexOf('/'))], perBus }
  }
}

export function unclosedOwnerWaitCardsIn(store: BusFakeStore): number[] {
  const closed = new Set(store.events({ types: [OWNER_WAIT_CLOSED] }).map(event => event.data?.id))
  return store.events({ types: [OWNER_WAIT_OPENED], withCard: true }).filter(opened => !closed.has(opened.data?.id)).map(opened => opened.card_id!)
}
