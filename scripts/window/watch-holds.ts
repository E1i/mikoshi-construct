import type { DatabaseSync } from 'node:sqlite'
import type { HoldBus, HoldReads } from '../core/card-hold.js'
import { busCardReads } from '../core/bus-readings.js'
import { pathsOutsideTheBody } from '../core/card-bodies.js'
import { cardReadsOf } from '../core/card-reads.js'

export const HOLDS_READ_ONLY = 'a reader of the holds of a card writes none'

function refusedHoldWrite(): never {
  throw new Error(HOLDS_READ_ONLY)
}

export function holdsReadBy(db: DatabaseSync): HoldReads & Pick<HoldBus, 'append' | 'appendTask'> {
  const reads = busCardReads(db)
  const { events, tasksOfCard, tasksOfQueue } = reads
  return { events, tasksOfCard, tasksOfQueue, closedWaitsOfCard: cardReadsOf(db, reads).closedWaitsOfCard, pathsOutsideTheBody: (cardId, text) => pathsOutsideTheBody(db, cardId, text), append: refusedHoldWrite, appendTask: refusedHoldWrite }
}
