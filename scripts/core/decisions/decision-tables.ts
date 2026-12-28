import type { DatabaseSync } from 'node:sqlite'
import type { Fold, StoredEvent } from '../events/stored-event.js'

export interface OwnerDecision {
  ts: string
  decisionId: number
  text: string
  cards: number[]
  supersedes?: number[]
  release?: string | null
  standing?: boolean
}

export interface InForceRow {
  decisionId: number
  text: string
  cards: number[]
  source: string | undefined
  until: string | null
  release?: string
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
  release: string | null
  standing: boolean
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

export interface RecordedEntry extends DecisionEntry {
  supersedes: readonly number[]
  release: string | null
  standing: boolean
}

export type DecisionEnd = 'until' | 'release' | 'cards' | 'archived'

export interface RecordedQuery {
  since?: number
  before?: number
  mentions?: string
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
}

export interface DecisionJournal extends DecisionReads {
  netwatch: string
  decidedOnTheCardAfter: (eventId: number, cardId: number) => boolean
  holds: (decisionId: number) => boolean
  rows: () => StoredDecision[]
  numbers: () => number[]
  importedNumbers: () => number[]
  expiredNumbers: (before?: number) => number[]
  ofEvent: (eventId: number) => DecisionOfAnEvent[]
  recordedByTheOwner: (query?: RecordedQuery) => StoredEvent[]
  actorOf: (eventId: number) => string | null
  projectedBefore: (eventId?: number) => boolean
  cardStates: (cardIds: readonly number[]) => CardStates
  cardEnded: (state: string | null) => boolean
  openReleases: () => string[]
  closedReleases: () => string[]
  waitIdsAmong: (ids: readonly string[]) => string[]
  record: (decision: OwnerDecision) => boolean
  expire: (ts: string, decisionId: number, reason: DecisionEnd) => boolean
  startProjecting: (ts: string) => boolean
  reducePending: (projections: DecisionProjections) => void
}

export interface DecisionRepository extends DecisionJournal {
  insert: (entry: RecordedEntry) => void
  putInForce: (entry: DecisionEntry) => void
  remove: (decisionId: number) => void
}

interface DecisionTableRow {
  decision_id: number
  text: string
  scope: string | null
  until: string | null
  release: string | null
  standing: number | null
  source: string
  supersedes: string | null
  event_id: number
}

type InForceTableRow = Omit<DecisionTableRow, 'source' | 'release'> & { source?: string, release?: string | null }

const IN_FORCE = 'SELECT * FROM decisions ORDER BY decision_id'
const HELD = 'SELECT 1 FROM decisions WHERE decision_id = ?'
const RECORDED_AFTER = 'SELECT 1 FROM decisions WHERE decision_id = ? AND event_id > ?'
const A_DECISION_NAMING_THE_CARD_AFTER = 'SELECT 1 FROM decisions AS answer, json_each(answer.scope) AS named WHERE answer.event_id > ? AND named.value = ? LIMIT 1'
const DECISION_ROWS = 'SELECT decision_id, text, scope, until, release, standing, source, supersedes, event_id FROM decisions ORDER BY decision_id'
const NUMBERS = 'SELECT decision_id FROM decisions'
const OF_EVENT = 'SELECT decision_id, text, scope FROM decisions WHERE event_id = ?'
const INSERT = 'INSERT INTO decisions (decision_id, text, scope, source, event_id, until, supersedes, release, standing) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
const PUT_IN_FORCE = `
  INSERT INTO decisions (decision_id, text, scope, source, event_id, until) VALUES (?, ?, ?, ?, ?, ?)
  ON CONFLICT (decision_id) DO UPDATE SET text = excluded.text, scope = excluded.scope, source = excluded.source, event_id = excluded.event_id, until = excluded.until, release = NULL, standing = NULL
`
const REMOVE = 'DELETE FROM decisions WHERE decision_id = ?'
const STATE_OF_AN_EARLIER_VERSION = 'state'
const COLUMN_OF_THIS_VERSION = 'standing'
const COLUMNS = `SELECT name FROM pragma_table_info('decisions')`
const DROP_THE_STATE = `ALTER TABLE decisions DROP COLUMN ${STATE_OF_AN_EARLIER_VERSION}`
const ARCHIVED_BY_AN_EARLIER_VERSION = `SELECT decision_id FROM decisions WHERE ${STATE_OF_AN_EARLIER_VERSION} = 'archived' ORDER BY decision_id`

function numbersIn(list: string | null | undefined): number[] {
  return JSON.parse(list ?? '[]') as number[]
}

function decisionIdsOf(db: DatabaseSync, sql: string): number[] {
  return (db.prepare(sql).all() as { decision_id: number }[]).map(row => Number(row.decision_id))
}

export function decisionReadsOf(db: DatabaseSync): DecisionReads {
  return {
    inForce: () => (db.prepare(IN_FORCE).all() as unknown as InForceTableRow[])
      .map(row => ({ decisionId: Number(row.decision_id), text: row.text, cards: numbersIn(row.scope), source: row.source, until: row.until, ...(typeof row.release === 'string' ? { release: row.release } : {}) })),
    recordedAfter: (decisionId, eventId) => db.prepare(RECORDED_AFTER).get(decisionId, eventId) !== undefined,
  }
}

export function holdsDecisionOnTheCardAfter(db: DatabaseSync, eventId: number, cardId: number): boolean {
  return db.prepare(A_DECISION_NAMING_THE_CARD_AFTER).get(eventId, cardId) !== undefined
}

export function holdsDecision(db: DatabaseSync, decisionId: number): boolean {
  return db.prepare(HELD).get(decisionId) !== undefined
}

export function allDecisions(db: DatabaseSync): DecisionRow[] {
  return (db.prepare(DECISION_ROWS).all() as unknown as DecisionTableRow[])
    .map(row => ({ decisionId: Number(row.decision_id), text: row.text, cards: numbersIn(row.scope), until: row.until, release: row.release, standing: row.standing === 1, source: row.source, supersedes: numbersIn(row.supersedes), eventId: Number(row.event_id) }))
}

export function decisionNumbers(db: DatabaseSync): number[] {
  return decisionIdsOf(db, NUMBERS)
}

export function decisionsOfEvent(db: DatabaseSync, eventId: number): DecisionOfAnEvent[] {
  return (db.prepare(OF_EVENT).all(eventId) as { decision_id: number, text: string, scope: string | null }[])
    .map(row => ({ decisionId: Number(row.decision_id), text: row.text, scope: row.scope ?? '[]' }))
}

export function insertDecision(db: DatabaseSync, { decisionId, text, cards, source, eventId, until, supersedes, release, standing }: RecordedEntry): void {
  db.prepare(INSERT).run(decisionId, text, JSON.stringify(cards), source, eventId, until, JSON.stringify(supersedes), release, standing ? 1 : null)
}

export function putDecisionInForce(db: DatabaseSync, { decisionId, text, cards, source, eventId, until }: DecisionEntry): void {
  db.prepare(PUT_IN_FORCE).run(decisionId, text, JSON.stringify(cards), source, eventId, until)
}

export function removeDecision(db: DatabaseSync, decisionId: number): void {
  db.prepare(REMOVE).run(decisionId)
}

export function keepsTheStateOfAnEarlierVersion(db: DatabaseSync): boolean {
  const columns = (db.prepare(COLUMNS).all() as { name: string }[]).map(column => column.name)
  return [STATE_OF_AN_EARLIER_VERSION, COLUMN_OF_THIS_VERSION].every(column => columns.includes(column))
}

export function decisionsArchivedByAnEarlierVersion(db: DatabaseSync): number[] {
  return keepsTheStateOfAnEarlierVersion(db) ? decisionIdsOf(db, ARCHIVED_BY_AN_EARLIER_VERSION) : []
}

export function dropTheStateColumn(db: DatabaseSync): void {
  db.exec(DROP_THE_STATE)
}
