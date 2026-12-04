import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = path.resolve(import.meta.dirname, '../../../..')
const BUS_READINGS = 'scripts/core/bus-readings.ts'
const EVENTS_QUERY = 'scripts/core/events-query.ts'
const TAKEN_AWAY = [BUS_READINGS, EVENTS_QUERY]
const INTAKE_READERS = ['scripts/intake/card-contract.ts', 'scripts/intake/bus-intake.ts']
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

function takenAwayImportsOf(file: string, source: string): string[] {
  return resolvedImports(file, source).filter(target => TAKEN_AWAY.includes(target))
}

describe('the intake readers take their card reads from the roots', () => {
  it('the reader sees a type-only, a value and a multi-line import of bus-readings and events-query', () => {
    const sample = [
      `import type { EventRow } from '../core/events-query.js'`,
      `import { busCardReads } from '../core/bus-readings.js'`,
      `import {\n  cardIdsInEvents,\n} from '../core/events-query.js'`,
      `import { cardReadsOf } from '../core/card-reads.js'`,
    ].join('\n')
    expect(takenAwayImportsOf('scripts/intake/sample.ts', sample)).toHaveLength(3)
  })

  it('card-contract and bus-intake import neither bus-readings nor events-query', () => {
    const offending = INTAKE_READERS.flatMap(file =>
      takenAwayImportsOf(file, readFileSync(path.join(ROOT, file), 'utf8')).map(target => `${file} -> ${target}`))
    expect(offending).toEqual([])
  })

  it('cardContract and busHeldCards take the reads as a parameter', () => {
    const contract = readFileSync(path.join(ROOT, INTAKE_READERS[0]!), 'utf8')
    const intake = readFileSync(path.join(ROOT, INTAKE_READERS[1]!), 'utf8')
    expect(contract).toMatch(/export function cardContract\(db: DatabaseSync, reads: CardContractReads, cardId: number\)/)
    expect(intake).toMatch(/export function busHeldCards\(db: DatabaseSync, reads: HeldCardReads\)/)
  })
})
