import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = path.resolve(import.meta.dirname, '../../../..')
const CARD_READINGS = 'scripts/core/card-readings.ts'
const COST_IMPORTERS = [
  'src/commands/cost/bus.ts',
  'src/commands/cost/ledger.ts',
]
const SPECIFIER = /\b(?:import|export)\s[^;'"]*from\s*['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]|\bimport\s+['"]([^'"]+)['"]/g
const JS_SUFFIX = /\.js$/

function resolvedImports(file: string, source: string): string[] {
  return [...source.matchAll(SPECIFIER)].flatMap((match) => {
    const specifier = match[1] ?? match[2] ?? match[3] ?? ''
    if (!specifier.startsWith('.'))
      return []
    return [path.posix.normalize(path.posix.join(path.posix.dirname(file), specifier)).replace(JS_SUFFIX, '.ts')]
  })
}

function cardReadingsImportsOf(file: string, source: string): string[] {
  return resolvedImports(file, source).filter(target => target === CARD_READINGS)
}

describe('card-readings is off the cost importers', () => {
  it('the reader sees a type-only import, a re-export and a value import of card-readings', () => {
    const sample = [
      `import type { CardEnd } from '../../../scripts/core/card-readings.js'`,
      `export type { CardTurn } from '../../../scripts/core/card-readings.js'`,
      `import {\n  ladderRunPayloads,\n} from '../../../scripts/core/card-readings.js'`,
      `import { busCardReads } from '../../../scripts/core/bus-readings.js'`,
    ].join('\n')
    expect(cardReadingsImportsOf('src/commands/cost/sample.ts', sample)).toHaveLength(3)
  })

  it('the cost importers import nothing from card-readings', () => {
    const offending = COST_IMPORTERS.flatMap(file =>
      cardReadingsImportsOf(file, readFileSync(path.join(ROOT, file), 'utf8')).map(() => file))
    expect(offending).toEqual([])
  })
})
