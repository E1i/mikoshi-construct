import type { DatabaseSync } from 'node:sqlite'
import type { BusEventDraft } from '../bus-contract.js'
import type { MutationRecord } from '../mutation-record.js'
import type { MutationRows } from '../mutation-rows.js'
import { MUTATION_GONE, MUTATION_KILLED, MUTATION_SURVIVED, MUTATION_UNCHECKED } from '../events.js'
import { MUTATION_CONTRACT, mutationIdOf } from '../mutation-record.js'

export type Survivor = Omit<MutationRecord, 'contract' | 'state' | 'reason'>
export type UncheckedMutation = Survivor & { reason: string }

export interface MutationPort {
  appendEvent: (db: DatabaseSync, event: BusEventDraft) => boolean
  rows: (db: DatabaseSync) => MutationRows
}

export interface MutationRepository extends MutationRows {
  survived: (ts: string, actor: string, head: string, survivor: Survivor, run?: number) => boolean
  unchecked: (ts: string, actor: string, head: string, mutation: UncheckedMutation, run?: number) => boolean
  killed: (ts: string, actor: string, head: string, id: string, run?: number) => boolean
  gone: (ts: string, actor: string, head: string, id: string, run?: number) => boolean
}

function readFrom(run: number | undefined): { run?: number } {
  return run === undefined ? {} : { run }
}

function seenDraft(type: typeof MUTATION_SURVIVED | typeof MUTATION_UNCHECKED, ts: string, actor: string, head: string, seen: Survivor, rest: { reason?: string, run?: number }): BusEventDraft {
  const { file, line, operator, source, replacement, card, pr, release, module } = seen
  return { ts, type, actor, cardId: card, pr, head, dedupeKey: `${type}:${pr}:${head}:${mutationIdOf(seen)}`, payload: { contract: MUTATION_CONTRACT, file, line, operator, source, replacement, release, module, ...rest }, legacy: false }
}

function closingDraft(type: typeof MUTATION_KILLED | typeof MUTATION_GONE, ts: string, actor: string, head: string, id: string, run: number | undefined): BusEventDraft {
  return { ts, type, actor, cardId: null, pr: null, head, dedupeKey: `${type}:${head}:${id}`, payload: { id, ...readFrom(run) }, legacy: false }
}

export function mutationRepositoryOf(db: DatabaseSync, port: MutationPort): MutationRepository {
  return {
    survived: (ts, actor, head, survivor, run) => port.appendEvent(db, seenDraft(MUTATION_SURVIVED, ts, actor, head, survivor, readFrom(run))),
    unchecked: (ts, actor, head, mutation, run) => port.appendEvent(db, seenDraft(MUTATION_UNCHECKED, ts, actor, head, mutation, { reason: mutation.reason, ...readFrom(run) })),
    killed: (ts, actor, head, id, run) => port.appendEvent(db, closingDraft(MUTATION_KILLED, ts, actor, head, id, run)),
    gone: (ts, actor, head, id, run) => port.appendEvent(db, closingDraft(MUTATION_GONE, ts, actor, head, id, run)),
    record: id => port.rows(db).record(id),
    openRecords: () => port.rows(db).openRecords(),
    uncheckedRecords: () => port.rows(db).uncheckedRecords(),
  }
}
