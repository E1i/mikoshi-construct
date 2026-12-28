import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = path.resolve(import.meta.dirname, '../../../..')
const CARD_READINGS = 'scripts/core/card-readings.ts'
const POLICY_IMPORTERS = [
  'scripts/policy/decisions/read.ts',
  'scripts/policy/decisions/index.ts',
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

describe('card-readings is off the policy importers', () => {
  it('the reader sees a type-only import, a re-export, a value import and a side-effect import of card-readings', () => {
    const sample = [
      `import type { OwnerWait } from '../../core/card-readings.js'`,
      `export { waitIdsAmong } from '../../core/card-readings.js'`,
      `import {\n  cardStatesAmong,\n} from '../../core/card-readings.js'`,
      `import '../../core/card-readings.js'`,
      `import { cardReadsOf } from '../../core/card/card-reads.js'`,
    ].join('\n')
    expect(cardReadingsImportsOf('scripts/policy/decisions/sample.ts', sample)).toHaveLength(4)
  })

  it('the policy importers import nothing from card-readings', () => {
    const offending = POLICY_IMPORTERS.flatMap(file =>
      cardReadingsImportsOf(file, readFileSync(path.join(ROOT, file), 'utf8')).map(() => file))
    expect(offending).toEqual([])
  })
})
