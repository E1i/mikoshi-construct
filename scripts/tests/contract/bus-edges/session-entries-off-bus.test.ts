import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = path.resolve(import.meta.dirname, '../../../..')
const ENTRIES = ['scripts/supervisor/slot-root.ts', 'scripts/supervisor/report-root.ts', 'scripts/intake/witness-fields-backfill-root.ts', 'scripts/supervisor/heartbeat-root.ts', 'scripts/window/handoff-check-root.ts']
const DB = 'scripts/core/db.ts'
const EVENTS_QUERY = 'scripts/core/events-query.ts'
const LEASE = 'scripts/core/lease.ts'
const REDUCER = 'scripts/core/reducer.ts'
const IDENTIFIERS = 'scripts/core/identifiers.ts'
const COMPOSITION = 'scripts/supervisor/composition.ts'
const MODULE_OWNS = 'scripts/contract/factory/module-owns.ts'
const FACTORY_ROOT_TEMPLATE = ['$', '{FACTORY_ROOT}/'].join('')
const FACTORY_ROOT = 'scripts/'
const SPECIFIER = /\b(?:import|export)\s[^;'"]*from\s*['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]|\bimport\s+['"]([^'"]+)['"]/g
const BUS_BLOCK = /'bus':\s*\[([^\]]*)\]/
const OWNED_PATH = /[`'"]([^`'"]+)[`'"]/g
const JS_SUFFIX = /\.js$/

function read(file: string): string {
  return readFileSync(path.join(ROOT, file), 'utf8')
}

function specifiers(source: string): string[] {
  return [...source.matchAll(SPECIFIER)].map(match => match[1] ?? match[2] ?? match[3] ?? '')
}

function resolved(file: string, specifier: string): string {
  return path.posix.normalize(path.posix.join(path.posix.dirname(file), specifier)).replace(JS_SUFFIX, '.ts')
}

function busOwnedPaths(moduleOwns: string): string[] {
  const block = BUS_BLOCK.exec(moduleOwns)?.[1] ?? ''
  return [...block.matchAll(OWNED_PATH)].map(match => match[1]!.replace(FACTORY_ROOT_TEMPLATE, FACTORY_ROOT))
}

function relativeImportsOf(file: string, source: string): string[] {
  return specifiers(source).filter(specifier => specifier.startsWith('.')).map(specifier => resolved(file, specifier))
}

function busImportsOf(file: string, source: string, busPaths: readonly string[]): string[] {
  return relativeImportsOf(file, source).filter(target => busPaths.includes(target))
}

describe('the session entries are off the bus core', () => {
  const busPaths = busOwnedPaths(read(MODULE_OWNS))

  it('the bus list read from module-owns holds the files the entries used to import', () => {
    expect(busPaths).toEqual(expect.arrayContaining([DB, EVENTS_QUERY, LEASE, REDUCER, IDENTIFIERS]))
  })

  it('the reader sees a type-only import, a re-export, a value import and a dynamic import of a bus file', () => {
    const sample = [
      `import type { HeavyRun } from '../core/identifiers.js'`,
      `export { pidOfProcess } from '../core/db.js'`,
      `import {\n  events,\n} from '../core/events-query.js'`,
      `const lease = await import('../core/lease.js')`,
      `import { SESSION_BUS } from '../supervisor/composition.js'`,
    ].join('\n')
    expect(busImportsOf(ENTRIES[0]!, sample, busPaths)).toEqual([IDENTIFIERS, DB, EVENTS_QUERY, LEASE])
    expect(busImportsOf('scripts/core/session/report.ts', `import { reduce } from '../reducer.js'`, busPaths)).toEqual([REDUCER])
  })

  it('the session entries import no bus-owned file', () => {
    for (const entry of ENTRIES)
      expect(busImportsOf(entry, read(entry), busPaths), entry).toEqual([])
  })

  it('every session entry takes the bus from the composition root', () => {
    for (const entry of ENTRIES)
      expect(relativeImportsOf(entry, read(entry)), entry).toContain(COMPOSITION)
  })
})
