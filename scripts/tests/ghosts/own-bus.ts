import type { GhostJournal, LadderBus } from '../../core/journal.js'
import type { StartedBus } from './card-started-bus.js'
import process from 'node:process'
import { afterEach, beforeEach } from 'vitest'
import { BUS_CONTRACT } from '../../core/bus-adapter.js'
import { ghostLinesText } from '../../core/bus-history.js'
import { BUS_DB_VARIABLE } from '../../core/db.js'
import { ghostJournalAt, ladderBusAt } from '../../core/journal.js'
import { busWithCardStarted } from './card-started-bus.js'

export function ghostJournalOf(busPath: string): GhostJournal {
  return ghostJournalAt(busPath, BUS_CONTRACT, ghostLinesText)
}

export function ladderBusOf(busPath: string): LadderBus {
  return ladderBusAt(busPath, BUS_CONTRACT, ghostLinesText)
}

export function ownBusPerTest(): () => string {
  let bus: StartedBus | undefined
  let before: string | undefined

  beforeEach(() => {
    before = process.env[BUS_DB_VARIABLE]
    bus = busWithCardStarted([])
    process.env[BUS_DB_VARIABLE] = bus.file
  })

  afterEach(() => {
    process.env[BUS_DB_VARIABLE] = before
    bus?.remove()
    bus = undefined
  })

  return () => bus!.file
}
