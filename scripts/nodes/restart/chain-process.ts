import type { ChainRow, ChainState } from '../../core/session/chain.js'
import type { ProcessTable, StoredProcessTable } from '../../ports/process-table.js'
import { rowOf } from '../../ports/process-table.js'
import { endStarted } from '../../ports/process/index.js'

export type ChainProcess = 'gone' | 'foreign' | 'live' | 'unknown'

export interface ProcessControl {
  commandLine: (pid: number) => string | null
  signalGroup: (leader: number) => void
}

const LIVE_STATES: ReadonlySet<ChainState> = new Set(['running', 'waiting'])

export function namesTheRecord(commandLine: string, token: string): boolean {
  return commandLine.split(/\s+/).includes(token)
}

export class NotListedYet extends Error {}

function readCommandLine(table: ProcessControl, pid: number): string | null | NotListedYet {
  try {
    return table.commandLine(pid)
  }
  catch (error) {
    if (error instanceof NotListedYet)
      return error
    throw error
  }
}

function processOf(table: ProcessControl, pid: number, token: string): ChainProcess {
  const commandLine = readCommandLine(table, pid)
  if (commandLine instanceof NotListedYet)
    return 'unknown'
  if (commandLine === null)
    return 'gone'
  return namesTheRecord(commandLine, token) ? 'live' : 'foreign'
}

export function chainProcess(chain: ChainRow, table: ProcessControl): ChainProcess {
  if (chain.leader !== null)
    return processOf(table, chain.leader, chain.dir)
  const commandLine = readCommandLine(table, chain.pid)
  if (commandLine instanceof NotListedYet)
    return 'unknown'
  return commandLine === null ? 'gone' : 'foreign'
}

export function launchProcess(launch: { pgid: number, session: string }, table: ProcessControl): ChainProcess {
  return processOf(table, launch.pgid, launch.session)
}

export function stopChain(chain: ChainRow, table: ProcessControl): void {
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

export function commandLineOf(pid: number, table: ProcessTable): string | null {
  const line = rowOf(table.snapshot(), pid)?.command ?? ''
  return line === '' ? null : line
}

function signalGroup(leader: number): void {
  if (endStarted(leader, 'SIGTERM').kind === 'gone')
    throw new Error(`process ${leader} and everything it started were gone before the signal reached them`)
}

export function realProcesses(table: ProcessTable): ProcessControl {
  return { commandLine: pid => commandLineOf(pid, table), signalGroup }
}

export const PROCESSES_NOT_GIVEN: ProcessControl = {
  commandLine: (pid) => {
    throw new NotListedYet(`this node was built with no process table, so pid ${pid} is not known`)
  },
  signalGroup,
}

export function snapshotProcesses(table: StoredProcessTable, now: () => number): ProcessControl {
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

export function launchStillRuns(launch: { pgid: number, session: string }, table: ProcessControl): boolean {
  const found = launchProcess(launch, table)
  return found === 'live' || found === 'unknown'
}
