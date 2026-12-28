import type { BusEventDraft } from '../../core/ports/bus-contract.js'
import type { Catalog, CheckCatalogRepository, CheckCatalogs, RecordedMutation } from '../../core/repositories/check-catalog-repository.js'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { selectingNodes } from '../../ci/card-automaton.js'
import { branchCardRuns, busCheckCatalog, runsSourceOfBranch } from '../../ci/card-runs.js'
import { busGateRunPayloads, cardSizeOf } from '../../ci/prepush.js'
import { appendMatrix, busMatrix } from '../../cli/check-matrix.js'
import { CHECKS_MATRIX_EVENT } from '../../core/events/events.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')
const CI = 'scripts/ci'
const CHECKS = ['scripts/cli/check-catalog.ts', 'scripts/cli/check-matrix.ts']
const REPOSITORY = 'scripts/core/repositories/check-catalog-repository.ts'
const SQLITE_MODULE = 'node:sqlite'

const BUS = '/construct/bus.db'
const NO_BUS = '/construct/absent.db'
const CARD = 3174
const BRANCH = `feat/${CARD}`
const MODULE = 'scripts/notes/print.ts'
const TEST = 'scripts/tests/notes/print.test.ts'
const OTHER_TEST = 'scripts/tests/core/errors.test.ts'
const LAYER = 'notes'
const HEAD = 'a'.repeat(40)
const TS = '2026-12-25T09:00:00.000Z'
const GATE_RUN_PAYLOAD = { source: 'prepush', seconds: 4 }
const BODY = `card: #${CARD} a-card [implement/netwatch/M/cheap/auto] · depends — · blocks —\nbranch: ${BRANCH}\ntouches: ${MODULE}\ncontinue: stop\nwho: shift\n\nDo the thing.\n`
const MUTATION: RecordedMutation = { card: CARD, id: 'm1', operator: 'a → b', file: MODULE, layer: LAYER, find: 'a', replacement: 'b', killedBy: TEST }

function inMemory(): { catalogs: CheckCatalogs, appended: BusEventDraft[], written: Catalog[] } {
  const appended: BusEventDraft[] = []
  const written: Catalog[] = []
  const textOf = (card: number): string | null => card === CARD ? BODY : null
  const repository: CheckCatalogRepository = {
    isEmpty: () => false,
    layersByTest: () => new Map([[TEST, [LAYER]], [OTHER_TEST, ['core']]]),
    layersByModule: () => new Map([[MODULE, [LAYER]]]),
    missingMutationColumns: () => [],
    mutations: () => [MUTATION],
    write: catalog => void written.push(catalog),
    cardOfBranch: branch => branch === BRANCH ? CARD : null,
    sizeOfCard: card => card === CARD ? 'M' : undefined,
    gateRunsOf: card => card === CARD ? [GATE_RUN_PAYLOAD] : [],
    append: event => appended.push(event) > 0,
    currentBodyOf: () => null,
    textOf,
    texts: () => [{ card: CARD, text: BODY }],
    parkedDepends: () => new Map(),
  }
  return { catalogs: { read: (busPath, absent, use) => busPath === BUS ? use(repository) : absent, write: (_busPath, use) => use(repository) }, appended, written }
}

describe('the records of the checks are given a repository', () => {
  it('no file of scripts/ci, not the check catalog and not the check matrix imports node:sqlite', () => {
    const namesSqlite = (file: string): boolean => readFileSync(path.join(REPO_ROOT, file), 'utf8').includes(SQLITE_MODULE)
    const ofCi = readdirSync(path.join(REPO_ROOT, CI), { recursive: true, encoding: 'utf8' }).filter(file => file.endsWith('.ts')).map(file => path.posix.join(CI, file))
    expect(ofCi).toEqual(expect.arrayContaining(['scripts/ci/card-runs.ts', 'scripts/ci/card-automaton.ts', 'scripts/ci/prepush.ts']))
    expect(namesSqlite(REPOSITORY)).toBe(true)
    expect([...ofCi, ...CHECKS].filter(namesSqlite)).toEqual([])
  })

  it('the runs of a branch are chosen through a repository that has no database behind it', () => {
    const { catalogs } = inMemory()
    expect(branchCardRuns(BRANCH, catalogs, BUS)).toEqual({ kind: 'card', card: CARD, touches: [MODULE], reading: { layers: [LAYER], paths: [], tests: [TEST] }, witnesses: [], witnessesUnread: true })
    expect(branchCardRuns('feat/no-card', catalogs, BUS)).toEqual({ kind: 'no-card' })
    expect(branchCardRuns(BRANCH, catalogs, NO_BUS)).toEqual({ kind: 'no-card' })
    expect(runsSourceOfBranch({ cardOfBranch: () => CARD, textOf: () => BODY }, BRANCH)).toEqual({ touches: [MODULE], runs: [], masks: [] })
  })

  it('the catalog, the size of a card and its gate runs are read through the same repository', () => {
    const { catalogs } = inMemory()
    expect(busCheckCatalog(catalogs, BUS)).toEqual({ testLayers: new Map([[TEST, [LAYER]], [OTHER_TEST, ['core']]]), moduleLayers: new Map([[MODULE, [LAYER]]]) })
    expect([cardSizeOf(CARD, catalogs, BUS), cardSizeOf(CARD, catalogs, NO_BUS)]).toEqual(['M', undefined])
    expect([busGateRunPayloads(CARD, catalogs, BUS), busGateRunPayloads(null, catalogs, BUS), busGateRunPayloads(CARD, catalogs, NO_BUS)]).toEqual([[GATE_RUN_PAYLOAD], [], []])
  })

  it('a repository that throws leaves the catalog unreadable and the size unknown', () => {
    const refusing = {
      read: () => {
        throw new Error('the file is torn')
      },
    }
    expect(branchCardRuns(BRANCH, refusing, BUS)).toEqual({ kind: 'unreadable', why: 'the file is torn' })
    expect(busCheckCatalog(refusing, BUS).unreadable).toBe('the check catalog could not be read: the file is torn')
    expect(cardSizeOf(CARD, refusing, BUS)).toBeUndefined()
  })

  it('the matrix is built from the repository and appended to it under the key of its pull request and head', () => {
    const { catalogs, appended } = inMemory()
    const graph = new Map([[MODULE, []], [TEST, [MODULE]]])
    const matrix = busMatrix([MODULE], graph, () => '', catalogs, BUS)
    expect(matrix).toEqual({ full: null, layers: [{ layer: LAYER, tests: [TEST], mutations: [MUTATION] }], skipped: [] })
    expect(() => busMatrix([MODULE], graph, () => '', catalogs, NO_BUS)).toThrow(`no bus at ${NO_BUS}`)
    catalogs.write(BUS, catalog => appendMatrix(catalog, { pr: 7, head: HEAD }, matrix, [], TS, 'test'))
    expect(appended).toMatchObject([{ type: CHECKS_MATRIX_EVENT, pr: 7, head: HEAD, dedupeKey: `${CHECKS_MATRIX_EVENT}:7:${HEAD}` }])
  })

  it('the nodes selecting a card are asked at the given time, each named once', () => {
    const asked: string[] = []
    const selects = (cards: readonly number[]) => (ts: string): readonly number[] => {
      asked.push(ts)
      return cards
    }
    expect(selectingNodes([{ node: 'merge', selects: selects([CARD]) }, { node: 'merge', selects: selects([CARD]) }, { node: 'close', selects: selects([1]) }], TS, CARD)).toEqual(['merge'])
    expect(asked).toEqual([TS, TS, TS])
  })
})
