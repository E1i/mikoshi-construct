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

const HELD_CARD_ROOTS = [
  { file: 'scripts/intake/intake.ts', root: 'function heldCardsOf(db: DatabaseSync): CardsOfTheBus {' },
  { file: 'scripts/supervisor/composition.ts', root: 'export function cardStatesOfTheBus(db: DatabaseSync): CardsOfTheBus {' },
]
const BINDS_EVERY_EVENT_CARD = 'cardIdsInEvents: () => cardIdsInEvents(db)'
const EVERY_EVENT_CARD = '() => cardIdsInEvents(db)'
const EVENT_CARD_BINDING = /\bcardIdsInEvents:([^,}]*)[,}]/g
const EVENTS_QUERY_IMPORT = /import\s*\{[^}]*\bcardIdsInEvents\b[^}]*\}\s*from\s*'\.\.\/core\/events-query\.js'/
const FUNCTION_END = '\n}\n'

function eventCardBindingsOf(body: string): string[] {
  return [...body.matchAll(EVENT_CARD_BINDING)].map(match => match[1]!.trim())
}

function bodyOf(source: string, root: string): string {
  const start = source.indexOf(root)
  if (start === -1)
    return ''
  const end = source.indexOf(FUNCTION_END, start)
  return source.slice(start, end === -1 ? source.length : end)
}

describe('the roots bind the cards held only in events to the bus', () => {
  it('the body reader keeps a root to its own function', () => {
    const sample = `function other(db) {\n  return x\n}\nfunction heldCardsOf(db: DatabaseSync): CardsOfTheBus {\n  return busHeldCards(db, { cardIdsInEvents: () => [] })\n}\nfunction after() {\n  ${BINDS_EVERY_EVENT_CARD}\n}\n`
    expect(bodyOf(sample, HELD_CARD_ROOTS[0]!.root)).not.toContain(BINDS_EVERY_EVENT_CARD)
    expect(bodyOf(sample, 'function missing(')).toBe('')
  })

  it('the binding reader returns the whole bound value, so a narrowed list differs from every event card', () => {
    const narrowings = [
      `busHeldCards(db, { cardIdsInEvents: () => cardIdsInEvents(db).slice(1) })`,
      `busHeldCards(db, { cards: reads, cardIdsInEvents: () => cardIdsInEvents(db).filter(() => false) })`,
      `busHeldCards(db, { cardIdsInEvents: () => [] })`,
    ]
    for (const narrowed of narrowings)
      expect(eventCardBindingsOf(narrowed)).not.toEqual([EVERY_EVENT_CARD])
    expect(eventCardBindingsOf(`busHeldCards(db, { cards: reads, cardIdsInEvents: () => cardIdsInEvents(db) })`)).toEqual([EVERY_EVENT_CARD])
  })

  it.each(HELD_CARD_ROOTS)('$file binds cardIdsInEvents to every card id the events hold', ({ file, root }) => {
    const source = readFileSync(path.join(ROOT, file), 'utf8')
    const body = bodyOf(source, root)
    expect(body).toContain('busHeldCards(db, {')
    expect(eventCardBindingsOf(body)).toEqual([EVERY_EVENT_CARD])
    expect(source).toMatch(EVENTS_QUERY_IMPORT)
  })
})
