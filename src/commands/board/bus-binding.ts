import type { BoardBusCore } from './index.js'
import { behindLine, busCardReads, CARDS, currentLane, EITHER_JOURNAL, eventsWhere, IN_ORDER_MARK, latestOfEachType, OWNER_WAITS, readLastReduced } from '../../../scripts/core/bus-readings.js'
import { boardBusOf } from './index.js'

function lastReducedAsLine(projection: typeof CARDS | typeof OWNER_WAITS): BoardBusCore['lastReducedCards'] {
  return (db, read) => {
    const reading = readLastReduced(db, [projection], read)
    return { rows: reading.rows, behind: reading.behind === null ? null : behindLine(reading.behind) }
  }
}

const BOARD_BUS_CORE: BoardBusCore = {
  busReads: busCardReads,
  eitherJournal: EITHER_JOURNAL,
  inOrderMark: IN_ORDER_MARK,
  eventsWhere,
  newestOfType: (db, type) => latestOfEachType(db, [type])[0]?.at ?? null,
  lastReducedCards: lastReducedAsLine(CARDS),
  lastReducedOwnerWaits: lastReducedAsLine(OWNER_WAITS),
  currentLane,
}

export const BOARD_BUS = boardBusOf(BOARD_BUS_CORE)
