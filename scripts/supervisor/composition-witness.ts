import type { IdentityReader } from '../core/node.js'
import type { CandidateRules, QueueSource } from '../core/queue.js'
import type { WitnessReads } from '../core/repositories/witness-repository.js'
import type { WitnessParts } from '../nodes/witness/witness-candidates.js'
import { witnessesOf } from '../../src/card/witness-fields.js'
import { BUS_CONTRACT } from '../core/bus-adapter.js'
import { anEventWhere, events, eventsWhere, latestEventIdWhere } from '../core/events-query.js'
import { RENEW_MS } from '../core/lease.js'
import { machineProcesses } from '../core/machine-sessions.js'
import { instanceOf, Node, recordChildEnded, recordChildStarted, runNode, UNDERSTOOD_NOW } from '../core/node.js'
import { baseOfKey, candidateRows, cardBodyShaOf, LEASE_MS, openCandidates } from '../core/queue.js'
import { witnessRepositoryOf } from '../core/repositories/witness-repository.js'
import * as tasks from '../core/tasks-query.js'
import { witnessSource } from '../nodes/witness/witness-candidates.js'
import { StoredProcessTable } from '../ports/process-table.js'
import { detachedChildIdentity } from './recorded-worker.js'

export const WITNESS_BUS = { ...BUS_CONTRACT, Node, runNode, understands: UNDERSTOOD_NOW, baseOfKey, instanceOf, recordChildStarted, recordChildEnded, witnessBudgetMs: LEASE_MS - RENEW_MS } as const

export const witnessBusUnder = (rules: CandidateRules): WitnessReads => ({ cardBodyShaOf, anEventWhere, eventsWhere, latestEventIdWhere, events, allTasks: tasks.all, rowsAdmitted: (db, query, admits) => candidateRows(db, query, admits, rules.mergedCards(db)), openWitnesses: (db, ts, rows) => openCandidates(db, ts, 'witness', rows, rules) })

export const witnessParts = (rules: CandidateRules): WitnessParts => ({ repositoryOf: db => witnessRepositoryOf(db, witnessBusUnder(rules)), namesWitnesses: row => typeof row.text === 'string' && witnessesOf(row.text).length > 0 })

export const storedMachineTable = (): StoredProcessTable => new StoredProcessTable(machineProcesses())

export const witnessChildIdentity = (): IdentityReader => detachedChildIdentity(storedMachineTable())

export function witnessQueueRow(rules: CandidateRules): QueueSource {
  return witnessSource(witnessParts(rules).repositoryOf)
}
