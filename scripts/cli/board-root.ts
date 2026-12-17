import type { DatabaseSync } from 'node:sqlite'
import type { BusFacts } from '../../src/commands/board/bus.js'
import type { BoardBeatWriter, BoardFiles, BoardFormat, BoardProjection, BoardRequest, ReadOnlyBoard } from './board-page.js'
import type { BoardPageBus } from './board-page/bus-port.js'
import type { CursorReads, Viewing } from './board-page/sections.js'
import type { LaunchStalls, MainUpToDate } from './board-warnings.js'
import { realpathSync } from 'node:fs'
import process from 'node:process'
import { boardBusBindingOf } from '../../src/commands/board/bus-binding.js'
import { boardFacts } from '../../src/commands/board/bus.js'
import { BUS_CONTRACT } from '../core/bus-adapter.js'
import { BusRead } from '../core/bus-read/index.js'
import * as busReadings from '../core/bus-readings.js'
import { DECISIONS, readCurrent, staleLine } from '../core/bus-readings.js'
import { BUS_VERSION } from '../core/bus-version.js'
import { appendEvent, BOARD_STALE_TICKS, BOARD_TIMER_PERIOD_MS, BUSY_TIMEOUT_MS, defaultBusPath, openBoardBeatWriter, openBus, recordBoardBeat } from '../core/db.js'
import { EITHER_JOURNAL, events, lastEventId } from '../core/events-query.js'
import { SERVICE_EVENTS } from '../core/every.js'
import { openDatabase } from '../core/sqlite.js'
import { plannedStalls, questionReleasedOverlaps } from '../nodes/launch/launch-candidates.js'
import { currentDecisions } from '../policy/decisions/index.js'
import { LAUNCH_BUS, LEASE_HOLDER_BUS } from '../supervisor/composition.js'
import * as page from './board-page.js'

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

export const LAUNCH_STALLS: LaunchStalls = {
  planned: (db, nowMs) => plannedStalls(LAUNCH_BUS, db, nowMs),
  released: (db, nowMs) => questionReleasedOverlaps(LAUNCH_BUS, db, nowMs),
}

export const BOARD_PAGE_BUS: BoardPageBus = {
  board: BOARD_BUS,
  launch: LAUNCH_STALLS,
  chain: BUS_CONTRACT,
  withArchivedCards: (facts, db) => BUS_CONTRACT.withArchivedCards(facts, db),
  rounds: LEASE_HOLDER_BUS,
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

export function busFacts(db: DatabaseSync, now: Date): BusFacts {
  return boardFacts(BOARD_BUS, db, now)
}

export function busJson(db: DatabaseSync, now: Date, liveOnly = false): string {
  return page.busJson(BOARD_PAGE_BUS, db, now, liveOnly)
}

export function exportedPlan(db: DatabaseSync, release: string, now: Date): string | null {
  return page.exportedPlan(BOARD_PAGE_BUS, db, release, now)
}

export function printBoard(busPath: string, now: Date, write: (text: string) => void, handoffFile?: string, format?: BoardFormat, eddiesFile?: string, liveOnly?: boolean): number {
  return page.printBoard(BOARD_PAGE_BUS, busPath, now, write, handoffFile, format, eddiesFile, liveOnly)
}

export function printPlan(busPath: string, release: string, now: Date, write: (text: string) => void): number {
  return page.printPlan(BOARD_PAGE_BUS, busPath, release, now, write)
}

const FORMAT_FLAGS: readonly (readonly [string, BoardFormat])[] = [['--json', 'json'], ['--html', 'html']]
const PLAN_FLAG = '--plan'
const ALL_FLAG = '--all'
const LIVE_FLAG = '--live'

export function boardFormatOf(args: readonly string[]): BoardFormat {
  return FORMAT_FLAGS.find(([flag]) => args.includes(flag))?.[1] ?? 'text'
}

export function boardRequestOf(args: readonly string[]): BoardRequest {
  const plan = args.includes(PLAN_FLAG) ? args[args.indexOf(PLAN_FLAG) + 1] ?? null : undefined
  return { plan, all: args.includes(ALL_FLAG), format: boardFormatOf(args), live: args.includes(LIVE_FLAG) }
}

export function runBoardCli(busPath: string = defaultBusPath(), args: readonly string[] = process.argv.slice(2)): number {
  return page.runBoardCli(BOARD_PAGE_BUS, busPath, boardRequestOf(args))
}

export function boardProjection(db: DatabaseSync, busPath: string, tickMs: number, files?: BoardFiles, handoffFile?: string, main?: MainUpToDate, written?: () => void, viewing?: Viewing): BoardProjection {
  return page.boardProjection(BOARD_PAGE_BUS, db, busPath, tickMs, files, handoffFile, main, written, viewing)
}

export function readOnlyBoardProjection(busPath: string, periodMs: number, beat?: (writer: BoardBeatWriter) => () => void): ReadOnlyBoard {
  return page.readOnlyBoardProjection(BOARD_PAGE_BUS, busPath, periodMs, beat)
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === import.meta.filename)
  process.exitCode = runBoardCli()
