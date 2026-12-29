import type { DatabaseSync } from 'node:sqlite'
import type { Fold, StoredEvent } from '../events/stored-event.js'
import type { MutationRecord, MutationState } from './mutation-record.js'
import { MUTATION_GONE, MUTATION_KILLED, MUTATION_SURVIVED, MUTATION_UNCHECKED } from '../events/events.js'
import { payloadOf, reject } from '../events/stored-event.js'
import { GONE_MUTATION, KILLED_MUTATION, MUTATION_CONTRACT, mutationIdOf, OPEN_MUTATION, parseMutation, UNCHECKED_MUTATION } from './mutation-record.js'

export interface ClosedCount {
  module: string | null
  file: string
  closed: number
}

export interface MutationRows {
  record: (id: string) => MutationRecord | null
  openRecords: () => MutationRecord[]
  uncheckedRecords: () => MutationRecord[]
  closedCounts: () => ClosedCount[]
  lastRun: (id: string) => number | null
  stateSince: (id: string) => number | null
}

type MutationRow = Omit<MutationRecord, 'contract' | 'card'> & { card_id: number }
type SeenState = typeof OPEN_MUTATION | typeof UNCHECKED_MUTATION
type ClosedState = typeof KILLED_MUTATION | typeof GONE_MUTATION

interface Standing {
  state: MutationState
  run: number | null
  event_id: number
}

const RUN_BEFORE_EVERY_OTHER = 0
const RECORD_COLUMNS = 'file, line, operator, source, replacement, card_id, pr, release, module, state, reason'
const RECORD_BY_ID = `SELECT ${RECORD_COLUMNS} FROM mutation_records WHERE id = ?`
const RECORDS_IN_STATE = `SELECT ${RECORD_COLUMNS} FROM mutation_records WHERE state = ? ORDER BY file, line, id`
const CLOSED_COUNTS = 'SELECT module, file, COUNT(*) AS closed FROM mutation_records WHERE state IN (?, ?) GROUP BY module, file ORDER BY file, module'
const STANDING = 'SELECT state, run, event_id FROM mutation_records WHERE id = ?'
const RECORDED = `INSERT INTO mutation_records (id, ${RECORD_COLUMNS}, event_id, run) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
const SEEN_AGAIN = 'UPDATE mutation_records SET line = ?, card_id = ?, pr = ?, release = ?, module = ?, state = ?, reason = ?, event_id = ?, run = ? WHERE id = ?'
const SEEN_THE_SAME = 'UPDATE mutation_records SET reason = ?, run = ? WHERE id = ?'
const CLOSED = 'UPDATE mutation_records SET state = ?, reason = NULL, event_id = ?, run = ? WHERE id = ?'
const CLOSED_THE_SAME = 'UPDATE mutation_records SET run = ? WHERE id = ?'

function recordOf({ card_id, ...row }: MutationRow): MutationRecord {
  return { contract: MUTATION_CONTRACT, ...row, card: card_id }
}

export function mutationRowsOf(db: DatabaseSync): MutationRows {
  const inState = (state: MutationState): MutationRecord[] => (db.prepare(RECORDS_IN_STATE).all(state) as unknown as MutationRow[]).map(recordOf)
  return {
    record: (id) => {
      const row = db.prepare(RECORD_BY_ID).get(id) as MutationRow | undefined
      return row === undefined ? null : recordOf(row)
    },
    openRecords: () => inState(OPEN_MUTATION),
    uncheckedRecords: () => inState(UNCHECKED_MUTATION),
    closedCounts: () => (db.prepare(CLOSED_COUNTS).all(KILLED_MUTATION, GONE_MUTATION) as unknown as ClosedCount[]).map(count => ({ ...count })),
    lastRun: id => standingOf(db, id)?.run ?? null,
    stateSince: id => standingOf(db, id)?.event_id ?? null,
  }
}

function standingOf(db: DatabaseSync, id: string): Standing | null {
  return db.prepare(STANDING).get(id) as Standing | undefined ?? null
}

function runOf(event: StoredEvent): number | null {
  const { run = null } = payloadOf(event)
  if (run !== null && !(Number.isInteger(run) && Number(run) > RUN_BEFORE_EVERY_OTHER))
    reject('run is not the id of a run')
  return run as number | null
}

function orderOf(run: number | null): number {
  return run ?? RUN_BEFORE_EVERY_OTHER
}

function seenIn(event: StoredEvent, state: SeenState): MutationRecord {
  const { run: _run, ...fields } = payloadOf(event)
  const parsed = parseMutation({ reason: null, ...fields, card: event.card_id, pr: event.pr, state })
  return 'refused' in parsed ? reject(parsed.refused.join('; ')) : parsed.record
}

function seeAs(db: DatabaseSync, event: StoredEvent, state: SeenState): void {
  const seen = seenIn(event, state)
  const { file, line, operator, source, replacement, card, pr, release, module, reason } = seen
  const id = mutationIdOf(seen)
  const run = runOf(event)
  const standing = standingOf(db, id)
  if (standing === null) {
    db.prepare(RECORDED).run(id, file, line, operator, source, replacement, card, pr, release, module, state, reason, event.id, run)
    return
  }
  const knownToSurvive = state === UNCHECKED_MUTATION && standing.state === OPEN_MUTATION
  if (knownToSurvive || orderOf(run) < orderOf(standing.run))
    return
  if (standing.state !== state)
    db.prepare(SEEN_AGAIN).run(line, card, pr, release, module, state, reason, event.id, run, id)
  else if (orderOf(run) > orderOf(standing.run))
    db.prepare(SEEN_THE_SAME).run(reason, run, id)
}

function closeAs(db: DatabaseSync, event: StoredEvent, state: ClosedState): void {
  const { id } = payloadOf(event)
  if (typeof id !== 'string' || id === '')
    reject('id is not the id of a mutation')
  const run = runOf(event)
  const standing = standingOf(db, id) ?? reject(`mutation ${id} was never recorded`)
  if (orderOf(run) < orderOf(standing.run))
    return
  if (standing.state === OPEN_MUTATION || standing.state === UNCHECKED_MUTATION)
    db.prepare(CLOSED).run(state, event.id, run, id)
  else if (orderOf(run) > orderOf(standing.run))
    db.prepare(CLOSED_THE_SAME).run(run, id)
  else
    reject(`mutation ${id} is already ${standing.state}`)
}

function foldSurvived(db: DatabaseSync, event: StoredEvent): void {
  seeAs(db, event, OPEN_MUTATION)
}

function foldUnchecked(db: DatabaseSync, event: StoredEvent): void {
  seeAs(db, event, UNCHECKED_MUTATION)
}

function foldKilled(db: DatabaseSync, event: StoredEvent): void {
  closeAs(db, event, KILLED_MUTATION)
}

function foldGone(db: DatabaseSync, event: StoredEvent): void {
  closeAs(db, event, GONE_MUTATION)
}

export const MUTATION_FOLDS: Record<string, Fold> = {
  [MUTATION_SURVIVED]: foldSurvived,
  [MUTATION_UNCHECKED]: foldUnchecked,
  [MUTATION_KILLED]: foldKilled,
  [MUTATION_GONE]: foldGone,
}
