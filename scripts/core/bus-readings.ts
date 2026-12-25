import type { DatabaseSync } from 'node:sqlite'
import type { BusPanelQuery, BusPanelRow, CardEventStamp, EventKey, EventRow, EventsQuery, QueueSlotsBeat } from './events-query.js'
import type { EventType, WaitLifter } from './events.js'
import type { ReadProjection } from './projection-types.js'
import type { OwnerWaitNeed } from './stored-event.js'
import type { CardTasks, TaskRow } from './tasks-query.js'
import { existsSync } from 'node:fs'
import { busPanelRow, EITHER_JOURNAL, events, lastObjectFieldPerCard, lastPer, lastSlotsPerQueue, lastTextFieldPerCard, latest, latestOfCardWhere, newestEventsOfEachCard, stampsAmong } from './events-query.js'
import { CARD_ADMITTED, CARD_CLOSED, CARD_DROPPED, CARD_MOVED, CARD_STOPPED, LANE_ASSIGNED, MERGE_DONE, OWNER_WAIT_CLOSED, OWNER_WAIT_OPENED, QUESTION_OWNER, SESSION_HEARTBEAT } from './events.js'
import { CARDS, FOLDED_ON_APPEND, OWNER_WAITS as OWNER_WAITS_TABLE, PROJECTION_TYPES } from './projection-types.js'
import { CLOSED_WAIT, OPEN_WAIT } from './stored-event.js'
import { all as allTasks, inStates, ofCard as tasksOfCard, ofQueue as tasksOfQueue } from './tasks-query.js'

export type { BusPanelQuery, BusPanelRow, CardEventStamp, EventKey, EventRow, EventsQuery, QueueSlotsBeat } from './events-query.js'
export { EITHER_JOURNAL, eventsWhere } from './events-query.js'
export { CARDS, DECISIONS, OWNER_WAITS, PROJECTION_TYPES, REDUCED_IN_ORDER } from './projection-types.js'
export type { ReadProjection } from './projection-types.js'
export { CLOSED_WAIT, OPEN_WAIT, OWNER_WAIT_NEEDS } from './stored-event.js'

export type BusOpener = (busPath: string) => DatabaseSync

export type ReadOnlyBus = <T>(busPath: string, read: (db: DatabaseSync) => T) => T

export function withReadOnlyBus<T>(open: BusOpener, busPath: string, read: (db: DatabaseSync) => T): T {
  const db = open(busPath)
  try {
    return read(db)
  }
  finally {
    db.close()
  }
}

export const WATERMARKS = 'projection_watermarks'
export const IN_ORDER_MARK = 'snapshot'
export const DIRTY_ROWS = 'projection_dirty'
export const REBUILD_RULES_MARK = 'rebuild_rules'
export const REBUILD_RULES = 2

interface Mark {
  mark: string
  types: readonly EventType[]
}

export const CARD_TYPES_FOLDED_ON_APPEND: readonly EventType[] = FOLDED_ON_APPEND[CARDS] ?? []

function marksOf(projection: ReadProjection): readonly Mark[] {
  return [{ mark: projection, types: FOLDED_ON_APPEND[projection] ?? PROJECTION_TYPES[projection] }, { mark: IN_ORDER_MARK, types: PROJECTION_TYPES[projection] }]
}

export interface StaleProjection {
  projection: ReadProjection
  type: EventType
  latest: number
  through: number
}

export type Reading<T> = { stale: StaleProjection } | { stale: null, rows: T, at: number }

export function staleLine(stale: StaleProjection): string {
  return `${stale.projection} is stale: reduced through event ${stale.through}, behind ${stale.type} ${stale.latest}`
}

interface Latest {
  type: EventType
  latest: number
  at: string | null
  reducedAt: string | null
}

export interface Behind extends StaleProjection {
  events: number
  seconds: number | null
}

export interface LastReduced<T> {
  rows: T
  behind: Behind | null
}

const MS_PER_SECOND = 1000
const NOTHING_REDUCED = 0

function markOf(db: DatabaseSync, mark: string): number {
  const row = db.prepare(`SELECT through_event_id FROM ${WATERMARKS} WHERE projection = ?`).get(mark) as { through_event_id: number } | undefined
  return Number(row?.through_event_id ?? 0)
}

export function latestOfEachType(db: DatabaseSync, types: readonly EventType[], reduced: number = NOTHING_REDUCED): Latest[] {
  return (db.prepare(`SELECT type, max(id) AS latest, ts, (SELECT reduced.ts FROM events AS reduced WHERE reduced.id = ?) AS reduced_at FROM events WHERE legacy = 0 AND type IN (SELECT value FROM json_each(?)) GROUP BY type ORDER BY latest DESC`).all(reduced, JSON.stringify(types)) as { type: EventType, latest: number, ts: string | null, reduced_at: string | null }[])
    .map(row => ({ type: row.type, latest: Number(row.latest), at: row.ts, reducedAt: row.reduced_at }))
}

function secondsBetween(from: string | null, to: string | null): number | null {
  const lag = from === null || to === null ? Number.NaN : Date.parse(to) - Date.parse(from)
  return Number.isNaN(lag) ? null : Math.max(0, Math.round(lag / MS_PER_SECOND))
}

export function staleProjection(db: DatabaseSync, projection: ReadProjection): StaleProjection | null {
  const marks = marksOf(projection).map(each => ({ types: each.types, through: markOf(db, each.mark) }))
  const reach = (type: EventType): number => Math.max(...marks.filter(each => each.types.includes(type)).map(each => each.through))
  const behind = latestOfEachType(db, PROJECTION_TYPES[projection]).find(each => each.latest > reach(each.type))
  return behind === undefined ? null : { projection, type: behind.type, latest: behind.latest, through: reach(behind.type) }
}

function behindProjection(db: DatabaseSync, projection: ReadProjection): Behind | null {
  const stale = staleProjection(db, projection)
  if (stale === null)
    return null
  const latest = latestOfEachType(db, [stale.type], stale.through)[0]
  return { ...stale, events: stale.latest - stale.through, seconds: secondsBetween(latest?.reducedAt ?? null, latest?.at ?? null) }
}

export function copyEvent(db: DatabaseSync, projections: readonly ReadProjection[]): number {
  const types = [...new Set(projections.flatMap(projection => PROJECTION_TYPES[projection]))]
  const held = latestOfEachType(db, types).map(each => each.latest)
  return Math.max(0, ...held)
}

export function readCurrent<T>(db: DatabaseSync, projections: readonly ReadProjection[], read: () => T): Reading<T> {
  for (const projection of projections) {
    const stale = staleProjection(db, projection)
    if (stale !== null)
      return { stale }
  }
  const at = copyEvent(db, projections)
  return { stale: null, rows: read(), at }
}

export function behindLine(behind: Behind): string {
  const seconds = behind.seconds === null ? '' : ` and ${behind.seconds} s`
  return `${behind.projection} shows the last reduced list, behind by ${behind.events} events${seconds}: reduced through event ${behind.through}, behind ${behind.type} ${behind.latest}`
}

export function readLastReduced<T>(db: DatabaseSync, projections: readonly ReadProjection[], read: () => T): LastReduced<T> {
  const behind = projections.map(projection => behindProjection(db, projection)).find(each => each !== null) ?? null
  return { rows: read(), behind }
}

export type { OwnerWaitNeed } from './stored-event.js'
export type { TaskRow } from './tasks-query.js'

export interface OwnerWait {
  id: string
  need: OwnerWaitNeed
  text: string
  command: string | null
  card: number | null
  pr: number | null
  since: string
  lifter: Extract<WaitLifter, 'owner' | 'window'>
  decision: string | null
}

const LATEST_ASSIGNMENT = `SELECT id, json_extract(payload, '$.lane') AS lane, json_extract(payload, '$.reason') AS reason, json_extract(payload, '$.after') AS after FROM events WHERE legacy = 0 AND type = '${LANE_ASSIGNED}' AND card_id = ? ORDER BY id DESC LIMIT 1`

const LATEST_END = `SELECT max(id) AS id FROM events WHERE legacy = 0 AND card_id = ? AND type IN ('${CARD_DROPPED}', '${CARD_CLOSED}', '${MERGE_DONE}')`

export interface Assignment { id: number, lane: unknown, reason: unknown, after: string | null }

export function latestAssignment(db: DatabaseSync, cardId: number): Assignment | undefined {
  return db.prepare(LATEST_ASSIGNMENT).get(cardId) as Assignment | undefined
}

export function currentLane(db: DatabaseSync, cardId: number): string | null {
  const assigned = latestAssignment(db, cardId)
  if (assigned === undefined || typeof assigned.lane !== 'string')
    return null
  const ended = (db.prepare(LATEST_END).get(cardId) as { id: number | null }).id
  return ended !== null && Number(ended) > Number(assigned.id) ? null : assigned.lane
}

export interface BusCardReads {
  eitherJournal: typeof EITHER_JOURNAL
  events: (query?: EventsQuery) => EventRow[]
  latest: (query: EventsQuery) => EventRow | null
  lastPer: (key: EventKey, query?: EventsQuery) => EventRow[]
  lastObjectFieldPerCard: (type: string, field: string) => Map<number, string>
  lastSlotsPerQueue: (heartbeat: string) => QueueSlotsBeat[]
  newestEventsOfEachCard: (perCard: number) => CardEventStamp[]
  busPanelRow: (query: BusPanelQuery) => BusPanelRow
  tasksInStates: (states: readonly string[]) => TaskRow[]
  stampsAmong: (ids: readonly number[]) => Map<number, string | null>
  lastLaneTurns: () => Map<number, string>
  waitIdsClosedByAnEvent: () => Set<unknown>
  decisionsOfWaitOpenings: (ids: readonly string[]) => Map<string, string | null>
  latestSessionHeartbeat: (card: number) => EventRow | null
  allTasks: () => TaskRow[]
  tasksOfCard: (cardId: number, filter: CardTasks) => TaskRow[]
  tasksOfQueue: (queue: string) => TaskRow[]
  waitClosedBefore: (id: string, eventId: number) => boolean
  staleLineOf: (projections: readonly string[]) => string | null
}

function decisionsOfWaitOpenings(db: DatabaseSync, ids: readonly string[]): Map<string, string | null> {
  const opened = events(db, { types: [OWNER_WAIT_OPENED], keys: ids.map(id => `${OWNER_WAIT_OPENED}:${id}`), legacy: EITHER_JOURNAL })
  return new Map(opened.map(event => [event.dedupe_key.slice(OWNER_WAIT_OPENED.length + 1), (event.data?.decision ?? null) as string | null]))
}

const A_WAIT_CLOSED_BEFORE = `SELECT 1 FROM ${OWNER_WAITS_TABLE} WHERE id = ? AND state = '${CLOSED_WAIT}' AND event_id < ? LIMIT 1`

export function waitClosedBefore(db: DatabaseSync, id: string, eventId: number): boolean {
  return db.prepare(A_WAIT_CLOSED_BEFORE).get(id, eventId) !== undefined
}
export const OWNER_QUESTION_ANSWERED = 'owner_question_answered'

export function ownerQuestionAnswered(stop: string): string {
  return `(${OWNER_QUESTION_ANSWERED}(${stop}.id) = 1)`
}

export const OPEN_OWNER_STOP_OF_CARD = latestOfCardWhere('stop', `stop.type = '${CARD_STOPPED}' AND json_extract(stop.payload, '$.reason') = '${QUESTION_OWNER}' AND NOT ${ownerQuestionAnswered('stop')}`)

export function staleLineOf(db: DatabaseSync, projections: readonly string[]): string | null {
  for (const projection of projections) {
    const stale = staleProjection(db, projection as ReadProjection)
    if (stale !== null)
      return staleLine(stale)
  }
  return null
}

const OPEN_WAITS_OF_A_CARD_CLOSED = `UPDATE ${OWNER_WAITS_TABLE} SET state = '${CLOSED_WAIT}', answer = ?, event_id = ? WHERE state = '${OPEN_WAIT}' AND card_id = ?`

export function closeOpenWaitsOfCard(db: DatabaseSync, cardId: number, answer: string, eventId: number): void {
  db.prepare(OPEN_WAITS_OF_A_CARD_CLOSED).run(answer, eventId, cardId)
}

export function blocksOfCardLine(db: DatabaseSync, blocksFunction: string, line: string): unknown[] | null {
  const blocks = (db.prepare(`SELECT ${blocksFunction}(?) AS blocks`).get(line) as { blocks: string | null }).blocks
  return blocks === null ? null : JSON.parse(blocks) as unknown[]
}

export type BoundReadOnlyBus = <T>(absent: T, read: (db: DatabaseSync) => T) => T

export function readOnlyBusAt(busPath: string, openReadOnly: BusOpener): BoundReadOnlyBus {
  return (absent, read) => existsSync(busPath) ? withReadOnlyBus(openReadOnly, busPath, read) : absent
}

export function busCardReads(db: DatabaseSync): BusCardReads {
  return {
    eitherJournal: EITHER_JOURNAL,
    events: query => events(db, query),
    latest: query => latest(db, query),
    lastPer: (key, query) => lastPer(db, key, query),
    lastObjectFieldPerCard: (type, field) => lastObjectFieldPerCard(db, type, field),
    lastSlotsPerQueue: heartbeat => lastSlotsPerQueue(db, heartbeat),
    newestEventsOfEachCard: perCard => newestEventsOfEachCard(db, perCard),
    busPanelRow: query => busPanelRow(db, query),
    tasksInStates: states => inStates(db, states),
    stampsAmong: ids => stampsAmong(db, ids),
    lastLaneTurns: () => lastTextFieldPerCard(db, [CARD_ADMITTED, CARD_MOVED], 'lane'),
    waitIdsClosedByAnEvent: () => new Set(events(db, { types: [OWNER_WAIT_CLOSED] }).map(closed => closed.data?.id)),
    decisionsOfWaitOpenings: ids => decisionsOfWaitOpenings(db, ids),
    latestSessionHeartbeat: card => latest(db, { types: [SESSION_HEARTBEAT], card, legacy: EITHER_JOURNAL }),
    allTasks: () => allTasks(db),
    tasksOfCard: (cardId, filter) => tasksOfCard(db, cardId, filter),
    tasksOfQueue: queue => tasksOfQueue(db, queue),
    waitClosedBefore: (id, eventId) => waitClosedBefore(db, id, eventId),
    staleLineOf: projections => staleLineOf(db, projections),
  }
}
