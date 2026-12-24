import type { DatabaseSync } from 'node:sqlite'
import type { BusEventDraft } from '../bus-contract.js'
import type { MutationRecord } from '../mutation-record.js'
import type { MutationRows } from '../mutation-rows.js'
import { MUTATION_GONE, MUTATION_KILLED, MUTATION_SURVIVED } from '../events.js'
import { MUTATION_CONTRACT, mutationIdOf } from '../mutation-record.js'

export type Survivor = Omit<MutationRecord, 'contract' | 'state'>

export interface MutationPort {
  appendEvent: (db: DatabaseSync, event: BusEventDraft) => boolean
  rows: (db: DatabaseSync) => MutationRows
}

export interface MutationRepository extends MutationRows {
  survived: (ts: string, actor: string, head: string, survivor: Survivor) => boolean
  killed: (ts: string, actor: string, head: string, id: string) => boolean
  gone: (ts: string, actor: string, head: string, id: string) => boolean
}

function survivedDraft(ts: string, actor: string, head: string, survivor: Survivor): BusEventDraft {
  const { file, line, operator, source, replacement, card, pr, release, module } = survivor
  return { ts, type: MUTATION_SURVIVED, actor, cardId: card, pr, head, dedupeKey: `${MUTATION_SURVIVED}:${pr}:${head}:${mutationIdOf(survivor)}`, payload: { contract: MUTATION_CONTRACT, file, line, operator, source, replacement, release, module }, legacy: false }
}

function closingDraft(type: typeof MUTATION_KILLED | typeof MUTATION_GONE, ts: string, actor: string, head: string, id: string): BusEventDraft {
  return { ts, type, actor, cardId: null, pr: null, head, dedupeKey: `${type}:${head}:${id}`, payload: { id }, legacy: false }
}

export function mutationRepositoryOf(db: DatabaseSync, port: MutationPort): MutationRepository {
  return {
    survived: (ts, actor, head, survivor) => port.appendEvent(db, survivedDraft(ts, actor, head, survivor)),
    killed: (ts, actor, head, id) => port.appendEvent(db, closingDraft(MUTATION_KILLED, ts, actor, head, id)),
    gone: (ts, actor, head, id) => port.appendEvent(db, closingDraft(MUTATION_GONE, ts, actor, head, id)),
    record: id => port.rows(db).record(id),
    openRecords: () => port.rows(db).openRecords(),
  }
}
