import type { DatabaseSync } from 'node:sqlite'
import type { ScopedDecision } from '../../core/decisions/decision-tables.js'
import type { DecisionPort, DecisionProjections, OwnerDecision } from '../../core/repositories/decision-repository.js'
import type { DecisionsAdder, DecisionsSettler } from '../../policy/decisions/projection.js'
import { decisionReadsOf, decisionRepositoryOf } from '../../core/repositories/decision-repository.js'
import { decisionsFileOf } from '../../policy/decisions/decisions.js'
import * as decisions from '../../policy/decisions/index.js'
import * as projection from '../../policy/decisions/projection.js'
import { decisionsDisk } from '../../ports/decisions-disk.js'

export class BusDecisions extends decisions.BusDecisions {
  constructor(db: DatabaseSync) {
    super(decisionReadsOf(db))
  }
}

export function recordDecision(db: DatabaseSync, decision: OwnerDecision, port: DecisionPort): void {
  decisions.recordDecision(decisionRepositoryOf(db, port), decision)
}

export function inForceDecisions(db: DatabaseSync): ScopedDecision[] {
  return decisions.inForceDecisions(decisionReadsOf(db))
}

export function decisionRecordedAfter(db: DatabaseSync, decisionId: number, eventId: number): boolean {
  return decisionReadsOf(db).recordedAfter(decisionId, eventId)
}

export function expireDecisions(db: DatabaseSync, now: Date, port: DecisionPort): void {
  decisions.expireDecisions(decisionRepositoryOf(db, port), now)
}

export function decisionsAdder(db: DatabaseSync, file: string, now: () => Date, port: DecisionPort): DecisionsAdder {
  return projection.decisionsAdder(decisionRepositoryOf(db, port), decisionsDisk, file, now)
}

export function decisionsSettler(db: DatabaseSync, file: string, now: () => Date, projections: DecisionProjections, port: DecisionPort): DecisionsSettler {
  return projection.decisionsSettler(decisionRepositoryOf(db, port), decisionsDisk, file, now, projections)
}

export function decisionsAdderOfBus(db: DatabaseSync, busPath: string, now: () => Date, port: DecisionPort): DecisionsAdder {
  return decisionsAdder(db, decisionsFileOf(busPath), now, port)
}

export function decisionsSettlerOfBus(db: DatabaseSync, busPath: string, now: () => Date, projections: DecisionProjections, port: DecisionPort): DecisionsSettler {
  return decisionsSettler(db, decisionsFileOf(busPath), now, projections, port)
}
