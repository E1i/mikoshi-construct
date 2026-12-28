import type { PastCard } from '../../src/card/complexity.js'
import type { CardAdmissionsPort, CardEventPort } from '../../src/commands/intake/index.js'
import type { CardsOfTheBus } from '../../src/commands/intake/numbers.js'
import type { HeldCards, IntakeRepository } from './bus-intake.js'
import { BUS_CONTRACT, SUPERVISOR_DB } from '../core/bus-adapter.js'
import { busCardReads } from '../core/bus-readings.js'
import { cardReadsOf } from '../core/card/card-reads.js'
import { cardIdsInEvents } from '../core/events-query.js'
import { BusDecisions } from '../policy/decisions/index.js'
import { busCardAdmissions, busCardEvents, busCardHistory, busHeldCards, openChoicesWait } from './bus-intake.js'

export { baseWitnessesOn, windowBaseWitnessesOn } from './base-witness.js'

export interface IntakeBusPorts extends Record<'cardStates', () => CardsOfTheBus> {
  cardEvents: CardEventPort
  cardHistory: () => PastCard[]
  cardAdmissions: CardAdmissionsPort
  decisions: BusDecisions
}

export interface IntakeRepositories {
  intake: IntakeRepository
  decisions: ConstructorParameters<typeof BusDecisions>[0]
}

function heldCardsOf(db: Parameters<typeof busCardReads>[0]): HeldCards {
  return cardReadsOf(db, busCardReads(db))
}

export const INTAKE_BUS = { ...BUS_CONTRACT, cardsOf: heldCardsOf, cardIdsInEvents, ownerWaits: SUPERVISOR_DB }

export function busIntakePorts({ intake, decisions }: IntakeRepositories, session?: string, release?: string, declarationsRoot?: string): IntakeBusPorts {
  return {
    cardEvents: Object.assign(busCardEvents(intake, session, release, declarationsRoot), { ownerWait: (text: string) => openChoicesWait(intake, text, new Date(), session) }),
    cardStates: () => busHeldCards(intake),
    cardHistory: () => busCardHistory(intake),
    cardAdmissions: busCardAdmissions(intake),
    decisions: new BusDecisions(decisions),
  }
}
