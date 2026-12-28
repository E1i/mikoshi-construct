import type { Catalog, CheckCatalogBus } from '../../core/repositories/check-catalog-repository.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { textSha } from '../../../src/card/text-sha.js'
import { CARD_ADMITTED, CHECKS_MATRIX_EVENT, GATE_RUN } from '../../core/events/events.js'
import { Rejection } from '../../core/events/stored-event.js'
import { checkCatalogReadsOf, checkCatalogRepositoryOf, checkCatalogsOf } from '../../core/repositories/check-catalog-repository.js'
import { busOnFakeStore } from '../bus/bus-fake.js'
import { BUS_CONTRACT, projectionsOnTheFake } from '../bus/merge-bench.js'

const { appendEvent, openBus, reduce } = busOnFakeStore(DatabaseSync, Rejection)

const TS = '2026-12-25T09:00:00.000Z'
const [CARD, NO_CARD] = [5, 6] as const
const BRANCH = `feat/${CARD}`
const TEST = 'scripts/tests/core/a.test.ts'
const LOOSE_TEST = 'scripts/tests/loose.test.ts'
const MODULE = 'scripts/core/a.ts'
const LOOSE_MODULE = 'scripts/loose.ts'
const MUTATION = { card: CARD, id: 'm1', operator: 'a → b', file: MODULE, layer: 'core', killedBy: TEST, find: 'a', replacement: 'b' }
const CATALOG: Catalog = {
  tests: [{ test: TEST, layer: 'core,bus', kind: 'unit', what: '', witness: '' }, { test: LOOSE_TEST, layer: 'none', kind: 'unit', what: '', witness: '' }],
  mutations: [{ ...MUTATION, judged: 'killed' }],
  modules: [{ module: MODULE, layers: ['core'] }, { module: LOOSE_MODULE, layers: [] }],
  documentReads: [{ document: 'README.md', reader: TEST, walked: false }],
}
const roots: string[] = []
const opened: DatabaseSync[] = []

afterEach(() => {
  for (const db of opened.splice(0).filter(each => each.isOpen))
    db.close()
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true })
})

function newBus(): { file: string, db: DatabaseSync } {
  const root = mkdtempSync(path.join(tmpdir(), 'check-catalog-repository-'))
  roots.push(root)
  const file = path.join(root, 'bus.db')
  const db = openBus(file)
  opened.push(db)
  return { file, db }
}

function admit(db: DatabaseSync): string {
  const text = `card: #${CARD} a-card [implement/ghosts/S/cheap/owner] · depends — · blocks —\nbranch: ${BRANCH}\ntouches: ${MODULE}\nwho: shift\n\nDo.\n`
  appendEvent(db, { ts: TS, type: CARD_ADMITTED, actor: 'worker:intake:test', cardId: CARD, pr: null, head: null, dedupeKey: `${CARD_ADMITTED}:${CARD}`, payload: { lane: 'lane-1', text, textSha: textSha(text) }, legacy: false })
  reduce(db, 'pending', projectionsOnTheFake())
  return text
}

describe('the check catalog repository', () => {
  it('the check catalog repository answers the layers of a test without handing out the connection', () => {
    const { db } = newBus()
    const repository = checkCatalogRepositoryOf(db, BUS_CONTRACT)
    repository.write(CATALOG)

    expect(repository.layersByTest()).toEqual(new Map([[TEST, ['core', 'bus']], [LOOSE_TEST, []]]))
    expect(repository.layersByModule()).toEqual(new Map([[MODULE, ['core']], [LOOSE_MODULE, []]]))
    expect(repository.mutations()).toEqual([MUTATION])
    expect(Object.values(repository).filter(value => typeof value !== 'function')).toEqual([])
  })

  it('a catalog that is not there and one with no test are both empty', () => {
    const { db } = newBus()
    const reads = checkCatalogReadsOf(db)
    expect([reads.isEmpty(), reads.layersByTest().size, reads.layersByModule().size]).toEqual([true, 0, 0])
    const repository = checkCatalogRepositoryOf(db, BUS_CONTRACT)
    repository.write({ tests: [], mutations: [] })
    expect(reads.isEmpty()).toBe(true)
    repository.write(CATALOG)
    expect(reads.isEmpty()).toBe(false)
  })

  it('a write replaces the catalog before it, and one that fails leaves it as it was', () => {
    const { db } = newBus()
    const repository = checkCatalogRepositoryOf(db, BUS_CONTRACT)
    repository.write({ ...CATALOG, tests: [CATALOG.tests[1]!] })
    repository.write(CATALOG)
    expect([...repository.layersByTest().keys()].sort()).toEqual([TEST, LOOSE_TEST].sort())
    expect(() => repository.write({ tests: [CATALOG.tests[0]!, CATALOG.tests[0]!], mutations: [] })).toThrow()
    expect(repository.layersByTest().size).toBe(2)
    expect(repository.mutations()).toEqual([MUTATION])
  })

  it('the columns a catalog predates are named, read as absent and added by the next write', () => {
    const { db } = newBus()
    db.exec('CREATE TABLE check_mutations (card INTEGER NOT NULL, id TEXT NOT NULL, operator TEXT NOT NULL, file TEXT NOT NULL, layer TEXT NOT NULL, killed_by TEXT, judged TEXT, PRIMARY KEY (card, id))')
    db.prepare('INSERT INTO check_mutations (card, id, operator, file, layer, killed_by) VALUES (?, ?, ?, ?, ?, ?)').run(CARD, 'm1', 'a → b', MODULE, 'core', TEST)
    const repository = checkCatalogRepositoryOf(db, BUS_CONTRACT)
    expect(repository.missingMutationColumns()).toEqual(['find', 'replacement'])
    expect(repository.mutations()).toEqual([{ ...MUTATION, find: null, replacement: null }])
    repository.write(CATALOG)
    expect(repository.missingMutationColumns()).toEqual([])
    expect(repository.mutations()).toEqual([MUTATION])
  })

  it('the card of a branch and its size come from its body, and a bus with no bodies has no card', () => {
    const { db } = newBus()
    const text = admit(db)
    const repository = checkCatalogRepositoryOf(db, BUS_CONTRACT)
    expect([repository.cardOfBranch(BRANCH), repository.cardOfBranch('feat/none')]).toEqual([CARD, null])
    expect(repository.textOf(CARD)).toBe(text)
    expect([repository.sizeOfCard(CARD), repository.sizeOfCard(NO_CARD)]).toEqual(['S', undefined])

    const bare = new DatabaseSync(':memory:')
    opened.push(bare)
    expect(checkCatalogRepositoryOf(bare, BUS_CONTRACT).cardOfBranch(BRANCH)).toBeNull()
  })

  it('an event is appended once under its key, and only the gate runs of the card are answered', () => {
    const { db } = newBus()
    const repository = checkCatalogRepositoryOf(db, BUS_CONTRACT)
    const event = { ts: TS, actor: 'worker:gate:test', cardId: CARD, pr: null, head: null, legacy: false }
    const run = { ...event, type: GATE_RUN, dedupeKey: 'run', payload: { seconds: 4 } }
    expect([repository.append(run), repository.append(run)]).toEqual([true, false])
    repository.append({ ...run, cardId: NO_CARD, dedupeKey: 'other card' })
    repository.append({ ...event, type: CHECKS_MATRIX_EVENT, pr: 7, dedupeKey: 'matrix', payload: { full: null } })
    expect(repository.gateRunsOf(CARD)).toEqual([{ seconds: 4 }])
  })

  it('a bus file is opened once per use and closed after it, and a file that is not there answers the absent value', () => {
    const { file } = newBus()
    const connections: DatabaseSync[] = []
    const recorded = (open: (busPath: string) => DatabaseSync) => (busPath: string): DatabaseSync => {
      const connection = open(busPath)
      connections.push(connection)
      return connection
    }
    const bus: CheckCatalogBus = { ...BUS_CONTRACT, open: recorded(BUS_CONTRACT.open), openReadOnly: recorded(BUS_CONTRACT.openReadOnly) }
    const catalogs = checkCatalogsOf(bus)
    catalogs.write(file, catalog => catalog.write(CATALOG))
    expect(catalogs.read(file, true, catalog => catalog.isEmpty())).toBe(false)
    expect(catalogs.read(`${file}.absent`, 'absent', () => 'read')).toBe('absent')
    expect(() => catalogs.read(file, null, () => {
      throw new Error('the reader fails')
    })).toThrow('the reader fails')
    expect(connections.map(connection => connection.isOpen)).toEqual([false, false, false])
  })
})
