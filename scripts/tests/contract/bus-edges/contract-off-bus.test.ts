import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { exportedLiteral, exportedNumber, exportedString, exportedStrings } from '../../../contract/factory/concepts.js'

const ROOT = path.resolve(import.meta.dirname, '../../../..')
const MODULE_OWNS = 'scripts/contract/factory/module-owns.ts'
const FACTORY_PATHS = 'scripts/core/layout/factory-paths.ts'
const CONTRACT_FILES = [
  'scripts/contract/factory/concepts.ts',
  'scripts/contract/factory/card.ts',
  'scripts/contract/factory-bump.ts',
]
const FACTORY_ROOT_VALUE = /export const FACTORY_ROOT = '([^']+)'/
const BUS_SECTION = /'bus':\s*\[([^\]]*)\]/
const OWNED_PATH = /`\$\{FACTORY_ROOT\}\/([^`]+)`|'([^']+)'/g
const SPECIFIER = /^(?:import|export)\s[^;'"]*?from\s*['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]|^import\s+['"]([^'"]+)['"]/gm
const JS_SUFFIX = /\.js$/

function textOf(file: string): string {
  return readFileSync(path.join(ROOT, file), 'utf8')
}

function busOwnedPaths(): readonly string[] {
  const factoryRoot = FACTORY_ROOT_VALUE.exec(textOf(FACTORY_PATHS))![1]!
  const section = BUS_SECTION.exec(textOf(MODULE_OWNS))![1]!
  return [...section.matchAll(OWNED_PATH)].map(match => match[1] === undefined ? match[2]! : `${factoryRoot}/${match[1]}`)
}

function importedPaths(file: string, source: string): string[] {
  return [...source.matchAll(SPECIFIER)]
    .map(match => match[1] ?? match[2] ?? match[3]!)
    .filter(specifier => specifier.startsWith('.'))
    .map(specifier => path.posix.normalize(path.posix.join(path.posix.dirname(file), specifier)).replace(JS_SUFFIX, '.ts'))
}

function ownedBy(owned: readonly string[], file: string): boolean {
  return owned.some(entry => entry.endsWith('/**') ? file.startsWith(entry.slice(0, -2)) : entry === file)
}

describe('the factory contract is off the bus', () => {
  it('the reader sees a type-only import and a value import, and resolves them against the bus list', () => {
    const owned = busOwnedPaths()
    const sample = [
      `import type { Understood } from '../core/bus-version.js'`,
      `import {\n  BUS_TABLES,\n} from '../core/bus-read/index.js'`,
    ].join('\n')
    const imported = importedPaths('scripts/contract/factory-bump.ts', sample)
    expect(imported).toEqual(['scripts/core/bus-version.ts', 'scripts/core/bus-read/index.ts'])
    expect(imported.every(file => ownedBy(owned, file))).toBe(true)
  })

  it('the factory contract files import no bus-owned file', () => {
    const owned = busOwnedPaths()
    expect(owned.length).toBeGreaterThan(0)
    const reached = CONTRACT_FILES.flatMap(file => importedPaths(file, textOf(file)).filter(imported => ownedBy(owned, imported)).map(imported => `${file} -> ${imported}`))
    expect(reached).toEqual([])
  })
})

describe('an exported constant is read from its source text, not imported', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'contract-off-bus-'))
  const module = path.join(directory, 'constants.ts')
  writeFileSync(module, [
    `const HIDDEN = 7`,
    `export const VERSION = 5`,
    `export const KEY = 'cardVersion'`,
    `export const TABLES = ['cards', 'events'] as const`,
    `export const NESTED = [[1, 2], ['a']] satisfies unknown[]`,
    `export const WRAPPED = (5)`,
    'export const TEMPLATE = `cardVersion`',
    `export const COMPUTED = VERSION + 1`,
    `export function notAConstant(): number { return HIDDEN }`,
  ].join('\n'))

  afterAll(() => rmSync(directory, { recursive: true, force: true }))

  it('reads a number, a string, a string array and a nested array through as const and satisfies', () => {
    expect(exportedNumber(module, 'VERSION')).toBe(5)
    expect(exportedString(module, 'KEY')).toBe('cardVersion')
    expect(exportedStrings(module, 'TABLES')).toEqual(['cards', 'events'])
    expect(exportedLiteral(module, 'NESTED')).toEqual([[1, 2], ['a']])
  })

  it('reads a number through its parentheses and a string written in backticks', () => {
    expect(exportedNumber(module, 'WRAPPED')).toBe(5)
    expect(exportedString(module, 'TEMPLATE')).toBe('cardVersion')
  })

  it('refuses a constant that is not exported, absent or not a literal', () => {
    expect(() => exportedLiteral(module, 'HIDDEN')).toThrow('exports no constant HIDDEN')
    expect(() => exportedLiteral(module, 'MISSING')).toThrow('exports no constant MISSING')
    expect(() => exportedLiteral(module, 'COMPUTED')).toThrow('COMPUTED in')
  })

  it('refuses a constant of another shape than the one asked for', () => {
    expect(() => exportedNumber(module, 'KEY')).toThrow('KEY in')
    expect(() => exportedString(module, 'VERSION')).toThrow('VERSION in')
    expect(() => exportedStrings(module, 'NESTED')).toThrow('NESTED in')
    expect(() => exportedStrings(module, 'KEY')).toThrow('KEY in')
  })
})
