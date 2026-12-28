import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = path.resolve(import.meta.dirname, '../../../..')
const CARD_READINGS = 'scripts/core/card-readings.ts'
const INTAKE_IMPORTERS = [
  'scripts/intake/bus-intake.ts',
  'scripts/intake/card-contract.ts',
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

describe('card-readings is off the intake importers', () => {
  it('the reader sees a type-only import, a re-export, a value import and a side-effect import of card-readings', () => {
    const sample = [
      `import type { LastHeartbeat } from '../core/card-readings.js'`,
      `export { heldCardStates } from '../core/card-readings.js'`,
      `import {\n  lastHeartbeat,\n} from '../core/card-readings.js'`,
      `import '../core/card-readings.js'`,
      `import { cardReadsOf } from '../core/card/card-reads.js'`,
    ].join('\n')
    expect(cardReadingsImportsOf('scripts/intake/sample.ts', sample)).toHaveLength(4)
  })

  it('the intake importers import nothing from card-readings', () => {
    const offending = INTAKE_IMPORTERS.flatMap(file =>
      cardReadingsImportsOf(file, readFileSync(path.join(ROOT, file), 'utf8')).map(() => file))
    expect(offending).toEqual([])
  })
})
