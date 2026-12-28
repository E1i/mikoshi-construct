import type { GhostJournal, LadderBus } from '../../ladder/journal.js'
import type { BusFileWriter, StartedBus } from './card-started-bus.js'
import process from 'node:process'
import { afterEach, beforeEach } from 'vitest'
import { CARD_STARTED, GHOST_LINE, LADDER_RUN } from '../../core/events/events.js'
import { BUS_DB_VARIABLE } from '../../core/layout/bus-path.js'
import { cardStartedLines } from '../../core/session/tasks.js'
import { BusFake } from '../bus/bus-fake.js'
import { busWithCardStarted } from './card-started-bus.js'

const BUS_FAKE_PATH = 'bus-fake'

export function ghostLines(bus: BusFake): Record<string, unknown>[] {
  return bus.all([GHOST_LINE]).map(row => row.data ?? {})
}

export function ghostJournalOf(bus: BusFake): GhostJournal {
  return {
    append: event => void bus.append(event),
    ghostLines: () => ghostLines(bus).map(line => `${JSON.stringify(line)}\n`).join(''),
    cardStarts: () => cardStartedLines(bus.all([CARD_STARTED])),
  }
}

export function ladderBusOf(bus: BusFake): LadderBus {
  return {
    busPath: BUS_FAKE_PATH,
    journal: ghostJournalOf(bus),
    runs: {
      lastEventId: () => bus.latest({ legacy: 'either' })?.id ?? 0,
      lastRun: (_busPath, card, after) => bus.latest({ types: [LADDER_RUN], card, since: after, legacy: 'either' }),
    },
  }
}

export function ownBusPerTest(): () => BusFake {
  let bus = new BusFake()

  beforeEach(() => {
    bus = new BusFake()
  })

  return () => bus
}

export function ownBusFilePerTest<Db extends { close: () => void }>(contract: BusFileWriter<Db>): () => string {
  let bus: StartedBus | undefined
  let before: string | undefined

  beforeEach(() => {
    before = process.env[BUS_DB_VARIABLE]
    bus = busWithCardStarted([], contract)
    process.env[BUS_DB_VARIABLE] = bus.file
  })

  afterEach(() => {
    process.env[BUS_DB_VARIABLE] = before
    bus?.remove()
    bus = undefined
  })

  return () => bus!.file
}
