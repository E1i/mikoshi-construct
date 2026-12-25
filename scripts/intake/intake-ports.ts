import type { DatabaseSync } from 'node:sqlite'
import type { PastCard } from '../../src/card/complexity.js'
import type { CardAdmissionsPort, CardEventPort } from '../../src/commands/intake/index.js'
import type { CardsOfTheBus } from '../../src/commands/intake/numbers.js'
import { BUS_CONTRACT, SUPERVISOR_DB } from '../core/bus-adapter.js'
import { busCardReads } from '../core/bus-readings.js'
import { cardReadsOf } from '../core/card-reads.js'
import { decisionReadsOf } from '../core/decision-tables.js'
import { cardIdsInEvents } from '../core/events-query.js'
import { BusDecisions } from '../policy/decisions/index.js'
import * as intake from './bus-intake.js'
import { busHeldCards } from './bus-intake.js'

export { baseWitnessesOn, windowBaseWitnessesOn } from './base-witness.js'

export interface IntakeBusPorts extends Record<'cardStates', () => CardsOfTheBus> {
  cardEvents: CardEventPort
  cardHistory: () => PastCard[]
  cardAdmissions: CardAdmissionsPort
  decisions: BusDecisions
}

const CHOICE_WAIT_BUS: intake.ChoiceWaitBus = { slicesOf: BUS_CONTRACT.slicesOf, inTransaction: BUS_CONTRACT.inTransaction, openOwnerWait: SUPERVISOR_DB.openOwnerWait, ownerAnswerLift: SUPERVISOR_DB.ownerAnswerLift }

export function busCardAdmissions(db: DatabaseSync): CardAdmissionsPort {
  return intake.busCardAdmissions(BUS_CONTRACT, db)
}

export function busCardEvents(db: DatabaseSync, session?: string, release?: string, declarationsRoot?: string): CardEventPort {
  return Object.assign(intake.busCardEvents(BUS_CONTRACT, db, session, release, declarationsRoot), { ownerWait: (text: string) => intake.openChoicesWait(CHOICE_WAIT_BUS, db, text, new Date(), session) })
}

export function busCardHistory(db: DatabaseSync): PastCard[] {
  return intake.busCardHistory(BUS_CONTRACT, db)
}

function heldCardsOf(db: DatabaseSync): CardsOfTheBus {
  return busHeldCards(db, { cards: cardReadsOf(db, busCardReads(db)), cardIdsInEvents: () => cardIdsInEvents(db), slicesOf: BUS_CONTRACT.slicesOf })
}

export function busIntakePorts(db: DatabaseSync, session?: string, release?: string, declarationsRoot?: string): IntakeBusPorts {
  return { cardEvents: busCardEvents(db, session, release, declarationsRoot), cardStates: () => heldCardsOf(db), cardHistory: () => busCardHistory(db), cardAdmissions: busCardAdmissions(db), decisions: new BusDecisions(decisionReadsOf(db)) }
}
