import type { DatabaseSync } from 'node:sqlite'
import type { ImportCount, RunsImportCount } from '../intake/import.js'
import { realpathSync } from 'node:fs'
import process from 'node:process'
import { BUS_CONTRACT } from '../core/bus-adapter.js'
import * as legacy from '../intake/import.js'

export function importJournal(db: DatabaseSync, journal: string): ImportCount {
  return legacy.importJournal(BUS_CONTRACT, db, journal)
}

export function importJournalFile(db: DatabaseSync, journal: string): ImportCount | null {
  return legacy.importJournalFile(BUS_CONTRACT, db, journal)
}

export function importRuns(db: DatabaseSync, ledger: string): RunsImportCount {
  return legacy.importRuns(BUS_CONTRACT, db, ledger)
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === import.meta.filename)
  process.exitCode = legacy.importLegacy(BUS_CONTRACT)
