import type { BoardFormat } from '../../cli/board-page.js'
import type { BoardPageRepository } from '../../cli/board-page/bus-port.js'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { boardBusBindingOf } from '../../../src/commands/board/bus-binding.js'
import { printBoard } from '../../cli/board-page.js'
import { BoardMemory } from '../../cli/board-page/board-memory.js'
import { boardFactViewsOf } from '../../cli/board-page/bus-port.js'
import { plannedStallLines } from '../../cli/board-warnings.js'
import { BUS_PULSE, CARD_PULSE, NETWATCH_SKIPPED, NODE_DETECTED, NODE_EQUIVALENCE, PROCESS_HEARTBEAT, REDUCED, SESSION_HEARTBEAT, TASK_RENEWED, WINDOW_HEARTBEAT } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { machineProcesses } from '../../core/quality/machine-sessions.js'
import { mutationRowsOf } from '../../core/quality/mutation-rows.js'
import { boardRepositoryOf, openBoardRepository } from '../../core/repositories/board-repository.js'
import { plannedStalls } from '../../nodes/launch/launch-candidates.js'
import { ownerWaitingOverlaps, questionReleasedOverlaps } from '../../nodes/launch/launch-holds.js'
import { StoredProcessTable } from '../../ports/process-table.js'
import { boardPageBusOnFakeStore } from './bus-fake.js'
import { inForceDecisions } from './decisions-on.js'
import { LAUNCH_BUS } from './merge-bench.js'
import { contract } from './merge-detection.js'

const BUS_SECTION = path.resolve(import.meta.dirname, '../../../contract/factory/bus.json')
const SERVICE_EVENTS: ReadonlySet<string> = new Set([SESSION_HEARTBEAT, CARD_PULSE, WINDOW_HEARTBEAT, PROCESS_HEARTBEAT, BUS_PULSE, NETWATCH_SKIPPED, REDUCED, NODE_DETECTED, NODE_EQUIVALENCE, TASK_RENEWED])

export const BOARD_PAGE_BUS = boardPageBusOnFakeStore(DatabaseSync, Rejection, {
  binding: boardBusBindingOf,
  factViewsOf: boardFactViewsOf,
  openBoard: openBoardRepository,
  launch: db => ({
    planned: nowMs => plannedStalls(LAUNCH_BUS.launches(db), nowMs),
    released: nowMs => questionReleasedOverlaps(LAUNCH_BUS.launches(db), nowMs),
    ownerWaiting: nowMs => ownerWaitingOverlaps(LAUNCH_BUS.launches(db), nowMs),
  }),
  mutations: mutationRowsOf,
  contract,
  openReadOnly: contract.openReadOnly,
  serviceEvents: SERVICE_EVENTS,
  currentDecisions: (db, reading) => reading(db, () => inForceDecisions(db)),
  version: (JSON.parse(readFileSync(BUS_SECTION, 'utf8')) as { busVersion: number }).busVersion,
})

export const { board: BOARD_BUS } = BOARD_PAGE_BUS

export function boardOnTheFake(db: DatabaseSync): BoardPageRepository {
  return boardRepositoryOf(db, BOARD_PAGE_BUS)
}

export function boardMemory(): BoardMemory {
  return new BoardMemory(new StoredProcessTable(machineProcesses()))
}

export function plannedStallLinesOnTheFake(db: DatabaseSync, now: Date): string[] {
  const board = boardOnTheFake(db)
  return plannedStallLines(board, boardMemory().overheadOf(board), now)
}

export function printBoardOnTheFake(busPath: string, now: Date, write: (text: string) => void, handoffFile?: string, format?: BoardFormat, eddiesFile?: string, liveOnly?: boolean): number {
  return printBoard(BOARD_PAGE_BUS, boardMemory(), busPath, now, write, handoffFile, format, eddiesFile, liveOnly)
}
