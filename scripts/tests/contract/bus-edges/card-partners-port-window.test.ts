import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = path.resolve(import.meta.dirname, '../../../..')
const MODULE_OWNS = 'scripts/contract/factory/module-owns.ts'
const COMPOSITION = 'scripts/supervisor/composition.ts'
const REACH = 'scripts/window/requests/reach.ts'
const BUS_IMPORTS_HELD_BEFORE_THE_PORT: Readonly<Record<string, readonly string[]>> = {
  'scripts/window/watch.ts': ['scripts/core/bus-readings.ts', 'scripts/core/db.ts', 'scripts/core/events-query.ts', 'scripts/core/lease.ts', 'scripts/core/stored.ts'],
  'scripts/window/handoff-check.ts': ['scripts/core/db.ts'],
  'scripts/window/handoff-write.ts': ['scripts/core/db.ts', 'scripts/core/events-query.ts'],
  'scripts/window/takeover-push-release.ts': [],
  [REACH]: ['scripts/core/db.ts', 'scripts/core/identifiers.ts', 'scripts/core/legacy-history.ts', 'scripts/core/queue.ts', 'scripts/core/stored.ts'],
  'scripts/window/requests/context.ts': ['scripts/core/bus-readings.ts', 'scripts/core/events-query.ts'],
  'scripts/window/requests/hold.ts': [],
  'scripts/window/requests/amend.ts': ['scripts/core/events-query.ts'],
  'scripts/window/requests/requeue.ts': ['scripts/core/events-query.ts', 'scripts/core/tasks-query.ts'],
  'scripts/window/requests/takeover.ts': ['scripts/core/events-query.ts', 'scripts/core/tasks-query.ts'],
  'scripts/owner/inbox.ts': [],
  'scripts/cli/board-page.ts': ['scripts/core/bus-adapter.ts', 'scripts/core/bus-readings.ts', 'scripts/core/db.ts', 'scripts/core/sqlite.ts', 'scripts/ports/bus-read.ts'],
  'scripts/cli/check-catalog.ts': ['scripts/core/bus-history.ts', 'scripts/core/db.ts', 'scripts/core/sqlite.ts'],
  'scripts/cli/board-warnings.ts': ['scripts/core/events-query.ts'],
}
const IMPORTERS = Object.keys(BUS_IMPORTS_HELD_BEFORE_THE_PORT)
const DB_FORMS: Readonly<Record<string, readonly string[]>> = {
  'scripts/core/card-hold.ts': ['pathsStillOutside', 'outsideTouchesStops', 'holdLayersOf', 'withdrawQueuedTasksOfHeldCard', 'withdrawLaunchTasksOfHeldCards', 'answersWithdrawnByAClosedHold', 'releaseHoldAndQueueAgain', 'liftableHolds', 'holdThatStays', 'ownerHoldGround', 'cardHoldOf', 'queueAgain'],
  'scripts/core/inbox.ts': ['amendLeavesTheWidenOfTheWaitUncovered', 'ownerQuestionAnsweredAt', 'ownerInbox', 'runInbox', 'decidedOnTheCardAfter'],
  'scripts/intake/parking-reads.ts': ['busCardBodies', 'cardBodies', 'parkedDepends', 'busParkedDepends'],
}
const PORT_FORMS: Readonly<Record<string, readonly string[]>> = {
  'scripts/core/card-hold.ts': ['pathsStillOutsideOn', 'outsideTouchesStopsOn', 'holdLayersOn', 'withdrawQueuedTasksOfHeldCardOn', 'withdrawLaunchTasksOfHeldCardsOn', 'answersWithdrawnByAClosedHoldOn', 'releaseHoldAndQueueAgainOn', 'liftableHoldsOn', 'holdThatStaysOn', 'ownerHoldGroundOn', 'cardHoldOn', 'queueAgainOn'],
  'scripts/core/inbox.ts': ['amendLeavesTheWidenOfTheWaitUncoveredOn', 'ownerQuestionAnsweredOn', 'ownerInboxOn', 'runInboxOn'],
  'scripts/intake/parking-reads.ts': ['cardBodyReaderOf', 'cardBodiesOf', 'parkedDependsOf'],
}
const PARTNERS = [...Object.keys(DB_FORMS), REACH]
const EVERY_DB_FORM = new Set(Object.values(DB_FORMS).flat())
const EVERY_PORT_FORM = new Set(Object.values(PORT_FORMS).flat())
const BUS_SECTION = /'bus':\s*\[([^\]]*)\]/
const OWNED_PATH = /`\$\{FACTORY_ROOT\}\/([^`]+)`|'([^']+)'/g
const NAMED = /\b(import|export)\s+(type\s+)?\{([^}]*)\}\s*from\s*['"]([^'"]+)['"]/g
const SPECIFIER = /\b(?:import|export)\s[^;'"]*from\s*['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]|\bimport\s+['"]([^'"]+)['"]/g
const JS_SUFFIX = /\.js$/
const TYPE_PREFIX = /^type\s+/
const BARE_BUS = /^\s*(?:(?:this|context)\.)?(?:db|busPath|defaultBusPath\(\))\s*[,)]/
const REQUEST_PORT_BOUND_AT_THE_ROOT = /export function windowRequestBus\(\)[^\n]*\{\n\s*return \{ \.\.\.BUS_CONTRACT, holdsOf: cardBusOfTheBus \}/
const PUSH_PORT_BOUND_AT_THE_ROOT = /releasingTakeoverOnPush\(busPrFolds\(\), \[PR_OBSERVED, PR_OPENED\], db => new BusRead\(db\), cardBusOfTheBus\)/
const INBOX_PORT_BOUND_AT_THE_ROOT = /runInboxOn\(cardBusOfTheBus\(db\), cardId => INBOX_PR_READINGS\.mergedAt\(db, cardId\),/
const HANDOFF_CHECK_PORT_READ_ONLY = /parked: \(\) => parkedDependsOf\(readOnlyBusPortAt\(defaultBusPath\(\)\)\)/
const OPENS_THE_BUS_FOR_WRITING = /\bopenBus\b/

interface PartnerCall {
  name: string
  bare: boolean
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

function partnerValueNames(file: string, source: string): string[] {
  return [...source.matchAll(NAMED)].flatMap(([, , typeOnly, names, specifier]) => {
    if (typeOnly !== undefined || !PARTNERS.includes(resolved(file, specifier!)))
      return []
    return names!.split(',').map(name => name.trim()).filter(name => name !== '' && !TYPE_PREFIX.test(name)).map(name => name.split(/\s+as\s+/)[0]!)
  })
}

function dbFormsNamed(file: string, source: string): string[] {
  return partnerValueNames(file, source).filter(name => EVERY_DB_FORM.has(name))
}

function partnerCalls(file: string, source: string): PartnerCall[] {
  return partnerValueNames(file, source).filter(name => EVERY_PORT_FORM.has(name)).flatMap(name =>
    [...source.matchAll(new RegExp(`\\b${name}\\(`, 'g'))].map(match => ({ name, bare: BARE_BUS.test(source.slice(match.index + match[0].length)) })))
}

describe('the window, owner and cli importers bind the bus port at their roots', () => {
  it('the readers see a db form, a re-exported db form, a port call on a bare db or bus path and a port call on the port', () => {
    const sample = [
      `import { cardHoldOf, holdLayersOn, type HoldBus } from '../core/card-hold.js'`,
      `export { queueAgain, queueAgainOn } from './requests/reach.js'`,
      `import type { BusPort } from '../intake/parking-reads.js'`,
      `import {\n  parkedDependsOf,\n} from '../intake/parking-reads.js'`,
      `holdLayersOn(context.db, card)`,
      `holdLayersOn(context.holds(), card)`,
      `parkedDependsOf(busPath)`,
      `parkedDependsOf(busPortAt(busPath))`,
    ].join('\n')
    expect(dbFormsNamed('scripts/window/sample.ts', sample)).toEqual(['cardHoldOf', 'queueAgain'])
    expect(partnerCalls('scripts/window/sample.ts', sample)).toEqual([
      { name: 'holdLayersOn', bare: true },
      { name: 'holdLayersOn', bare: false },
      { name: 'parkedDependsOf', bare: true },
      { name: 'parkedDependsOf', bare: false },
    ])
  })

  it('composition binds the hold port of the window requests and of the takeover push to the card bus, and the inbox root passes it', () => {
    const composition = textOf(COMPOSITION)
    expect(REQUEST_PORT_BOUND_AT_THE_ROOT.test(composition)).toBe(true)
    expect(PUSH_PORT_BOUND_AT_THE_ROOT.test(composition)).toBe(true)
    expect(INBOX_PORT_BOUND_AT_THE_ROOT.test(textOf('scripts/owner/inbox.ts'))).toBe(true)
  })

  it('the handoff check entry binds the read-only bus port of the parking reads and never opens the bus for writing', () => {
    const handoffCheck = textOf('scripts/window/handoff-check.ts')
    expect(HANDOFF_CHECK_PORT_READ_ONLY.test(handoffCheck)).toBe(true)
    expect(OPENS_THE_BUS_FOR_WRITING.test(handoffCheck)).toBe(false)
  })

  it('the window, owner and cli importers pass the bus port into the card partners', () => {
    const owned = busOwnedPaths()
    const readings = IMPORTERS.map((file) => {
      const source = textOf(file)
      return { file, dbForms: dbFormsNamed(file, source), onABareBus: partnerCalls(file, source).filter(call => call.bare).map(call => call.name), busCore: busImportsOf(file, source, owned) }
    })
    expect(readings).toEqual(IMPORTERS.map(file => ({ file, dbForms: [], onABareBus: [], busCore: BUS_IMPORTS_HELD_BEFORE_THE_PORT[file] })))
    expect(IMPORTERS.flatMap(file => partnerCalls(file, textOf(file))).length).toBeGreaterThan(0)
  })
})
