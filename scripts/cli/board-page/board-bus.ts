import type { LaunchBinding, LaunchPort } from '../../core/repositories/launch-repository.js'
import type { BoardPageBus, BoardPageRepository } from './bus-port.js'
import process from 'node:process'
import { boardBusBindingOf } from '../../../src/commands/board/bus-binding.js'
import { BUS_CONTRACT, LAUNCH_BUS_PARTS, LEASE_HOLDERS } from '../../core/bus-adapter.js'
import { BusRead } from '../../core/bus-read/index.js'
import * as busReadings from '../../core/bus-readings.js'
import { DECISIONS, readCurrent, staleLine } from '../../core/bus-readings.js'
import { BUS_VERSION } from '../../core/bus-version.js'
import { appendEvent, BOARD_STALE_TICKS, BOARD_TIMER_PERIOD_MS, BUSY_TIMEOUT_MS, openBoardBeatWriter, openBus, recordBoardBeat } from '../../core/db.js'
import { EITHER_JOURNAL, events, lastEventId } from '../../core/events-query.js'
import { SERVICE_EVENTS } from '../../core/every.js'
import { orderDeclarationsAt } from '../../core/order/overlap.js'
import { mutationRowsOf } from '../../core/quality/mutation-rows.js'
import { boardRepositoryOf, openBoardRepository } from '../../core/repositories/board-repository.js'
import { decisionReadsOf } from '../../core/repositories/decision-repository.js'
import { LaunchMemory, launchRepositoryOf } from '../../core/repositories/launch-repository.js'
import { mutationRepositoryOf } from '../../core/repositories/mutation-repository.js'
import { openDatabase } from '../../core/sqlite.js'
import { plannedStalls } from '../../nodes/launch/launch-candidates.js'
import { ownerWaitingOverlaps, questionReleasedOverlaps } from '../../nodes/launch/launch-holds.js'
import { inForceDecisions } from '../../policy/decisions/index.js'
import { boardFactViewsOf } from './bus-port.js'

export const BOARD_BUS = boardBusBindingOf(busReadings)

export const cursorReadsOf: BoardPageBus['cursorReads'] = db => ({
  lastEventId: () => lastEventId(db),
  eventsSince: (since, limit) => events(db, { since, legacy: EITHER_JOURNAL, limit }),
  serviceEvents: SERVICE_EVENTS,
})

const LAUNCH_PORT: LaunchPort = { ...LAUNCH_BUS_PARTS, inForceDecisions: db => inForceDecisions(decisionReadsOf(db)), decisionRecordedAfter: (db, decisionId, eventId) => decisionReadsOf(db).recordedAfter(decisionId, eventId), memory: new LaunchMemory(() => orderDeclarationsAt(process.cwd())) }

export const launchesOf: LaunchBinding['launches'] = db => launchRepositoryOf(db, LAUNCH_PORT)

const boardViewsOf: BoardPageBus['views'] = db => ({
  ...boardFactViewsOf(BOARD_BUS, db),
  version: BUS_VERSION,
  withArchivedCards: facts => BUS_CONTRACT.withArchivedCards(facts, db),
  decisions: () => {
    const reading = readCurrent(db, [DECISIONS], () => inForceDecisions(decisionReadsOf(db)))
    return reading.stale === null ? reading : { stale: staleLine(reading.stale) }
  },
  launch: {
    planned: nowMs => plannedStalls(launchesOf(db), nowMs),
    released: nowMs => questionReleasedOverlaps(launchesOf(db), nowMs),
    ownerWaiting: nowMs => ownerWaitingOverlaps(launchesOf(db), nowMs),
  },
  mutations: mutationRepositoryOf(db, { appendEvent, rows: mutationRowsOf }),
})

export const BOARD_PAGE_BUS: BoardPageBus = {
  board: BOARD_BUS,
  heldCardReads: busReadings.busCardReads,
  chain: BUS_CONTRACT,
  rounds: LEASE_HOLDERS,
  slices: (db, where, type, fields, take) => new BusRead(db).where(where).slice(type, fields as never[], take),
  cursorReads: cursorReadsOf,
  views: boardViewsOf,
  openReadOnly: busPath => openDatabase(busPath, { readOnly: true, timeout: BUSY_TIMEOUT_MS }),
  open: busPath => openBoardRepository(BOARD_PAGE_BUS, busPath),
  openBeats: (busPath) => {
    const beats = openBoardBeatWriter(busPath)
    return { record: (ts, building) => recordBoardBeat(beats, ts, building), close: () => beats.close() }
  },
  staleTicks: BOARD_STALE_TICKS,
  periodMs: BOARD_TIMER_PERIOD_MS,
  version: BUS_VERSION,
}

export const boardOf = (db: Parameters<BoardPageBus['views']>[0]): BoardPageRepository => boardRepositoryOf(db, BOARD_PAGE_BUS)

export interface BenchEvent {
  ts: string
  type: string
  actor: string
  card: number
  dedupeKey: string
  payload: Record<string, unknown>
}

export interface BenchCopyBus {
  board: BoardPageRepository
  touch: (event: BenchEvent) => void
  newestCard: () => number | null
  close: () => void
}

export interface BenchBus {
  open: (busPath: string) => BenchCopyBus
}

export const BENCH_BUS: BenchBus = {
  open: (busPath) => {
    const writer = openBus(busPath)
    const reader = BOARD_PAGE_BUS.openReadOnly(busPath)
    return {
      board: boardOf(reader),
      touch: event => void appendEvent(writer, { ts: event.ts, type: event.type, actor: event.actor, cardId: event.card, pr: null, head: null, dedupeKey: event.dedupeKey, payload: event.payload, legacy: false }),
      newestCard: () => events(reader, { withCard: true, newestFirst: true, limit: 1 })[0]?.card_id ?? null,
      close: () => [reader, writer].forEach(db => db.close()),
    }
  },
}
