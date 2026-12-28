import type { DatabaseSync } from 'node:sqlite'
import type { backfillPendingSliceParents } from '../../../core/card/card-bodies.js'
import type { EventType } from '../../../core/events/events.js'
import type { BusContract, BusDerived, BusMayRequeue, BusQueueRow, BusQueueSource, BusRequeueRow, BusReviewTaskRow } from '../../../core/ports/bus-contract.js'
import type { QueueBus } from '../../../core/repositories/queue-repository.js'
import type { QueuedTask } from './names.js'
import type { RejectionClass } from './store.js'
import { answerCardBodyOf, keyOf, segmentsOfKey } from './keys.js'
import { queueEvent } from './lease.js'
import { CARD_ADMITTED, CARD_CLOSED, CARD_VERIFIED, COMPLETED, DOWNGRADE_WAIT_OPEN, FAILURES_TO_STOP, LAUNCH_STOP_WITH_NO_PULL_REQUEST, LEASED, QUESTION_AGENT, QUESTION_OWNER, QUEUED, REVIVED, STALE_ADMISSION, STOPPED, SUPERSEDED, TASK_REQUEUED } from './names.js'
import { TaskQueueFake } from './queue.js'
import { admissionsIn, cardBodyIn, closedWaitsIn, fakeEventsWhere, identityOfRow, KEYED_ON_THE_CARD_DECISION, latestDecisionOf, latestTurnIn, MERGED_CARDS_OF_THE_QUERY, mergeRowsIn, openCandidatesOn, ownerWaitOpenedOn, POLICY_DENIED, replacesTheAdmission, rerunDueIn, reviewInputOf, tasksOf } from './readings.js'
import { BusFakeStore, EITHER_JOURNAL } from './store.js'

const FAKE_SQL = { cardBody: 'fake_card_body', latestTurn: 'fake_latest_turn', sentToUpdate: 'fake_merge_sent_to_update', updateDue: 'fake_dependency_update_due', held: 'fake_held_by_a_dependency', rerunDue: 'fake_rerun_due' }

function mergeSentToUpdateIn(store: BusFakeStore, pr: number, head: string): number | null {
  return store.events({ types: [POLICY_DENIED], pr, head }).filter(({ data }) => data?.command === 'merge' && data.reason === 'needs_update').at(-1)?.id ?? null
}

export function registerFakeQueueFunctions(rejection: RejectionClass, db: DatabaseSync, mergedCards: (db: DatabaseSync) => readonly number[]): void {
  const store = new BusFakeStore(db, rejection)
  const tasks = new TaskQueueFake(store, {})
  const merged = (): readonly number[] => MERGED_CARDS_OF_THE_QUERY.get(db) ?? mergedCards(db)
  const unmerged = (card: number): boolean => tasks.unmergedDependenciesOf(merged(), card).length > 0
  const due = (card: number, pr: unknown, head: unknown): boolean => pr !== null && head !== null && tasks.dependencyUpdateDueOn(merged(), { card, pr: Number(pr), head: String(head) })
  db.function(FAKE_SQL.cardBody, card => card === null ? null : cardBodyIn(store, Number(card)))
  db.function(FAKE_SQL.latestTurn, card => card === null ? null : latestTurnIn(store, Number(card)))
  db.function(FAKE_SQL.sentToUpdate, (pr, head) => pr === null || head === null ? null : mergeSentToUpdateIn(store, Number(pr), String(head)))
  db.function(FAKE_SQL.updateDue, (card, pr, head) => card === null ? 0 : Number(due(Number(card), pr, head)))
  db.function(FAKE_SQL.held, (card, pr, head) => card === null ? 0 : Number(unmerged(Number(card)) || due(Number(card), pr, head)))
  db.function(FAKE_SQL.rerunDue, (pr, head) => pr === null || head === null ? 0 : Number(rerunDueIn(store, Number(pr), String(head))))
}

export const FAKE_QUEUE_SQL = {
  eventsWhere: fakeEventsWhere,
  anEventWhere: (alias: string, condition: string): string => `EXISTS (${fakeEventsWhere(alias, '1', condition)})`,
  latestEventIdWhere: (alias: string, condition: string): string => `(SELECT max(${alias}.id) FROM events AS ${alias} WHERE ${condition})`,
  cardBodyShaOf: (card: string): string => `${FAKE_SQL.cardBody}(${card})`,
  latestTurnOf: (card: string): string => `${FAKE_SQL.latestTurn}(${card})`,
  aTaskInFlight: (queue: string, match: string): string => `EXISTS (SELECT 1 FROM tasks AS live WHERE live.queue = '${queue}' AND ${match} AND live.state IN ('queued', 'leased'))`,
  anOpenQuestion: (answered: (stop: string) => string): string => `(json_extract(stop.payload, '$.reason') = '${QUESTION_AGENT}' OR (json_extract(stop.payload, '$.reason') = '${QUESTION_OWNER}' AND NOT ${answered('stop')}))`,
  aMergeSentToUpdate: `${FAKE_SQL.sentToUpdate}(prs.pr, prs.head)`,
  aDependencyUpdateDue: `${FAKE_SQL.updateDue}(prs.card_id, prs.pr, prs.head)`,
  heldByADependency: `${FAKE_SQL.held}(prs.card_id, prs.pr, prs.head)`,
  aRerunDue: `(${FAKE_SQL.rerunDue}(prs.pr, prs.head) = 1)`,
}

const UNENDED_WINDOW_SHARDS = `SELECT issued.id AS event_id, json_extract(issued.payload, '$.id') AS id, json_extract(issued.payload, '$.until') AS until FROM events issued
  WHERE issued.type = 'shard.issued' AND json_extract(issued.payload, '$.window') = 1
    AND NOT EXISTS (SELECT 1 FROM events ended WHERE ended.type IN ('shard.revoked', 'shard.expired') AND json_extract(ended.payload, '$.id') = json_extract(issued.payload, '$.id'))`
export const FAKE_LATER_SHARDS = {
  named: `SELECT issued.id AS event_id, json_extract(issued.payload, '$.id') AS id FROM events issued
  WHERE issued.type = 'shard.issued' AND (issued.card_id = tasks.card_id OR issued.pr = tasks.pr)
    AND NOT EXISTS (SELECT 1 FROM events used WHERE used.type = 'shard.used' AND json_extract(used.payload, '$.id') = json_extract(issued.payload, '$.id'))`,
  window: `${UNENDED_WINDOW_SHARDS} AND json_extract(issued.payload, '$.until') > ?`,
}

function ofAnEarlierAdmission(store: BusFakeStore, row: BusQueueRow): boolean {
  const { generation } = identityOfRow(row)
  return generation !== undefined && replacesTheAdmission(admissionsIn(store, row.card_id), generation)
}

function requeued(store: BusFakeStore, ts: string, row: BusRequeueRow, mayRequeue: BusMayRequeue): boolean {
  const continuesADecision = row.cause === undefined && row.queue === 'answer' && identityOfRow(row).decision !== undefined
  if (ofAnEarlierAdmission(store, row) || !(continuesADecision || mayRequeue(store.db, ts, row)))
    return false
  const event = queueEvent(ts, TASK_REQUEUED, identityOfRow(row), undefined, { failure: row.failure, ...(row.fault === true ? { fault: true } : {}), ...(row.cause === undefined ? {} : { cause: row.cause }) })
  return store.within(() => new TaskQueueFake(store, {}).appendedAndReduced({ ...event, dedupeKey: `${event.dedupeKey}:${row.failure}` }))
}

function derivedOn(store: BusFakeStore, ts: string, sources: readonly BusQueueSource[], mayRequeue: BusMayRequeue): BusDerived {
  const { db } = store
  const tasks = new TaskQueueFake(store, {})
  const queued: string[] = []
  for (const row of tasksOf(store, {}).filter(task => [QUEUED, LEASED, STOPPED].includes(task.state) && task.pr === null && task.head === null) as unknown as BusQueueRow[]) {
    if (ofAnEarlierAdmission(store, row))
      tasks.withdrawTask(ts, identityOfRow(row), STALE_ADMISSION)
  }
  for (const source of sources)
    queued.push(...(source.requeue?.(db, ts) ?? []).filter(row => requeued(store, ts, row, mayRequeue)).map(row => row.task_key))
  for (const source of sources)
    source.settle?.(db, ts)
  for (const source of sources)
    queued.push(...(source.enqueue?.(db, ts) ?? []).filter(task => tasks.queueTask(ts, task as QueuedTask)).map(task => keyOf(task as QueuedTask)))
  return { queued, superseded: [] }
}

const SLICE_PARENTS_BACKFILLED: EventType = 'slice.parents.backfilled'

export function sliceParentsOnceOnFakeStore(rejection: RejectionClass, contract: BusContract, backfill: typeof backfillPendingSliceParents): (db: DatabaseSync, ts: string) => ReturnType<typeof backfillPendingSliceParents> | null {
  return (db, ts) => new BusFakeStore(db, rejection).events({ types: [SLICE_PARENTS_BACKFILLED] }).length > 0 ? null : backfill(contract, db, ts)
}

export function queueBusOnFakeStore(rejection: RejectionClass, contract: BusContract, cards: QueueBus['cards']): QueueBus {
  const storeOf = (db: DatabaseSync): BusFakeStore => new BusFakeStore(db, rejection)
  const byKey = <Row extends { task_key: string }>(rows: Row[]): Row[] => rows.sort((a, b) => a.task_key < b.task_key ? -1 : 1)
  const withTheCardBody: QueueBus['withTheCardBody'] = (db, row) => ({ ...row, card_body: cardBodyIn(storeOf(db), row.card_id) })
  return {
    events: (db, query) => storeOf(db).events(query),
    byId: contract.byId,
    latest: (db, query) => storeOf(db).events({ ...query, newestFirst: true, limit: 1 })[0] ?? null,
    appendEvent: contract.appendEvent,
    inTransaction: (db, work) => storeOf(db).within(work),
    openOwnerWait: (db, ts, actor, ask) => ownerWaitOpenedOn(storeOf(db), closedWaitsIn(db), ts, actor, ask),
    allTasks: db => tasksOf(storeOf(db), {}),
    tasksOfQueue: (db, queue) => tasksOf(storeOf(db), { queue }),
    cards,
    reviewTasks: db => byKey(tasksOf(storeOf(db), { queue: 'review' }) as BusReviewTaskRow[]),
    withTheCardBody,
    openCandidates: openCandidatesOn,
    mergeCandidateRows: (db, prs, mergedCards) => mergeRowsIn(storeOf(db), prs, mergedCards, true).map(row => withTheCardBody(db, row)),
    closeCandidateRows: (db, prs) => {
      const store = storeOf(db)
      const revives = store.events({ types: [CARD_ADMITTED] }).filter(event => event.data?.source === REVIVED)
      const closed = new Set(store.events({ types: [CARD_CLOSED], legacy: EITHER_JOURNAL }).filter(end => !revives.some(revived => revived.card_id === end.card_id && revived.id > end.id)).map(event => event.card_id))
      const verified = store.events({ types: [CARD_VERIFIED], withCard: true, withPr: true })
      const rows = new Map(verified.map(event => [`${event.pr}:${event.card_id}`, { pr: event.pr!, card: event.card_id! }]))
      return [...rows.values()].sort((a, b) => a.pr - b.pr || a.card - b.card).flatMap(({ pr, card }) => {
        const pull = prs.find(each => each.pr === pr && each.state === 'merged' && each.card_id !== null && each.head !== null)
        const shared = verified.some(event => event.pr === pr && event.card_id === card && typeof event.data?.sharedBy === 'string')
        return pull !== undefined && (pull.card_id === card || shared) && !closed.has(card) ? [{ pr, card_id: card, head: pull.head }] : []
      })
    },
    answersOfAnOldCardBody: db => byKey(tasksOf(storeOf(db), { queue: 'answer' }) as BusReviewTaskRow[]).filter((task) => {
      const current = answerCardBodyOf({ card_body: cardBodyIn(storeOf(db), task.card_id) })
      const keyed = segmentsOfKey('answer', task.task_key).cardBody
      return current !== undefined && keyed !== current && (task.state === QUEUED || (task.state === LEASED && keyed !== undefined))
    }),
    deriveQueues: (db, ts, sources, mayRequeue) => derivedOn(storeOf(db), ts, sources, mayRequeue),
    supersedeTask: (db, ts, task) => new TaskQueueFake(storeOf(db), {}).supersedeTask(ts, task as QueuedTask),
    withdrawTask: (db, ts, task, reason) => new TaskQueueFake(storeOf(db), {}).withdrawTask(ts, task as QueuedTask, reason),
    identityOfRow,
    keyOf: task => keyOf(task as QueuedTask),
    reviewInputOf,
    inPrOrder: prs => [...prs].sort((a, b) => a.pr - b.pr),
    onTheHead: (task, pr) => task.pr === pr.pr && task.head !== null && task.head === pr.head,
    supersededByTheHeadOrTheCardDecision: (rows, decisions, identityOf) => rows.filter((row) => {
      const task = identityOf(row)
      return row.head_moved === 1 || (KEYED_ON_THE_CARD_DECISION.includes(task.queue) && task.decision !== latestDecisionOf(decisions, task.cardId))
    }),
    states: { leased: LEASED, completed: COMPLETED, stopped: STOPPED, superseded: SUPERSEDED, fault: 'fault' },
    liveStates: [QUEUED, LEASED],
    underAPrBody: ':pr-body-',
    failuresToStop: FAILURES_TO_STOP,
    downgradeWaitOpen: DOWNGRADE_WAIT_OPEN,
    launchStopKey: LAUNCH_STOP_WITH_NO_PULL_REQUEST,
  }
}
