import type { DatabaseSync } from 'node:sqlite'
import type { HoldBus, HoldReads } from '../core/card-hold.js'
import type { CardEventReads } from '../core/card-reads.js'
import { pathsOutsideTheBody } from '../core/card-bodies.js'
import { cardReadsOf } from '../core/card-reads.js'

export const HOLDS_READ_ONLY = 'a reader of the holds of a card writes none'

export type HeldCardReads = (db: DatabaseSync) => CardEventReads & Pick<HoldReads, 'events' | 'tasksOfCard' | 'tasksOfQueue'>

function refusedHoldWrite(): never {
  throw new Error(HOLDS_READ_ONLY)
}

export function holdsReadBy(busCardReads: HeldCardReads, db: DatabaseSync): HoldReads & Pick<HoldBus, 'append' | 'appendTask'> {
  const reads = busCardReads(db)
  const { events, tasksOfCard, tasksOfQueue } = reads
  return { events, tasksOfCard, tasksOfQueue, closedWaitsOfCard: cardReadsOf(db, reads).closedWaitsOfCard, pathsOutsideTheBody: (cardId, text) => pathsOutsideTheBody(db, cardId, text), append: refusedHoldWrite, appendTask: refusedHoldWrite }
}
