import type { BusEvent } from '../ports/bus-shapes.js'
import type { IntakeWrites, OpenIntake } from './bus-intake.js'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { declaredPart, LADDER_RUN } from '../core/events/events.js'
import { defaultBusPath } from '../core/layout/bus-path.js'
import { defaultHandoffDir } from '../core/layout/handoff-dir.js'
import { cardIdOf, isFullSha, prOf } from '../ports/identifier-shapes.js'

export const PREFIX = '[bus:import] '
export const RUNS_JOURNAL = '.construct/runs.jsonl'

export interface ImportCount {
  imported: number
  present: number
  unreadable: number[]
}

export type RunsImportCount = ImportCount

function entryOf(line: string): Record<string, unknown> | null {
  try {
    const entry = JSON.parse(line) as unknown
    return entry !== null && typeof entry === 'object' && !Array.isArray(entry) ? entry as Record<string, unknown> : null
  }
  catch {
    return null
  }
}

export function legacyEventOf(line: string, lineNumber: number): BusEvent | null {
  const entry = entryOf(line)
  if (entry === null || typeof entry.event !== 'string' || entry.event === '')
    return null
  return {
    ts: typeof entry.ts === 'string' ? entry.ts : null,
    type: entry.event,
    actor: null,
    cardId: cardIdOf(entry.card) ?? cardIdOf(entry.task),
    pr: prOf(entry.pr),
    head: isFullSha(entry.head) ? entry.head : null,
    dedupeKey: `legacy:${lineNumber}:${createHash('sha256').update(line).digest('hex')}`,
    payload: line,
    legacy: true,
  }
}

export function importJournal(intake: IntakeWrites, journal: string): ImportCount {
  const count: ImportCount = { imported: 0, present: 0, unreadable: [] }
  intake.inTransaction(() => {
    journal.split('\n').forEach((line, index) => {
      if (line.trim() === '')
        return
      const event = legacyEventOf(line, index + 1)
      if (event === null)
        count.unreadable.push(index + 1)
      else if (intake.append(event))
        count.imported += 1
      else
        count.present += 1
    })
  })
  return count
}

export function importJournalFile(intake: IntakeWrites, journal: string): ImportCount | null {
  return existsSync(journal) ? importJournal(intake, readFileSync(journal, 'utf8')) : null
}

export function journalPath(): string {
  return path.join(defaultHandoffDir(), 'ghosts.jsonl')
}

export function runEventOf(line: string, lineNumber: number): BusEvent | null {
  const entry = entryOf(line)
  if (entry === null)
    return null
  return {
    ts: typeof entry.at === 'string' ? entry.at : null,
    type: LADDER_RUN,
    actor: null,
    cardId: cardIdOf(entry.task),
    pr: null,
    head: null,
    dedupeKey: `${LADDER_RUN}:${lineNumber}:${createHash('sha256').update(line).digest('hex')}`,
    payload: declaredPart(LADDER_RUN, entry),
    legacy: true,
  }
}

export function importRuns(intake: IntakeWrites, ledger: string): RunsImportCount {
  const count: RunsImportCount = { imported: 0, present: 0, unreadable: [] }
  intake.inTransaction(() => {
    ledger.split('\n').forEach((line, index) => {
      if (line.trim() === '')
        return
      const event = runEventOf(line, index + 1)
      if (event === null)
        count.unreadable.push(index + 1)
      else if (intake.append(event))
        count.imported += 1
      else
        count.present += 1
    })
  })
  return count
}

export function importRunsFile(intake: IntakeWrites, ledger: string): RunsImportCount | null {
  return existsSync(ledger) ? importRuns(intake, readFileSync(ledger, 'utf8')) : null
}

function unreadableClause(unreadable: readonly number[]): string {
  return `unreadable ${unreadable.length}${unreadable.length === 0 ? '' : ` (lines ${unreadable.join(', ')})`}`
}

export function importLegacy(open: OpenIntake): number {
  const journal = journalPath()
  const busPath = defaultBusPath()
  const intake = open(busPath)
  try {
    const count = importJournalFile(intake, journal)
    if (count === null) {
      console.error(`${PREFIX}no journal at ${journal}`)
      return 1
    }
    console.log(`${PREFIX}${journal} → ${busPath}: imported ${count.imported}, already present ${count.present}, ${unreadableClause(count.unreadable)}`)
    const ledger = path.join(process.cwd(), RUNS_JOURNAL)
    const runs = importRunsFile(intake, ledger)
    if (runs !== null)
      console.log(`${PREFIX}${ledger} → ${busPath}: imported ${runs.imported}, already present ${runs.present}, ${unreadableClause(runs.unreadable)}`)
    return 0
  }
  finally {
    intake.close()
  }
}
