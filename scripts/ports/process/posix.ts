import type { ProcessRow, ProcessTable } from '../process-table.js'
import type { EndSignal, KeepAlive, ProcessMark, ProcessState, SystemProcesses, TreeEnd, TreeKnown, WorkingFolder } from './contract.js'
import process from 'node:process'
import { LISTING_COMMAND } from '../../core/ports/process-listing.js'
import { leaderIsReused, markOf, rowOf, sameProcess, treeRows } from '../process-table.js'

export const ENV_PROGRAM = '/usr/bin/env'
export const RUNNER_GRACE_MS = 10_000

const SHELL = 'sh'
const COMMAND_SHELL = 'bash'
const LONGEST_CHASE = 5

const LIMITED_RUNNER = [
  `const { spawn } = require('node:child_process')`,
  `const { constants } = require('node:os')`,
  `const [budget, command] = process.argv.slice(1)`,
  `const child = spawn('${COMMAND_SHELL}', ['-c', command], { stdio: 'inherit' })`,
  `const timer = setTimeout(() => {`,
  `  try { process.kill(-process.pid, 'SIGKILL') } catch {}`,
  `  process.kill(process.pid, 'SIGKILL')`,
  `}, Number(budget) + ${RUNNER_GRACE_MS})`,
  `child.on('error', () => process.exit(127))`,
  `child.on('exit', (code, signal) => {`,
  `  clearTimeout(timer)`,
  `  process.exit(code ?? 128 + (constants.signals[signal] ?? 0))`,
  `})`,
].join('\n')

type Sent = 'sent' | 'gone' | 'refused'

function send(target: number, signal: NodeJS.Signals): Sent {
  try {
    process.kill(target, signal)
    return 'sent'
  }
  catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM' ? 'refused' : 'gone'
  }
}

function signalGroup(leader: number, signal: NodeJS.Signals): void {
  if (send(-leader, signal) !== 'sent')
    send(leader, signal)
}

function isOurOwnReading(row: ProcessRow): boolean {
  return row.ppid === process.pid && row.command.startsWith(LISTING_COMMAND)
}

interface Signalled {
  reached: boolean
  refused: number[]
}

function signalRows(rows: readonly ProcessRow[], leader: number | null, signal: EndSignal): Signalled {
  const refused: number[] = []
  const signalEach = (each: readonly ProcessRow[]): void => {
    for (const { pid } of each) {
      if (send(pid, signal) === 'refused')
        refused.push(pid)
    }
  }
  const signalTheGroup = (): boolean => leader !== null && send(-leader, signal) === 'sent'
  const others = rows.filter(row => row.pid !== process.pid)
  if (others.length === rows.length) {
    const reached = signalTheGroup()
    signalEach(rows.filter(row => !reached || row.pgid !== leader))
    return { reached, refused }
  }
  signalEach(others.filter(row => row.pgid !== leader))
  const reached = signalTheGroup()
  if (!reached)
    signalEach([...others.filter(row => row.pgid === leader), ...rows.filter(row => row.pid === process.pid)])
  return { reached, refused }
}

function endUnread(leader: number, signal: EndSignal, leaderExited: boolean): void {
  if (send(-leader, signal) !== 'sent' && !leaderExited)
    send(leader, signal)
}

function endTreeIn(table: ProcessTable, leader: number, signal: EndSignal, { marks: known = [], leaderExited = false }: TreeKnown): TreeEnd {
  const signalled: ProcessMark[] = []
  const refused: number[] = []
  let reached = false
  for (let pass = 0; pass < LONGEST_CHASE; pass++) {
    const snapshot = table.snapshot()
    if (!snapshot.readable) {
      if (pass === 0)
        endUnread(leader, signal, leaderExited)
      return { kind: 'unread', reason: snapshot.reason }
    }
    const rows = snapshot.rows.filter(row => !isOurOwnReading(row))
    const seen = [...known, ...signalled]
    const fresh = treeRows(rows, leader, seen).filter(row => !signalled.some(mark => sameProcess(mark, row)))
    if (pass > 0 && fresh.length === 0)
      break
    const sent = signalRows(fresh, leaderIsReused(rows, leader, seen) ? null : leader, signal)
    reached ||= sent.reached
    refused.push(...sent.refused)
    signalled.push(...fresh.map(markOf))
    if (signal !== 'SIGKILL')
      break
  }
  return signalled.length === 0 && !reached ? { kind: 'gone' } : { kind: 'ended', marks: signalled, refused }
}

function stateIn(table: ProcessTable, pid: number, started: string | undefined): ProcessState {
  const snapshot = table.snapshot()
  if (!snapshot.readable)
    return { kind: 'unread', reason: snapshot.reason }
  const row = rowOf(snapshot, pid)
  return row === null || (started !== undefined && !sameProcess({ pid, started }, row)) ? { kind: 'gone' } : { kind: 'running', mark: markOf(row) }
}

export interface PosixParts {
  platform: string
  sandboxProgram: string | null
  workingFolder: (pid: number) => WorkingFolder
  keepAlive: KeepAlive
  table: ProcessTable
}

export function posixProcesses({ table, ...system }: PosixParts): SystemProcesses {
  return {
    ...system,
    shell: SHELL,
    commandShell: COMMAND_SHELL,
    outliving: argv => ['nohup', ...argv],
    limitedByNode: (command, limitMs) => ['-e', LIMITED_RUNNER, String(limitMs), command],
    endTree: (leader, signal, known = {}) => endTreeIn(table, leader, signal, known),
    signalGroup,
    stateOf: (pid, started) => stateIn(table, pid, started),
  }
}
