import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = path.resolve(import.meta.dirname, '../../../..')
const MODULE_OWNS = 'scripts/contract/factory/module-owns.ts'
const COMPOSITION = 'scripts/supervisor/composition.ts'
const BUS_IMPORTS_HELD_BEFORE_THE_PORT: Readonly<Record<string, readonly string[]>> = {
  'scripts/nodes/answer/answer-executor.ts': ['scripts/core/bus-readings.ts', 'scripts/core/db.ts', 'scripts/core/lease.ts', 'scripts/core/observations.ts', 'scripts/core/queue.ts'],
  'scripts/nodes/answer/answer-source.ts': ['scripts/core/bus-adapter.ts', 'scripts/core/bus-readings.ts', 'scripts/core/events-query.ts', 'scripts/core/identifiers.ts', 'scripts/core/lease.ts'],
  'scripts/nodes/answer/answer-worker.ts': ['scripts/core/bus-adapter.ts', 'scripts/core/bus-readings.ts', 'scripts/core/db.ts', 'scripts/core/events-query.ts', 'scripts/core/lease.ts', 'scripts/core/node.ts', 'scripts/core/queue.ts', 'scripts/core/stored.ts', 'scripts/core/tasks-query.ts'],
  'scripts/nodes/answer/answerer.ts': ['scripts/core/db.ts', 'scripts/core/lease.ts', 'scripts/core/node.ts', 'scripts/core/observations.ts'],
  'scripts/nodes/answer/duties/source.ts': ['scripts/core/bus-readings.ts', 'scripts/core/db.ts', 'scripts/core/events-query.ts', 'scripts/core/lease.ts', 'scripts/core/queue.ts', 'scripts/ports/bus-read.ts'],
  'scripts/nodes/launch/launch-candidates.ts': ['scripts/core/bus-adapter.ts', 'scripts/core/bus-readings.ts', 'scripts/core/db.ts', 'scripts/core/events-query.ts', 'scripts/core/identifiers.ts', 'scripts/core/lease.ts', 'scripts/core/legacy-history.ts', 'scripts/core/queue.ts', 'scripts/core/stored.ts', 'scripts/core/tasks-query.ts', 'scripts/ports/bus-read.ts'],
  'scripts/nodes/launch/launch-worker.ts': ['scripts/core/bus-adapter.ts', 'scripts/core/db.ts', 'scripts/core/events-query.ts', 'scripts/core/identifiers.ts', 'scripts/core/lease.ts', 'scripts/core/node.ts', 'scripts/core/observations.ts', 'scripts/core/queue.ts', 'scripts/core/stored.ts', 'scripts/core/tasks-query.ts'],
  'scripts/nodes/launch/launch-root.ts': ['scripts/core/bus-adapter.ts', 'scripts/core/bus-history.ts', 'scripts/core/bus-readings.ts', 'scripts/core/db.ts', 'scripts/core/node.ts', 'scripts/core/sqlite.ts', 'scripts/ports/worktree-home.ts'],
  'scripts/nodes/merge/merge-executor.ts': [],
  'scripts/nodes/merge/merge-worker.ts': ['scripts/core/db.ts', 'scripts/core/lease.ts', 'scripts/core/node.ts', 'scripts/core/queue.ts', 'scripts/core/stored.ts'],
  'scripts/nodes/review/review-worker.ts': ['scripts/core/db.ts', 'scripts/core/events-query.ts', 'scripts/core/identifiers.ts', 'scripts/core/lease.ts', 'scripts/core/node.ts', 'scripts/core/queue.ts', 'scripts/core/sqlite.ts', 'scripts/core/stored.ts', 'scripts/core/tasks-query.ts'],
}
const NODES_IMPORTERS = Object.keys(BUS_IMPORTS_HELD_BEFORE_THE_PORT)
const DB_FORMS_CUT_TO_THE_CLI_AND_INTAKE_SLICE: Readonly<Record<string, readonly string[]>> = {
  'scripts/nodes/launch/launch-candidates.ts': ['cardHoldOf', 'pathsStillOutside'],
  'scripts/nodes/launch/launch-worker.ts': ['cardHoldOf'],
}
const DB_FORMS: Readonly<Record<string, readonly string[]>> = {
  'scripts/core/card-hold.ts': ['pathsStillOutside', 'outsideTouchesStops', 'holdLayersOf', 'withdrawQueuedTasksOfHeldCard', 'withdrawLaunchTasksOfHeldCards', 'answersWithdrawnByAClosedHold', 'releaseHoldAndQueueAgain', 'liftableHolds', 'holdThatStays', 'ownerHoldGround', 'cardHoldOf', 'queueAgain'],
  'scripts/core/cards-nobody-holds.ts': ['cardsNobodyHolds'],
  'scripts/intake/parking-reads.ts': ['busCardBodies', 'busParkedDepends', 'cardBodies', 'parkedDepends'],
}
const PORT_FORMS: Readonly<Record<string, RegExp>> = {
  'scripts/core/card-hold.ts': /On$/,
  'scripts/core/cards-nobody-holds.ts': /On$/,
  'scripts/intake/parking-reads.ts': /^(?:cardBodyReaderOf|cardBodiesOf|parkedDependsOf)$/,
}
const PARTNERS = Object.keys(DB_FORMS)
const BUS_SECTION = /'bus':\s*\[([^\]]*)\]/
const OWNED_PATH = /`\$\{FACTORY_ROOT\}\/([^`]+)`|'([^']+)'/g
const IMPORT = /\bimport\s+(type\s+)?\{([^}]*)\}\s*from\s*['"]([^'"]+)['"]/g
const SPECIFIER = /\b(?:import|export)\s[^;'"]*from\s*['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]|\bimport\s+['"]([^'"]+)['"]/g
const JS_SUFFIX = /\.js$/
const BARE_DB_OR_PATH = /^\s*(?:this\.)?(?:parts\.)?(?:db|busPath)\s*[,)]/

const EXECUTOR_ROOTS = ['scripts/nodes/answer/answer-worker.ts', 'scripts/nodes/merge/merge-worker.ts']
const PORT_INTO_THE_CARDS_PART = /cards: \{ \.\.\.this\.suppliedCards, busOf: cardBusOfTheBus \}/
const CARD_BODY_ROOTS = ['scripts/nodes/answer/answer-worker.ts', 'scripts/nodes/launch/launch-root.ts', 'scripts/nodes/review/review-worker.ts']
const CARD_BODIES_BOUND_AT_THE_ROOT = /\bcardBodiesAt\(busPath\)/
const COMPOSITION_BINDINGS = [
  /appendedOnCard: \(db, event\) => appendedOnCard\(BUS_CONTRACT, db, event\), busOf: cardBusOfTheBus \}/,
  /export function cardBodiesAt\(busPath: string\): CardBodyReader \{\s*return cardBodyReaderOf\(readOnlyBusAt\(busPath, BUS_CONTRACT\.openReadOnly\)\)/,
  /windowWho: WINDOW_WHO, nobodyHolds: cardBusOfTheBus \}/,
]

interface PartnerCall {
  name: string
  bareDb: boolean
}

function textOf(file: string): string {
  return readFileSync(path.join(ROOT, file), 'utf8')
}

function resolved(file: string, specifier: string): string {
  return path.posix.normalize(path.posix.join(path.posix.dirname(file), specifier)).replace(JS_SUFFIX, '.ts')
}

function busOwnedPaths(): string[] {
  const section = BUS_SECTION.exec(textOf(MODULE_OWNS))?.[1] ?? ''
  return [...section.matchAll(OWNED_PATH)].map(match => match[1] === undefined ? match[2]! : `scripts/${match[1]}`)
}

function busImportsOf(file: string, source: string, owned: readonly string[]): string[] {
  const targets = [...source.matchAll(SPECIFIER)].flatMap((match) => {
    const specifier = match[1] ?? match[2] ?? match[3] ?? ''
    return specifier.startsWith('.') ? [resolved(file, specifier)] : []
  })
  return [...new Set(targets.filter(target => owned.includes(target)))].sort()
}

function partnerValueImports(file: string, source: string): { partner: string, name: string }[] {
  return [...source.matchAll(IMPORT)].flatMap(([, typeOnly, names, specifier]) => {
    const partner = resolved(file, specifier!)
    if (typeOnly !== undefined || !PARTNERS.includes(partner))
      return []
    return names!.split(',').map(name => name.trim().split(/\s+as\s+/)[0]!).filter(name => name !== '' && !name.startsWith('type ')).map(name => ({ partner, name }))
  })
}

function partnerCalls(file: string, source: string): PartnerCall[] {
  return partnerValueImports(file, source).filter(({ partner, name }) => PORT_FORMS[partner]!.test(name)).flatMap(({ name }) =>
    [...source.matchAll(new RegExp(`\\b${name}\\(`, 'g'))].map(match => ({ name, bareDb: BARE_DB_OR_PATH.test(source.slice(match.index + match[0].length)) })))
}

function dbFormsImported(file: string, source: string): string[] {
  return partnerValueImports(file, source).filter(({ partner, name }) => DB_FORMS[partner]!.includes(name)).map(({ name }) => name)
}

describe('the nodes importers pass the bus port bound at a node root into the card partners', () => {
  it('the readers see a db form, a port call on a bare db or bus path, and a port call on the port', () => {
    const sample = [
      `import { cardHoldOf, cardHoldOn } from '../../core/card-hold.js'`,
      `import type { HoldBus } from '../../core/card-hold.js'`,
      `import { busCardBodies, cardBodyReaderOf } from '../../intake/parking-reads.js'`,
      `cardHoldOn(this.parts.db, card)`,
      `cardHoldOn(this.parts.cards.busOf(this.parts.db), card)`,
      `cardBodyReaderOf(busPath)`,
      `cardBodyReaderOf(readOnlyBusAt(busPath, opener))`,
    ].join('\n')
    expect(dbFormsImported('scripts/nodes/answer/sample.ts', sample)).toEqual(['cardHoldOf', 'busCardBodies'])
    expect(partnerCalls('scripts/nodes/answer/sample.ts', sample)).toEqual([
      { name: 'cardHoldOn', bareDb: true },
      { name: 'cardHoldOn', bareDb: false },
      { name: 'cardBodyReaderOf', bareDb: true },
      { name: 'cardBodyReaderOf', bareDb: false },
    ])
  })

  it('composition binds the hold port into the cards part, the card bodies to a read-only bus and the nobody-holds port into the answer source', () => {
    const source = textOf(COMPOSITION)
    expect(COMPOSITION_BINDINGS.filter(binding => !binding.test(source))).toEqual([])
  })

  it('the executor roots carry the port to their executors through the cards part', () => {
    expect(EXECUTOR_ROOTS.filter(file => !PORT_INTO_THE_CARDS_PART.test(textOf(file)))).toEqual([])
  })

  it('the card-body roots read the card bodies through the reader composition binds', () => {
    expect(CARD_BODY_ROOTS.filter(file => !CARD_BODIES_BOUND_AT_THE_ROOT.test(textOf(file)))).toEqual([])
  })

  it('the nodes importers pass the bus port into the card partners', () => {
    const owned = busOwnedPaths()
    const readings = NODES_IMPORTERS.map((file) => {
      const source = textOf(file)
      return { file, dbForms: dbFormsImported(file, source), onABareDb: partnerCalls(file, source).filter(call => call.bareDb).map(call => call.name), busCore: busImportsOf(file, source, owned) }
    })
    expect(readings).toEqual(NODES_IMPORTERS.map(file => ({ file, dbForms: DB_FORMS_CUT_TO_THE_CLI_AND_INTAKE_SLICE[file] ?? [], onABareDb: [], busCore: BUS_IMPORTS_HELD_BEFORE_THE_PORT[file] })))
    expect(NODES_IMPORTERS.flatMap(file => partnerCalls(file, textOf(file))).length).toBeGreaterThan(0)
  })
})
