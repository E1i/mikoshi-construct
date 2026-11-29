import type { ChainRow, ChainState } from '../../core/chain.js'
import type { ProcessTable as ProcessTablePort, StoredProcesses } from '../../ports/process-table.js'
import process from 'node:process'
import { OsProcessTable, rowOf, StoredProcessTable } from '../../ports/process-table.js'

export type ChainProcess = 'gone' | 'foreign' | 'live' | 'unknown'

export interface ProcessTable {
  commandLine: (pid: number) => string | null
  signalGroup: (leader: number) => void
}

const LIVE_STATES: ReadonlySet<ChainState> = new Set(['running', 'waiting'])

export function namesTheRecord(commandLine: string, token: string): boolean {
  return commandLine.split(/\s+/).includes(token)
}

export class NotListedYet extends Error {}

function readCommandLine(table: ProcessTable, pid: number): string | null | NotListedYet {
  try {
    return table.commandLine(pid)
  }
  catch (error) {
    if (error instanceof NotListedYet)
      return error
    throw error
  }
}

function processOf(table: ProcessTable, pid: number, token: string): ChainProcess {
  const commandLine = readCommandLine(table, pid)
  if (commandLine instanceof NotListedYet)
    return 'unknown'
  if (commandLine === null)
    return 'gone'
  return namesTheRecord(commandLine, token) ? 'live' : 'foreign'
}

export function chainProcess(chain: ChainRow, table: ProcessTable): ChainProcess {
  if (chain.leader !== null)
    return processOf(table, chain.leader, chain.dir)
  const commandLine = readCommandLine(table, chain.pid)
  if (commandLine instanceof NotListedYet)
    return 'unknown'
  return commandLine === null ? 'gone' : 'foreign'
}

export function launchProcess(launch: { pgid: number, session: string }, table: ProcessTable): ChainProcess {
  return processOf(table, launch.pgid, launch.session)
}

export function stopChain(chain: ChainRow, table: ProcessTable): void {
  if (!LIVE_STATES.has(chain.state))
    return
  const found = chainProcess(chain, table)
  if (found === 'gone')
    return
  if (found === 'unknown')
    throw new Error(`the chain in ${chain.dir} is not in the process snapshot yet, so its group cannot be proven: nothing signalled`)
  if (found === 'foreign') {
    throw new Error(chain.leader === null
      ? `the chain in ${chain.dir} recorded no process group: stop it by hand`
      : `PID ${chain.leader} is not the chain in ${chain.dir} (its command line does not name ${chain.dir}): nothing signalled`)
  }
  table.signalGroup(chain.leader!)
}

export function commandLineOf(pid: number, table: ProcessTablePort = new OsProcessTable()): string | null {
  const line = rowOf(table.snapshot(), pid)?.command ?? ''
  return line === '' ? null : line
}

function signalGroup(leader: number): void {
  process.kill(-leader, 'SIGTERM')
}

export const REAL_PROCESSES: ProcessTable = { commandLine: commandLineOf, signalGroup }

export function snapshotProcesses(stored: StoredProcesses, now: () => number = Date.now): ProcessTable {
  const table = new StoredProcessTable(stored, undefined, now)
  const firstMissed = new Map<number, number>()
  return {
    commandLine: (pid) => {
      const { snapshot, atMs } = table.taken()
      if (!snapshot.readable || atMs === null)
        throw new NotListedYet(`the process snapshot cannot be read (${snapshot.readable ? 'no time' : snapshot.reason}), so pid ${pid} is not known`)
      const row = rowOf(snapshot, pid)
      if (row !== null) {
        firstMissed.delete(pid)
        return row.command === '' ? null : row.command
      }
      const missed = firstMissed.get(pid)
      if (missed !== undefined && atMs > missed)
        return null
      if (missed === undefined)
        firstMissed.set(pid, now())
      throw new NotListedYet(`pid ${pid} is not in the process snapshot taken at ${new Date(atMs).toISOString()}, which may predate it; a later snapshot decides`)
    },
    signalGroup,
  }
}

export function launchStillRuns(launch: { pgid: number, session: string }, table: ProcessTable): boolean {
  const found = launchProcess(launch, table)
  return found === 'live' || found === 'unknown'
}
