import type { DatabaseSync } from 'node:sqlite'
import type { BusSupervisorDb } from '../core/bus-contract.js'
import type { ProgramEnd, Programs, StartedProgram } from '../ports/child-process.js'
import { mkdirSync, renameSync, rmSync } from 'node:fs'
import path from 'node:path'
import { text } from 'node:stream/consumers'
import { MERGE_DONE } from '../core/events.js'
import { BUSY_TIMEOUT_MS } from '../ports/bus-shapes.js'
import { processPrograms } from '../ports/child-process.js'
import { PREFIX } from './bg.js'
import { signal } from './signal-sent.js'

export const SNAPSHOT_MS = 5 * 60_000
export const SQLITE_SHELL = 'sqlite3'
const SHELL_LIMIT_MS = 5 * 60_000
const UNPUBLISHED = '.publishing'
const SHELL_QUOTE = '\''
const INTEGRITY_OK = 'ok'
const MISSING_PROGRAM = 'ENOENT'

export type SnapshotBus = Pick<BusSupervisorDb<unknown>, 'eventsCountUnindexed' | 'lastIdOfEither'>

function eventsRead(bus: Pick<SnapshotBus, 'eventsCountUnindexed'>): string {
  return `PRAGMA integrity_check; ${bus.eventsCountUnindexed}`
}

async function endedInTime({ pid, ended }: StartedProgram): Promise<ProgramEnd> {
  const limit = setTimeout(() => {
    if (pid !== null)
      signal(pid, 'SIGKILL')
  }, SHELL_LIMIT_MS)
  try {
    return await ended
  }
  finally {
    clearTimeout(limit)
  }
}

async function runShell(args: readonly string[], shell: string, programs: Programs): Promise<string> {
  const argv = ['-bail', '-cmd', `.timeout ${BUSY_TIMEOUT_MS}`, ...args]
  const started = programs.start(shell, argv)
  const [output, errors, { exitCode, startError }] = await Promise.all([
    started.output === null ? '' : text(started.output),
    started.errors === null ? '' : text(started.errors),
    endedInTime(started),
  ])
  if (startError?.code === MISSING_PROGRAM)
    throw new Error(`${shell} is not on PATH; the bus reaches the sqlite backup API through the sqlite3 command-line shell, so install it to take backups and snapshots`)
  if (startError !== null)
    throw new Error(startError.message)
  if (exitCode !== 0)
    throw new Error(`Command failed: ${[shell, ...argv].join(' ')}\n${errors}`)
  return output
}

export async function backupInto(source: string, file: string, shell: string = SQLITE_SHELL, programs: Programs = processPrograms): Promise<void> {
  if (file.includes(SHELL_QUOTE))
    throw new Error(`a backup target with a quote in its path is refused: ${file}`)
  mkdirSync(path.dirname(file), { recursive: true })
  await runShell([source, `.backup ${SHELL_QUOTE}${file}${SHELL_QUOTE}`], shell, programs)
}

export async function unreadableReason(bus: Pick<SnapshotBus, 'eventsCountUnindexed'>, file: string, shell: string = SQLITE_SHELL, programs: Programs = processPrograms): Promise<string | null> {
  let lines: string[]
  try {
    lines = (await runShell([file, eventsRead(bus)], shell, programs)).trim().split(/\r?\n/)
  }
  catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
  if (lines[0] !== INTEGRITY_OK || lines.length !== 2 || !/^\d+$/.test(lines[1] ?? ''))
    return `integrity_check and the whole events read gave: ${lines.join(' | ').slice(0, 300)}`
  return null
}

export async function publishSnapshot(bus: Pick<SnapshotBus, 'eventsCountUnindexed'>, busPath: string, file: string, shell: string = SQLITE_SHELL, programs: Programs = processPrograms): Promise<void> {
  const publishing = `${file}${UNPUBLISHED}`
  rmSync(publishing, { force: true })
  try {
    await backupInto(busPath, publishing, shell, programs)
    const reason = await unreadableReason(bus, publishing, shell, programs)
    if (reason !== null)
      throw new Error(`the copy failed its gate, so the last good snapshot is kept: ${reason}`)
    renameSync(publishing, file)
  }
  finally {
    rmSync(publishing, { force: true })
  }
}

export interface SnapshotParts {
  bus: SnapshotBus
  db: DatabaseSync
  busPath: string
  file: string
  now: () => number
  paused?: () => boolean
  programs?: Programs
}

function lastMerge(bus: SnapshotBus, db: DatabaseSync): number {
  return bus.lastIdOfEither(db, [MERGE_DONE])
}

export class BusSnapshot {
  private publishedAt = Number.NEGATIVE_INFINITY
  private mergeSeen = 0
  private inFlight: Promise<void> | null = null
  private finished: string[] = []

  constructor(private readonly parts: SnapshotParts) {}

  step(): string[] {
    const lines = this.finished.splice(0)
    if (this.inFlight !== null || this.parts.paused?.() === true)
      return lines
    try {
      const merge = lastMerge(this.parts.bus, this.parts.db)
      const nowMs = this.parts.now()
      const onTimer = nowMs - this.publishedAt >= SNAPSHOT_MS
      if (!onTimer && merge <= this.mergeSeen)
        return lines
      this.publishedAt = nowMs
      this.mergeSeen = merge
      this.start(onTimer ? 'on its timer' : 'after a merge')
    }
    catch (error) {
      lines.push(this.failed(error))
    }
    return lines
  }

  async settled(): Promise<void> {
    await this.inFlight
  }

  private start(why: string): void {
    const { bus, busPath, file, programs } = this.parts
    this.inFlight = (async () => {
      try {
        await publishSnapshot(bus, busPath, file, SQLITE_SHELL, programs)
        this.finished.push(`${PREFIX}published the bus snapshot ${file} through the sqlite backup API ${why}; external tools read it, never the live bus`)
      }
      catch (error) {
        this.finished.push(this.failed(error))
      }
      finally {
        this.inFlight = null
      }
    })()
  }

  private failed(error: unknown): string {
    return `${PREFIX}publishing the bus snapshot ${this.parts.file} failed: ${error instanceof Error ? error.message : String(error)}; retried when the next snapshot is due`
  }
}
