import type { HoldBus } from '../../../core/card/card-hold.js'
import type { CardBusAppend, CardBusTask } from '../../../core/card/card-reads.js'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { withdrawLaunchTasksOfHeldCardsOn } from '../../../core/card/card-hold.js'
import { CARD_HELD, TASK_WITHDRAWN } from '../../../core/events/events.js'
import { BusFake } from '../../bus/bus-fake.js'

const ROOT = path.resolve(import.meta.dirname, '../../../..')
const MODULE_OWNS = 'scripts/contract/factory/module-owns.ts'
const FACTORY_PATHS = 'scripts/core/layout/factory-paths.ts'
const CARD_READINGS = 'scripts/core/card-readings.ts'
const PARTNERS = [
  CARD_READINGS,
  'scripts/core/card/backfill-source.ts',
  'scripts/core/card/card-hold.ts',
  'scripts/intake/parking-reads.ts',
  'scripts/supervisor/card-waits.ts',
]
const CORE_AND_OWNER_IMPORTERS = [
  'scripts/core/decisions/inbox.ts',
  'scripts/core/card/card-hold.ts',
  'scripts/core/pr/cards-nobody-holds.ts',
  'scripts/core/pr/pr-folds.ts',
  'scripts/owner/answer.ts',
]
const SEARCHED_TREES = ['scripts', 'src']
const SOURCE_FILE = /\.(?:ts|mts|mjs|js)$/
const SKIPPED_DIRECTORIES = new Set(['node_modules', 'fixtures'])
const FACTORY_ROOT_VALUE = /export const FACTORY_ROOT = '([^']+)'/
const BUS_SECTION = /'bus':\s*\[([^\]]*)\]/
const OWNED_PATH = /`\$\{FACTORY_ROOT\}\/([^`]+)`|'([^']+)'/g
const SPECIFIER = /^(?:import|export)\s[^;'"]*?from\s*['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]|^import\s+['"]([^'"]+)['"]/gm
const JS_SUFFIX = /\.js$/
const SQL_STATEMENT = /\b(?:SELECT|INSERT|UPDATE|DELETE)\b/

function textOf(file: string): string {
  return readFileSync(path.join(ROOT, file), 'utf8')
}

function textIfPresent(file: string): string {
  return existsSync(path.join(ROOT, file)) ? textOf(file) : ''
}

function busOwnedPaths(): readonly string[] {
  const factoryRoot = FACTORY_ROOT_VALUE.exec(textOf(FACTORY_PATHS))![1]!
  const section = BUS_SECTION.exec(textOf(MODULE_OWNS))![1]!
  return [...section.matchAll(OWNED_PATH)].map(match => match[1] === undefined ? match[2]! : `${factoryRoot}/${match[1]}`)
}

function resolved(file: string, specifier: string): string {
  return path.posix.normalize(path.posix.join(path.posix.dirname(file), specifier)).replace(JS_SUFFIX, '.ts')
}

function importedPaths(file: string, source: string): string[] {
  return [...source.matchAll(SPECIFIER)]
    .map(match => match[1] ?? match[2] ?? match[3]!)
    .filter(specifier => specifier.startsWith('.'))
    .map(specifier => resolved(file, specifier))
}

function ownedBy(owned: readonly string[], file: string): boolean {
  return owned.some(entry => entry.endsWith('/**') ? file.startsWith(entry.slice(0, -2)) : entry === file)
}

function importsInto(file: string, isTarget: (imported: string) => boolean): string[] {
  return importedPaths(file, textIfPresent(file)).filter(isTarget)
}

function sourcesUnder(directory: string): string[] {
  return readdirSync(path.join(ROOT, directory), { withFileTypes: true }).flatMap((entry) => {
    const child = path.posix.join(directory, entry.name)
    if (entry.isDirectory())
      return SKIPPED_DIRECTORIES.has(entry.name) ? [] : sourcesUnder(child)
    return SOURCE_FILE.test(entry.name) ? [child] : []
  })
}

describe('card-readings is off the bus, and its partners with it', () => {
  it('the reader sees a type-only import, a re-export, a value import and a side-effect import, and resolves them against the bus list', () => {
    const owned = busOwnedPaths()
    const sample = [
      `import type { BusEvent } from '../db.js'`,
      `export { events } from '../events-query.js'`,
      `import {\n  CARD_BODIES,\n} from './card-reads.js'`,
      `import '../sqlite.js'`,
    ].join('\n')
    expect(importedPaths('scripts/core/card/card-hold.ts', sample)).toEqual(['scripts/core/db.ts', 'scripts/core/events-query.ts', 'scripts/core/card/card-reads.ts', 'scripts/core/sqlite.ts'])
    expect(ownedBy(owned, 'scripts/core/db.ts')).toBe(true)
    expect(ownedBy(owned, 'scripts/core/events-query.ts')).toBe(true)
    expect(ownedBy(owned, 'scripts/core/card/card-reads.ts')).toBe(false)
  })

  it('card-readings and its partners import no bus-owned file', () => {
    const owned = busOwnedPaths()
    expect(owned.length).toBeGreaterThan(0)
    expect(PARTNERS.filter(file => file !== CARD_READINGS && !existsSync(path.join(ROOT, file)))).toEqual([])
    expect(PARTNERS.flatMap(file => importsInto(file, imported => ownedBy(owned, imported)).map(imported => `${file} -> ${imported}`))).toEqual([])
  })

  it('card-readings holds no SQL', () => {
    expect(textIfPresent(CARD_READINGS)).not.toMatch(SQL_STATEMENT)
  })

  it('card-readings is gone and nothing imports it', () => {
    expect(existsSync(path.join(ROOT, CARD_READINGS))).toBe(false)
    const importers = SEARCHED_TREES.flatMap(sourcesUnder).filter(file => importsInto(file, imported => imported === CARD_READINGS).length > 0)
    expect(importers).toEqual([])
  })

  it('the core and owner importers import nothing from card-readings', () => {
    const owned = busOwnedPaths()
    const reached = CORE_AND_OWNER_IMPORTERS.flatMap(file => importsInto(file, imported => imported === CARD_READINGS || ownedBy(owned, imported)).map(imported => `${file} -> ${imported}`))
    expect(CORE_AND_OWNER_IMPORTERS.every(file => existsSync(path.join(ROOT, file)))).toBe(true)
    expect(reached).toEqual([])
  })
})

const TS = '2026-12-07T08:00:00.000Z'
const OWNER_CARD = 2751
const BUS_CARD = 2752
const UNHELD_CARD = 2753
const OWNER_GENERATION = 'owner-2026-12-07'
const BUS_GENERATION = '0.47.0+abc1234'

interface HeldBench {
  bus: HoldBus
  withdrawals: CardBusAppend[]
}

function launchTask(card: number, eventId: number): CardBusTask {
  return { task_key: `launch:${card}`, queue: 'launch', card_id: card, pr: null, head: null, state: 'queued', lease_gen: 0, lease_until: null, failures: 0, event_id: eventId }
}

function heldBench(generations: ReadonlyMap<string, string>): HeldBench {
  const fake = new BusFake()
  for (const card of [OWNER_CARD, BUS_CARD])
    fake.append({ ts: TS, type: CARD_HELD, actor: 'owner', cardId: card, pr: null, head: null, dedupeKey: `fixture:${CARD_HELD}:${card}`, payload: { reason: 'the owner reads it first' }, legacy: false })
  const tasks = [launchTask(OWNER_CARD, 101), launchTask(BUS_CARD, 102), launchTask(UNHELD_CARD, 103)]
  const withdrawals: CardBusAppend[] = []
  const bus: HoldBus = {
    events: query => fake.events(query),
    closedWaitsOfCard: () => [],
    pathsOutsideTheBody: () => [],
    tasksOfCard: (cardId, filter) => tasks.filter(task => task.card_id === cardId && (filter.queue === undefined || task.queue === filter.queue) && (filter.state === undefined || task.state === filter.state)),
    tasksOfQueue: queue => tasks.filter(task => task.queue === queue),
    append: event => fake.append(event),
    appendTask: (event) => {
      withdrawals.push(event)
      return fake.append(event)
    },
    generationOfKey: key => generations.get(key),
  }
  return { bus, withdrawals }
}

describe('card-hold reads the generation through the port: a hold withdraws a held bus launch and leaves an owner-generation launch queued', () => {
  it('only the held card whose launch the bus generated is withdrawn', () => {
    const { bus, withdrawals } = heldBench(new Map([[`launch:${OWNER_CARD}`, OWNER_GENERATION], [`launch:${BUS_CARD}`, BUS_GENERATION]]))
    expect(withdrawLaunchTasksOfHeldCardsOn(bus, TS)).toEqual([`launch:${BUS_CARD}`])
    expect(withdrawals.map(event => [event.type, event.cardId, event.payload])).toEqual([[TASK_WITHDRAWN, BUS_CARD, { task_key: `launch:${BUS_CARD}`, queue: 'launch', generation: BUS_GENERATION }]])
  })

  it('a held launch with no generation recorded is withdrawn like a bus launch', () => {
    const { bus } = heldBench(new Map([[`launch:${OWNER_CARD}`, OWNER_GENERATION]]))
    expect(withdrawLaunchTasksOfHeldCardsOn(bus, TS)).toEqual([`launch:${BUS_CARD}`])
  })

  it('a generation that carries the owner mark only further in is not an owner generation', () => {
    const { bus } = heldBench(new Map([[`launch:${OWNER_CARD}`, `bus-${OWNER_GENERATION}`], [`launch:${BUS_CARD}`, BUS_GENERATION]]))
    expect(withdrawLaunchTasksOfHeldCardsOn(bus, TS)).toEqual([`launch:${OWNER_CARD}`, `launch:${BUS_CARD}`])
  })
})
