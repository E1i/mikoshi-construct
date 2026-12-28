import type { DatabaseSync } from 'node:sqlite'
import type { CardBodyReads } from '../card/card-body-reads.js'
import type { BusContract, BusEventData, BusEventDraft, BusEventRow } from '../ports/bus-contract.js'
import { cardBodyReadsOf } from '../card/card-body-reads.js'
import { WITNESS_FIELDS_BACKFILLED, WITNESS_RECORDED } from '../events/events.js'

export type { CardBodiesFile, CardBodyReads, CardText, CurrentCardBody } from '../card/card-body-reads.js'
export { cardBodiesOn, cardBodyReadsOf } from '../card/card-body-reads.js'

export interface CardWitnessReads {
  witnessesOn: (pr: number, head: string) => BusEventRow[]
  witnessFieldsBackfill: () => BusEventData | null
}

export interface CardBodyRepository extends CardBodyReads, CardWitnessReads {
  append: (event: BusEventDraft) => boolean
}

export interface CardWitnessPort extends Pick<BusContract, 'latest'> {
  ofPr: (db: DatabaseSync, pr: number, query: { types: readonly string[] }) => BusEventRow[]
}

export type CardBodyPort = CardWitnessPort & Pick<BusContract, 'appendEvent'>

export function cardWitnessReadsOf(db: DatabaseSync, port: CardWitnessPort): CardWitnessReads {
  return {
    witnessesOn: (pr, head) => port.ofPr(db, pr, { types: [WITNESS_RECORDED] }).filter(row => row.head === head),
    witnessFieldsBackfill: () => port.latest(db, { types: [WITNESS_FIELDS_BACKFILLED] })?.data ?? null,
  }
}

export function cardBodyRepositoryOf(db: DatabaseSync, port: CardBodyPort): CardBodyRepository {
  return {
    ...cardBodyReadsOf(db),
    ...cardWitnessReadsOf(db, port),
    append: event => port.appendEvent(db, event),
  }
}
