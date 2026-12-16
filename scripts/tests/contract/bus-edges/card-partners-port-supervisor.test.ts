import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = path.resolve(import.meta.dirname, '../../../..')
const MODULE_OWNS = 'scripts/contract/factory/module-owns.ts'
const COMPOSITION = 'scripts/supervisor/composition.ts'
const BUS_IMPORTS_HELD_BEFORE_THE_PORT: Readonly<Record<string, readonly string[]>> = {
  [COMPOSITION]: ['scripts/core/bus-adapter.ts', 'scripts/core/bus-read/index.ts', 'scripts/core/bus-readings.ts', 'scripts/core/bus-version.ts', 'scripts/core/db.ts', 'scripts/core/events-query.ts', 'scripts/core/identifiers.ts', 'scripts/core/lease.ts', 'scripts/core/node.ts', 'scripts/core/observations.ts', 'scripts/core/queue.ts', 'scripts/core/reducer.ts', 'scripts/core/stored.ts', 'scripts/core/tasks-query.ts', 'scripts/ports/worktree-home.ts'],
  'scripts/supervisor/dead-ends.ts': ['scripts/core/bus-readings.ts', 'scripts/core/db.ts', 'scripts/core/events-query.ts', 'scripts/core/queue.ts', 'scripts/core/tasks-query.ts'],
  'scripts/supervisor/derive-queues.ts': ['scripts/core/bus-readings.ts', 'scripts/core/db.ts', 'scripts/core/events-query.ts', 'scripts/core/identifiers.ts', 'scripts/core/queue.ts', 'scripts/core/tasks-query.ts'],
  'scripts/supervisor/wait-lifts.ts': ['scripts/core/bus-readings.ts', 'scripts/core/db.ts', 'scripts/core/events-query.ts', 'scripts/core/queue.ts'],
  'scripts/supervisor/run.ts': [],
}
const SUPERVISOR_IMPORTERS = Object.keys(BUS_IMPORTS_HELD_BEFORE_THE_PORT)
const DB_FORMS: Readonly<Record<string, readonly string[]>> = {
  'scripts/core/card-hold.ts': ['pathsStillOutside', 'outsideTouchesStops', 'holdLayersOf', 'withdrawQueuedTasksOfHeldCard', 'withdrawLaunchTasksOfHeldCards', 'answersWithdrawnByAClosedHold', 'releaseHoldAndQueueAgain', 'liftableHolds', 'holdThatStays', 'ownerHoldGround', 'cardHoldOf', 'queueAgain'],
  'scripts/core/cards-nobody-holds.ts': ['cardsNobodyHolds'],
  'scripts/core/pr-folds.ts': ['linkRefusal', 'prRow'],
  'scripts/core/inbox.ts': ['amendLeavesTheWidenOfTheWaitUncovered', 'ownerQuestionAnsweredAt', 'ownerInbox', 'runInbox'],
  'scripts/supervisor/card-waits.ts': ['standingStopOf', 'closeWaitsOfEndedCards', 'closeWaitsOfAnEndedCard'],
}
const PARTNERS = Object.keys(DB_FORMS)
const PORT_FORM = /On$/
const BUS_SECTION = /'bus':\s*\[([^\]]*)\]/
const OWNED_PATH = /`\$\{FACTORY_ROOT\}\/([^`]+)`|'([^']+)'/g
const IMPORT = /\bimport\s+(type\s+)?\{([^}]*)\}\s*from\s*['"]([^'"]+)['"]/g
const SPECIFIER = /\b(?:import|export)\s[^;'"]*from\s*['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]|\bimport\s+['"]([^'"]+)['"]/g
const JS_SUFFIX = /\.js$/
const BARE_DB = /^\s*(?:this\.)?db\s*[,)]/
const PORT_BOUND_AT_THE_ROOT = /export function cardBusOfTheBus\(db: DatabaseSync\): CardBus<OwnerWaitNeed> \{\s*const reads = busCardReads\(db\)\s*return \{\s*\.\.\.cardReadsOf<OwnerWaitNeed>\(db, reads\),\s*\.\.\.reads,/

const DECISIONS_READ = 'decidedOnTheCardAfter'
const DECISIONS_READ_BOUND_AT_THE_ROOT = /decidedOnTheCardAfter: \(eventId, cardId\) => decidedOnTheCardAfter\(db, eventId, cardId\)/g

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

function partnerValueImports(file: string, source: string): string[] {
  return [...source.matchAll(IMPORT)].flatMap(([, typeOnly, names, specifier]) => {
    if (typeOnly !== undefined || !PARTNERS.includes(resolved(file, specifier!)))
      return []
    return names!.split(',').map(name => name.trim().split(/\s+as\s+/)[0]!).filter(name => name !== '')
  })
}

function partnerCalls(file: string, source: string): PartnerCall[] {
  return partnerValueImports(file, source).filter(name => PORT_FORM.test(name)).flatMap(name =>
    [...source.matchAll(new RegExp(`\\b${name}\\(`, 'g'))].map(match => ({ name, bareDb: BARE_DB.test(source.slice(match.index + match[0].length)) })))
}

function dbFormsImported(file: string, source: string): string[] {
  const forms = new Set(Object.values(DB_FORMS).flat())
  return partnerValueImports(file, source).filter(name => forms.has(name))
}

describe('the supervisor importers pass the bus port composition binds into the card partners', () => {
  it('the readers see a db form, a port call on a bare db and a port call on the port', () => {
    const sample = [
      `import { holdLayersOf, holdLayersOn } from '../core/card-hold.js'`,
      `import type { HoldBus } from '../core/card-hold.js'`,
      `import { closeWaitsOfEndedCardsOn } from './card-waits.js'`,
      `holdLayersOn(this.db, card)`,
      `holdLayersOn(this.parts.holds, card)`,
      `closeWaitsOfEndedCardsOn(cardBusOfTheBus(db), ts)`,
    ].join('\n')
    expect(dbFormsImported('scripts/supervisor/sample.ts', sample)).toEqual(['holdLayersOf'])
    expect(partnerCalls('scripts/supervisor/sample.ts', sample)).toEqual([{ name: 'holdLayersOn', bareDb: true }, { name: 'holdLayersOn', bareDb: false }, { name: 'closeWaitsOfEndedCardsOn', bareDb: false }])
  })

  it('composition binds the port from busCardReads at the root', () => {
    expect(PORT_BOUND_AT_THE_ROOT.test(textOf(COMPOSITION))).toBe(true)
  })

  it('the decisions read no bus or card file may name is bound once, inside the root binding of the port', () => {
    const source = textOf(COMPOSITION)
    const binding = /export function cardBusOfTheBus\([\s\S]*?\n\}\n/.exec(source)?.[0] ?? ''
    expect([...source.matchAll(DECISIONS_READ_BOUND_AT_THE_ROOT)]).toHaveLength(1)
    expect(DECISIONS_READ_BOUND_AT_THE_ROOT.test(binding)).toBe(true)
    expect(SUPERVISOR_IMPORTERS.filter(file => file !== COMPOSITION && textOf(file).includes(DECISIONS_READ))).toEqual([])
  })

  it('the supervisor importers pass the bus port into the card partners', () => {
    const owned = busOwnedPaths()
    const readings = SUPERVISOR_IMPORTERS.map((file) => {
      const source = textOf(file)
      return { file, dbForms: dbFormsImported(file, source), onABareDb: partnerCalls(file, source).filter(call => call.bareDb).map(call => call.name), busCore: busImportsOf(file, source, owned) }
    })
    expect(readings).toEqual(SUPERVISOR_IMPORTERS.map(file => ({ file, dbForms: [], onABareDb: [], busCore: BUS_IMPORTS_HELD_BEFORE_THE_PORT[file] })))
    expect(SUPERVISOR_IMPORTERS.flatMap(file => partnerCalls(file, textOf(file))).length).toBeGreaterThan(0)
  })
})
