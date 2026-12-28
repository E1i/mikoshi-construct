import type { DatabaseSync } from 'node:sqlite'
import type { BusEventDraft } from '../ports/bus-contract.js'

export interface BodyAdmission {
  bodySha: string
  event: string
}

export interface BriefBus {
  open: (busPath: string) => DatabaseSync
  appendEvent: (db: DatabaseSync, event: BusEventDraft) => boolean
  inTransaction: <T>(db: DatabaseSync, work: () => T) => T
  cardBodyAdmissionOf: (db: DatabaseSync, cardId: number) => BodyAdmission | null
}

export interface BriefRepository {
  bodyAdmissionOf: (cardId: number) => BodyAdmission | null
  appendUnless: (held: () => boolean, event: BusEventDraft) => boolean
}

export function briefRepositoryOf(db: DatabaseSync, port: Omit<BriefBus, 'open'>): BriefRepository {
  return {
    bodyAdmissionOf: cardId => port.cardBodyAdmissionOf(db, cardId),
    appendUnless: (held, event) => port.inTransaction(db, () => {
      if (held())
        return false
      port.appendEvent(db, event)
      return true
    }),
  }
}
