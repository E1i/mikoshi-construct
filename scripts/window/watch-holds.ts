import type { HoldBus, HoldReads } from '../core/card/card-hold.js'

export const HOLDS_READ_ONLY = 'a reader of the holds of a card writes none'

function refusedHoldWrite(): never {
  throw new Error(HOLDS_READ_ONLY)
}

export function holdsReadBy({ events, tasksOfCard, tasksOfQueue, closedWaitsOfCard, pathsOutsideTheBody }: HoldReads): HoldReads & Pick<HoldBus, 'append' | 'appendTask'> {
  return { events, tasksOfCard, tasksOfQueue, closedWaitsOfCard, pathsOutsideTheBody, append: refusedHoldWrite, appendTask: refusedHoldWrite }
}
