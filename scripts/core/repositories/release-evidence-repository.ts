import type { DatabaseSync } from 'node:sqlite'
import type { BusCloseContract, BusEventRow } from '../ports/bus-contract.js'
import { PR_CLOSED, WITNESS_RECORDED } from '../events/events.js'
import { all } from '../pr/pr-readings.js'

export type EvidenceBus = Pick<BusCloseContract, 'eventsOf' | 'readOnlyPortAt'>

export interface EvidencePr {
  pr: number
  card_id: number | null
  head: string | null
}

export interface EvidenceRepository {
  pullRequests: () => EvidencePr[]
  witnessesRecorded: () => BusEventRow[]
  pullRequestsClosedSince: (from: string) => BusEventRow[]
}

export interface EvidenceBusFile {
  read: <T>(absent: T, read: (evidence: EvidenceRepository) => T) => T
}

export function evidenceRepositoryOf(db: DatabaseSync, port: Pick<EvidenceBus, 'eventsOf'>): EvidenceRepository {
  return {
    pullRequests: () => all(db).map(({ pr, card_id, head }) => ({ pr, card_id, head })),
    witnessesRecorded: () => port.eventsOf(db, { types: [WITNESS_RECORDED], withCard: true, withPr: true }),
    pullRequestsClosedSince: from => port.eventsOf(db, { types: [PR_CLOSED], withPr: true, from }),
  }
}

export function evidenceBusFileOf(port: EvidenceBus, busPath: string): EvidenceBusFile {
  return { read: (absent, read) => port.readOnlyPortAt(busPath)(absent, db => read(evidenceRepositoryOf(db, port))) }
}
