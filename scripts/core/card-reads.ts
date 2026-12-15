import type { DatabaseSync } from 'node:sqlite'
import { CARD_ADMITTED, CARD_ANSWERED, CARD_STARTED, CARD_STOPPED, CARD_WAITING, OWNER_WAIT_CLOSED, OWNER_WAIT_OPENED, QUESTION_AGENT, UPDATE_DONE, WITNESS_DOWNGRADE } from './events.js'

export interface CardWithItsLine {
  id: number
  state: string | null
  pr: number | null
  line: string | null
  body: boolean
  event_id: number
}

export interface CardBodyLane {
  card_id: number
  lane: string | null
  who: string | null
  priority: string | null
  depends: unknown[]
}

export interface LastHeartbeat {
  ts: string
  pr: number | null
  head: string | null
  step: string | null
  session: string | null
}

export interface CardOwnerWait<Need extends string = string> {
  id: string
  need: Need
  text: string
  command: string | null
  card: number | null
  pr: number | null
  since: string
  lifter: 'owner' | 'window'
  decision: string | null
}

export interface CardOfStop {
  state: string | null
  pr: number | null
}

export interface OpenDecisionWait {
  id: string
  text: string
}

export interface OwnerWaitRow {
  id: string
  state: string
  need: string
  card_id: number | null
  pr: number | null
}

export interface OpenCardWait {
  id: string
  need: string | null
  card: number
  since: string | null
  event_id: number
}

export interface CardBodyLine {
  card_line: string | null
  branch: string | null
  lane: string | null
}

export interface CardOfWho {
  id: number
  state: string | null
  pr: number | null
}

export interface CardEventRow {
  ts: string
  pr: number | null
  head: string | null
  data: Record<string, unknown> | null
}

export type EitherJournal = 'either'

export interface CardEventsQuery {
  types?: readonly string[]
  card?: number
  ids?: readonly number[]
  legacy?: boolean | EitherJournal
}

export interface CardEvent {
  id: number
  type: string
  data: Record<string, unknown> | null
}

export interface StandingStop {
  id: number
  payload: Record<string, unknown>
}

export interface ClosedWait {
  id: string
  event_id: number
  type: string
}

export interface ClosedWaitAnswer {
  id: string
  answer: string | null
}

export interface AdmittedBody {
  admission_event_id: number
  touches: unknown[]
  creates: unknown[]
}

export interface CardDependent {
  id: number
  text: string
}

export type EventsWhere = (alias: string, columns: string, condition: string) => string

export interface CardEventReads {
  eitherJournal: EitherJournal
  events: (query: CardEventsQuery) => CardEvent[]
  latest: (query: CardEventsQuery) => CardEvent | null
  lastLaneTurns: () => Map<number, string>
  waitIdsClosedByAnEvent: () => Set<unknown>
  decisionsOfWaitOpenings: (ids: readonly string[]) => Map<string, string | null>
  latestSessionHeartbeat: (card: number) => CardEventRow | null
}

export interface CardReads<Need extends string = string> {
  cardsWithTheirLines: () => CardWithItsLine[]
  cardBodyLanes: () => CardBodyLane[]
  lanesOfCards: () => Map<number, string | null>
  linkedPrs: () => Map<number, number>
  stateEventsOfCardsIn: (states: readonly string[]) => Map<number, number>
  lastHeartbeat: (card: number) => LastHeartbeat | null
  openOwnerWaits: () => CardOwnerWait<Need>[]
  cardsWithAState: () => Map<number, string>
  cardsAmong: (cardIds: readonly number[]) => Map<number, CardOfStop>
  closedWaitIds: () => string[]
  waitStatesAmong: (ids: readonly string[]) => Map<string, string>
  openWaitEventsByCard: () => Map<number, number[]>
  openDecisionWaitsOfCard: (cardId: number) => OpenDecisionWait[]
  ownerWaitOf: (id: string) => OwnerWaitRow | null
  openWaitsOfCard: (cardId: number) => OwnerWaitRow[]
  openCardWaits: () => OpenCardWait[]
  bodyLineOf: (cardId: number) => CardBodyLine | null
  cardsOfWho: (who: string) => CardOfWho[]
  cardStatesAmong: (cardIds: readonly number[]) => Map<number, string | null>
  stateEventsAmong: (state: string, cardIds: readonly number[]) => Map<number, number>
  standingStopOf: (cardId: number) => StandingStop | null
  closedWaitTextsOf: (cardId: number) => string[]
  closedWaitsOfCard: (cardId: number) => ClosedWait[]
  closedWaitAnswersOfCard: (cardId: number) => ClosedWaitAnswer[]
  downgradeWaitOpenOn: (cardId: number) => boolean
  openWaitPrsOf: (need: string) => Set<number>
  admittedBodyOf: (cardId: number) => AdmittedBody | null
  dependentsInStateOf: (cardId: number, state: string) => CardDependent[]
}

export interface CardBusEventsQuery extends CardEventsQuery {
  pr?: number | null
  task?: string
  since?: number
  before?: number
  keys?: readonly string[]
  mentions?: string
  notBy?: string
  withCard?: boolean
  newestFirst?: boolean
  limit?: number
}

export interface CardBusEvent extends CardEvent {
  ts: string
  actor: string | null
  card_id: number | null
  pr: number | null
  head: string | null
  dedupe_key: string
  payload: string
  legacy: boolean
}

export interface CardBusTask {
  task_key: string
  queue: string
  card_id: number
  pr: number | null
  head: string | null
  state: string
  lease_gen: number
  lease_until: string | null
  failures: number
  event_id: number
}

export interface CardBusTaskFilter {
  queue?: string
  state?: string
  after?: number
}

export interface CardBusAppend {
  ts: string | null
  type: string
  actor: string | null
  cardId: number | null
  pr: number | null
  head: string | null
  dedupeKey: string
  payload: unknown
  legacy: boolean
}

export interface CardBusTaskIdentity {
  queue: string
  cardId: number
  pr?: number
  head?: string
}

export interface CardBusPr {
  card_id: number | null
  state: string | null
}

export type ByCard = 'card_id'

export interface CardBusOps {
  events: (query: CardBusEventsQuery) => CardBusEvent[]
  lastPer: (key: ByCard, query: CardBusEventsQuery) => CardBusEvent[]
  allTasks: () => CardBusTask[]
  tasksOfCard: (cardId: number, filter: CardBusTaskFilter) => CardBusTask[]
  tasksOfQueue: (queue: string) => CardBusTask[]
  append: (event: CardBusAppend) => boolean
  appendTask: (event: CardBusAppend) => boolean
  generationOfKey: (key: string, task: CardBusTaskIdentity) => string | undefined
  mergedCards: () => readonly number[]
  prOf: (pr: number) => CardBusPr | null
  pathsOutsideTheBody: (cardId: number, text: string) => string[]
  waitClosedBefore: (id: string, eventId: number) => boolean
  decidedOnTheCardAfter: (eventId: number, cardId: number) => boolean
  blocksOfCardLine: (line: string) => unknown[] | null
  staleLineOf: (projections: readonly string[]) => string | null
}

export type CardBus<Need extends string = string> = CardReads<Need> & CardBusOps

export const CARD_BODIES = 'card_bodies'
const OWNER_WAITS = 'owner_waits'
const OPEN_WAIT_STATE = 'open'
const CLOSED_WAIT_STATE = 'closed'

const CARDS_WITH_THEIR_LINES = `
  SELECT cards.card_id AS id, cards.state, cards.pr, body.card_line AS line, body.card_id IS NOT NULL AS body, cards.event_id
  FROM cards LEFT JOIN ${CARD_BODIES} AS body ON body.card_id = cards.card_id
  ORDER BY cards.card_id
`

const BODY_LANES = `SELECT card_id, lane, who, priority, depends FROM ${CARD_BODIES} ORDER BY card_id`

const LINKED_PRS = 'SELECT card_id, pr FROM cards WHERE pr IS NOT NULL'

const OPEN_OWNER_WAITS = `
  SELECT id, need, text, command, card_id AS card, pr, opened_at AS since
  FROM ${OWNER_WAITS}
  WHERE state = '${OPEN_WAIT_STATE}'
  ORDER BY CAST(substr(id, 2) AS INTEGER), id
`

const CLOSED_WAIT_IDS = `SELECT id FROM ${OWNER_WAITS} WHERE state = '${CLOSED_WAIT_STATE}' ORDER BY id`

const OWNER_WAIT_ROWS = `SELECT id, state, need, card_id, pr FROM ${OWNER_WAITS}`

const WAIT_ROWS_AMONG = `${OWNER_WAIT_ROWS} WHERE id IN (SELECT value FROM json_each(?))`

const WAIT_ROWS_OF_THE_CARD_IN_A_STATE = `SELECT id, state, need, card_id, pr, answer, event_id FROM ${OWNER_WAITS} WHERE card_id = ? AND state = ? ORDER BY event_id`

const OPEN_WAITS_OF_CARDS = `SELECT id, need, card_id, opened_at, event_id FROM ${OWNER_WAITS} WHERE state = '${OPEN_WAIT_STATE}' AND card_id IS NOT NULL ORDER BY event_id`

const BODY_OF_THE_CARD = `SELECT card_line, branch, lane, admission_event_id, touches, creates, text FROM ${CARD_BODIES} WHERE card_id = ?`

const OPEN_DECISION_WAITS_OF_THE_CARD = `SELECT id, text FROM ${OWNER_WAITS} WHERE need = 'decision' AND state = '${OPEN_WAIT_STATE}' AND card_id = ? ORDER BY opened_at, id`

function textOrNull(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value)
}

function numberOrNull(value: unknown): number | null {
  return value === null || value === undefined ? null : Number(value)
}

function listOf(stored: unknown): unknown[] {
  if (typeof stored !== 'string')
    return []
  const parsed = JSON.parse(stored) as unknown
  return Array.isArray(parsed) ? parsed : [parsed]
}

function textField(payload: Record<string, unknown>, key: string): string | null {
  const value = payload[key]
  return typeof value === 'string' ? value : null
}

export function cardsWithTheirLines(db: DatabaseSync): CardWithItsLine[] {
  const rows = db.prepare(CARDS_WITH_THEIR_LINES).all() as { id: number, state: unknown, pr: unknown, line: unknown, body: number, event_id: number }[]
  return rows.map(row => ({ id: Number(row.id), state: textOrNull(row.state), pr: numberOrNull(row.pr), line: textOrNull(row.line), body: Boolean(row.body), event_id: Number(row.event_id) }))
}

export function cardBodyLanes(db: DatabaseSync): CardBodyLane[] {
  const rows = db.prepare(BODY_LANES).all() as { card_id: number, lane: unknown, who: unknown, priority: unknown, depends: unknown }[]
  return rows.map(row => ({ card_id: Number(row.card_id), lane: textOrNull(row.lane), who: textOrNull(row.who), priority: textOrNull(row.priority), depends: listOf(row.depends) }))
}

function lanesOfCards(db: DatabaseSync, events: CardEventReads): Map<number, string | null> {
  const lanes = new Map<number, string | null>(cardBodyLanes(db).map(body => [body.card_id, body.lane] as const))
  for (const [card, lane] of events.lastLaneTurns())
    lanes.set(card, lane)
  return lanes
}

export function linkedPrs(db: DatabaseSync): Map<number, number> {
  const rows = db.prepare(LINKED_PRS).all() as { card_id: number, pr: number }[]
  return new Map(rows.map(row => [Number(row.card_id), Number(row.pr)]))
}

function cardsWhere(columns: string, condition?: string): string {
  return `SELECT ${columns} FROM cards${condition === undefined ? '' : ` WHERE ${condition}`}`
}

export function stateEventsOfCardsIn(db: DatabaseSync, states: readonly string[]): Map<number, number> {
  if (states.length === 0)
    return new Map()
  const rows = db.prepare(cardsWhere('card_id, event_id', `state IN (${states.map(() => '?').join(', ')})`)).all(...states) as { card_id: number, event_id: number }[]
  return new Map(rows.map(row => [Number(row.card_id), Number(row.event_id)]))
}

function lastHeartbeat(events: CardEventReads, card: number): LastHeartbeat | null {
  const row = events.latestSessionHeartbeat(card)
  if (row === null)
    return null
  const payload = row.data ?? {}
  return { ts: row.ts, pr: row.pr, head: row.head, step: textField(payload, 'step'), session: textField(payload, 'session') }
}

type StoredOpenWait<Need extends string> = Omit<CardOwnerWait<Need>, 'lifter' | 'decision'>

function storedOpenWaits<Need extends string>(db: DatabaseSync): StoredOpenWait<Need>[] {
  return db.prepare(OPEN_OWNER_WAITS).all() as unknown as StoredOpenWait<Need>[]
}

function openOwnerWaits<Need extends string>(db: DatabaseSync, events: CardEventReads): CardOwnerWait<Need>[] {
  const closed = events.waitIdsClosedByAnEvent()
  const open = storedOpenWaits<Need>(db).filter(wait => !closed.has(wait.id))
  const decisions = events.decisionsOfWaitOpenings(open.map(wait => wait.id))
  return open.map((wait) => {
    const decision = decisions.get(wait.id) ?? null
    return { ...wait, decision, lifter: decision === null ? 'owner' : 'window' }
  })
}

function cardsWithAState(db: DatabaseSync): Map<number, string> {
  return new Map(cardsWithTheirLines(db).flatMap(card => card.state === null ? [] : [[card.id, card.state] as const]))
}

function cardsAmong(db: DatabaseSync, cardIds: readonly number[]): Map<number, CardOfStop> {
  const wanted = new Set(cardIds)
  return new Map(cardsWithTheirLines(db).flatMap(card => wanted.has(card.id) ? [[card.id, { state: card.state, pr: card.pr }] as const] : []))
}

export function closedWaitIds(db: DatabaseSync): string[] {
  return (db.prepare(CLOSED_WAIT_IDS).all() as { id: string }[]).map(row => String(row.id))
}

interface StoredWaitRow {
  id: string
  state: string
  need: string
  card_id: number | null
  pr: number | null
}

function ownerWaitRowOf(row: StoredWaitRow): OwnerWaitRow {
  return { id: String(row.id), state: String(row.state), need: String(row.need), card_id: numberOrNull(row.card_id), pr: numberOrNull(row.pr) }
}

function waitRowsAmong(db: DatabaseSync, ids: readonly string[]): OwnerWaitRow[] {
  return (db.prepare(WAIT_ROWS_AMONG).all(JSON.stringify(ids)) as unknown as StoredWaitRow[]).map(ownerWaitRowOf)
}

function waitStatesAmong(db: DatabaseSync, ids: readonly string[]): Map<string, string> {
  return new Map(waitRowsAmong(db, ids).map(wait => [wait.id, wait.state]))
}

function ownerWaitOf(db: DatabaseSync, id: string): OwnerWaitRow | null {
  return waitRowsAmong(db, [id])[0] ?? null
}

interface StoredWaitOfTheCard extends StoredWaitRow {
  answer: string | null
  event_id: number
}

function waitsOfCardIn(db: DatabaseSync, cardId: number, state: string): StoredWaitOfTheCard[] {
  return db.prepare(WAIT_ROWS_OF_THE_CARD_IN_A_STATE).all(cardId, state) as unknown as StoredWaitOfTheCard[]
}

function openWaitsOfCard(db: DatabaseSync, cardId: number): OwnerWaitRow[] {
  return waitsOfCardIn(db, cardId, OPEN_WAIT_STATE).map(ownerWaitRowOf)
}

function closedWaitAnswersOfCard(db: DatabaseSync, cardId: number): ClosedWaitAnswer[] {
  return waitsOfCardIn(db, cardId, CLOSED_WAIT_STATE).map(wait => ({ id: String(wait.id), answer: textOrNull(wait.answer) }))
}

function closedWaitsOfCard(db: DatabaseSync, events: CardEventReads, cardId: number): ClosedWait[] {
  const closed = waitsOfCardIn(db, cardId, CLOSED_WAIT_STATE).map(wait => ({ id: String(wait.id), event_id: Number(wait.event_id) }))
  const types = new Map(events.events({ ids: closed.map(wait => wait.event_id), legacy: events.eitherJournal }).map(event => [event.id, event.type]))
  return closed.flatMap((wait) => {
    const type = types.get(wait.event_id)
    return type === undefined ? [] : [{ ...wait, type }]
  })
}

function downgradeWaitOpenOn(db: DatabaseSync, events: CardEventReads, cardId: number): boolean {
  const asked = waitsOfCardIn(db, cardId, OPEN_WAIT_STATE).map(wait => Number(wait.event_id))
  return events.events({ ids: asked, types: [CARD_WAITING], legacy: events.eitherJournal }).some(event => event.data?.reason === WITNESS_DOWNGRADE)
}

function closedWaitTextsOf(db: DatabaseSync, events: CardEventReads, cardId: number): string[] {
  const closed = new Set(closedWaitIds(db))
  return events.events({ types: [OWNER_WAIT_OPENED], card: cardId })
    .flatMap(opened => closed.has(String(opened.data?.id)) && typeof opened.data?.text === 'string' ? [opened.data.text] : [])
}

function openWaitPrsOf(db: DatabaseSync, need: string): Set<number> {
  return new Set(storedOpenWaits(db).flatMap(wait => wait.need === need && wait.pr !== null ? [Number(wait.pr)] : []))
}

function openWaitsWithACard(db: DatabaseSync): OpenCardWait[] {
  const rows = db.prepare(OPEN_WAITS_OF_CARDS).all() as { id: string, need: unknown, card_id: number, opened_at: unknown, event_id: number }[]
  return rows.map(wait => ({ id: String(wait.id), need: textOrNull(wait.need), card: Number(wait.card_id), since: textOrNull(wait.opened_at), event_id: Number(wait.event_id) }))
}

function openWaitEventsByCard(db: DatabaseSync): Map<number, number[]> {
  const byCard = new Map<number, number[]>()
  for (const wait of openWaitsWithACard(db))
    byCard.set(wait.card, [...byCard.get(wait.card) ?? [], wait.event_id])
  return byCard
}

function openCardWaits(db: DatabaseSync, events: CardEventReads): OpenCardWait[] {
  const closed = events.waitIdsClosedByAnEvent()
  return openWaitsWithACard(db).filter(wait => !closed.has(wait.id))
}

function cardsOfWho(db: DatabaseSync, who: string): CardOfWho[] {
  const theirs = new Set(cardBodyLanes(db).flatMap(body => body.who === who ? [body.card_id] : []))
  return cardsWithTheirLines(db).flatMap(card => theirs.has(card.id) ? [{ id: card.id, state: card.state, pr: card.pr }] : [])
}

interface StoredBody {
  card_line: unknown
  branch: unknown
  lane: unknown
  admission_event_id: number
  touches: unknown
  creates: unknown
  text: unknown
}

function bodyOf(db: DatabaseSync, cardId: number): StoredBody | undefined {
  return db.prepare(BODY_OF_THE_CARD).get(cardId) as StoredBody | undefined
}

function bodyLineOf(db: DatabaseSync, cardId: number): CardBodyLine | null {
  const row = bodyOf(db, cardId)
  return row === undefined ? null : { card_line: textOrNull(row.card_line), branch: textOrNull(row.branch), lane: textOrNull(row.lane) }
}

function admittedBodyOf(db: DatabaseSync, cardId: number): AdmittedBody | null {
  const row = bodyOf(db, cardId)
  return row === undefined ? null : { admission_event_id: Number(row.admission_event_id), touches: listOf(row.touches), creates: listOf(row.creates) }
}

function dependentsInStateOf(db: DatabaseSync, cardId: number, state: string): CardDependent[] {
  const inState = new Set(cardsWithTheirLines(db).flatMap(card => card.state === state ? [card.id] : []))
  return cardBodyLanes(db)
    .filter(body => inState.has(body.card_id) && body.depends.includes(cardId))
    .map(body => ({ id: body.card_id, text: String(bodyOf(db, body.card_id)?.text) }))
}

function cardStatesAmong(db: DatabaseSync, cardIds: readonly number[]): Map<number, string | null> {
  return new Map([...cardsAmong(db, cardIds)].map(([card, { state }]) => [card, state]))
}

function stateEventsAmong(db: DatabaseSync, state: string, cardIds: readonly number[]): Map<number, number> {
  const wanted = new Set(cardIds)
  return new Map([...stateEventsOfCardsIn(db, [state])].filter(([card]) => wanted.has(card)))
}

const CARD_TURNS = [CARD_STOPPED, CARD_ANSWERED, CARD_STARTED]

function standingStopOf(events: CardEventReads, cardId: number): StandingStop | null {
  const turn = events.latest({ card: cardId, types: CARD_TURNS })
  return turn === null || turn.type !== CARD_STOPPED ? null : { id: turn.id, payload: turn.data ?? {} }
}

function openDecisionWaitsOfCard(db: DatabaseSync, cardId: number): OpenDecisionWait[] {
  return db.prepare(OPEN_DECISION_WAITS_OF_THE_CARD).all(cardId) as unknown as OpenDecisionWait[]
}

export function cardReadsOf<Need extends string = string>(db: DatabaseSync, events: CardEventReads): CardReads<Need> {
  return {
    cardsWithTheirLines: () => cardsWithTheirLines(db),
    cardBodyLanes: () => cardBodyLanes(db),
    lanesOfCards: () => lanesOfCards(db, events),
    linkedPrs: () => linkedPrs(db),
    stateEventsOfCardsIn: states => stateEventsOfCardsIn(db, states),
    lastHeartbeat: card => lastHeartbeat(events, card),
    openOwnerWaits: () => openOwnerWaits<Need>(db, events),
    cardsWithAState: () => cardsWithAState(db),
    cardsAmong: cardIds => cardsAmong(db, cardIds),
    closedWaitIds: () => closedWaitIds(db),
    waitStatesAmong: ids => waitStatesAmong(db, ids),
    openWaitEventsByCard: () => openWaitEventsByCard(db),
    openDecisionWaitsOfCard: cardId => openDecisionWaitsOfCard(db, cardId),
    ownerWaitOf: id => ownerWaitOf(db, id),
    openWaitsOfCard: cardId => openWaitsOfCard(db, cardId),
    openCardWaits: () => openCardWaits(db, events),
    bodyLineOf: cardId => bodyLineOf(db, cardId),
    cardsOfWho: who => cardsOfWho(db, who),
    cardStatesAmong: cardIds => cardStatesAmong(db, cardIds),
    stateEventsAmong: (state, cardIds) => stateEventsAmong(db, state, cardIds),
    standingStopOf: cardId => standingStopOf(events, cardId),
    closedWaitTextsOf: cardId => closedWaitTextsOf(db, events, cardId),
    closedWaitsOfCard: cardId => closedWaitsOfCard(db, events, cardId),
    closedWaitAnswersOfCard: cardId => closedWaitAnswersOfCard(db, cardId),
    downgradeWaitOpenOn: cardId => downgradeWaitOpenOn(db, events, cardId),
    openWaitPrsOf: need => openWaitPrsOf(db, need),
    admittedBodyOf: cardId => admittedBodyOf(db, cardId),
    dependentsInStateOf: (cardId, state) => dependentsInStateOf(db, cardId, state),
  }
}

export interface BusGlanceRow {
  newest: string | null
  waits: number
}

export function busGlanceOf(db: DatabaseSync, eventsWhere: EventsWhere): BusGlanceRow {
  const newestId = eventsWhere('newest', 'max(newest.id)', 'newest.legacy = 0')
  const newest = eventsWhere('stamp', 'stamp.ts', `stamp.id = (${newestId})`)
  const closedByAnEvent = eventsWhere('closed', `json_extract(closed.payload, '$.id')`, `closed.type = '${OWNER_WAIT_CLOSED}' AND closed.legacy = 0 AND json_extract(closed.payload, '$.id') IS NOT NULL`)
  const row = db.prepare(`SELECT (${newest}) AS newest, (SELECT count(*) FROM ${OWNER_WAITS} WHERE state = '${OPEN_WAIT_STATE}' AND id NOT IN (${closedByAnEvent})) AS waits`).get() as { newest: string | null, waits: number }
  return { newest: row.newest, waits: Number(row.waits) }
}

export function aDowngradeWaitOpenOn(card: string, eventsWhere: EventsWhere): string {
  const asked = eventsWhere('asked', '1', `asked.id = wait.event_id AND asked.type = '${CARD_WAITING}' AND json_extract(asked.payload, '$.reason') = '${WITNESS_DOWNGRADE}'`)
  return `EXISTS (SELECT 1 FROM ${OWNER_WAITS} AS wait WHERE wait.card_id = ${card} AND wait.state = '${OPEN_WAIT_STATE}' AND EXISTS (${asked}))`
}

export function cardPriorityOf(card: string): string {
  return `(SELECT body.priority FROM ${CARD_BODIES} AS body WHERE body.card_id = ${card})`
}

export function cardBodiesWhere(columns: string, condition: string): string {
  return `
  SELECT ${columns} FROM ${CARD_BODIES} AS body
  WHERE ${condition}
  ORDER BY body.card_id
`
}

export function aCardInStates(card: string, states: readonly string[]): string {
  return `EXISTS (${cardsWhere('1', `cards.card_id = ${card} AND cards.state IN (${states.map(state => `'${state}'`).join(', ')})`)})`
}

export function notACardOf(who: string): (card: string) => string {
  return card => `NOT EXISTS (SELECT 1 FROM ${CARD_BODIES} AS body WHERE body.card_id = ${card} AND body.who = '${who}')`
}

export interface QuestionPr {
  pr: number
  card_id: number | null
  head: string | null
  state: string | null
}

export interface QuestionReads extends Pick<CardBus, 'events' | 'lastPer' | 'linkedPrs' | 'cardBodyLanes' | 'downgradeWaitOpenOn'> {
  prOf: (pr: number) => QuestionPr | null
  heldByADependency: (pr: QuestionPr) => boolean
  cardBodyOf: (cardId: number) => string | null
}

export interface QuestionExclusions {
  windowWho: string
  launchStopKey: string
}

export interface QuestionCandidate {
  card_id: number
  pr: number | null
  head: string | null
  stop: number
  card_body: string | null
}

const BY_CARD: ByCard = 'card_id'
const OPEN_PR = 'open'
const TURNS_WITH_UPDATES = [...CARD_TURNS, UPDATE_DONE]

function isATurn(event: CardBusEvent): boolean {
  return event.type !== UPDATE_DONE || ((event.data?.clean === true || event.data?.clean === 1) && textOrNull(event.data.to) !== null)
}

function standsLast(reads: QuestionReads, card: number, stop: CardBusEvent): boolean {
  return !reads.events({ card, types: TURNS_WITH_UPDATES, since: stop.id }).some(isATurn)
}

function widenValues(widen: unknown): unknown[] {
  return typeof widen === 'object' && widen !== null ? Object.values(widen) : [widen]
}

function asksToWidenTheTouches(stop: CardBusEvent): boolean {
  return widenValues(stop.data?.widen).some(path => typeof path === 'string' && path !== '')
}

function askedTheSameQuestionJustBefore(reads: QuestionReads, card: number, stop: CardBusEvent): boolean {
  const before = reads.events({ card, types: TURNS_WITH_UPDATES, before: stop.id, newestFirst: true }).find(isATurn)
  return before?.type === CARD_STOPPED && before.data?.reason === QUESTION_AGENT
    && JSON.stringify(before.data.detail ?? null) === JSON.stringify(stop.data?.detail ?? null)
}

function theWindowAmendsTheCardFirst(reads: QuestionReads, card: number, stop: CardBusEvent): boolean {
  return (asksToWidenTheTouches(stop) || askedTheSameQuestionJustBefore(reads, card, stop))
    && reads.events({ card, types: [CARD_ADMITTED], since: stop.id, limit: 1 }).length === 0
}

export function questionCandidatesOn(reads: QuestionReads, { windowWho, launchStopKey }: QuestionExclusions): QuestionCandidate[] {
  const prOfCard = reads.linkedPrs()
  const windowCards = new Set(reads.cardBodyLanes().flatMap(body => body.who === windowWho ? [body.card_id] : []))
  return reads.lastPer(BY_CARD, { types: [CARD_STOPPED], withCard: true }).flatMap((stop): QuestionCandidate[] => {
    const card = stop.card_id
    if (card === null || stop.data?.reason !== QUESTION_AGENT || windowCards.has(card) || (stop.pr === null && stop.dedupe_key.startsWith(launchStopKey)))
      return []
    const number = stop.pr ?? prOfCard.get(card) ?? null
    const pr = number === null ? null : reads.prOf(number)
    if ((pr !== null && pr.state !== OPEN_PR) || !standsLast(reads, card, stop) || theWindowAmendsTheCardFirst(reads, card, stop) || reads.downgradeWaitOpenOn(card) || (pr !== null && reads.heldByADependency(pr)))
      return []
    return [{ card_id: card, pr: number, head: pr?.head ?? stop.head, stop: stop.id, card_body: reads.cardBodyOf(card) }]
  }).sort((a, b) => a.card_id - b.card_id)
}
