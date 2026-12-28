import type { EventType } from '../../../scripts/core/events/events.js'
import type { BoardBusCore, BoardPort, BusDb } from './index.js'
import { boardBusOf } from './index.js'

interface BoardBusReadings<Projection, Behind> {
  busCardReads: BoardBusCore['busReads']
  EITHER_JOURNAL: BoardBusCore['eitherJournal']
  IN_ORDER_MARK: BoardBusCore['inOrderMark']
  eventsWhere: BoardBusCore['eventsWhere']
  latestOfEachType: (db: BusDb, types: readonly EventType[]) => readonly { at: string | null }[]
  CARDS: Projection
  OWNER_WAITS: Projection
  readLastReduced: <T>(db: BusDb, projections: readonly Projection[], read: () => T) => { rows: T, behind: Behind | null }
  behindLine: (behind: Behind) => string
  currentLane: BoardBusCore['currentLane']
}

function lastReducedAsLine<Projection, Behind>(readings: BoardBusReadings<Projection, Behind>, projection: Projection): BoardBusCore['lastReducedCards'] {
  return (db, read) => {
    const reading = readings.readLastReduced(db, [projection], read)
    return { rows: reading.rows, behind: reading.behind === null ? null : readings.behindLine(reading.behind) }
  }
}

export function boardBusBindingOf<Projection, Behind>(readings: BoardBusReadings<Projection, Behind>): BoardPort {
  return boardBusOf({
    busReads: readings.busCardReads,
    eitherJournal: readings.EITHER_JOURNAL,
    inOrderMark: readings.IN_ORDER_MARK,
    eventsWhere: readings.eventsWhere,
    newestOfType: (db, type) => readings.latestOfEachType(db, [type])[0]?.at ?? null,
    lastReducedCards: lastReducedAsLine(readings, readings.CARDS),
    lastReducedOwnerWaits: lastReducedAsLine(readings, readings.OWNER_WAITS),
    currentLane: readings.currentLane,
  })
}
