import type { DatabaseSync } from 'node:sqlite'
import type { Fold, StoredEvent } from './stored-event.js'
import { DECISION_ARCHIVED, DECISION_IN_FORCE } from '../ports/bus-shapes.js'

export interface OwnerDecision {
  ts: string
  decisionId: number
  text: string
  cards: number[]
  supersedes?: number[]
}

export interface InForceRow {
  decisionId: number
  text: string
  cards: number[]
  source: string | undefined
  until: string | null
}

export interface ScopedDecision {
  decisionId: number
  text: string
  cards: number[]
}

export interface DecisionOfAnEvent {
  decisionId: number
  text: string
  scope: string
}

export interface DecisionRow {
  decisionId: number
  text: string
  cards: number[]
  until: string | null
  state: string
  source: string
  supersedes: number[]
  eventId: number
}

export interface DecisionEntry {
  decisionId: number
  text: string
  cards: readonly number[]
  source: string
  eventId: number
  until: string | null
}

export type StoredDecision = Omit<DecisionRow, 'eventId'> & { ts: string }

export type CardStates = ReadonlyMap<number, string | null>

export interface DecisionProjections {
  folds: readonly Readonly<Record<string, Fold>>[]
  incremental: readonly { table: string, folds: Record<string, Fold> }[]
}

export interface DecisionReads {
  inForce: () => InForceRow[]
  recordedAfter: (decisionId: number, eventId: number) => boolean
  decidedOnTheCardAfter: (eventId: number, cardId: number) => boolean
}

export interface DecisionJournal extends DecisionReads {
  netwatch: string
  holds: (decisionId: number) => boolean
  scopedInForce: () => ScopedDecision[]
  rows: () => StoredDecision[]
  numbers: () => number[]
  supersededNumbers: () => number[]
  expiredNumbers: () => number[]
  ofEvent: (eventId: number) => DecisionOfAnEvent[]
  recordedByTheOwner: () => StoredEvent[]
  actorOf: (eventId: number) => string | null
  projectedBefore: (eventId?: number) => boolean
  cardStates: (cardIds: readonly number[]) => CardStates
  cardEnded: (state: string | null) => boolean
  waitIdsAmong: (ids: readonly string[]) => string[]
  record: (decision: OwnerDecision) => boolean
  expire: (ts: string, decisionId: number, until: string) => boolean
  startProjecting: (ts: string) => boolean
  reducePending: (projections: DecisionProjections) => void
}

export interface DecisionRepository extends DecisionJournal {
  insert: (entry: DecisionEntry, supersedes: readonly number[]) => void
  putInForce: (entry: DecisionEntry) => void
  archive: (decisionId: number) => void
}

interface DecisionTableRow {
  decision_id: number
  text: string
  scope: string | null
  until: string | null
  state: string
  source: string
  supersedes: string | null
  event_id: number
}

const IN_FORCE = `SELECT * FROM decisions WHERE state = '${DECISION_IN_FORCE}' ORDER BY decision_id`
const SCOPED_IN_FORCE = `
  SELECT decision_id, text, scope FROM decisions
  WHERE state = '${DECISION_IN_FORCE}' AND json_array_length(coalesce(scope, '[]')) > 0
`
const HELD = 'SELECT 1 FROM decisions WHERE decision_id = ?'
const RECORDED_AFTER = 'SELECT 1 FROM decisions WHERE decision_id = ? AND event_id > ?'
const A_DECISION_NAMING_THE_CARD_AFTER = 'SELECT 1 FROM decisions AS answer, json_each(answer.scope) AS named WHERE answer.event_id > ? AND named.value = ? LIMIT 1'
const DECISION_ROWS = 'SELECT decision_id, text, scope, until, state, source, supersedes, event_id FROM decisions ORDER BY decision_id'
const NUMBERS = 'SELECT decision_id FROM decisions'
const SUPERSEDED = `SELECT named.value AS decision_id FROM decisions, json_each(coalesce(decisions.supersedes, '[]')) AS named`
const OF_EVENT = 'SELECT decision_id, text, scope FROM decisions WHERE event_id = ?'
const INSERT = 'INSERT INTO decisions (decision_id, text, scope, source, event_id, until, supersedes) VALUES (?, ?, ?, ?, ?, ?, ?)'
const PUT_IN_FORCE = `
  INSERT INTO decisions (decision_id, text, scope, source, event_id, until, state) VALUES (?, ?, ?, ?, ?, ?, '${DECISION_IN_FORCE}')
  ON CONFLICT (decision_id) DO UPDATE SET text = excluded.text, scope = excluded.scope, source = excluded.source, event_id = excluded.event_id, until = excluded.until, state = excluded.state
`
const ARCHIVE = `UPDATE decisions SET state = '${DECISION_ARCHIVED}' WHERE decision_id = ?`

function numbersIn(list: string | null | undefined): number[] {
  return JSON.parse(list ?? '[]') as number[]
}

function decisionIdsOf(db: DatabaseSync, sql: string): number[] {
  return (db.prepare(sql).all() as { decision_id: number }[]).map(row => Number(row.decision_id))
}

export function decisionReadsOf(db: DatabaseSync): DecisionReads {
  return {
    inForce: () => (db.prepare(IN_FORCE).all() as unknown as (Omit<DecisionTableRow, 'source'> & { source?: string })[])
      .map(row => ({ decisionId: Number(row.decision_id), text: row.text, cards: numbersIn(row.scope), source: row.source, until: row.until })),
    recordedAfter: (decisionId, eventId) => db.prepare(RECORDED_AFTER).get(decisionId, eventId) !== undefined,
    decidedOnTheCardAfter: (eventId, cardId) => db.prepare(A_DECISION_NAMING_THE_CARD_AFTER).get(eventId, cardId) !== undefined,
  }
}

export function scopedDecisionsInForce(db: DatabaseSync): ScopedDecision[] {
  return (db.prepare(SCOPED_IN_FORCE).all() as { decision_id: number, text: string, scope: string }[])
    .map(row => ({ decisionId: Number(row.decision_id), text: row.text, cards: numbersIn(row.scope) }))
}

export function holdsDecision(db: DatabaseSync, decisionId: number): boolean {
  return db.prepare(HELD).get(decisionId) !== undefined
}

export function allDecisions(db: DatabaseSync): DecisionRow[] {
  return (db.prepare(DECISION_ROWS).all() as unknown as DecisionTableRow[])
    .map(row => ({ decisionId: Number(row.decision_id), text: row.text, cards: numbersIn(row.scope), until: row.until, state: row.state, source: row.source, supersedes: numbersIn(row.supersedes), eventId: Number(row.event_id) }))
}

export function decisionNumbers(db: DatabaseSync): number[] {
  return decisionIdsOf(db, NUMBERS)
}

export function supersededDecisionNumbers(db: DatabaseSync): number[] {
  return decisionIdsOf(db, SUPERSEDED)
}

export function decisionsOfEvent(db: DatabaseSync, eventId: number): DecisionOfAnEvent[] {
  return (db.prepare(OF_EVENT).all(eventId) as { decision_id: number, text: string, scope: string | null }[])
    .map(row => ({ decisionId: Number(row.decision_id), text: row.text, scope: row.scope ?? '[]' }))
}

export function insertDecision(db: DatabaseSync, { decisionId, text, cards, source, eventId, until }: DecisionEntry, supersedes: readonly number[]): void {
  db.prepare(INSERT).run(decisionId, text, JSON.stringify(cards), source, eventId, until, JSON.stringify(supersedes))
}

export function putDecisionInForce(db: DatabaseSync, { decisionId, text, cards, source, eventId, until }: DecisionEntry): void {
  db.prepare(PUT_IN_FORCE).run(decisionId, text, JSON.stringify(cards), source, eventId, until)
}

export function archiveDecision(db: DatabaseSync, decisionId: number): void {
  db.prepare(ARCHIVE).run(decisionId)
}
