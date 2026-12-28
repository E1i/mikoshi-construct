import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { MODULE_OWNS } from '../../../contract/factory/module-owns.js'

const ROOT = path.resolve(import.meta.dirname, '../../../..')
const DB = 'scripts/core/db.ts'
const BUS_ADAPTER = 'scripts/core/bus-adapter.ts'
const BUS_HISTORY = 'scripts/core/bus-history.ts'
const HELPERS = [
  'scripts/tests/ghosts/own-bus.ts',
  'scripts/tests/ghosts/card-started-bus.ts',
  'scripts/tests/shift/fixtures/admitted.ts',
  'scripts/tests/owner/request-on-channel.ts',
]
const SPECIFIER = /\b(?:import|export)\s[^;'"]*from\s*['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]|\bimport\s+['"]([^'"]+)['"]/g
const JS_SUFFIX = /\.js$/
const BUS_PATHS: readonly string[] = MODULE_OWNS.bus

function read(file: string): string {
  return readFileSync(path.join(ROOT, file), 'utf8')
}

function busImportsOf(file: string, source: string): string[] {
  return [...source.matchAll(SPECIFIER)]
    .map(match => match[1] ?? match[2] ?? match[3] ?? '')
    .filter(specifier => specifier.startsWith('.'))
    .map(specifier => path.posix.join(path.posix.dirname(file), specifier).replace(JS_SUFFIX, '.ts'))
    .filter(target => BUS_PATHS.includes(target))
}

describe('the shared test helpers stand off the bus', () => {
  it('the bus list holds the files the helpers used to import', () => {
    expect(BUS_PATHS).toEqual(expect.arrayContaining([DB, BUS_ADAPTER, BUS_HISTORY]))
  })

  it('the reader sees a type-only import, a re-export, a value import and a dynamic import of a bus file', () => {
    const sample = [
      `import type { BusEvent } from '../../core/db.js'`,
      `export { ghostLines } from '../../core/bus-history.js'`,
      `import {\n  BUS_CONTRACT,\n} from '../../core/bus-adapter.js'`,
      `const db = await import('../../core/db.js')`,
      `import { CARD_STARTED } from '../../core/events/events.js'`,
    ].join('\n')
    expect(busImportsOf(HELPERS[0]!, sample)).toEqual([DB, BUS_HISTORY, BUS_ADAPTER, DB])
  })

  it('the shared test helpers import no bus-owned file', () => {
    expect(HELPERS.flatMap(file => busImportsOf(file, read(file)).map(target => `${file} -> ${target}`))).toEqual([])
  })
})
