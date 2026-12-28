import type { LadderBus } from '../../ladder/journal.js'
import type { BusEvent } from '../../ports/bus-shapes.js'
import { GHOST_LINE } from '../../core/events/events.js'

export interface LadderBusFake extends LadderBus {
  readonly appended: BusEvent[]
}

export function ladderBusFake(busPath: string): LadderBusFake {
  const appended: BusEvent[] = []
  return {
    busPath,
    appended,
    journal: {
      append: event => void appended.push(event),
      ghostLines: () => appended.filter(event => event.type === GHOST_LINE).map(event => `${JSON.stringify(event.payload)}\n`).join(''),
      cardStarts: () => [],
    },
    runs: { lastEventId: () => appended.length, lastRun: () => null },
  }
}
