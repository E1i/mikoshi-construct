import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = path.resolve(import.meta.dirname, '../../../..')
const LIBRARIES = ['scripts/core/session/chain.ts', 'scripts/core/session/window-live.ts', 'scripts/core/session/tasks.ts', 'scripts/window/eddies-measure.ts']
const DB = 'scripts/core/db.ts'
const EVENTS_QUERY = 'scripts/core/events-query.ts'
const SQLITE = 'scripts/core/sqlite.ts'
const WATERMARK = 'scripts/core/watermark.ts'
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

function busImportsOf(file: string, source: string, busPaths: readonly string[]): string[] {
  return specifiers(source).filter(specifier => specifier.startsWith('.')).map(specifier => resolved(file, specifier)).filter(target => busPaths.includes(target))
}

describe('the session libraries are off the bus core', () => {
  const busPaths = busOwnedPaths(read(MODULE_OWNS))

  it('the bus list read from module-owns holds the files the libraries used to import', () => {
    expect(busPaths).toEqual(expect.arrayContaining([DB, EVENTS_QUERY, SQLITE, WATERMARK]))
  })

  it('the reader sees a type-only import, a re-export and a value import of a bus file, from both folders', () => {
    const sample = [
      `import type { BusEvent } from '../db.js'`,
      `export { lastEventId } from '../watermark.js'`,
      `import {\n  events,\n} from '../events-query.js'`,
      `import { CARD_STARTED } from '../events/events.js'`,
    ].join('\n')
    expect(busImportsOf(LIBRARIES[0]!, sample, busPaths)).toEqual([DB, WATERMARK, EVENTS_QUERY])
    expect(busImportsOf(LIBRARIES[3]!, `import { openDatabase } from '../core/sqlite.js'`, busPaths)).toEqual([SQLITE])
  })

  it('the session libraries import no bus-owned file', () => {
    for (const library of LIBRARIES)
      expect(busImportsOf(library, read(library), busPaths), library).toEqual([])
  })
})
