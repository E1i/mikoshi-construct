import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = path.resolve(import.meta.dirname, '../../../..')
const MODULE_OWNS = 'scripts/contract/factory/module-owns.ts'
const BUS_READINGS_CONTRACT = 'scripts/core/bus-readings.ts'
const BUS_ADAPTER_CONTRACT = 'scripts/core/bus-adapter.ts'
const BUS_CONTRACTS: readonly string[] = [BUS_READINGS_CONTRACT, BUS_ADAPTER_CONTRACT]
const BUS_IMPORTS_HELD_BEFORE_THE_PORT: Readonly<Record<string, readonly string[]>> = {
  'scripts/ladder/approve-entry.ts': ['scripts/core/bus-history.ts'],
  'scripts/ladder/brief-finish-entry.ts': [],
  'scripts/ladder/hash-entry.ts': ['scripts/core/bus-history.ts'],
  'scripts/ladder/morse-approve-entry.ts': ['scripts/core/bus-history.ts'],
}
const LADDER_IMPORTERS = Object.keys(BUS_IMPORTS_HELD_BEFORE_THE_PORT)
const BUS_SECTION = /'bus':\s*\[([^\]]*)\]/
const OWNED_PATH = /`\$\{FACTORY_ROOT\}\/([^`]+)`|'([^']+)'/g
const SPECIFIER = /\b(?:import|export)\s[^;'"]*from\s*['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]|\bimport\s+['"]([^'"]+)['"]/g
const JS_SUFFIX = /\.js$/
const READ_BY_BUS_PATH = /\bbusCardBodies\s*\(/
const READER_FROM_THE_PORT = /\bcardBodyReaderOf\(\s*cardBodiesOn\(\s*readOnlyBusAt\(\s*(?:defaultBusPath\(\)|busPath),\s*BUS_CONTRACT\.openReadOnly\s*\)\s*\)\s*\)/
const BUS_OPENER_IMPORT = /^import \{[^}]*\} from '\.\/(?:sqlite|db)\.js'/m

function textOf(file: string): string {
  return readFileSync(path.join(ROOT, file), 'utf8')
}

function busOwnedPaths(): string[] {
  const section = BUS_SECTION.exec(textOf(MODULE_OWNS))?.[1] ?? ''
  return [...section.matchAll(OWNED_PATH)].map(match => match[1] === undefined ? match[2]! : `scripts/${match[1]}`)
}

function resolvedImports(file: string, source: string): string[] {
  return [...source.matchAll(SPECIFIER)].flatMap((match) => {
    const specifier = match[1] ?? match[2] ?? match[3] ?? ''
    if (!specifier.startsWith('.'))
      return []
    return [path.posix.normalize(path.posix.join(path.posix.dirname(file), specifier)).replace(JS_SUFFIX, '.ts')]
  })
}

function busImportsOf(file: string, source: string, owned: readonly string[]): string[] {
  return resolvedImports(file, source).filter(target => owned.includes(target))
}

describe('the ladder importers bind the bus card-body port at their own roots', () => {
  it('module-owns names the bus core and the bus module contract among the paths the bus owns', () => {
    expect(busOwnedPaths()).toEqual(expect.arrayContaining(['scripts/core/db.ts', 'scripts/core/sqlite.ts', ...BUS_CONTRACTS]))
  })

  it('the bus readings the product bundles take the read-only opener injected and import no opener of their own', () => {
    expect(BUS_OPENER_IMPORT.test(`import { openDatabase } from './sqlite.js'`)).toBe(true)
    expect(BUS_OPENER_IMPORT.test(`import type { DatabaseSync } from './db.js'`)).toBe(false)
    expect(BUS_OPENER_IMPORT.test(textOf(BUS_READINGS_CONTRACT))).toBe(false)
  })

  it('the import reader sees a type-only import, a re-export, a value import and a side-effect import of a bus path', () => {
    const sample = [
      `import type { DatabaseSync } from '../core/db.js'`,
      `export { openDatabase } from '../core/sqlite.js'`,
      `import {\n  readOnlyBusAt,\n} from '../core/bus-readings.js'`,
      `import '../core/db.js'`,
      `import { defaultBusPath } from '../core/layout/bus-path.js'`,
    ].join('\n')
    expect(busImportsOf('scripts/ladder/sample.ts', sample, busOwnedPaths())).toHaveLength(4)
  })

  it('the ladder importers pass the bus port into parking-reads', () => {
    const owned = busOwnedPaths()
    const readings = LADDER_IMPORTERS.map((file) => {
      const source = textOf(file)
      return { file, byBusPath: READ_BY_BUS_PATH.test(source), fromPort: READER_FROM_THE_PORT.test(source), busCore: busImportsOf(file, source, owned).filter(target => !BUS_CONTRACTS.includes(target)) }
    })
    expect(readings).toEqual(LADDER_IMPORTERS.map(file => ({ file, byBusPath: false, fromPort: true, busCore: BUS_IMPORTS_HELD_BEFORE_THE_PORT[file] })))
  })
})
