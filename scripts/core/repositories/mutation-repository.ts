import type { DatabaseSync } from 'node:sqlite'
import type { BusEventDraft } from '../ports/bus-contract.js'
import type { MutationRecord } from '../quality/mutation-record.js'
import type { MutationRows } from '../quality/mutation-rows.js'
import { MUTATION_GONE, MUTATION_KILLED, MUTATION_SURVIVED, MUTATION_UNCHECKED } from '../events/events.js'
import { MUTATION_CONTRACT, mutationIdOf } from '../quality/mutation-record.js'

export type Survivor = Omit<MutationRecord, 'contract' | 'state' | 'reason'>
export type UncheckedMutation = Survivor & { reason: string }

export const ONCE_PER_HEAD = 'head'
export const ONCE_PER_RUN = 'run'
export type OncePer = typeof ONCE_PER_HEAD | typeof ONCE_PER_RUN

export interface MutationPort {
  appendEvent: (db: DatabaseSync, event: BusEventDraft) => boolean
  rows: (db: DatabaseSync) => MutationRows
}

export interface MutationRepository extends MutationRows {
  survived: (ts: string, actor: string, head: string, survivor: Survivor, run?: number, once?: OncePer) => boolean
  unchecked: (ts: string, actor: string, head: string, mutation: UncheckedMutation, run?: number, once?: OncePer) => boolean
  killed: (ts: string, actor: string, head: string, id: string, run?: number, once?: OncePer) => boolean
  gone: (ts: string, actor: string, head: string, id: string, run?: number, once?: OncePer) => boolean
}

function readFrom(run: number | undefined): { run?: number } {
  return run === undefined ? {} : { run }
}

function judgedAt(head: string, run: number | undefined, once: OncePer = ONCE_PER_HEAD): string {
  return once === ONCE_PER_RUN && run !== undefined ? `${head}:${run}` : head
}

function seenDraft(type: typeof MUTATION_SURVIVED | typeof MUTATION_UNCHECKED, ts: string, actor: string, head: string, seen: Survivor, rest: { reason?: string, run?: number }, once: OncePer | undefined): BusEventDraft {
  const { file, line, operator, source, replacement, card, pr, release, module } = seen
  return { ts, type, actor, cardId: card, pr, head, dedupeKey: `${type}:${pr}:${judgedAt(head, rest.run, once)}:${mutationIdOf(seen)}`, payload: { contract: MUTATION_CONTRACT, file, line, operator, source, replacement, release, module, ...rest }, legacy: false }
}

function closingDraft(type: typeof MUTATION_KILLED | typeof MUTATION_GONE, ts: string, actor: string, head: string, id: string, run: number | undefined, once: OncePer | undefined): BusEventDraft {
  return { ts, type, actor, cardId: null, pr: null, head, dedupeKey: `${type}:${judgedAt(head, run, once)}:${id}`, payload: { id, ...readFrom(run) }, legacy: false }
}

export function mutationRepositoryOf(db: DatabaseSync, port: MutationPort): MutationRepository {
  return {
    survived: (ts, actor, head, survivor, run, once) => port.appendEvent(db, seenDraft(MUTATION_SURVIVED, ts, actor, head, survivor, readFrom(run), once)),
    unchecked: (ts, actor, head, mutation, run, once) => port.appendEvent(db, seenDraft(MUTATION_UNCHECKED, ts, actor, head, mutation, { reason: mutation.reason, ...readFrom(run) }, once)),
    killed: (ts, actor, head, id, run, once) => port.appendEvent(db, closingDraft(MUTATION_KILLED, ts, actor, head, id, run, once)),
    gone: (ts, actor, head, id, run, once) => port.appendEvent(db, closingDraft(MUTATION_GONE, ts, actor, head, id, run, once)),
    record: id => port.rows(db).record(id),
    openRecords: () => port.rows(db).openRecords(),
    uncheckedRecords: () => port.rows(db).uncheckedRecords(),
    closedCounts: () => port.rows(db).closedCounts(),
    lastRun: id => port.rows(db).lastRun(id),
    stateSince: id => port.rows(db).stateSince(id),
  }
}
