import type { DatabaseSync } from 'node:sqlite'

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

export interface CardEventReads {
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
}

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

const OPEN_WAIT_ROWS_OF_THE_CARD = `${OWNER_WAIT_ROWS} WHERE card_id = ? AND state = '${OPEN_WAIT_STATE}' ORDER BY event_id`

const OPEN_WAITS_OF_CARDS = `SELECT id, need, card_id, opened_at, event_id FROM ${OWNER_WAITS} WHERE state = '${OPEN_WAIT_STATE}' AND card_id IS NOT NULL ORDER BY event_id`

const BODY_LINE = `SELECT card_line, branch, lane FROM ${CARD_BODIES} WHERE card_id = ?`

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

export function stateEventsOfCardsIn(db: DatabaseSync, states: readonly string[]): Map<number, number> {
  if (states.length === 0)
    return new Map()
  const rows = db.prepare(`SELECT card_id, event_id FROM cards WHERE state IN (${states.map(() => '?').join(', ')})`).all(...states) as { card_id: number, event_id: number }[]
  return new Map(rows.map(row => [Number(row.card_id), Number(row.event_id)]))
}

function lastHeartbeat(events: CardEventReads, card: number): LastHeartbeat | null {
  const row = events.latestSessionHeartbeat(card)
  if (row === null)
    return null
  const payload = row.data ?? {}
  return { ts: row.ts, pr: row.pr, head: row.head, step: textField(payload, 'step'), session: textField(payload, 'session') }
}

function openOwnerWaits<Need extends string>(db: DatabaseSync, events: CardEventReads): CardOwnerWait<Need>[] {
  const closed = events.waitIdsClosedByAnEvent()
  const open = (db.prepare(OPEN_OWNER_WAITS).all() as unknown as Omit<CardOwnerWait<Need>, 'lifter' | 'decision'>[]).filter(wait => !closed.has(wait.id))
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

function closedWaitIds(db: DatabaseSync): string[] {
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

function openWaitsOfCard(db: DatabaseSync, cardId: number): OwnerWaitRow[] {
  return (db.prepare(OPEN_WAIT_ROWS_OF_THE_CARD).all(cardId) as unknown as StoredWaitRow[]).map(ownerWaitRowOf)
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

function bodyLineOf(db: DatabaseSync, cardId: number): CardBodyLine | null {
  const row = db.prepare(BODY_LINE).get(cardId) as { card_line: unknown, branch: unknown, lane: unknown } | undefined
  return row === undefined ? null : { card_line: textOrNull(row.card_line), branch: textOrNull(row.branch), lane: textOrNull(row.lane) }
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
  }
}
