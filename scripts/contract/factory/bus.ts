import type { DatabaseSync } from 'node:sqlite'
import type { EventWrites } from './payloads.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { EVENT_CATALOG } from '../../core/layout/declared-events.js'
import { catalogueOf, typedReading, writtenEvents } from './payloads.js'
import { parsedFiles } from './walk.js'

export interface FactoryBus {
  version: number
  versionRecord: string
  open: (busPath: string) => DatabaseSync
}

export interface BusSection {
  busVersion: number
  versionRecord: string
  events: Record<string, EventWrites>
  eventsOutsideTheCatalogue: Record<string, EventWrites>
  tables: Record<string, string[]>
}

function tablesOfAScratchBus(bus: FactoryBus): Record<string, string[]> {
  const scratch = mkdtempSync(path.join(tmpdir(), 'factory-bus-'))
  try {
    const db = bus.open(path.join(scratch, 'bus.db'))
    try {
      const tables = db.prepare('SELECT name FROM sqlite_master WHERE type = \'table\' AND name NOT LIKE \'sqlite_%\'').all() as { name: string }[]
      return Object.fromEntries(tables.map(({ name }) => [name, (db.prepare(`PRAGMA table_info("${name}")`).all() as { name: string }[]).map(column => column.name).sort()]))
    }
    finally {
      db.close()
    }
  }
  finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}

export function busSection(bus: FactoryBus, root: string): BusSection {
  const { files, checker } = typedReading(root, parsedFiles(root))
  const catalogue = files.find(({ file }) => file === EVENT_CATALOG)
  if (catalogue === undefined)
    throw new Error(`${EVENT_CATALOG} is not under ${root}, so the bus section has no event types to read`)
  const written = writtenEvents(files, catalogueOf(catalogue), checker)
  if (written.refused.length > 0)
    throw new Error(`a writer writes a payload key ${EVENT_CATALOG} does not declare: ${written.refused.map(({ type, key, file }) => `${type}.${key} in ${file}`).join(', ')}`)
  return { busVersion: bus.version, versionRecord: bus.versionRecord, events: written.events, eventsOutsideTheCatalogue: written.outsideTheCatalogue, tables: tablesOfAScratchBus(bus) }
}
