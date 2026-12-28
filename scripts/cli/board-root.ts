import type { BusFacts } from '../../src/commands/board/bus.js'
import type { BoardBeatWriter, BoardFormat, BoardRequest, ReadOnlyBoard } from './board-page.js'
import { realpathSync } from 'node:fs'
import process from 'node:process'
import { defaultBusPath } from '../core/layout/bus-path.js'
import { machineProcesses } from '../core/quality/machine-sessions.js'
import { StoredProcessTable } from '../ports/process-table.js'
import * as page from './board-page.js'
import { BOARD_PAGE_BUS, boardOf } from './board-page/board-bus.js'
import { BoardMemory } from './board-page/board-memory.js'
import * as timer from './board-page/timer.js'

export type { BenchBus } from './board-page/board-bus.js'
export { BENCH_BUS, BOARD_BUS, BOARD_PAGE_BUS, boardOf, cursorReadsOf } from './board-page/board-bus.js'

type BusConnection = ReturnType<typeof BOARD_PAGE_BUS.openReadOnly>

const BOARD_MEMORY = new BoardMemory(new StoredProcessTable(machineProcesses()))

export function busFacts(db: BusConnection, now: Date): BusFacts {
  return boardOf(db).facts(now)
}

export function busJson(db: BusConnection, now: Date, liveOnly = false): string {
  return page.busJson(boardOf(db), now, liveOnly)
}

export function printBoard(busPath: string, now: Date, write: (text: string) => void, handoffFile?: string, format?: BoardFormat, eddiesFile?: string, liveOnly?: boolean): number {
  return page.printBoard(BOARD_PAGE_BUS, BOARD_MEMORY, busPath, now, write, handoffFile, format, eddiesFile, liveOnly)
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
  return page.runBoardCli(BOARD_PAGE_BUS, BOARD_MEMORY, busPath, boardRequestOf(args))
}

export function readOnlyBoardProjection(busPath: string, periodMs: number, beat?: (writer: BoardBeatWriter) => () => void): ReadOnlyBoard {
  return page.readOnlyBoardProjection(BOARD_PAGE_BUS, BOARD_MEMORY, busPath, periodMs, beat)
}

await timer.runBoardTimerOfThisThread(BOARD_PAGE_BUS, BOARD_MEMORY)

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === import.meta.filename)
  process.exitCode = runBoardCli()
