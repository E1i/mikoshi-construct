import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import ts from 'typescript'
import { afterEach, describe, expect, it } from 'vitest'
import { registerCardFunctions } from '../../core/card/card-functions.js'
import { openReadOnlyBus } from '../../core/ports/read-only-bus.js'

const OPENER = path.resolve(import.meta.dirname, '../../core/ports/read-only-bus.ts')
const CARD_FUNCTIONS = path.resolve(import.meta.dirname, '../../core/card/card-functions.ts')
const DRIVER = 'node:sqlite'

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function scratchFile(): string {
  const root = mkdtempSync(path.join(tmpdir(), 'read-only-bus-'))
  roots.push(root)
  return path.join(root, 'bus.db')
}

function seededBus(): string {
  const file = scratchFile()
  const db = new DatabaseSync(file)
  db.exec('CREATE TABLE kept (id INTEGER); INSERT INTO kept VALUES (7)')
  db.close()
  return file
}

function importedBy(file: string): string[] {
  return ts.preProcessFile(readFileSync(file, 'utf8'), true, true).importedFiles.map(found => found.fileName)
}

describe('the read-only opener of the bus', () => {
  it('a bus opened for reading refuses a write', () => {
    const db = openReadOnlyBus(seededBus())
    try {
      expect(db.prepare('SELECT id FROM kept').all()).toEqual([{ id: 7 }])
      expect(() => db.exec('INSERT INTO kept VALUES (8)')).toThrow(/readonly/i)
    }
    finally {
      db.close()
    }
  })

  it('an absent bus is not made by opening it', () => {
    const file = scratchFile()
    expect(() => openReadOnlyBus(file)).toThrow(/unable to open/i)
    expect(existsSync(file)).toBe(false)
  })

  it('the read-only opener imports no writer of the bus', () => {
    expect(importedBy(OPENER)).toEqual([DRIVER])
  })
})

describe('the functions of a card on a connection', () => {
  it('the grammar it is handed answers under the name it is given', () => {
    const db = new DatabaseSync(':memory:')
    try {
      expect(registerCardFunctions(db, 'blocks_of', line => line === null ? null : `read ${String(line)}`)).toBe(db)
      expect(db.prepare('SELECT blocks_of(?) AS blocks, blocks_of(NULL) AS none').get('a line')).toEqual({ blocks: 'read a line', none: null })
    }
    finally {
      db.close()
    }
  })

  it('it imports the driver and no card', () => {
    expect(importedBy(CARD_FUNCTIONS)).toEqual([DRIVER])
  })
})
