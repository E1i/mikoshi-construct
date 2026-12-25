import type { DatabaseSync } from 'node:sqlite'
import type { LaunchBinding, LaunchPort } from '../../core/repositories/launch-repository.js'
import type { LaunchStalls } from '../board-warnings.js'
import type { BoardPageBus } from './bus-port.js'
import type { CursorReads } from './sections.js'
import { boardBusBindingOf } from '../../../src/commands/board/bus-binding.js'
import { BUS_CONTRACT, LAUNCH_BUS_PARTS, LEASE_HOLDERS } from '../../core/bus-adapter.js'
import { BusRead } from '../../core/bus-read/index.js'
import * as busReadings from '../../core/bus-readings.js'
import { DECISIONS, readCurrent, staleLine } from '../../core/bus-readings.js'
import { BUS_VERSION } from '../../core/bus-version.js'
import { appendEvent, BOARD_STALE_TICKS, BOARD_TIMER_PERIOD_MS, BUSY_TIMEOUT_MS, openBoardBeatWriter, openBus, recordBoardBeat } from '../../core/db.js'
import { EITHER_JOURNAL, events, lastEventId } from '../../core/events-query.js'
import { SERVICE_EVENTS } from '../../core/every.js'
import { launchRepositoryOf } from '../../core/repositories/launch-repository.js'
import { openDatabase } from '../../core/sqlite.js'
import { plannedStalls } from '../../nodes/launch/launch-candidates.js'
import { ownerWaitingOverlaps, questionReleasedOverlaps } from '../../nodes/launch/launch-holds.js'
import { currentDecisions, decisionRecordedAfter, inForceDecisions } from '../../policy/decisions/index.js'

export const BOARD_BUS = boardBusBindingOf(busReadings)

function openReadOnly(busPath: string): DatabaseSync {
  return openDatabase(busPath, { readOnly: true, timeout: BUSY_TIMEOUT_MS })
}

export function cursorReadsOf(db: DatabaseSync): CursorReads {
  return {
    lastEventId: () => lastEventId(db),
    eventsSince: (since, limit) => events(db, { since, legacy: EITHER_JOURNAL, limit }),
    serviceEvents: SERVICE_EVENTS,
  }
}

const LAUNCH_PORT: LaunchPort = { ...LAUNCH_BUS_PARTS, inForceDecisions, decisionRecordedAfter }

export const launchesOf: LaunchBinding['launches'] = db => launchRepositoryOf(db, LAUNCH_PORT)

export const LAUNCH_STALLS: LaunchStalls = {
  planned: (db, nowMs) => plannedStalls(launchesOf(db), nowMs),
  released: (db, nowMs) => questionReleasedOverlaps(launchesOf(db), nowMs),
  ownerWaiting: (db, nowMs) => ownerWaitingOverlaps(launchesOf(db), nowMs),
}

export const BOARD_PAGE_BUS: BoardPageBus = {
  board: BOARD_BUS,
  launch: LAUNCH_STALLS,
  heldCardReads: busReadings.busCardReads,
  chain: BUS_CONTRACT,
  withArchivedCards: (facts, db) => BUS_CONTRACT.withArchivedCards(facts, db),
  rounds: LEASE_HOLDERS,
  slices: (db, where, type, fields, take) => new BusRead(db).where(where).slice(type, fields as never[], take),
  decisions: (db) => {
    const reading = currentDecisions(db, (bus, read) => readCurrent(bus, [DECISIONS], read))
    return reading.stale === null ? reading : { stale: staleLine(reading.stale) }
  },
  cursorReads: cursorReadsOf,
  openReadOnly,
  openBeats: (busPath) => {
    const beats = openBoardBeatWriter(busPath)
    return { record: ts => recordBoardBeat(beats, ts), close: () => beats.close() }
  },
  staleTicks: BOARD_STALE_TICKS,
  periodMs: BOARD_TIMER_PERIOD_MS,
  version: BUS_VERSION,
}

export interface BenchBus {
  openWriter: (busPath: string) => DatabaseSync
  openReader: (busPath: string) => DatabaseSync
  touch: (db: DatabaseSync, event: { ts: string, type: string, actor: string, card: number, dedupeKey: string, payload: Record<string, unknown> }) => void
  newestCard: (db: DatabaseSync) => number | null
}

export const BENCH_BUS: BenchBus = {
  openWriter: openBus,
  openReader: openReadOnly,
  touch: (db, event) => void appendEvent(db, { ts: event.ts, type: event.type, actor: event.actor, cardId: event.card, pr: null, head: null, dedupeKey: event.dedupeKey, payload: event.payload, legacy: false }),
  newestCard: db => events(db, { withCard: true, newestFirst: true, limit: 1 })[0]?.card_id ?? null,
}
