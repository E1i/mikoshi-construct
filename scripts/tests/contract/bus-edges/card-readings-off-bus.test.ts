import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = path.resolve(import.meta.dirname, '../../../..')
const MODULE_OWNS = 'scripts/contract/factory/module-owns.ts'
const FACTORY_PATHS = 'scripts/core/factory-paths.ts'
const CARD_READINGS = 'scripts/core/card-readings.ts'
const PARTNERS = [
  CARD_READINGS,
  'scripts/core/backfill-source.ts',
  'scripts/core/card-hold.ts',
  'scripts/intake/parking-reads.ts',
  'scripts/intake/admissions.ts',
  'scripts/supervisor/card-waits.ts',
]
const CORE_AND_OWNER_IMPORTERS = [
  'scripts/core/inbox.ts',
  'scripts/core/card-hold.ts',
  'scripts/core/cards-nobody-holds.ts',
  'scripts/core/pr-folds.ts',
  'scripts/owner/answer.ts',
]
const SEARCHED_TREES = ['scripts', 'src']
const SOURCE_FILE = /\.(?:ts|mts|mjs|js)$/
const SKIPPED_DIRECTORIES = new Set(['node_modules', 'fixtures'])
const FACTORY_ROOT_VALUE = /export const FACTORY_ROOT = '([^']+)'/
const BUS_SECTION = /'bus':\s*\[([^\]]*)\]/
const OWNED_PATH = /`\$\{FACTORY_ROOT\}\/([^`]+)`|'([^']+)'/g
const SPECIFIER = /^(?:import|export)\s[^;'"]*?from\s*['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]|^import\s+['"]([^'"]+)['"]/gm
const JS_SUFFIX = /\.js$/
const SQL_STATEMENT = /\b(?:SELECT|INSERT|UPDATE|DELETE)\b/

function textOf(file: string): string {
  return readFileSync(path.join(ROOT, file), 'utf8')
}

function textIfPresent(file: string): string {
  return existsSync(path.join(ROOT, file)) ? textOf(file) : ''
}

function busOwnedPaths(): readonly string[] {
  const factoryRoot = FACTORY_ROOT_VALUE.exec(textOf(FACTORY_PATHS))![1]!
  const section = BUS_SECTION.exec(textOf(MODULE_OWNS))![1]!
  return [...section.matchAll(OWNED_PATH)].map(match => match[1] === undefined ? match[2]! : `${factoryRoot}/${match[1]}`)
}

function resolved(file: string, specifier: string): string {
  return path.posix.normalize(path.posix.join(path.posix.dirname(file), specifier)).replace(JS_SUFFIX, '.ts')
}

function importedPaths(file: string, source: string): string[] {
  return [...source.matchAll(SPECIFIER)]
    .map(match => match[1] ?? match[2] ?? match[3]!)
    .filter(specifier => specifier.startsWith('.'))
    .map(specifier => resolved(file, specifier))
}

function ownedBy(owned: readonly string[], file: string): boolean {
  return owned.some(entry => entry.endsWith('/**') ? file.startsWith(entry.slice(0, -2)) : entry === file)
}

function importsInto(file: string, isTarget: (imported: string) => boolean): string[] {
  return importedPaths(file, textIfPresent(file)).filter(isTarget)
}

function sourcesUnder(directory: string): string[] {
  return readdirSync(path.join(ROOT, directory), { withFileTypes: true }).flatMap((entry) => {
    const child = path.posix.join(directory, entry.name)
    if (entry.isDirectory())
      return SKIPPED_DIRECTORIES.has(entry.name) ? [] : sourcesUnder(child)
    return SOURCE_FILE.test(entry.name) ? [child] : []
  })
}

describe('card-readings is off the bus, and its partners with it', () => {
  it('the reader sees a type-only import, a re-export, a value import and a side-effect import, and resolves them against the bus list', () => {
    const owned = busOwnedPaths()
    const sample = [
      `import type { BusEvent } from './db.js'`,
      `export { events } from './events-query.js'`,
      `import {\n  CARD_BODIES,\n} from './card-reads.js'`,
      `import './sqlite.js'`,
    ].join('\n')
    expect(importedPaths('scripts/core/card-hold.ts', sample)).toEqual(['scripts/core/db.ts', 'scripts/core/events-query.ts', 'scripts/core/card-reads.ts', 'scripts/core/sqlite.ts'])
    expect(ownedBy(owned, 'scripts/core/db.ts')).toBe(true)
    expect(ownedBy(owned, 'scripts/core/events-query.ts')).toBe(true)
    expect(ownedBy(owned, 'scripts/core/card-reads.ts')).toBe(false)
  })

  it('card-readings and its partners import no bus-owned file', () => {
    const owned = busOwnedPaths()
    expect(owned.length).toBeGreaterThan(0)
    expect(PARTNERS.flatMap(file => importsInto(file, imported => ownedBy(owned, imported)).map(imported => `${file} -> ${imported}`))).toEqual([])
  })

  it('card-readings holds no SQL', () => {
    expect(textIfPresent(CARD_READINGS)).not.toMatch(SQL_STATEMENT)
  })

  it('card-readings is gone and nothing imports it', () => {
    expect(existsSync(path.join(ROOT, CARD_READINGS))).toBe(false)
    const importers = SEARCHED_TREES.flatMap(sourcesUnder).filter(file => importsInto(file, imported => imported === CARD_READINGS).length > 0)
    expect(importers).toEqual([])
  })

  it('the core and owner importers import nothing from card-readings', () => {
    const owned = busOwnedPaths()
    const reached = CORE_AND_OWNER_IMPORTERS.flatMap(file => importsInto(file, imported => imported === CARD_READINGS || ownedBy(owned, imported)).map(imported => `${file} -> ${imported}`))
    expect(CORE_AND_OWNER_IMPORTERS.every(file => existsSync(path.join(ROOT, file)))).toBe(true)
    expect(reached).toEqual([])
  })
})
