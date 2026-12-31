import type { BoardPageFile } from './bus-port.js'
import { machineProcesses } from '../../core/quality/machine-sessions.js'
import { StoredProcessTable } from '../../ports/process-table.js'
import { printBoard } from '../board-page.js'
import { BoardMemory } from './board-memory.js'

export type PrintedBoard = (busPath: string, now: Date, write: (text: string) => void) => number

export function boardPrinterOver(bus: BoardPageFile): PrintedBoard {
  const memory = new BoardMemory(new StoredProcessTable(machineProcesses()))
  return (busPath, now, write) => printBoard(bus, memory, busPath, now, write)
}
