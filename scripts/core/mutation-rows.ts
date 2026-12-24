import type { DatabaseSync } from 'node:sqlite'
import type { MutationRecord, MutationState } from './mutation-record.js'
import type { Fold, StoredEvent } from './stored-event.js'
import { MUTATION_GONE, MUTATION_KILLED, MUTATION_SURVIVED } from './events.js'
import { GONE_MUTATION, KILLED_MUTATION, MUTATION_CONTRACT, mutationIdOf, OPEN_MUTATION, parseMutation } from './mutation-record.js'
import { payloadOf, reject } from './stored-event.js'

export interface MutationRows {
  record: (id: string) => MutationRecord | null
  openRecords: () => MutationRecord[]
}

type MutationRow = Omit<MutationRecord, 'contract' | 'card'> & { card_id: number }

const RECORD_COLUMNS = 'file, line, operator, source, replacement, card_id, pr, release, module, state'
const RECORD_BY_ID = `SELECT ${RECORD_COLUMNS} FROM mutation_records WHERE id = ?`
const OPEN_RECORDS = `SELECT ${RECORD_COLUMNS} FROM mutation_records WHERE state = '${OPEN_MUTATION}' ORDER BY file, line, id`
const OPENED = `INSERT INTO mutation_records (id, ${RECORD_COLUMNS}, event_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '${OPEN_MUTATION}', ?)`
const REOPENED = `UPDATE mutation_records SET line = ?, card_id = ?, pr = ?, release = ?, module = ?, state = '${OPEN_MUTATION}', event_id = ? WHERE id = ?`
const CLOSED = `UPDATE mutation_records SET state = ?, event_id = ? WHERE id = ?`

function recordOf({ card_id, ...row }: MutationRow): MutationRecord {
  return { contract: MUTATION_CONTRACT, ...row, card: card_id }
}

export function mutationRowsOf(db: DatabaseSync): MutationRows {
  return {
    record: (id) => {
      const row = db.prepare(RECORD_BY_ID).get(id) as MutationRow | undefined
      return row === undefined ? null : recordOf(row)
    },
    openRecords: () => (db.prepare(OPEN_RECORDS).all() as unknown as MutationRow[]).map(recordOf),
  }
}

function survivorOf(event: StoredEvent): MutationRecord {
  const parsed = parseMutation({ ...payloadOf(event), card: event.card_id, pr: event.pr, state: OPEN_MUTATION })
  return 'refused' in parsed ? reject(parsed.refused.join('; ')) : parsed.record
}

function foldSurvived(db: DatabaseSync, event: StoredEvent): void {
  const survivor = survivorOf(event)
  const { file, line, operator, source, replacement, card, pr, release, module } = survivor
  const id = mutationIdOf(survivor)
  const standing = mutationRowsOf(db).record(id)
  if (standing === null)
    db.prepare(OPENED).run(id, file, line, operator, source, replacement, card, pr, release, module, event.id)
  else if (standing.state !== OPEN_MUTATION)
    db.prepare(REOPENED).run(line, card, pr, release, module, event.id, id)
}

function foldClosedAs(state: MutationState): Fold {
  return (db, event) => {
    const { id } = payloadOf(event)
    if (typeof id !== 'string' || id === '')
      reject('id is not the id of a mutation')
    const standing = mutationRowsOf(db).record(id) ?? reject(`mutation ${id} was never recorded`)
    if (standing.state !== OPEN_MUTATION)
      reject(`mutation ${id} is already ${standing.state}`)
    db.prepare(CLOSED).run(state, event.id, id)
  }
}

export const MUTATION_FOLDS: Readonly<Record<string, Fold>> = {
  [MUTATION_SURVIVED]: foldSurvived,
  [MUTATION_KILLED]: foldClosedAs(KILLED_MUTATION),
  [MUTATION_GONE]: foldClosedAs(GONE_MUTATION),
}
