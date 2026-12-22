import type { DatabaseSync } from 'node:sqlite'
import type { BusFacts } from '../../src/commands/board/bus.js'
import type { BoardBeatWriter, BoardFiles, BoardFormat, BoardProjection, BoardRequest, ReadOnlyBoard } from './board-page.js'
import type { Viewing } from './board-page/sections.js'
import type { MainUpToDate } from './board-warnings.js'
import { realpathSync } from 'node:fs'
import process from 'node:process'
import { boardFacts } from '../../src/commands/board/bus.js'
import { defaultBusPath } from '../core/bus-path.js'
import * as page from './board-page.js'
import { BOARD_BUS, BOARD_PAGE_BUS } from './board-page/board-bus.js'
import * as timer from './board-page/timer.js'

export type { BenchBus } from './board-page/board-bus.js'
export { BENCH_BUS, BOARD_BUS, BOARD_PAGE_BUS, cursorReadsOf, LAUNCH_STALLS } from './board-page/board-bus.js'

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

await timer.runBoardTimerOfThisThread(BOARD_PAGE_BUS)

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === import.meta.filename)
  process.exitCode = runBoardCli()
