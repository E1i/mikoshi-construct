import type { DatabaseSync } from 'node:sqlite'
import type { CardBodyReads } from '../card/card-body-reads.js'
import type { BusEventDraft } from '../ports/bus-contract.js'

export const NO_LAYER = 'none'

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS check_tests (
    test TEXT PRIMARY KEY,
    layer TEXT NOT NULL,
    kind TEXT NOT NULL,
    what TEXT NOT NULL,
    witness TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS check_mutations (
    card INTEGER NOT NULL,
    id TEXT NOT NULL,
    operator TEXT NOT NULL,
    file TEXT NOT NULL,
    layer TEXT NOT NULL,
    killed_by TEXT,
    judged TEXT,
    find TEXT,
    replacement TEXT,
    PRIMARY KEY (card, id)
  );
  CREATE TABLE IF NOT EXISTS check_modules (
    module TEXT PRIMARY KEY,
    layers TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS check_document_reads (
    document TEXT NOT NULL,
    reader TEXT NOT NULL,
    walked INTEGER NOT NULL,
    PRIMARY KEY (document, reader, walked)
  );
`
const MUTATION_COLUMNS_ADDED_LATER = ['find', 'replacement']

export interface CheckTest { test: string, layer: string, kind: string, what: string, witness: string }

export interface CheckMutation { card: number, id: string, operator: string, file: string, layer: string, killedBy: string | null, judged: string | null, find: string | null, replacement: string | null }

export type RecordedMutation = Omit<CheckMutation, 'judged'>

export interface CheckModule { module: string, layers: string[] }

export interface DocumentRead { document: string, reader: string, walked: boolean }

export interface Catalog { tests: CheckTest[], mutations: CheckMutation[], modules?: CheckModule[], documentReads?: DocumentRead[] }

export interface CheckCatalogReads {
  isEmpty: () => boolean
  layersByTest: () => Map<string, string[]>
  layersByModule: () => Map<string, string[]>
}

export interface CheckCatalogTables extends CheckCatalogReads {
  missingMutationColumns: () => string[]
  mutations: () => RecordedMutation[]
  write: (catalog: Catalog) => void
}

export interface CheckCatalogRepository extends CheckCatalogTables, CardBodyReads {
  cardOfBranch: (branch: string) => number | null
  sizeOfCard: (card: number) => string | undefined
  gateRunsOf: (card: number) => unknown[]
  append: (event: BusEventDraft) => boolean
}

export interface CheckCatalogs {
  read: <T>(busPath: string, absent: T, use: (catalog: CheckCatalogRepository) => T) => T
  write: <T>(busPath: string, use: (catalog: CheckCatalogRepository) => T) => T
}

export type CheckCatalogReader = Pick<CheckCatalogs, 'read'>

interface MutationRow { card: number, id: string, operator: string, file: string, layer: string, find: string | null, replacement: string | null, killed_by: string | null }

export function hasTable(db: DatabaseSync, name: string): boolean {
  return db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`).get(name) !== undefined
}

function layersByTest(db: DatabaseSync): Map<string, string[]> {
  if (!hasTable(db, 'check_tests'))
    return new Map()
  const rows = db.prepare('SELECT test, layer FROM check_tests').all() as unknown as { test: string, layer: string }[]
  return new Map(rows.map(row => [row.test, row.layer.split(',').filter(layer => layer !== NO_LAYER)]))
}

function layersByModule(db: DatabaseSync): Map<string, string[]> {
  if (!hasTable(db, 'check_modules'))
    return new Map()
  const rows = db.prepare('SELECT module, layers FROM check_modules').all() as unknown as { module: string, layers: string }[]
  return new Map(rows.map(row => [row.module, row.layers.split(',').filter(layer => layer !== '')]))
}

function missingMutationColumns(db: DatabaseSync): string[] {
  const present = (db.prepare('PRAGMA table_info(check_mutations)').all() as unknown as { name: string }[]).map(column => column.name)
  return MUTATION_COLUMNS_ADDED_LATER.filter(name => !present.includes(name))
}

function mutations(db: DatabaseSync): RecordedMutation[] {
  const missing = missingMutationColumns(db)
  const column = (name: string): string => (missing.includes(name) ? `NULL AS ${name}` : name)
  const rows = db.prepare(`SELECT card, id, operator, file, layer, ${column('find')}, ${column('replacement')}, killed_by FROM check_mutations ORDER BY card, id`).all() as unknown as MutationRow[]
  return rows.map(row => ({ card: row.card, id: row.id, operator: row.operator, file: row.file, layer: row.layer, find: row.find, replacement: row.replacement, killedBy: row.killed_by }))
}

function addMissingMutationColumns(db: DatabaseSync): void {
  for (const column of missingMutationColumns(db))
    db.exec(`ALTER TABLE check_mutations ADD COLUMN ${column} TEXT`)
}

function writeCatalog(db: DatabaseSync, catalog: Catalog): void {
  db.exec(SCHEMA)
  addMissingMutationColumns(db)
  db.exec('BEGIN')
  try {
    db.exec('DELETE FROM check_tests; DELETE FROM check_mutations; DELETE FROM check_modules; DELETE FROM check_document_reads;')
    const insertTest = db.prepare('INSERT INTO check_tests (test, layer, kind, what, witness) VALUES (?, ?, ?, ?, ?)')
    for (const row of catalog.tests)
      insertTest.run(row.test, row.layer, row.kind, row.what, row.witness)
    const insertMutation = db.prepare('INSERT OR REPLACE INTO check_mutations (card, id, operator, file, layer, killed_by, judged, find, replacement) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    for (const row of catalog.mutations)
      insertMutation.run(row.card, row.id, row.operator, row.file, row.layer, row.killedBy, row.judged, row.find, row.replacement)
    const insertModule = db.prepare('INSERT INTO check_modules (module, layers) VALUES (?, ?)')
    for (const row of catalog.modules ?? [])
      insertModule.run(row.module, row.layers.join(','))
    const insertRead = db.prepare('INSERT OR IGNORE INTO check_document_reads (document, reader, walked) VALUES (?, ?, ?)')
    for (const row of catalog.documentReads ?? [])
      insertRead.run(row.document, row.reader, row.walked ? 1 : 0)
    db.exec('COMMIT')
  }
  catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

export function checkCatalogReadsOf(db: DatabaseSync): CheckCatalogReads {
  return {
    isEmpty: () => layersByTest(db).size === 0,
    layersByTest: () => layersByTest(db),
    layersByModule: () => layersByModule(db),
  }
}

export function checkCatalogTablesOf(db: DatabaseSync): CheckCatalogTables {
  return {
    ...checkCatalogReadsOf(db),
    missingMutationColumns: () => missingMutationColumns(db),
    mutations: () => mutations(db),
    write: catalog => writeCatalog(db, catalog),
  }
}
