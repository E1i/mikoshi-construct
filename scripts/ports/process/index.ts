import type { Programs, StartedProgram } from '../child-process.js'
import type { ProcessTable } from '../process-table.js'
import type { EndSignal, ProcessMark, SystemProcesses, TreeEnd, TreeKnown } from './contract.js'
import process from 'node:process'
import { processPrograms } from '../child-process.js'
import { markOf, OsProcessTable, treeRows } from '../process-table.js'
import { THIS_PLATFORM } from './contract.js'
import { LINUX_PROCESSES } from './linux.js'
import { MACOS_PROCESSES } from './macos.js'
import { WINDOWS_PROCESSES } from './windows.js'

export type { Programs } from '../child-process.js'
export { unlessRefused } from '../child-process.js'
export type { EndSignal, KeepAlive, KeepAliveJob, ProcessMark, SystemCommand, SystemProcesses, TreeEnd, TreeKnown } from './contract.js'
export { LINUX, MACOS, THIS_PLATFORM } from './contract.js'
export { AGENT_SHELL, escapedXml, LAUNCHD, PLIST, plistString } from './macos.js'

export const SYSTEMS: readonly SystemProcesses[] = [MACOS_PROCESSES, LINUX_PROCESSES, WINDOWS_PROCESSES]

export function systemNamed(platform: string): SystemProcesses {
  return SYSTEMS.find(system => system.platform === platform) ?? LINUX_PROCESSES
}

export const thisSystem: SystemProcesses = systemNamed(THIS_PLATFORM)

const PREFIX = '[process] '

function toStderr(line: string): void {
  process.stderr.write(`${PREFIX}${line}\n`)
}

export function unendedLine(leader: number, end: TreeEnd): string | null {
  if (end.kind === 'unread')
    return `what process ${leader} started could not be read (${end.reason}), so only its own group was signalled, and a child in a session of its own may still run`
  if (end.kind === 'ended' && end.refused.length > 0)
    return `the system refused the signal to ${end.refused.join(', ')}, started by process ${leader}`
  return null
}

export function endStarted(leader: number, signal: EndSignal = 'SIGKILL', known: TreeKnown = {}, say: (line: string) => void = toStderr): TreeEnd {
  const end = thisSystem.endTree(leader, signal, known)
  const line = unendedLine(leader, end)
  if (line !== null)
    say(line)
  return end
}

export function everythingOf(leader: number): number {
  return -leader
}

export function endTarget(target: number, signal: EndSignal): void {
  endStarted(Math.abs(target), signal)
}

function endingItsTree(started: StartedProgram): StartedProgram {
  const { pid, exited } = started
  if (pid === null)
    return started
  const marks: ProcessMark[] = [{ pid, started: new Date().toISOString() }]
  let leaderExited = false
  void (async () => {
    await exited
    leaderExited = true
  })()
  return {
    ...started,
    end: (signal) => {
      const end = endStarted(pid, signal, { marks, leaderExited })
      if (end.kind === 'ended')
        marks.push(...end.marks)
    },
  }
}

export const systemPrograms: Programs = {
  ...processPrograms,
  start: (program, args, options) => endingItsTree(processPrograms.start(program, args, options)),
}

export function endProgram({ pid, end }: StartedProgram, signal: EndSignal): void {
  if (end !== undefined)
    end(signal)
  else if (pid !== null)
    endStarted(pid, signal)
}

export const FOLLOWED_EVERY_MS = 2_000

export interface FollowedTree {
  marks: () => readonly ProcessMark[]
  stop: () => void
}

export function followTree(leader: number, everyMs: number = FOLLOWED_EVERY_MS, given?: ProcessTable): FollowedTree {
  const table = given ?? new OsProcessTable()
  const seen = new Map<string, ProcessMark>()
  const read = (): void => {
    const snapshot = table.snapshot()
    if (!snapshot.readable)
      return
    for (const mark of treeRows(snapshot.rows, leader, [...seen.values()]).map(markOf))
      seen.set(`${mark.pid}@${mark.started}`, mark)
  }
  read()
  const ticker = setInterval(read, everyMs)
  return { marks: () => [...seen.values()], stop: () => clearInterval(ticker) }
}
