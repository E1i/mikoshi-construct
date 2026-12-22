import type { BusHolderProcess } from '../core/bus-contract.js'
import type { ProcessTable } from '../ports/process-table.js'
import type { ProcessList, RunningProcess } from './bg.js'
import type { LivesNow } from './generation-handover.js'
import process from 'node:process'
import { OsProcessTable, rowOf, rowsOf } from '../ports/process-table.js'
import { withBuses } from './bg.js'
import { runningAs } from './recorded-worker.js'

export function lstartToIso(line: string): string | null {
  const ms = Date.parse(line.trim())
  return Number.isNaN(ms) ? null : new Date(ms).toISOString()
}

export function psStartOf(pid: number, table: ProcessTable = new OsProcessTable()): BusHolderProcess {
  const snapshot = table.snapshot()
  if (!snapshot.readable)
    return { state: 'unreadable' }
  const row = rowOf(snapshot, pid)
  if (row === null)
    return { state: 'gone' }
  const started = lstartToIso(row.started)
  return started === null ? { state: 'unreadable' } : { state: 'running', started }
}

export function livesIn(table: ProcessTable = new OsProcessTable()): LivesNow {
  return () => {
    const snapshot = table.snapshot()
    return snapshot.readable ? recorded => runningAs(snapshot, recorded) !== null : null
  }
}

export interface GroupedProcess extends RunningProcess {
  group: number
}

export function outsideGroup(processes: GroupedProcess[], group: number): RunningProcess[] {
  return processes.filter(candidate => candidate.group !== group).map(({ group: _group, ...running }) => running)
}

export function groupedPsList(table: ProcessTable = new OsProcessTable()): () => GroupedProcess[] {
  return () => withBuses(rowsOf(table.snapshot()).map(row => ({ pid: row.pid, group: row.pgid, args: row.command })))
}

export function outsideOwnGroup(table: ProcessTable = new OsProcessTable(), self: number = process.pid): ProcessList {
  const own = rowOf(table.snapshot(), self)?.pgid ?? self
  return () => outsideGroup(groupedPsList(table)(), own)
}
