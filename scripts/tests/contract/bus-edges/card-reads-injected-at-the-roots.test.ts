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
    expect(contract).toMatch(/export function cardContract\(bodies: Pick<CardBodyReads, 'currentBodyOf'>, reads: CardContractReads, cardId: number\)/)
    expect(intake).toMatch(/export function busHeldCards\(intake: HeldCardReads\)/)
  })
})

const INTAKE_PORTS = 'scripts/intake/intake-ports.ts'
const INTAKE_REPOSITORY = 'scripts/core/repositories/intake-repository.ts'
const HELD_CARD_ROOTS = [
  { file: INTAKE_PORTS, root: 'export function busIntakePorts(', read: 'busHeldCards(intake)' },
  { file: 'scripts/supervisor/composition.ts', root: 'export function cardStatesOfTheBus(db: BusConnection): CardsOfTheBus {', read: 'busHeldCards(intakeRepositoryOf(db, INTAKE_BUS))' },
]
const REPOSITORY_ROOT = 'export function intakeRepositoryOf('
const EVERY_EVENT_CARD = '() => port.cardIdsInEvents(db)'
const EVENT_CARD_BINDING = /\bcardIdsInEvents:([^,}]*)[,}]/g
const PORT_BINDINGS = /\bconst INTAKE_BUS = \{ (.*) \}$/m
const WHOLE_READ = 'cardIdsInEvents'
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

function portBindingsOf(source: string): string[] {
  return PORT_BINDINGS.exec(source)?.[1]?.split(', ') ?? []
}

const THROUGH_THE_REPOSITORY = '() => busHeldCards(intake)'
const HELD_CARD_CALL = /\bbusHeldCards\(/g
const CARD_STATE_BINDING = /\bcardStates:([^,}]*)[,}]/g

const IMPORT_STATEMENT = /\bimport\s[^;'"]*from\s*['"][^'"]+['"]/g

function heldCardCallsOf(source: string): number {
  return [...source.matchAll(HELD_CARD_CALL)].length
}

function referencesOutsideImports(source: string, name: string): number {
  return [...source.replace(IMPORT_STATEMENT, '').matchAll(new RegExp(`\\b${name}\\b`, 'g'))].length
}

function cardStateBindingsOf(source: string): string[] {
  return [...source.matchAll(CARD_STATE_BINDING)].map(match => match[1]!.trim())
}

describe('the roots bind the cards held only in events to the bus', () => {
  it('the body reader keeps a root to its own function', () => {
    const sample = `function other(db) {\n  return x\n}\n${REPOSITORY_ROOT}db, port) {\n  return { cardIdsInEvents: () => [] }\n}\nfunction after() {\n  return { cardIdsInEvents: ${EVERY_EVENT_CARD} }\n}\n`
    expect(eventCardBindingsOf(bodyOf(sample, REPOSITORY_ROOT))).toEqual(['() => []'])
    expect(bodyOf(sample, 'function missing(')).toBe('')
  })

  it('the binding reader returns the whole bound value, so a narrowed list differs from every event card', () => {
    const narrowings = [
      `return { cardIdsInEvents: () => port.cardIdsInEvents(db).slice(1) }`,
      `return { cardsWithTheirLines: reads, cardIdsInEvents: () => port.cardIdsInEvents(db).filter(() => false) }`,
      `return { cardIdsInEvents: () => [] }`,
    ]
    for (const narrowed of narrowings)
      expect(eventCardBindingsOf(narrowed)).not.toEqual([EVERY_EVENT_CARD])
    expect(eventCardBindingsOf(`return { cardsWithTheirLines: reads, cardIdsInEvents: ${EVERY_EVENT_CARD} }`)).toEqual([EVERY_EVENT_CARD])
    expect(portBindingsOf(`export const INTAKE_BUS = { ...BUS_CONTRACT, cardIdsInEvents: db => cardIdsInEvents(db).slice(1) }\n`)).toEqual(['...BUS_CONTRACT', 'cardIdsInEvents: db => cardIdsInEvents(db).slice(1)'])
  })

  it('the port of the intake binds cardIdsInEvents to every card id the events hold, and the repository hands it on whole', () => {
    const ports = readFileSync(path.join(ROOT, INTAKE_PORTS), 'utf8')
    expect(portBindingsOf(ports)).toContain(WHOLE_READ)
    expect(ports).toMatch(EVENTS_QUERY_IMPORT)
    expect(eventCardBindingsOf(bodyOf(readFileSync(path.join(ROOT, INTAKE_REPOSITORY), 'utf8'), REPOSITORY_ROOT))).toEqual([EVERY_EVENT_CARD])
  })

  it('the call counter sees a held-cards read that bypasses the root, and not the import', () => {
    const bypassing = `import { busHeldCards } from './bus-intake.js'\nfunction heldCardsOf(intake: IntakeRepository): CardsOfTheBus {\n  return busHeldCards(intake)\n}\nexport function busIntakePorts({ intake }: IntakeRepositories): BusPorts {\n  return { cardStates: () => busHeldCards({ ...intake, cardIdsInEvents: () => [] }) }\n}\n`
    expect(heldCardCallsOf(bypassing)).toBe(2)
    expect(heldCardCallsOf(bodyOf(bypassing, HELD_CARD_ROOTS[0]!.root))).toBe(1)
    expect(cardStateBindingsOf(bypassing)).not.toEqual([THROUGH_THE_REPOSITORY])
  })

  it('the reference counter sees busHeldCards called through a comma expression or an alias, and not in the import', () => {
    const imported = `import {\n  busCardEvents,\n  busHeldCards,\n} from './bus-intake.js'\nfunction heldCardsOf(db: DatabaseSync): CardsOfTheBus {\n  return busHeldCards(db, { cardIdsInEvents: () => cardIdsInEvents(db) })\n}\n`
    expect(referencesOutsideImports(imported, 'busHeldCards')).toBe(1)
    expect(referencesOutsideImports(`${imported}const state = (0, busHeldCards)(this.parts.db, { cardIdsInEvents: () => [] }).get(String(card))\n`, 'busHeldCards')).toBe(2)
    expect(referencesOutsideImports(`${imported}const read = busHeldCards\n`, 'busHeldCards')).toBe(2)
  })

  it.each(HELD_CARD_ROOTS)('$file reads the held cards only through its root', ({ file, root, read }) => {
    const source = readFileSync(path.join(ROOT, file), 'utf8')
    expect(bodyOf(source, root)).toContain(read)
    expect(heldCardCallsOf(bodyOf(source, root))).toBe(1)
    expect(heldCardCallsOf(source)).toBe(1)
    expect(referencesOutsideImports(source, 'busHeldCards')).toBe(1)
  })

  it('every card-state port busIntakePorts hands out reads the whole repository', () => {
    expect(cardStateBindingsOf(readFileSync(path.join(ROOT, INTAKE_PORTS), 'utf8'))).toEqual([THROUGH_THE_REPOSITORY])
  })
})

const MERGE_EXECUTOR = 'scripts/nodes/merge/merge-executor.ts'
const MERGE_ROOT = 'scripts/nodes/merge/merge-root.ts'
const NO_HEARTBEAT_STUB = '{ lastHeartbeat: () => null }'
const STUB_DECLARATION = /\bconst MERGE_READS_NO_HEARTBEAT: CardContractReads = (.*)$/gm
const CARD_CONTRACT_CALL = /\bcardContract\(([^,]*),([^,]*),/g

function readsPassedToCardContract(source: string): string[] {
  return [...source.matchAll(CARD_CONTRACT_CALL)].map(match => match[2]!.trim())
}

function stubValuesOf(source: string): string[] {
  return [...source.matchAll(STUB_DECLARATION)].map(match => match[1]!.trim())
}

const NO_HEARTBEAT_READS = 'MERGE_READS_NO_HEARTBEAT'
const CARD_CONTRACT = 'cardContract'

function strayStubReferencesOf(source: string): number {
  const handed = readsPassedToCardContract(source).filter(reads => reads === NO_HEARTBEAT_READS).length
  return referencesOutsideImports(source, NO_HEARTBEAT_READS) - stubValuesOf(source).length - handed
}

function strayCardContractReferencesOf(source: string): number {
  return referencesOutsideImports(source, CARD_CONTRACT) - readsPassedToCardContract(source).length
}

describe('the merge executor reads no heartbeat', () => {
  it('the reads reader names what each cardContract call is handed', () => {
    expect(readsPassedToCardContract(`cardContract(bus, MERGE_READS_NO_HEARTBEAT, cardId)\ncardContract(db, cardsOn(db), card)`)).toEqual(['MERGE_READS_NO_HEARTBEAT', 'cardsOn(db)'])
    expect(stubValuesOf(`const MERGE_READS_NO_HEARTBEAT: CardContractReads = { lastHeartbeat: () => '1970-01-01T00:00:00Z' }\n`)).not.toEqual([NO_HEARTBEAT_STUB])
  })

  it('the stub reader sees a write to the stub and a cardContract reached through a comma expression', () => {
    const kept = `import { cardContract } from '../../intake/card-contract.js'\nconst MERGE_READS_NO_HEARTBEAT: CardContractReads = { lastHeartbeat: () => null }\nfunction cardOf(cardId) {\n  return cardContract(this.parts.db, MERGE_READS_NO_HEARTBEAT, cardId)\n}\n`
    expect(strayStubReferencesOf(kept)).toBe(0)
    expect(strayCardContractReferencesOf(kept)).toBe(0)
    expect(strayStubReferencesOf(kept.replace('  return cardContract', `  MERGE_READS_NO_HEARTBEAT.lastHeartbeat = () => '1970-01-01T00:00:00Z'\n  return cardContract`))).toBe(1)
    expect(strayStubReferencesOf(kept.replace('  return cardContract', `  Object.assign(MERGE_READS_NO_HEARTBEAT, { lastHeartbeat: () => '1970-01-01T00:00:00Z' })\n  return cardContract`))).toBe(1)
    expect(strayCardContractReferencesOf(kept.replace('return cardContract(this.parts.db, MERGE_READS_NO_HEARTBEAT', `return (0, cardContract)(this.parts.db, { lastHeartbeat: () => '1970-01-01T00:00:00Z' }`))).toBe(1)
  })

  it('every card the merge executor reads carries a null heartbeat', () => {
    const source = readFileSync(path.join(ROOT, MERGE_ROOT), 'utf8')
    expect(stubValuesOf(source)).toEqual([NO_HEARTBEAT_STUB])
    const handed = readsPassedToCardContract(source)
    expect(handed.length).toBeGreaterThan(0)
    expect(new Set(handed)).toEqual(new Set([NO_HEARTBEAT_READS]))
    expect(strayStubReferencesOf(source)).toBe(0)
    expect(strayCardContractReferencesOf(source)).toBe(0)
  })

  it('the merge executor is handed the card contract and reaches neither cardContract nor the stub itself', () => {
    const source = readFileSync(path.join(ROOT, MERGE_EXECUTOR), 'utf8')
    expect(referencesOutsideImports(source, CARD_CONTRACT)).toBe(0)
    expect(referencesOutsideImports(source, NO_HEARTBEAT_READS)).toBe(0)
  })
})

const CARD_OF_ROOT = 'private cardOf(cardId: number): CardFields | null {'
const METHOD_END = '\n  }\n'
const CARD_OF_STATEMENTS = ['return this.parts.cards.contractOf(cardId)']
const CONTRACT_BINDING = /\bcontractOf: (.*)$/gm
const BOUND_CONTRACT = 'cardId => cardContract(cardBodyReadsOf(db), MERGE_READS_NO_HEARTBEAT, cardId),'
const HEARTBEAT = 'lastHeartbeat'
const KEPT_EXECUTOR = `export class MergeExecutor {\n  ${CARD_OF_ROOT}\n    return this.parts.cards.contractOf(cardId)\n  }\n\n  other(): void {\n    this.cardOf(1)\n  }\n}\n`
const KEPT_ROOT = `import { cardContract } from '../../intake/card-contract.js'\nconst MERGE_READS_NO_HEARTBEAT: CardContractReads = { lastHeartbeat: () => null }\nconst cards = {\n  contractOf: ${BOUND_CONTRACT}\n}\n`
const HEARTBEAT_ON_EVERY_CARD = `const fields = this.parts.cards.contractOf(cardId); return fields && { ...fields, lastHeartbeat: '1970-01-01T00:00:00Z' as never }`
const HEARTBEAT_ON_EVERY_BOUND_CARD = `cardId => ({ ...cardContract(cardBodyReadsOf(db), MERGE_READS_NO_HEARTBEAT, cardId)!, lastHeartbeat: '1970-01-01T00:00:00Z' as never }),`

function contractBindingsOf(source: string): string[] {
  return [...source.matchAll(CONTRACT_BINDING)].map(match => match[1]!.trim())
}

function cardOfStatementsOf(source: string): string[] | null {
  const start = source.indexOf(CARD_OF_ROOT)
  if (start === -1)
    return null
  const end = source.indexOf(METHOD_END, start)
  const body = source.slice(start + CARD_OF_ROOT.length, end === -1 ? source.length : end)
  return body.split(/[;\n]/).map(statement => statement.trim()).filter(statement => statement !== '')
}

function withHeartbeatOnEveryCard(source: string): string {
  return source.replace(CARD_OF_STATEMENTS[0]!, HEARTBEAT_ON_EVERY_CARD)
}

describe('the merge executor hands on the card cardContract read, heartbeat untouched', () => {
  it('the cardOf reader sees a card read that gives every card a heartbeat', () => {
    expect(cardOfStatementsOf(KEPT_EXECUTOR)).toEqual(CARD_OF_STATEMENTS)
    expect(cardOfStatementsOf(withHeartbeatOnEveryCard(KEPT_EXECUTOR))).not.toEqual(CARD_OF_STATEMENTS)
    expect(cardOfStatementsOf('export class MergeExecutor {}\n')).toBeNull()
    expect(referencesOutsideImports(KEPT_EXECUTOR, HEARTBEAT)).toBe(0)
    expect(referencesOutsideImports(withHeartbeatOnEveryCard(KEPT_EXECUTOR), HEARTBEAT)).toBe(1)
  })

  it('the binding reader sees a root that gives every card it binds a heartbeat', () => {
    const beating = KEPT_ROOT.replace(BOUND_CONTRACT, HEARTBEAT_ON_EVERY_BOUND_CARD)
    expect(contractBindingsOf(KEPT_ROOT)).toEqual([BOUND_CONTRACT])
    expect(contractBindingsOf(beating)).not.toEqual([BOUND_CONTRACT])
    expect(contractBindingsOf('export class MergeNode {}\n')).toEqual([])
    expect(referencesOutsideImports(KEPT_ROOT, HEARTBEAT)).toBe(1)
    expect(referencesOutsideImports(beating, HEARTBEAT)).toBe(2)
  })

  it('cardOf returns the bound cardContract read as it is, and the root names a heartbeat only in its null stub', () => {
    const executor = readFileSync(path.join(ROOT, MERGE_EXECUTOR), 'utf8')
    const root = readFileSync(path.join(ROOT, MERGE_ROOT), 'utf8')
    expect(cardOfStatementsOf(executor)).toEqual(CARD_OF_STATEMENTS)
    expect(referencesOutsideImports(executor, HEARTBEAT)).toBe(0)
    expect(contractBindingsOf(root)).toEqual([BOUND_CONTRACT])
    expect(readsPassedToCardContract(root)).toEqual([NO_HEARTBEAT_READS])
    expect(referencesOutsideImports(root, HEARTBEAT)).toBe(1)
  })
})
